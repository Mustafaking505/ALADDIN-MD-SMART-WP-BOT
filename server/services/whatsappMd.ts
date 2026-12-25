import {
  Browsers,
  DisconnectReason,
  downloadContentFromMessage,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  getInteractiveResponse,
  makeWASocket,
  normalizeMessageContent,
  useMultiFileAuthState,
  WAMessageStubType,
  type CacheStore,
  type GroupMetadata,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pino from "pino";
import QRCode from "qrcode";
import sharp from "sharp";
import { isPhoneAfk, processBotMessage, type BotDispatchOutput } from "../bot/engine.ts";
import type { CommandAttachment } from "../bot/types.ts";
import { isOwnerPhone } from "../bot/users.ts";
import { ENV, fetchWithTimeout } from "../config/env.ts";
import { getDb, getSettingsMap, logError } from "../db/client.ts";
import { convertAudioToOggOpus } from "./mediaProcessor.ts";
import {
  getOrCreateGroupPolicy,
  handleMessageRevokeEvent,
  isRetentionActiveForChat,
  recordMessageEditEvent,
  recordMessageForRetention,
} from "./messageRetention.ts";
import { getCachedMenuAudioBuffer, getCachedMenuImageBuffer, getMenuBannerDataUrl } from "./phonkMenu.ts";
import { translateEnglishToRomanEnglish } from "./gemini.ts";
import { notifyEvent } from "./notificationService.ts";

export type WaMdStatus =
  | "disconnected"
  | "connecting"
  | "qr_ready"
  | "pairing_ready"
  | "connected"
  | "logged_out"
  | "error";

export interface WaMdRuntimeState {
  sessionId: string;
  status: WaMdStatus;
  qrDataUrl: string | null;
  pairingCode: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  messagesHandled: number;
  reconnectAttempts: number;
  lastDisconnectCode: number | null;
  lastReconnectAt: string | null;
  lastMessageLatencyMs: number | null;
  uptimeStartedAt: string | null;
  updatedAt: string;
  createdAt: string;
}

interface WaSessionContext {
  sessionId: string;
  authDir: string;
  clientToken: string;
  sock: WASocket | null;
  manualStop: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  connectingSince: number | null;
  reconnectAttempts: number;
  reconnectStartAt: number | null;
  sentMessageIds: Set<string>;
  reactedInboundIds: Set<string>;
  aiBotMessageIds: Set<string>;
  reactedStatusIds: Set<string>;
  credsWriteQueue: Promise<void>;
  lastReactEmoji?: string;
  lastStatusReactEmoji?: string;
  staleWsStrikes?: number;
  lastConnectOpenAt?: number;
  runtime: WaMdRuntimeState;
}

const SESSIONS_ROOT = path.resolve(process.cwd(), "data/wa_sessions");
const LEGACY_SESSION_DIR = path.resolve(process.cwd(), "data/wa_session");

const MEDIA_COMMANDS = new Set([
  "sticker",
  "s",
  "tsticker",
  "stickerv",
  "vsticker",
  "setdp",
  "setpp",
  "ocr",
  "toimg",
  "tourl",
  "topdf",
  "img2pdf",
  "pdfmerge",
  "pdfsplit",
  "removebg",
  "resize",
  "compress",
  "imginfo",
  "remini",
  "hd",
  "enhance",
  "ai",
  "gemini",
  "ask",
  "summarize",
  "caption",
  "code",
  "math",
  "stt",
  "sv",
  "save",
  "statussave",
  "tomp3",
  "toaudio",
  "toptt",
  "bass",
  "deep",
  "smooth",
  "fat",
  "tupai",
  "blown",
  "radio",
  "robot",
  "chipmunk",
  "nightcore",
  "earrape",
  "reverse",
  "slow",
  "fast",
  "baby",
  "demon",
  "wasted",
  "wanted",
  "mirror",
  "blur",
  "bw",
  "grayscale",
  "circle",
  "meme",
  "invert",
  "sepia",
  "pixelate",
  "flipimg",
  "audiosticker",
  "audiosticker2",
  "stickeraudio2",
  "unblur",
  "blurface",
  "upscale1",
  "upscale2",
  "upscale3",
  "upscale4",
  "upscale5",
  "upscale6",
  "upscale7",
  "upscale8",
  "upscale9",
  "upscale10",
  "upscale11",
  "upscale12",
  "upscale13",
  "upscale14",
  "upscale15",
  "upscale16",
  "duotone",
  "vignette",
  "emboss",
  "sharpenpro",
  "asciiart",
  "pixelart",
  "watermark",
  "collagegrid",
  "polaroid",
  "glitchimg",
  "thermal",
  "nightvision",
  "sketch",
  "oilpaint",
  "comicbook",
  "neonframe",
  "shipcard",
  "rankcard",
  "welcomeimg",
  "byeimg",
]);

interface StickerAudioEntry {
  jid: string;
  audioBuf: Buffer;
  audioMime: string;
  audioMsgKey?: WAMessage["key"];
  muted: boolean;
}

interface CachedViewOnceEntry {
  msg: WAMessage;
  inner: NonNullable<ReturnType<typeof normalizeMessageContent>>;
  senderPhone: string;
  senderName: string;
  isGroup: boolean;
  chatJid: string;
  buffer?: Buffer;
  storedAt: number;
}

const sessions = new Map<string, WaSessionContext>();
const startingPromises = new Map<
  string,
  Promise<{ state: WaMdRuntimeState; clientToken: string }>
>();
const backupTimers = new Map<string, ReturnType<typeof setTimeout>>();
const recentMessageCache = new Map<string, NonNullable<WAMessage["message"]>>();
const recentStatusCache = new Map<string, WAMessage>();
const recentViewOnceCache = new Map<string, CachedViewOnceEntry>();
const reactedChannelPostIds = new Set<string>();
const stickerAudioCache = new Map<string, StickerAudioEntry>();
const groupMetaCache = new Map<
  string,
  { subject: string; adminPhones: Set<string>; botIsAdmin: boolean; fetchedAt: number }
>();
const inFlightGroupMeta = new Map<
  string,
  Promise<{ subject: string; adminPhones: Set<string>; botIsAdmin: boolean; fetchedAt: number }>
>();
const fullGroupMetaCache = new Map<string, { meta: GroupMetadata; fetchedAt: number }>();
const antiSpamBuckets = new Map<string, { timestamps: number[]; lastWarnAt: number }>();
const protectionCmdBuckets = new Map<string, number[]>();
const antiCallMsgCooldowns = new Map<string, number>();

let isGlobalShuttingDown = false;
let activeHeavyJobs = 0;
const MAX_CONCURRENT_HEAVY_JOBS = 4;
const heavyJobWaiters: Array<() => void> = [];

async function runWithHeavyConcurrencyLimit<T>(fn: () => Promise<T>): Promise<T> {
  if (activeHeavyJobs >= MAX_CONCURRENT_HEAVY_JOBS) {
    await new Promise<void>((resolve) => heavyJobWaiters.push(resolve));
  }
  activeHeavyJobs++;
  try {
    return await fn();
  } finally {
    activeHeavyJobs--;
    const next = heavyJobWaiters.shift();
    if (next) next();
  }
}

function recordReconnectionEvent(params: {
  sessionId: string;
  eventType: string;
  statusCode?: number | null;
  reason?: string;
  attempt?: number;
  durationMs?: number;
}): void {
  void getDb()
    .execute({
      sql: `INSERT INTO reconnection_events (session_id, event_type, status_code, reason, attempt, duration_ms, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        params.sessionId,
        params.eventType,
        params.statusCode ?? null,
        (params.reason || "").slice(0, 300),
        params.attempt ?? 0,
        params.durationMs ?? 0,
        new Date().toISOString(),
      ],
    })
    .catch(() => {});
}

function validateSavedCredsFile(credsPath: string): { valid: boolean; registered: boolean; phone: string | null } {
  try {
    if (!fs.existsSync(credsPath)) return { valid: false, registered: false, phone: null };
    const raw = fs.readFileSync(credsPath, "utf8");
    const parsed = JSON.parse(raw) as { registered?: boolean; me?: { id?: string } };
    const registered = Boolean(parsed?.registered);
    const phone = parsed?.me?.id ? parsed.me.id.split(":")[0].split("@")[0] : null;
    return { valid: true, registered, phone };
  } catch {
    return { valid: false, registered: false, phone: null };
  }
}

function createBoundedCacheStore(ttlMs: number, maxEntries: number): CacheStore {
  const store = new Map<string, { value: unknown; expiresAt: number }>();
  return {
    get<T>(key: string): T | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (Date.now() > entry.expiresAt) {
        store.delete(key);
        return undefined;
      }
      return entry.value as T;
    },
    set<T>(key: string, value: T): void {
      if (store.size >= maxEntries && !store.has(key)) {
        const oldest = store.keys().next().value;
        if (oldest) store.delete(oldest);
      }
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    del(key: string): void {
      store.delete(key);
    },
    flushAll(): void {
      store.clear();
    },
  };
}

async function getCachedBaileysGroupMetadata(jid: string): Promise<GroupMetadata | undefined> {
  const entry = fullGroupMetaCache.get(jid);
  if (!entry) return undefined;
  if (Date.now() - entry.fetchedAt > 5 * 60 * 1000) {
    fullGroupMetaCache.delete(jid);
    return undefined;
  }
  return entry.meta;
}

let cachedBaileysVersion: [number, number, number] | null = null;
let cachedBaileysVersionAt = 0;
let watchdogStarted = false;

const VIEWONCE_DISK_DIR = path.resolve(process.cwd(), "data/viewonce_cache");
const channelAdminRoleCache = new Map<string, { isAdmin: boolean; role: string; fetchedAt: number }>();

function safeVoDiskId(msgId: string): string {
  return msgId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96);
}

function saveViewOnceToDisk(msgId: string, entry: CachedViewOnceEntry): void {
  if (!msgId || !entry.buffer || entry.buffer.byteLength === 0) return;
  const bufCopy = entry.buffer;
  const metaJson = JSON.stringify({
    senderPhone: entry.senderPhone,
    senderName: entry.senderName,
    isGroup: entry.isGroup,
    chatJid: entry.chatJid,
    storedAt: entry.storedAt,
    inner: entry.inner,
  });
  void (async () => {
    try {
      await fs.promises.mkdir(VIEWONCE_DISK_DIR, { recursive: true });
      const base = safeVoDiskId(msgId);
      await Promise.all([
        fs.promises.writeFile(path.join(VIEWONCE_DISK_DIR, `${base}.bin`), bufCopy),
        fs.promises.writeFile(path.join(VIEWONCE_DISK_DIR, `${base}.json`), metaJson),
      ]);
      const all = await fs.promises.readdir(VIEWONCE_DISK_DIR);
      const files = all.filter((f) => f.endsWith(".json"));
      if (files.length > 80) {
        const stats = await Promise.all(
          files.map(async (f) => {
            try {
              const st = await fs.promises.stat(path.join(VIEWONCE_DISK_DIR, f));
              return { f, mtime: st.mtimeMs };
            } catch {
              return { f, mtime: 0 };
            }
          })
        );
        stats.sort((a, b) => a.mtime - b.mtime);
        for (let i = 0; i < stats.length - 80; i++) {
          const stem = stats[i].f.replace(/\.json$/, "");
          await fs.promises.unlink(path.join(VIEWONCE_DISK_DIR, `${stem}.json`)).catch(() => {});
          await fs.promises.unlink(path.join(VIEWONCE_DISK_DIR, `${stem}.bin`)).catch(() => {});
        }
      }
    } catch {
      // Non-fatal disk cache write failure
    }
  })();
}

function loadViewOnceFromDisk(msgId: string): CachedViewOnceEntry | undefined {
  if (!msgId) return undefined;
  try {
    const base = safeVoDiskId(msgId);
    const jsonPath = path.join(VIEWONCE_DISK_DIR, `${base}.json`);
    const binPath = path.join(VIEWONCE_DISK_DIR, `${base}.bin`);
    if (!fs.existsSync(jsonPath) || !fs.existsSync(binPath)) return undefined;
    const meta = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as Partial<CachedViewOnceEntry>;
    const buffer = fs.readFileSync(binPath);
    if (!buffer.byteLength || !meta.inner) return undefined;
    return {
      msg: { key: { id: msgId }, message: meta.inner } as WAMessage,
      inner: meta.inner,
      senderPhone: meta.senderPhone || "Unknown",
      senderName: meta.senderName || "Unknown",
      isGroup: Boolean(meta.isGroup),
      chatJid: meta.chatJid || "",
      buffer,
      storedAt: meta.storedAt || Date.now(),
    };
  } catch {
    return undefined;
  }
}

function rememberViewOnceEntry(msgId: string, entry: CachedViewOnceEntry): void {
  if (!msgId) return;
  recentViewOnceCache.set(msgId, entry);
  if (entry.buffer && entry.buffer.byteLength > 0) {
    saveViewOnceToDisk(msgId, entry);
  }
  if (recentViewOnceCache.size > 120) {
    const oldest = recentViewOnceCache.keys().next().value;
    if (oldest) recentViewOnceCache.delete(oldest);
  }
}

function rememberStatusMessage(msg: WAMessage): void {
  const id = msg.key?.id;
  if (!id || !msg.message) return;
  recentStatusCache.set(id, msg);
  if (recentStatusCache.size > 150) {
    const oldest = recentStatusCache.keys().next().value;
    if (oldest) recentStatusCache.delete(oldest);
  }
}

function rememberMessageForRetry(keyId: string | undefined | null, msg: WAMessage["message"] | undefined): void {
  if (!keyId || !msg) return;
  recentMessageCache.set(keyId, msg);
  if (recentMessageCache.size > 600) {
    const oldest = recentMessageCache.keys().next().value;
    if (oldest) recentMessageCache.delete(oldest);
  }
}

async function backupSessionAuthToDb(sessionId: string, authDir: string): Promise<void> {
  try {
    const files = await fs.promises.readdir(authDir).catch(() => null);
    if (!files || !files.includes("creds.json")) return;
    const bundle: Record<string, string> = {};
    let totalBytes = 0;
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      if (
        file !== "creds.json" &&
        file !== ".aladdin_meta.json" &&
        !file.startsWith("app-state-sync-key-") &&
        !file.startsWith("session-") &&
        !file.startsWith("pre-key-") &&
        !file.startsWith("sender-key-") &&
        !file.startsWith("lid-mapping-")
      ) {
        continue;
      }
      const fullPath = path.join(authDir, file);
      try {
        const stat = await fs.promises.stat(fullPath);
        if (!stat.isFile() || stat.size > 256 * 1024) continue;
        const content = await fs.promises.readFile(fullPath, "utf8");
        totalBytes += content.length;
        if (totalBytes > 2 * 1024 * 1024) break;
        bundle[file] = content;
      } catch {
        // Ephemeral signal file may rotate mid-backup; continue safely
      }
    }
    if (!bundle["creds.json"]) return;
    await getDb().execute({
      sql: `INSERT INTO wa_session_backups (session_id, creds_bundle_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(session_id) DO UPDATE SET creds_bundle_json = excluded.creds_bundle_json, updated_at = excluded.updated_at`,
      args: [sessionId, JSON.stringify(bundle), new Date().toISOString()],
    });
  } catch {
    // Non-fatal DB backup error
  }
}

function scheduleSessionAuthBackup(sessionId: string, authDir: string): void {
  const existing = backupTimers.get(sessionId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    backupTimers.delete(sessionId);
    void backupSessionAuthToDb(sessionId, authDir);
  }, 25_000);
  backupTimers.set(sessionId, timer);
}

async function removeSessionAuthBackup(sessionId: string): Promise<void> {
  const existing = backupTimers.get(sessionId);
  if (existing) {
    clearTimeout(existing);
    backupTimers.delete(sessionId);
  }
  try {
    await getDb().execute({
      sql: `DELETE FROM wa_session_backups WHERE session_id = ?`,
      args: [sessionId],
    });
  } catch {
    // Non-fatal
  }
}

async function restoreMissingSessionsFromDb(): Promise<void> {
  try {
    const res = await getDb().execute(`SELECT session_id, creds_bundle_json FROM wa_session_backups`);
    for (const row of res.rows) {
      const id = sanitizeSessionId(String(row.session_id || ""));
      if (!id) continue;
      const targetDir = path.resolve(SESSIONS_ROOT, id);
      const credsPath = path.join(targetDir, "creds.json");
      if (fs.existsSync(credsPath)) continue;
      try {
        const bundle = JSON.parse(String(row.creds_bundle_json || "{}")) as Record<string, string>;
        if (!bundle["creds.json"]) continue;
        fs.mkdirSync(targetDir, { recursive: true });
        for (const [fileName, content] of Object.entries(bundle)) {
          if (!fileName.endsWith(".json") || fileName.includes("/") || fileName.includes("..")) continue;
          fs.writeFileSync(path.join(targetDir, fileName), content, "utf8");
        }
      } catch {
        // Ignore corrupt backup row
      }
    }
  } catch {
    // Non-fatal restore error
  }
}

async function getFastBaileysVersion(): Promise<[number, number, number]> {
  const now = Date.now();
  if (cachedBaileysVersion && now - cachedBaileysVersionAt < 6 * 3600 * 1000) {
    return cachedBaileysVersion;
  }
  try {
    const result = await Promise.race([
      fetchLatestBaileysVersion(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("wa_version_fetch_timeout")), 2500)
      ),
    ]);
    cachedBaileysVersion = result.version;
    cachedBaileysVersionAt = now;
    return result.version;
  } catch {
    return cachedBaileysVersion || [2, 3000, 1057620564];
  }
}

export function normalizeWaPairingPhone(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }
  if (/^03\d{9}$/.test(digits)) {
    digits = `92${digits.slice(1)}`;
  }
  return digits;
}

function sanitizeSessionId(raw: string): string {
  const clean = raw.toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return clean.slice(0, 48) || `s_${crypto.randomBytes(4).toString("hex")}`;
}

function loadOrCreateSessionToken(authDir: string): string {
  const metaPath = path.join(authDir, ".aladdin_meta.json");
  try {
    if (fs.existsSync(metaPath)) {
      const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8")) as { clientToken?: string };
      if (parsed.clientToken && parsed.clientToken.length >= 16) {
        return parsed.clientToken;
      }
    }
  } catch {
    // Regenerate token below
  }
  const token = crypto.randomBytes(20).toString("hex");
  try {
    fs.mkdirSync(authDir, { recursive: true });
    fs.writeFileSync(metaPath, JSON.stringify({ clientToken: token, createdAt: new Date().toISOString() }));
  } catch {
    // Non-fatal
  }
  return token;
}

function getOrCreateSessionContext(sessionIdRaw: string): WaSessionContext {
  const sessionId = sanitizeSessionId(sessionIdRaw);
  const existing = sessions.get(sessionId);
  if (existing) return existing;

  const authDir = path.resolve(SESSIONS_ROOT, sessionId);
  fs.mkdirSync(authDir, { recursive: true });
  const clientToken = loadOrCreateSessionToken(authDir);
  const now = new Date().toISOString();

  const ctx: WaSessionContext = {
    sessionId,
    authDir,
    clientToken,
    sock: null,
    manualStop: false,
    reconnectTimer: null,
    connectingSince: null,
    reconnectAttempts: 0,
    reconnectStartAt: null,
    sentMessageIds: new Set<string>(),
    reactedInboundIds: new Set<string>(),
    aiBotMessageIds: new Set<string>(),
    reactedStatusIds: new Set<string>(),
    credsWriteQueue: Promise.resolve(),
    staleWsStrikes: 0,
    lastConnectOpenAt: 0,
    runtime: {
      sessionId,
      status: "disconnected",
      qrDataUrl: null,
      pairingCode: null,
      connectedPhone: null,
      connectedName: null,
      lastError: null,
      messagesHandled: 0,
      reconnectAttempts: 0,
      lastDisconnectCode: null,
      lastReconnectAt: null,
      lastMessageLatencyMs: null,
      uptimeStartedAt: null,
      updatedAt: now,
      createdAt: now,
    },
  };
  sessions.set(sessionId, ctx);
  return ctx;
}

function setSessionRuntime(ctx: WaSessionContext, patch: Partial<WaMdRuntimeState>) {
  Object.assign(ctx.runtime, patch, { updatedAt: new Date().toISOString() });
}

function trackSentId(ctx: WaSessionContext, id?: string | null) {
  if (!id) return;
  ctx.sentMessageIds.add(id);
  if (ctx.sentMessageIds.size > 500) {
    const first = ctx.sentMessageIds.values().next().value;
    if (first) ctx.sentMessageIds.delete(first);
  }
}

function trackAiBotMessageId(ctx: WaSessionContext, id?: string | null) {
  if (!id) return;
  ctx.aiBotMessageIds.add(id);
  if (ctx.aiBotMessageIds.size > 300) {
    const first = ctx.aiBotMessageIds.values().next().value;
    if (first) ctx.aiBotMessageIds.delete(first);
  }
}

export function getAllWhatsAppSessions(): WaMdRuntimeState[] {
  return Array.from(sessions.values()).map((c) => ({ ...c.runtime }));
}

export function getPublicSessionsOverview(): {
  totalSessions: number;
  connectedCount: number;
} {
  const all = Array.from(sessions.values());
  const connected = all.filter((s) => s.runtime.status === "connected");
  return {
    totalSessions: all.length,
    connectedCount: connected.length,
  };
}

export function isConnectedSessionLocked(
  sessionId: string,
  clientToken?: string,
  isAdmin = false
): boolean {
  const ctx = sessions.get(sanitizeSessionId(sessionId));
  if (!ctx || ctx.runtime.status !== "connected") return false;
  return !(isAdmin || (clientToken && clientToken === ctx.clientToken));
}

export function getSessionStateForRequester(
  sessionId: string,
  clientToken?: string,
  isAdmin = false
): WaMdRuntimeState | null {
  const ctx = sessions.get(sanitizeSessionId(sessionId));
  if (!ctx) return null;
  if (isAdmin || (clientToken && clientToken === ctx.clientToken)) {
    return { ...ctx.runtime };
  }
  return null;
}

export function verifySessionAccess(
  sessionId: string,
  clientToken?: string,
  isAdmin = false
): boolean {
  const ctx = sessions.get(sanitizeSessionId(sessionId));
  if (!ctx) return false;
  return isAdmin || Boolean(clientToken && clientToken === ctx.clientToken);
}

export function getWhatsAppMdStatus(): WaMdRuntimeState {
  const list = Array.from(sessions.values());
  const connected = list.find((s) => s.runtime.status === "connected");
  const active =
    connected ||
    list.find((s) => s.runtime.status === "pairing_ready" || s.runtime.status === "qr_ready") ||
    list.find((s) => s.runtime.status === "connecting") ||
    list[0];

  if (active) {
    return { ...active.runtime };
  }
  const now = new Date().toISOString();
  return {
    sessionId: "primary",
    status: "disconnected",
    qrDataUrl: null,
    pairingCode: null,
    connectedPhone: null,
    connectedName: null,
    lastError: null,
    messagesHandled: 0,
    reconnectAttempts: 0,
    lastDisconnectCode: null,
    lastReconnectAt: null,
    lastMessageLatencyMs: null,
    uptimeStartedAt: null,
    updatedAt: now,
    createdAt: now,
  };
}

function unwrapDeepMessageContent(raw: WAMessage["message"] | null | undefined, depth = 0): NonNullable<ReturnType<typeof normalizeMessageContent>> | undefined {
  if (!raw || depth > 8) return undefined;
  const n = normalizeMessageContent(raw) || raw;
  const nested =
    n.viewOnceMessage?.message ||
    n.viewOnceMessageV2?.message ||
    n.viewOnceMessageV2Extension?.message ||
    n.ephemeralMessage?.message ||
    n.documentWithCaptionMessage?.message ||
    (n as Record<string, { message?: WAMessage["message"] } | undefined>).associatedChildMessage?.message ||
    (n as Record<string, { message?: WAMessage["message"] } | undefined>).botInvokeMessage?.message ||
    (n as Record<string, { message?: WAMessage["message"] } | undefined>).groupStatusMessage?.message ||
    (n as Record<string, { message?: WAMessage["message"] } | undefined>).groupStatusMessageV2?.message ||
    n.editedMessage?.message;
  if (nested) {
    return unwrapDeepMessageContent(nested, depth + 1) || n;
  }
  return n;
}

function extractMediaNodeFromContent(content: NonNullable<ReturnType<typeof normalizeMessageContent>> | undefined): {
  kind: "image" | "video" | "audio" | "sticker" | "document";
  node: Record<string, unknown>;
} | null {
  if (!content) return null;
  if (content.imageMessage) return { kind: "image", node: content.imageMessage as unknown as Record<string, unknown> };
  if (content.videoMessage) return { kind: "video", node: content.videoMessage as unknown as Record<string, unknown> };
  if (content.audioMessage) return { kind: "audio", node: content.audioMessage as unknown as Record<string, unknown> };
  if (content.stickerMessage) return { kind: "sticker", node: content.stickerMessage as unknown as Record<string, unknown> };
  if (content.documentMessage) return { kind: "document", node: content.documentMessage as unknown as Record<string, unknown> };
  return null;
}

async function downloadBaileysMediaRobust(
  activeSock: WASocket,
  waMsg: WAMessage,
  innerContent?: NonNullable<ReturnType<typeof normalizeMessageContent>>
): Promise<Buffer> {
  const candidates: WAMessage[] = [waMsg];
  const deepInner = innerContent || unwrapDeepMessageContent(waMsg.message);
  if (deepInner) {
    candidates.push({ key: waMsg.key, message: deepInner } as WAMessage);
  }

  let lastErr: unknown;
  for (const candidate of candidates) {
    try {
      const buf = (await downloadMediaMessage(
        candidate,
        "buffer",
        {},
        {
          logger: pino({ level: "silent" }),
          reuploadRequest: activeSock.updateMediaMessage,
        }
      )) as Buffer;
      if (buf && buf.byteLength > 0) return buf;
    } catch (err) {
      lastErr = err;
    }
  }

  // Try requesting media reupload explicitly from WhatsApp if directPath/url was stripped or expired
  try {
    const refreshed = await activeSock.updateMediaMessage(waMsg);
    if (refreshed?.message) {
      const buf = (await downloadMediaMessage(
        refreshed,
        "buffer",
        {},
        {
          logger: pino({ level: "silent" }),
          reuploadRequest: activeSock.updateMediaMessage,
        }
      )) as Buffer;
      if (buf && buf.byteLength > 0) return buf;
    }
  } catch (err) {
    lastErr = lastErr || err;
  }

  // Direct downloadContentFromMessage fallback using extracted mediaKey + directPath/url
  const mediaInfo = extractMediaNodeFromContent(deepInner);
  if (mediaInfo) {
    const node = mediaInfo.node;
    const directPath = typeof node.directPath === "string" && node.directPath.trim() ? node.directPath.trim() : undefined;
    const url = typeof node.url === "string" && /^https:\/\//i.test(node.url.trim()) ? node.url.trim() : undefined;
    const thumbPath = typeof node.thumbnailDirectPath === "string" && node.thumbnailDirectPath.trim() ? node.thumbnailDirectPath.trim() : undefined;
    const mediaKey = node.mediaKey as Uint8Array | Buffer | string | undefined;

    if (mediaKey && (directPath || url || thumbPath)) {
      const stream = await downloadContentFromMessage(
        {
          mediaKey: mediaKey as Uint8Array,
          directPath: directPath || thumbPath,
          url,
        },
        directPath || url ? mediaInfo.kind : "thumbnail-link"
      );
      const chunks: Buffer[] = [];
      for await (const ch of stream) {
        chunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
      }
      const out = Buffer.concat(chunks);
      if (out.byteLength > 0) return out;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("No valid media URL or directPath present in message");
}

function isViewOnceMessage(msg: WAMessage): boolean {
  const m = msg.message;
  if (!m) return false;
  if (
    m.viewOnceMessage ||
    m.viewOnceMessageV2 ||
    m.viewOnceMessageV2Extension ||
    m.ephemeralMessage?.message?.viewOnceMessage ||
    m.ephemeralMessage?.message?.viewOnceMessageV2 ||
    m.ephemeralMessage?.message?.viewOnceMessageV2Extension
  ) {
    return true;
  }
  const inner = unwrapDeepMessageContent(m);
  return Boolean(
    inner?.imageMessage?.viewOnce ||
      inner?.videoMessage?.viewOnce ||
      inner?.audioMessage?.viewOnce
  );
}

function extractTextFromWaMessage(msg: WAMessage): string {
  const m = normalizeMessageContent(msg.message);
  if (!m) return "";
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.documentMessage?.caption) return m.documentMessage.caption;
  if (m.documentWithCaptionMessage?.message?.documentMessage?.caption) {
    return m.documentWithCaptionMessage.message.documentMessage.caption;
  }
  return "";
}

function extractQuotedTextFromWaMessage(msg: WAMessage): string {
  const deep = unwrapDeepMessageContent(msg.message);
  const ctxInfo =
    deep?.extendedTextMessage?.contextInfo ||
    deep?.imageMessage?.contextInfo ||
    deep?.videoMessage?.contextInfo ||
    deep?.documentMessage?.contextInfo;
  const qMsg = ctxInfo?.quotedMessage;
  if (!qMsg) return "";
  return extractTextFromWaMessage({ key: msg.key, message: qMsg } as WAMessage).trim();
}

function extractMentionedPhones(msg: WAMessage): string[] {
  const m = normalizeMessageContent(msg.message);
  const jids =
    m?.extendedTextMessage?.contextInfo?.mentionedJid ||
    m?.imageMessage?.contextInfo?.mentionedJid ||
    m?.videoMessage?.contextInfo?.mentionedJid ||
    [];
  return jids.map((j) => String(j).split(":")[0].split("@")[0]).filter(Boolean);
}

const AUTO_REACT_EMOJIS = [
  "❤️",
  "🔥",
  "⚡",
  "👑",
  "💎",
  "🚀",
  "✨",
  "🌟",
  "💥",
  "💯",
  "🫶",
  "💖",
  "😍",
  "😎",
  "🤩",
  "🥳",
  "👏",
  "🙌",
  "👌",
  "🎯",
  "🛸",
  "🐉",
  "🦁",
  "⚔️",
  "🔱",
  "💫",
  "🏆",
  "💚",
  "🩵",
  "💜",
  "🤍",
  "🖤",
  "🎉",
  "🎵",
  "🎶",
  "🧠",
  "🌹",
  "🌙",
  "☀️",
  "🌊",
  "🍀",
  "🦅",
  "🎭",
  "🦋",
  "🔊",
];

function getSelfJid(ctx: WaSessionContext, activeSock: WASocket): string | null {
  const fromSock = activeSock.user?.id ? activeSock.user.id.split(":")[0].split("@")[0] : "";
  const phone = fromSock || ctx.runtime.connectedPhone || "";
  if (!phone) return null;
  return `${phone}@s.whatsapp.net`;
}

export async function applyAlwaysOnPresenceToActiveSessions(enabled: boolean): Promise<void> {
  const presence = enabled ? "available" : "unavailable";
  for (const ctx of sessions.values()) {
    if (ctx.sock && ctx.runtime.status === "connected") {
      try {
        await ctx.sock.sendPresenceUpdate(presence);
      } catch {
        // Non-fatal presence update error
      }
    }
  }
}

export async function updateWhatsAppProfileBio(
  bioText: string,
  sessionOwnerPhone?: string
): Promise<boolean> {
  const list = Array.from(sessions.values()).filter(
    (s) => s.sock && s.runtime.status === "connected"
  );
  const target =
    (sessionOwnerPhone
      ? list.find(
          (s) =>
            normalizeWaPairingPhone(s.runtime.connectedPhone || "") ===
            normalizeWaPairingPhone(sessionOwnerPhone)
        )
      : undefined) || list[0];
  if (!target?.sock) return false;
  try {
    await target.sock.updateProfileStatus(bioText.slice(0, 139));
    return true;
  } catch {
    return false;
  }
}

function parseEmojiPoolSetting(raw: string | undefined, fallback: string[]): string[] {
  if (!raw || !raw.trim()) return fallback;
  const list = raw
    .split(/[,\s]+/)
    .map((e) => e.trim())
    .filter((e) => e.length > 0 && e.length <= 16);
  return list.length > 0 ? list : fallback;
}

function pickNextAutoReactEmoji(
  ctx: WaSessionContext,
  settings?: Record<string, string>,
  isOwnerSender = false
): string {
  const rawReact = (settings?.reactemojis || "").trim();
  const isSeedDefaultReact =
    !rawReact ||
    rawReact === "⚡,👑,🔥,💎,🚀,✨,❤️,💜" ||
    rawReact === "⚡,👑,🔥,💎";
  const customPool = isOwnerSender
    ? parseEmojiPoolSetting(settings?.owneremojis, ["👑", "⭐", "💎", "⚡", "🔥"])
    : isSeedDefaultReact
    ? AUTO_REACT_EMOJIS
    : parseEmojiPoolSetting(rawReact, AUTO_REACT_EMOJIS);
  const pool = customPool.filter((e) => e !== ctx.lastReactEmoji);
  const activePool = pool.length > 0 ? pool : customPool;
  const chosen = activePool[Math.floor(Math.random() * activePool.length)] || "⚡";
  ctx.lastReactEmoji = chosen;
  return chosen;
}

const STATUS_REACT_EMOJIS = [
  "❤️",
  "🔥",
  "😍",
  "⚡",
  "👑",
  "🤩",
  "💯",
  "✨",
  "🥳",
  "💖",
  "🫶",
  "🚀",
  "🌟",
  "👏",
  "💚",
];

function pickNextStatusReactEmoji(
  ctx: WaSessionContext,
  settings?: Record<string, string>
): string {
  const customPool = parseEmojiPoolSetting(settings?.statusemoji, STATUS_REACT_EMOJIS);
  const pool = customPool.filter((e) => e !== ctx.lastStatusReactEmoji);
  const activePool = pool.length > 0 ? pool : customPool;
  const chosen = activePool[Math.floor(Math.random() * activePool.length)] || "❤️";
  ctx.lastStatusReactEmoji = chosen;
  return chosen;
}

async function maybeAutoReactToIncomingStatus(
  ctx: WaSessionContext,
  activeSock: WASocket,
  msg: WAMessage,
  settings: Record<string, string>
): Promise<void> {
  try {
    const statusId = msg.key?.id;
    if (!statusId || ctx.reactedStatusIds.has(statusId)) return;

    const rawConnected =
      ctx.runtime.connectedPhone ||
      (activeSock.user?.id ? activeSock.user.id.split(":")[0].split("@")[0] : "");
    const sessionPhone = normalizeWaPairingPhone(rawConnected);
    const shouldLike =
      settings.statuslike === "true" ||
      Boolean(sessionPhone && settings[`reactst_session:${sessionPhone}`] === "true");
    const shouldView = shouldLike || settings.statusview === "true";
    if (!shouldView) return;

    const participantPrimary = msg.key.participant || "";
    const participantAlt = (msg.key as { participantAlt?: string }).participantAlt || "";
    const preferredPnJid =
      (participantAlt.endsWith("@s.whatsapp.net") ? participantAlt : "") ||
      (participantPrimary.endsWith("@s.whatsapp.net") ? participantPrimary : "") ||
      participantPrimary ||
      participantAlt;
    if (!preferredPnJid) return;

    ctx.reactedStatusIds.add(statusId);
    if (ctx.reactedStatusIds.size > 300) {
      const oldest = ctx.reactedStatusIds.values().next().value;
      if (oldest) ctx.reactedStatusIds.delete(oldest);
    }

    // 1. Auto-View / Mark Status Seen FIRST (sendReceipt directly + readMessages fallback)
    const receiptParticipant = participantPrimary || preferredPnJid;
    try {
      await activeSock.sendReceipt("status@broadcast", receiptParticipant, [statusId], "read");
    } catch {
      // Fallback to standard readMessages if direct receipt fails
    }
    try {
      await activeSock.readMessages([
        {
          remoteJid: "status@broadcast",
          id: statusId,
          fromMe: false,
          participant: receiptParticipant,
        },
      ]);
    } catch {
      // Non-fatal if read receipt already went through
    }

    if (!shouldLike) return;

    // Brief human-like delay (longer when .protectionwp is enabled)
    const protectionOn = settings[`protectionwp_session:${sessionPhone}`] === "true";
    await new Promise((r) => setTimeout(r, protectionOn ? 1150 : 420));

    // 2. Auto-React with configured rotating emojis (.statusemoji)
    const emoji = pickNextStatusReactEmoji(ctx, settings);
    const selfJid = getSelfJid(ctx, activeSock);
    const primaryJidList = Array.from(
      new Set([preferredPnJid, selfJid].filter((v): v is string => Boolean(v)))
    );

    const reactKey = {
      remoteJid: "status@broadcast",
      id: statusId,
      fromMe: false,
      participant: participantPrimary || preferredPnJid,
    };

    try {
      const sent = await activeSock.sendMessage(
        "status@broadcast",
        { react: { text: emoji, key: reactKey } },
        { statusJidList: primaryJidList }
      );
      trackSentId(ctx, sent?.key?.id);
    } catch (primaryErr) {
      // Retry once with alternate participant JID or single-target statusJidList
      const fallbackParticipant = participantPrimary || participantAlt || preferredPnJid;
      const fallbackJidList = Array.from(
        new Set([fallbackParticipant, selfJid].filter((v): v is string => Boolean(v)))
      );
      try {
        const sentRetry = await activeSock.sendMessage(
          "status@broadcast",
          {
            react: {
              text: emoji,
              key: {
                remoteJid: "status@broadcast",
                id: statusId,
                fromMe: false,
                participant: fallbackParticipant,
              },
            },
          },
          { statusJidList: fallbackJidList.length ? fallbackJidList : [fallbackParticipant] }
        );
        trackSentId(ctx, sentRetry?.key?.id);
      } catch {
        throw primaryErr;
      }
    }
  } catch (err) {
    await logError("wa_md_status_react", err);
  }
}

function shouldAutoReactForScope(
  scope: string,
  direction: "incoming" | "outgoing",
  isGroup: boolean
): boolean {
  const s = (scope || "all").toLowerCase();
  if (s === "all") return true;
  if (s === "incoming") return direction === "incoming";
  if (s === "outgoing") return direction === "outgoing";
  if (s === "private") return !isGroup;
  if (s === "groups") return isGroup;
  return true;
}

function maybeAutoReactToIncomingMessage(
  ctx: WaSessionContext,
  activeSock: WASocket,
  jid: string,
  msg: WAMessage,
  senderPhone: string,
  isGroup: boolean,
  settings: Record<string, string>
): void {
  if (settings.autoreact_enabled !== "true") return;
  const msgId = msg.key?.id;
  if (!msgId || ctx.sentMessageIds.has(msgId) || ctx.reactedInboundIds.has(msgId)) {
    return;
  }
  const norm = normalizeMessageContent(msg.message);
  if (norm?.reactionMessage || norm?.protocolMessage) return;

  const direction: "incoming" | "outgoing" = msg.key.fromMe ? "outgoing" : "incoming";
  if (!shouldAutoReactForScope(settings.autoreact_mode || "all", direction, isGroup)) {
    return;
  }

  ctx.reactedInboundIds.add(msgId);
  if (ctx.reactedInboundIds.size > 600) {
    const oldest = ctx.reactedInboundIds.values().next().value;
    if (oldest) ctx.reactedInboundIds.delete(oldest);
  }

  const emoji = pickNextAutoReactEmoji(ctx, settings, !msg.key.fromMe && isOwnerPhone(senderPhone));
  void activeSock
    .sendMessage(jid, {
      react: {
        text: emoji,
        key: msg.key,
      },
    })
    .then((r) => trackSentId(ctx, r?.key?.id))
    .catch(() => {});
}

function maybeAutoReactToBotMessage(
  ctx: WaSessionContext,
  activeSock: WASocket,
  jid: string,
  sentKey: WAMessage["key"] | undefined,
  settings: Record<string, string>
): void {
  if (settings.autoreact_enabled !== "true" || !sentKey?.id) return;
  const isGroup = jid.endsWith("@g.us");
  if (!shouldAutoReactForScope(settings.autoreact_mode || "all", "outgoing", isGroup)) {
    return;
  }
  const emoji = pickNextAutoReactEmoji(ctx, settings, false);
  void activeSock
    .sendMessage(jid, {
      react: {
        text: emoji,
        key: sentKey,
      },
    })
    .then((r) => trackSentId(ctx, r?.key?.id))
    .catch(() => {});
}

const translatedIncomingIds = new Set<string>();
let translateRnCooldownUntil = 0;

async function maybeAutoTranslateIncomingEnglishToSelfDm(params: {
  ctx: WaSessionContext;
  activeSock: WASocket;
  msg: WAMessage;
  msgId: string;
  text: string;
  senderPhone: string;
  senderName: string;
  isGroup: boolean;
  jid: string;
  settings: Record<string, string>;
}): Promise<void> {
  try {
    if (Date.now() < translateRnCooldownUntil) return;
    const { ctx, activeSock, msg, msgId, text, senderPhone, senderName, isGroup, settings } = params;
    if (msg.key.fromMe || !text) return;
    const prefix = settings.prefix || ".";
    if (text.startsWith(prefix)) return;

    const rawConnected =
      ctx.runtime.connectedPhone ||
      (activeSock.user?.id ? activeSock.user.id.split(":")[0].split("@")[0] : "");
    const sessionPhone = normalizeWaPairingPhone(rawConnected);
    const digitsOnly = rawConnected.replace(/\D/g, "");
    const isTranslateRnOn =
      (sessionPhone && settings[`translatern_session:${sessionPhone}`] === "true") ||
      (digitsOnly && settings[`translatern_session:${digitsOnly}`] === "true");
    if (!isTranslateRnOn) return;

    if (msgId && translatedIncomingIds.has(msgId)) return;

    // Fast heuristic pre-filter so tiny pings/URLs/non-Latin text don't waste API calls
    if (/[\u0600-\u06FF]/.test(text)) return;
    const stripped = text
      .replace(/https?:\/\/\S+/gi, " ")
      .replace(/@\d+/g, " ")
      .trim();
    if (stripped.length < 6 || stripped.length > 1800) return;
    if (/^(ok|okay|hi|hello|hey|yes|no|hmm|hm|lol|bro|yo|ty|thx|welcome|bye|gn|gm|kk|np|gg|sure|fine|nice)[.!?\s]*$/i.test(stripped)) {
      return;
    }
    const latinWords = stripped.match(/[A-Za-z]{2,}/g) || [];
    if (latinWords.length < 2) return;

    if (msgId) {
      translatedIncomingIds.add(msgId);
      if (translatedIncomingIds.size > 400) {
        const oldest = translatedIncomingIds.values().next().value;
        if (oldest) translatedIncomingIds.delete(oldest);
      }
    }

    const romanMeaning = await translateEnglishToRomanEnglish(stripped);
    if (!romanMeaning) return;

    const selfJid = getSelfJid(ctx, activeSock);
    if (!selfJid) return;

    const dmMessage = [
      `💬 *ᴇɴɢʟɪsʜ → ʀᴏᴍᴀɴ ᴇɴɢʟɪsʜ (.ᴛʀᴀɴsʟᴀᴛᴇʀɴ)*`,
      `• *From:* ${senderName} (+${senderPhone})`,
      `• *Chat:* ${isGroup ? "Group" : "Private DM"}`,
      ``,
      `📝 *Original English:*`,
      text.slice(0, 600),
      ``,
      `✨ *Roman English Meaning:*`,
      romanMeaning,
    ].join("\n");

    const sent = await activeSock.sendMessage(selfJid, { text: dmMessage });
    trackSentId(ctx, sent?.key?.id);
  } catch (err) {
    const errText = err instanceof Error ? err.message : String(err);
    if (/429|resource_exhausted|quota|rate limit/i.test(errText)) {
      translateRnCooldownUntil = Date.now() + 30_000;
      return;
    }
    await logError("wa_md_translatern", err);
  }
}

const CHANNEL_REACT_EMOJIS = [
  "❤️",
  "🔥",
  "⚡",
  "👑",
  "💎",
  "🚀",
  "🌟",
  "😍",
  "💥",
  "✨",
  "🤩",
  "💖",
  "👏",
  "🫶",
  "💯",
  "💚",
  "🔱",
];

async function getSessionChannelRole(
  sess: WaSessionContext,
  newsletterJid: string
): Promise<{ isAdmin: boolean; role: string }> {
  if (!sess.sock || sess.runtime.status !== "connected") {
    return { isAdmin: false, role: "DISCONNECTED" };
  }
  const cacheKey = `${sess.sessionId}:${newsletterJid}`;
  const cached = channelAdminRoleCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return { isAdmin: cached.isAdmin, role: cached.role };
  }
  try {
    const meta = await sess.sock.newsletterMetadata("jid", newsletterJid);
    const role = String(
      (meta as { viewer_metadata?: { role?: string } } | null)?.viewer_metadata?.role || "GUEST"
    ).toUpperCase();
    const isAdmin = role === "OWNER" || role === "ADMIN";
    channelAdminRoleCache.set(cacheKey, { isAdmin, role, fetchedAt: Date.now() });
    return { isAdmin, role };
  } catch {
    return { isAdmin: false, role: "UNKNOWN" };
  }
}

export async function verifyChannelAdminAccess(channelInput: string): Promise<{
  ok: boolean;
  channelJid?: string;
  channelName?: string;
  role?: string;
  adminSessionsCount?: number;
  error?: string;
}> {
  const raw = channelInput.trim();
  if (!raw) {
    return { ok: false, error: "Please provide your WhatsApp Channel invite link or @newsletter JID." };
  }
  const connected = Array.from(sessions.values()).filter(
    (s) => s.sock && s.runtime.status === "connected"
  );
  if (connected.length === 0) {
    return { ok: false, error: "No WhatsApp session is currently connected." };
  }

  let channelJid = "";
  let channelName = "";
  const isJid = raw.endsWith("@newsletter");
  const codeMatch = raw.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
  const inviteCode = codeMatch ? codeMatch[1] : raw;

  let adminSessionsCount = 0;
  let detectedRole = "GUEST";

  for (const sess of connected) {
    if (!sess.sock) continue;
    try {
      const meta = isJid
        ? await sess.sock.newsletterMetadata("jid", raw)
        : await sess.sock.newsletterMetadata("invite", inviteCode);
      if (meta?.id) {
        channelJid = meta.id;
        channelName = String(
          (meta as { name?: string; thread_metadata?: { name?: { text?: string } } }).name ||
            (meta as { thread_metadata?: { name?: { text?: string } } }).thread_metadata?.name?.text ||
            "WhatsApp Channel"
        );
        const role = String(
          (meta as { viewer_metadata?: { role?: string } }).viewer_metadata?.role || "GUEST"
        ).toUpperCase();
        const isAdmin = role === "OWNER" || role === "ADMIN";
        channelAdminRoleCache.set(`${sess.sessionId}:${channelJid}`, {
          isAdmin,
          role,
          fetchedAt: Date.now(),
        });
        if (isAdmin) {
          adminSessionsCount += 1;
          detectedRole = role;
        } else if (detectedRole === "GUEST") {
          detectedRole = role;
        }
      }
    } catch {
      // Check next session
    }
  }

  if (!channelJid) {
    return { ok: false, error: "Could not resolve that WhatsApp Channel link. Make sure the link is valid and public." };
  }

  if (adminSessionsCount === 0) {
    return {
      ok: false,
      channelJid,
      channelName,
      role: detectedRole,
      error: `Connected WhatsApp session is *${detectedRole}* in "${channelName}". Only channels where you are *OWNER* or *ADMIN* can use .chreact!`,
    };
  }

  return {
    ok: true,
    channelJid,
    channelName,
    role: detectedRole,
    adminSessionsCount,
  };
}

async function maybeAutoReactToChannelPost(
  newsletterJid: string,
  msg: WAMessage,
  settings: Record<string, string>
): Promise<void> {
  // Strictly react ONLY when .chreact is ON AND post belongs to the exact configured channel link
  if (settings.chreact_enabled !== "true") return;
  const configuredTargetJid = (settings.chreact_target_jid || "").trim();
  if (!configuredTargetJid || newsletterJid !== configuredTargetJid) return;

  const serverId =
    (msg.key as { server_id?: string } | undefined)?.server_id ||
    (msg as { newsletterServerId?: string }).newsletterServerId ||
    msg.key?.id ||
    "";
  if (!serverId) return;

  const dedupeKey = `${newsletterJid}:${serverId}`;
  if (reactedChannelPostIds.has(dedupeKey)) return;
  reactedChannelPostIds.add(dedupeKey);
  if (reactedChannelPostIds.size > 400) {
    const oldest = reactedChannelPostIds.values().next().value;
    if (oldest) reactedChannelPostIds.delete(oldest);
  }

  const connectedSessions = Array.from(sessions.values()).filter(
    (s) => s.sock && s.runtime.status === "connected"
  );
  let reactedOnce = false;
  for (let idx = 0; idx < connectedSessions.length; idx++) {
    const sess = connectedSessions[idx];
    if (!sess.sock) continue;
    // Verify connected account is OWNER or ADMIN of this exact channel
    const perm = await getSessionChannelRole(sess, newsletterJid);
    if (!perm.isAdmin) continue;

    const emoji =
      CHANNEL_REACT_EMOJIS[Math.floor(Math.random() * CHANNEL_REACT_EMOJIS.length)] || "🔥";
    if (reactedOnce) {
      await new Promise((r) => setTimeout(r, 350 + Math.floor(Math.random() * 450)));
    }
    try {
      await sess.sock.newsletterReactMessage(newsletterJid, String(serverId), emoji);
      reactedOnce = true;
    } catch (err) {
      await logError("wa_md_chreact", err);
    }
  }
}

export async function publishToConfiguredChannel(payload: {
  channelInput?: string;
  text: string;
  imageDataUrl?: string;
  audioDataUrl?: string;
  videoDataUrl?: string;
}): Promise<{ ok: boolean; channelJid?: string; error?: string }> {
  const settings = await getSettingsMap();
  const targetRaw = (payload.channelInput || settings.chreact_target_channel || "").trim();
  if (!targetRaw) {
    return { ok: false, error: "No channel invite link or @newsletter JID configured." };
  }
  const connected = Array.from(sessions.values()).find(
    (s) => s.sock && s.runtime.status === "connected"
  );
  if (!connected?.sock) {
    return { ok: false, error: "No connected WhatsApp session available." };
  }

  let channelJid = targetRaw;
  if (!channelJid.endsWith("@newsletter")) {
    const codeMatch = targetRaw.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
    const inviteCode = codeMatch ? codeMatch[1] : targetRaw;
    try {
      const meta = await connected.sock.newsletterMetadata("invite", inviteCode);
      if (!meta?.id) {
        return { ok: false, error: "Could not resolve channel JID from invite link." };
      }
      channelJid = meta.id;
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to look up channel metadata.",
      };
    }
  }

  try {
    if (payload.videoDataUrl) {
      const vBuf = await resolveVideoBuffer(payload.videoDataUrl);
      if (vBuf) {
        const sent = await connected.sock.sendMessage(channelJid, {
          video: vBuf.buffer,
          mimetype: vBuf.mime,
          caption: payload.text,
        });
        trackSentId(connected, sent?.key?.id);
        return { ok: true, channelJid };
      }
    }
    if (payload.audioDataUrl) {
      const aBuf = await resolveAudioBuffer(payload.audioDataUrl, false);
      if (aBuf) {
        const sent = await connected.sock.sendMessage(channelJid, {
          audio: aBuf.buffer,
          mimetype: aBuf.mime,
          ptt: false,
        });
        trackSentId(connected, sent?.key?.id);
        if (payload.text) {
          const sentCap = await connected.sock.sendMessage(channelJid, { text: payload.text });
          trackSentId(connected, sentCap?.key?.id);
        }
        return { ok: true, channelJid };
      }
    }
    if (payload.imageDataUrl) {
      const parsed = dataUrlToBuffer(payload.imageDataUrl);
      if (parsed) {
        const sent = await connected.sock.sendMessage(channelJid, {
          image: parsed.buffer,
          caption: payload.text,
        });
        trackSentId(connected, sent?.key?.id);
        return { ok: true, channelJid };
      }
    }
    const sent = await connected.sock.sendMessage(channelJid, { text: payload.text });
    trackSentId(connected, sent?.key?.id);
    return { ok: true, channelJid };
  } catch (err) {
    return {
      ok: false,
      channelJid,
      error: err instanceof Error ? err.message : "Channel post failed (admin permission required).",
    };
  }
}

async function getGroupAdminSnapshot(activeSock: WASocket, groupJid: string) {
  const cached = groupMetaCache.get(groupJid);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
    return cached;
  }
  const existingFlight = inFlightGroupMeta.get(groupJid);
  if (existingFlight) return existingFlight;

  const flightPromise = (async () => {
    try {
      const meta = await Promise.race([
        activeSock.groupMetadata(groupJid),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("group_metadata_timeout")), 2500)
        ),
      ]);
      if (fullGroupMetaCache.size >= 250 && !fullGroupMetaCache.has(groupJid)) {
        const oldest = fullGroupMetaCache.keys().next().value;
        if (oldest) fullGroupMetaCache.delete(oldest);
      }
      fullGroupMetaCache.set(groupJid, { meta, fetchedAt: Date.now() });
      const botPhone = (activeSock.user?.id || "").split(":")[0].split("@")[0];
      const botLid = ((activeSock.user as { lid?: string } | undefined)?.lid || "")
        .split(":")[0]
        .split("@")[0];
      const adminPhones = new Set<string>();
      let botIsAdmin = false;
      for (const p of meta.participants || []) {
        if (p.admin === "admin" || p.admin === "superadmin") {
          const cleanId = (p.id || "").split(":")[0].split("@")[0];
          const cleanPhone = (
            (p as { phoneNumber?: string }).phoneNumber || ""
          )
            .split(":")[0]
            .split("@")[0];
          if (cleanId) adminPhones.add(cleanId);
          if (cleanPhone) adminPhones.add(cleanPhone);
          if (
            (botPhone && (cleanId === botPhone || cleanPhone === botPhone)) ||
            (botLid && cleanId === botLid)
          ) {
            botIsAdmin = true;
          }
        }
      }
      const snap = {
        subject: meta.subject || groupJid,
        adminPhones,
        botIsAdmin,
        fetchedAt: Date.now(),
      };
      groupMetaCache.set(groupJid, snap);
      return snap;
    } catch {
      return (
        cached || {
          subject: groupJid,
          adminPhones: new Set<string>(),
          botIsAdmin: false,
          fetchedAt: Date.now(),
        }
      );
    }
  })();

  inFlightGroupMeta.set(groupJid, flightPromise);
  try {
    return await flightPromise;
  } finally {
    if (inFlightGroupMeta.get(groupJid) === flightPromise) {
      inFlightGroupMeta.delete(groupJid);
    }
  }
}

async function extractAttachmentFromWaMessage(
  msg: WAMessage,
  activeSock?: WASocket
): Promise<
  | {
      commandAttachment?: CommandAttachment;
      retentionType: string;
      retentionMime: string;
      retentionBuffer?: Buffer;
    }
  | undefined
> {
  if (!msg.message || isViewOnceMessage(msg)) return undefined;
  const m = normalizeMessageContent(msg.message);
  if (!m) return undefined;

  let retentionType = "";
  let mimeType = "application/octet-stream";
  let commandType: CommandAttachment["type"] | null = null;
  let filename = "wa-media";
  let downloadTarget: WAMessage = msg;

  const inspectContent = (c: NonNullable<ReturnType<typeof normalizeMessageContent>>): boolean => {
    if (c.imageMessage) {
      retentionType = "image";
      commandType = "image";
      mimeType = c.imageMessage.mimetype || "image/jpeg";
      return true;
    }
    if (c.videoMessage) {
      retentionType = "video";
      commandType = "file";
      mimeType = c.videoMessage.mimetype || "video/mp4";
      return true;
    }
    if (c.audioMessage) {
      retentionType = "audio";
      commandType = "audio";
      mimeType = c.audioMessage.mimetype || "audio/ogg";
      return true;
    }
    if (c.stickerMessage) {
      retentionType = "sticker";
      commandType = "image";
      mimeType = c.stickerMessage.mimetype || "image/webp";
      return true;
    }
    if (c.documentMessage) {
      retentionType = c.documentMessage.mimetype === "application/pdf" ? "pdf" : "document";
      commandType = c.documentMessage.mimetype === "application/pdf" ? "pdf" : "file";
      mimeType = c.documentMessage.mimetype || "application/octet-stream";
      filename = c.documentMessage.fileName || "wa-document";
      return true;
    }
    return false;
  };

  if (!inspectContent(m)) {
    const qCtx =
      m.extendedTextMessage?.contextInfo ||
      m.imageMessage?.contextInfo ||
      m.videoMessage?.contextInfo;
    if (qCtx?.quotedMessage) {
      const qNorm = normalizeMessageContent(qCtx.quotedMessage);
      if (qNorm && inspectContent(qNorm)) {
        downloadTarget = {
          key: {
            remoteJid: qCtx.remoteJid || msg.key.remoteJid,
            id: qCtx.stanzaId || msg.key.id,
            participant: qCtx.participant,
          },
          message: qCtx.quotedMessage,
        } as WAMessage;
      }
    }
  }

  if (!retentionType) return undefined;

  try {
    const buffer = (await downloadMediaMessage(
      downloadTarget,
      "buffer",
      {},
      activeSock
        ? { logger: pino({ level: "silent" }), reuploadRequest: activeSock.updateMediaMessage }
        : undefined
    )) as Buffer;
    return {
      commandAttachment: commandType
        ? {
            type: commandType,
            mimeType,
            base64: buffer.toString("base64"),
            filename,
          }
        : undefined,
      retentionType,
      retentionMime: mimeType,
      retentionBuffer: buffer,
    };
  } catch (err) {
    await logError("wa_md_media_download", err);
    return {
      retentionType,
      retentionMime: mimeType,
    };
  }
}

function dataUrlToBuffer(dataUrl: string): { buffer: Buffer; mimeType: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], "base64"),
  };
}

async function resolveImageBuffer(
  imageUrl: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (imageUrl.startsWith("data:")) {
    return dataUrlToBuffer(imageUrl);
  }
  if (imageUrl.startsWith("https://") || imageUrl.startsWith("http://")) {
    try {
      const res = await fetchWithTimeout(imageUrl, {
        timeoutMs: 5500,
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
          Accept: "image/jpeg,image/png,image/*,*/*;q=0.8",
        },
      });
      if (!res.ok) return null;
      const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      const arr = await res.arrayBuffer();
      if (arr.byteLength === 0 || arr.byteLength > 8 * 1024 * 1024) return null;
      let buf: Buffer = Buffer.from(arr);

      const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
      const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      const isWebp = buf.slice(0, 4).toString("ascii") === "RIFF" && buf.slice(8, 12).toString("ascii") === "WEBP";
      const isGif = buf.slice(0, 3).toString("ascii") === "GIF";

      if (!ct.startsWith("image/") && !isJpeg && !isPng && !isWebp && !isGif) {
        return null;
      }

      if (isWebp || ct === "image/webp") {
        buf = await sharp(buf).jpeg({ quality: 90 }).toBuffer();
        return { buffer: buf, mimeType: "image/jpeg" };
      }

      const resolvedMime = ct.startsWith("image/")
        ? ct
        : isPng
        ? "image/png"
        : isGif
        ? "image/gif"
        : "image/jpeg";
      return { buffer: buf, mimeType: resolvedMime };
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeWhatsAppAudioMime(rawMime: string | null, sourceUrl: string, isVoiceNote: boolean): string {
  const ct = (rawMime || "").split(";")[0].trim().toLowerCase();
  const lowerUrl = sourceUrl.toLowerCase();
  if (ct.includes("wav") || lowerUrl.endsWith(".wav")) {
    return isVoiceNote ? "audio/mp4" : "audio/wav";
  }
  if (ct.includes("ogg") || ct.includes("opus") || lowerUrl.includes(".ogg") || lowerUrl.includes(".opus")) {
    return "audio/ogg; codecs=opus";
  }
  if (
    ct.includes("mp4") ||
    ct.includes("m4a") ||
    ct.includes("aac") ||
    lowerUrl.includes(".mp4") ||
    lowerUrl.includes(".m4a") ||
    lowerUrl.includes(".aac")
  ) {
    return "audio/mp4";
  }
  return "audio/mpeg";
}

async function resolveAudioBuffer(
  audioDataUrl: string,
  isVoiceNote: boolean
): Promise<{ buffer: Buffer; mime: string } | null> {
  if (audioDataUrl.startsWith("data:")) {
    const parsed = dataUrlToBuffer(audioDataUrl);
    if (!parsed) return null;
    return {
      buffer: parsed.buffer,
      mime: normalizeWhatsAppAudioMime(parsed.mimeType, "", isVoiceNote),
    };
  }
  if (audioDataUrl.startsWith("https://") || audioDataUrl.startsWith("http://")) {
    try {
      const res = await fetchWithTimeout(audioDataUrl, {
        timeoutMs: 25000,
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; ALADDIN-MD79/2.0)",
          Accept: "audio/*,*/*;q=0.9",
        },
      });
      if (res.ok) {
        const arr = await res.arrayBuffer();
        if (arr.byteLength > 0 && arr.byteLength <= 24 * 1024 * 1024) {
          const ct = res.headers.get("content-type");
          return {
            buffer: Buffer.from(arr),
            mime: normalizeWhatsAppAudioMime(ct, res.url || audioDataUrl, isVoiceNote),
          };
        }
      }
    } catch (err) {
      await logError("wa_md_audio_fetch", err);
      return null;
    }
  }
  return null;
}

async function resolveVideoBuffer(
  videoUrl: string
): Promise<{ buffer: Buffer; mime: string } | null> {
  if (videoUrl.startsWith("data:")) {
    const parsed = dataUrlToBuffer(videoUrl);
    if (!parsed) return null;
    return { buffer: parsed.buffer, mime: parsed.mimeType || "video/mp4" };
  }
  if (videoUrl.startsWith("https://") || videoUrl.startsWith("http://")) {
    try {
      const res = await fetchWithTimeout(videoUrl, {
        timeoutMs: 45000,
        redirect: "follow",
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
          Accept: "video/mp4,video/*,*/*;q=0.8",
        },
      });
      if (!res.ok) return null;
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("text/html")) return null;
      const cl = Number(res.headers.get("content-length") || 0);
      if (cl > 45 * 1024 * 1024) return null;
      const arr = await res.arrayBuffer();
      if (arr.byteLength > 0 && arr.byteLength <= 45 * 1024 * 1024) {
        const mime = ct.startsWith("video/") ? ct.split(";")[0].trim() : "video/mp4";
        return { buffer: Buffer.from(arr), mime };
      }
    } catch (err) {
      await logError("wa_md_video_fetch", err);
      return null;
    }
  }
  return null;
}

async function dispatchRevokeNotification(
  ctx: WaSessionContext,
  activeSock: WASocket,
  params: {
    waMessageId: string;
    chatJid: string;
    altChatJid?: string;
    isGroup: boolean;
  }
): Promise<void> {
  const [recovered, settings] = await Promise.all([
    handleMessageRevokeEvent(params),
    getSettingsMap(),
  ]);
  if (!recovered) return;
  const delPath = (settings.delpath || "inbox").toLowerCase();
  const targetJid =
    delPath === "same"
      ? params.chatJid
      : getSelfJid(ctx, activeSock) || recovered.targetChatJid || params.chatJid;

  try {
    if (recovered.mediaBuffer && recovered.msgType === "image") {
      const sent = await activeSock.sendMessage(targetJid, {
        image: recovered.mediaBuffer,
        caption: recovered.alertText,
      });
      trackSentId(ctx, sent?.key?.id);
    } else if (recovered.mediaBuffer && recovered.msgType === "video") {
      const sent = await activeSock.sendMessage(targetJid, {
        video: recovered.mediaBuffer,
        caption: recovered.alertText,
      });
      trackSentId(ctx, sent?.key?.id);
    } else if (recovered.mediaBuffer && recovered.msgType === "sticker") {
      const sentTxt = await activeSock.sendMessage(targetJid, { text: recovered.alertText });
      trackSentId(ctx, sentTxt?.key?.id);
      const sentSticker = await activeSock.sendMessage(targetJid, {
        sticker: recovered.mediaBuffer,
      });
      trackSentId(ctx, sentSticker?.key?.id);
    } else if (recovered.mediaBuffer && recovered.msgType === "audio") {
      const sentTxt = await activeSock.sendMessage(targetJid, { text: recovered.alertText });
      trackSentId(ctx, sentTxt?.key?.id);
      const sentAud = await activeSock.sendMessage(targetJid, {
        audio: recovered.mediaBuffer,
        mimetype: recovered.mediaExt === ".mp3" ? "audio/mpeg" : "audio/ogg",
      });
      trackSentId(ctx, sentAud?.key?.id);
    } else if (
      recovered.mediaBuffer &&
      (recovered.msgType === "pdf" || recovered.msgType === "document")
    ) {
      const sent = await activeSock.sendMessage(targetJid, {
        document: recovered.mediaBuffer,
        mimetype: recovered.mediaExt === ".pdf" ? "application/pdf" : "application/octet-stream",
        fileName: `recovered-${params.waMessageId.slice(0, 8)}${recovered.mediaExt || ".bin"}`,
        caption: recovered.alertText,
      });
      trackSentId(ctx, sent?.key?.id);
    } else {
      const sent = await activeSock.sendMessage(targetJid, { text: recovered.alertText });
      trackSentId(ctx, sent?.key?.id);
    }
  } catch (err) {
    await logError("wa_md_antidelete_dispatch", err);
    try {
      const sent = await activeSock.sendMessage(targetJid, { text: recovered.alertText });
      trackSentId(ctx, sent?.key?.id);
    } catch {
      // Ignore fallback send failure
    }
  }
}

function rememberStickerAudio(token: string, entry: StickerAudioEntry): void {
  stickerAudioCache.set(token, entry);
  if (stickerAudioCache.size > 80) {
    const oldest = stickerAudioCache.keys().next().value;
    if (oldest) stickerAudioCache.delete(oldest);
  }
}

async function sendInteractiveUrlButtons(
  ctx: WaSessionContext,
  activeSock: WASocket,
  jid: string,
  quotedMsg: WAMessage,
  buttons: Array<{ label: string; url: string }>,
  settings: Record<string, string>,
  options?: {
    body?: string;
    footer?: string;
    headerImage?: Buffer | null;
    fallbackThumb?: Buffer | null;
  }
): Promise<boolean> {
  if (!buttons.length) return false;
  const primary = buttons[0];
  const isChannelOnly = buttons.length === 1 && primary.url.includes("whatsapp.com/channel");
  const cardBody =
    options?.body ||
    (isChannelOnly
      ? "🔔 *ᴛᴇᴀᴍ 𝟽ᴛ𝟿 ᴏғғɪᴄɪᴀʟ ᴄʜᴀɴɴᴇʟ*\nᴛᴀᴘ ᴛʜᴇ ʙᴜᴛᴛᴏɴ ʙᴇʟᴏᴡ ᴛᴏ ᴏᴘᴇɴ."
      : `⚡ *${primary.label}*\nᴛᴀᴘ ᴛʜᴇ ʙᴜᴛᴛᴏɴ ʙᴇʟᴏᴡ ᴛᴏ ᴏᴘᴇɴ.`);
  const cardFooter = options?.footer || "◈ ᴛᴇᴀᴍ 𝟽ᴛ𝟿  👑 ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ · ᴀʟᴀᴅᴅɪɴ ᴍᴅ𝟽𝟿";

  try {
    const sent = await activeSock.sendMessage(
      jid,
      {
        interactive: {
          ...(options?.headerImage ? { header: { image: options.headerImage } } : {}),
          body: cardBody,
          footer: cardFooter,
          nativeFlow: {
            buttons: buttons.slice(0, 3).map((b) => ({
              type: "cta_url" as const,
              text: b.label,
              url: b.url,
              merchantUrl: b.url,
            })),
          },
        },
      },
      { quoted: quotedMsg }
    );
    trackSentId(ctx, sent?.key?.id);
    maybeAutoReactToBotMessage(ctx, activeSock, jid, sent?.key, settings);
    return true;
  } catch {
    try {
      const thumb = options?.headerImage || options?.fallbackThumb || getCachedMenuImageBuffer() || undefined;
      const sent = await activeSock.sendMessage(
        jid,
        {
          text: `${cardBody}\n${buttons.map((b) => `• *${b.label}:* ${b.url}`).join("\n")}`,
          contextInfo: {
            externalAdReply: {
              title: primary.label,
              body: "Team 7T9 • ALADDIN MD79",
              mediaType: 1,
              thumbnail: thumb,
              renderLargerThumbnail: Boolean(options?.headerImage),
              sourceUrl: primary.url,
              mediaUrl: primary.url,
            },
          },
        },
        { quoted: quotedMsg }
      );
      trackSentId(ctx, sent?.key?.id);
      maybeAutoReactToBotMessage(ctx, activeSock, jid, sent?.key, settings);
      return false;
    } catch {
      return false;
    }
  }
}

async function dispatchRichReply(
  ctx: WaSessionContext,
  activeSock: WASocket,
  jid: string,
  quotedMsg: WAMessage,
  output: BotDispatchOutput,
  settings: Record<string, string>
): Promise<void> {
  if (!output.handled) return;

  const rawSessPhone =
    ctx.runtime.connectedPhone ||
    (activeSock.user?.id ? activeSock.user.id.split(":")[0].split("@")[0] : "");
  const sessionPhone = rawSessPhone ? normalizeWaPairingPhone(rawSessPhone) : "";
  const protectionOn = Boolean(
    sessionPhone && settings[`protectionwp_session:${sessionPhone}`] === "true"
  );
  if (protectionOn) {
    void activeSock.sendPresenceUpdate("composing", jid).catch(() => {});
    await new Promise((r) => setTimeout(r, 320));
  } else if (settings.recording === "true" && output.audioDataUrl) {
    void activeSock.sendPresenceUpdate("recording", jid).catch(() => {});
  } else if (settings.autotyping === "true" && output.reply) {
    void activeSock.sendPresenceUpdate("composing", jid).catch(() => {});
  }

  // 0. Profile Picture Updater (.setdp)
  if (output.setProfilePictureBase64) {
    const selfJid = getSelfJid(ctx, activeSock);
    if (!selfJid) {
      const sent = await activeSock.sendMessage(
        jid,
        { text: "⚠️ WhatsApp session JID unavailable right now. Reconnect and try again." },
        { quoted: quotedMsg }
      );
      trackSentId(ctx, sent?.key?.id);
      return;
    }
    try {
      const dpBuffer = Buffer.from(output.setProfilePictureBase64, "base64");
      await activeSock.updateProfilePicture(selfJid, dpBuffer);
      const sent = await activeSock.sendMessage(
        jid,
        { text: output.reply || "✅ WhatsApp Profile Picture (DP) updated successfully!" },
        { quoted: quotedMsg }
      );
      trackSentId(ctx, sent?.key?.id);
      maybeAutoReactToBotMessage(ctx, activeSock, jid, sent?.key, settings);
    } catch (dpErr) {
      await logError("wa_md_setdp", dpErr);
      const sent = await activeSock.sendMessage(
        jid,
        {
          text: `⚠️ Could not update WhatsApp DP: ${
            dpErr instanceof Error ? dpErr.message : "Unknown error"
          }`,
        },
        { quoted: quotedMsg }
      );
      trackSentId(ctx, sent?.key?.id);
    }
    return;
  }

  // 1. Native 512x512 WebP Sticker (.sticker / .stickerv / .stickeraudio2)
  if (output.stickerWebpBase64) {
    const stickerBuf = Buffer.from(output.stickerWebpBase64, "base64");
    const sent = await activeSock.sendMessage(
      jid,
      { sticker: stickerBuf },
      { quoted: quotedMsg }
    );
    trackSentId(ctx, sent?.key?.id);
    maybeAutoReactToBotMessage(ctx, activeSock, jid, sent?.key, settings);

    if (output.audioDataUrl) {
      const audioResolved = await resolveAudioBuffer(output.audioDataUrl, false);
      let audioMsgKey: WAMessage["key"] | undefined;
      if (audioResolved) {
        try {
          const audioSent = await activeSock.sendMessage(
            jid,
            {
              audio: audioResolved.buffer,
              mimetype: audioResolved.mime,
              ptt: Boolean(output.singleStickerAudioMode),
            },
            { quoted: sent || quotedMsg }
          );
          audioMsgKey = audioSent?.key;
          trackSentId(ctx, audioSent?.key?.id);
        } catch (audErr) {
          await logError("wa_md_stickerv_audio", audErr);
        }
      }

      // For .stickeraudio2 (singleStickerAudioMode), skip extra standalone text messages completely
      if (!output.singleStickerAudioMode) {
        if (output.stickerHasAudioToggle && audioResolved) {
          const stkToken = crypto.randomBytes(5).toString("hex");
          rememberStickerAudio(stkToken, {
            jid,
            audioBuf: audioResolved.buffer,
            audioMime: audioResolved.mime,
            audioMsgKey,
            muted: false,
          });
          try {
            const btnSent = await activeSock.sendMessage(
              jid,
              {
                interactive: {
                  body: output.reply || "🎞️ *Video Sticker Audio Controls*",
                  footer: "Tap below to Mute 🔇 or Unmute 🔊 sticker audio",
                  nativeFlow: {
                    buttons: [
                      { type: "quick_reply", id: `stk_mute:${stkToken}`, text: "🔇 Mute" },
                      { type: "quick_reply", id: `stk_unmute:${stkToken}`, text: "🔊 Unmute" },
                    ],
                  },
                },
              },
              { quoted: sent || quotedMsg }
            );
            trackSentId(ctx, btnSent?.key?.id);
          } catch {
            if (output.reply) {
              const noteSent = await activeSock.sendMessage(
                jid,
                { text: output.reply },
                { quoted: quotedMsg }
              );
              trackSentId(ctx, noteSent?.key?.id);
            }
          }
        } else if (output.reply) {
          const noteSent = await activeSock.sendMessage(
            jid,
            { text: output.reply },
            { quoted: quotedMsg }
          );
          trackSentId(ctx, noteSent?.key?.id);
        }
      }
    }
    return;
  }

  // 2. Combined Image + Caption + Audio + CTA URL Buttons (.menu, .song, .song2, .play, .ytmp3, .gamehub, .owner, .imagine, etc.)
  if (output.imageDataUrl) {
    const asVoiceNote = Boolean(output.isVoiceNote);
    // Start audio prefetch immediately in background so image+caption is NEVER delayed by MP3 download!
    const audioPrefetchPromise = output.audioDataUrl
      ? (() => {
          const cachedAudio =
            !asVoiceNote && output.audioDataUrl.startsWith("data:")
              ? getCachedMenuAudioBuffer()
              : null;
          return cachedAudio
            ? Promise.resolve(cachedAudio)
            : resolveAudioBuffer(output.audioDataUrl, asVoiceNote);
        })()
      : Promise.resolve(null);

    let parsed = await resolveImageBuffer(output.imageDataUrl);
    if (!parsed) {
      const fallbackBanner = await getMenuBannerDataUrl(settings).catch(() => undefined);
      if (fallbackBanner) {
        parsed = await resolveImageBuffer(fallbackBanner);
      }
    }

    if (parsed) {
      const caption = output.reply || undefined;
      const ctaList =
        output.ctaButtons && output.ctaButtons.length > 0
          ? output.ctaButtons
          : output.ctaButton
          ? [output.ctaButton]
          : [];

      // If multiple CTA buttons (e.g. .gamehub), send rich interactive card with header image + buttons together
      if (output.ctaButtons && output.ctaButtons.length > 0 && !output.audioDataUrl) {
        const sentInteractive = await sendInteractiveUrlButtons(
          ctx,
          activeSock,
          jid,
          quotedMsg,
          ctaList,
          settings,
          {
            body: caption || "ALADDIN MD𝟽𝟿",
            footer: "ᴘʀᴏᴠɪᴅᴇ ʙʏ ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ",
            headerImage: parsed.buffer,
          }
        );
        if (!sentInteractive) {
          const sentImg = await activeSock.sendMessage(
            jid,
            { image: parsed.buffer, caption },
            { quoted: quotedMsg }
          );
          trackSentId(ctx, sentImg?.key?.id);
        }
        return;
      }

      const sent = await activeSock.sendMessage(
        jid,
        { image: parsed.buffer, caption },
        { quoted: quotedMsg }
      );
      trackSentId(ctx, sent?.key?.id);
      maybeAutoReactToBotMessage(ctx, activeSock, jid, sent?.key, settings);

      if (ctaList.length > 0) {
        await sendInteractiveUrlButtons(ctx, activeSock, jid, quotedMsg, ctaList, settings, {
          fallbackThumb: parsed.buffer,
        });
      }

      // Send .menu theme Phonk song, .md7t9 Voice Note, or .song/.song2/.play track cleanly
      if (output.audioDataUrl) {
        const isMenuTheme =
          output.commandUsed === "menu" ||
          output.commandUsed === "help" ||
          output.commandUsed === "start";
        const baseName = isMenuTheme ? "ALADDIN-MD79-THEME" : "ALADDIN-MD79-SONG";
        try {
          let resolved = await audioPrefetchPromise;
          if (asVoiceNote && resolved && !resolved.mime.includes("ogg")) {
            try {
              const oggBuf = await convertAudioToOggOpus(resolved.buffer);
              resolved = { buffer: oggBuf, mime: "audio/ogg; codecs=opus" };
            } catch {
              // Keep resolved buffer if conversion fails
            }
          }
          if (resolved) {
            const audioMime =
              resolved.mime === "audio/wav"
                ? "audio/wav"
                : resolved.mime === "audio/mp4"
                ? "audio/mp4"
                : "audio/mpeg";
            const audioExt =
              audioMime === "audio/wav" ? "wav" : audioMime === "audio/mp4" ? "m4a" : "mp3";
            const payload = asVoiceNote
              ? {
                  audio: resolved.buffer,
                  mimetype: "audio/ogg; codecs=opus",
                  ptt: true,
                }
              : {
                  audio: resolved.buffer,
                  mimetype: audioMime,
                  fileName: `${baseName}.${audioExt}`,
                  ptt: false,
                };
            let audioSent: WAMessage | undefined;
            try {
              audioSent = await activeSock.sendMessage(jid, payload, { quoted: quotedMsg });
            } catch {
              audioSent = await activeSock.sendMessage(jid, payload);
            }
            trackSentId(ctx, audioSent?.key?.id);
            maybeAutoReactToBotMessage(ctx, activeSock, jid, audioSent?.key, settings);
          } else if (output.audioDataUrl.startsWith("http")) {
            const fallbackMime = normalizeWhatsAppAudioMime(null, output.audioDataUrl, asVoiceNote);
            const audioSent = await activeSock.sendMessage(
              jid,
              {
                audio: { url: output.audioDataUrl },
                mimetype: fallbackMime,
                fileName: `${baseName}.mp3`,
                ptt: asVoiceNote,
              },
              { quoted: quotedMsg }
            );
            trackSentId(ctx, audioSent?.key?.id);
            maybeAutoReactToBotMessage(ctx, activeSock, jid, audioSent?.key, settings);
          }
        } catch (audioErr) {
          await logError("wa_md_menu_audio", audioErr);
        }
      }
      if (output.fileDataUrl && output.fileDataUrl !== output.imageDataUrl) {
        if (output.fileDataUrl.startsWith("https://") || output.fileDataUrl.startsWith("http://")) {
          const isApk =
            (output.fileName || "").toLowerCase().endsWith(".apk") ||
            output.fileDataUrl.toLowerCase().includes(".apk");
          try {
            const docSent = await activeSock.sendMessage(
              jid,
              {
                document: { url: output.fileDataUrl },
                mimetype: isApk ? "application/vnd.android.package-archive" : "application/octet-stream",
                fileName: output.fileName || (isApk ? "app.apk" : "aladdin-file"),
              },
              { quoted: quotedMsg }
            );
            trackSentId(ctx, docSent?.key?.id);
            maybeAutoReactToBotMessage(ctx, activeSock, jid, docSent?.key, settings);
          } catch (docErr) {
            await logError("wa_md_image_doc_send", docErr);
          }
        }
      }
      return;
    }
  }

  // 3. Audio & Voice Note output (.bass, .deep, .baby, ..., .toptt, .tts -> ptt: true; .song, .tomp3 -> ptt: false)
  if (output.audioDataUrl) {
    const isVoiceNote = Boolean(output.isVoiceNote) || output.commandUsed === "tts";
    const audioResolvedRaw = await resolveAudioBuffer(output.audioDataUrl, isVoiceNote);
    let audioResolved = audioResolvedRaw;
    if (isVoiceNote && audioResolved && !audioResolved.mime.includes("ogg")) {
      try {
        const oggBuf = await convertAudioToOggOpus(audioResolved.buffer);
        audioResolved = { buffer: oggBuf, mime: "audio/ogg; codecs=opus" };
      } catch {
        // Keep original resolved buffer if conversion fails
      }
    }

    const textSent = output.reply && !isVoiceNote
      ? await activeSock
          .sendMessage(jid, { text: output.reply }, { quoted: quotedMsg })
          .then((s) => {
            trackSentId(ctx, s?.key?.id);
            return s;
          })
      : undefined;

    if (textSent?.key) {
      maybeAutoReactToBotMessage(ctx, activeSock, jid, textSent.key, settings);
    }

    let audioSentOk = false;
    if (audioResolved) {
      try {
        const audioSent = await activeSock.sendMessage(
          jid,
          {
            audio: audioResolved.buffer,
            mimetype: isVoiceNote ? "audio/ogg; codecs=opus" : audioResolved.mime,
            ptt: isVoiceNote,
          },
          { quoted: quotedMsg }
        );
        trackSentId(ctx, audioSent?.key?.id);
        maybeAutoReactToBotMessage(ctx, activeSock, jid, audioSent?.key, settings);
        audioSentOk = true;
      } catch (err) {
        await logError("wa_md_audio_buffer_send", err);
      }
    }

    if (!audioSentOk && output.audioDataUrl.startsWith("http")) {
      try {
        const fallbackMime = normalizeWhatsAppAudioMime(null, output.audioDataUrl, isVoiceNote);
        const audioSent = await activeSock.sendMessage(
          jid,
          {
            audio: { url: output.audioDataUrl },
            mimetype: fallbackMime,
            ptt: isVoiceNote,
          },
          { quoted: quotedMsg }
        );
        trackSentId(ctx, audioSent?.key?.id);
        maybeAutoReactToBotMessage(ctx, activeSock, jid, audioSent?.key, settings);
      } catch (err) {
        await logError("wa_md_audio_url_send", err);
      }
    }
    return;
  }

  // 3B. Video output (.down)
  if (output.videoDataUrl) {
    const videoResolved = await resolveVideoBuffer(output.videoDataUrl);
    if (videoResolved) {
      try {
        let sentVid: WAMessage | undefined;
        try {
          sentVid = await activeSock.sendMessage(
            jid,
            {
              video: videoResolved.buffer,
              mimetype: videoResolved.mime,
              caption: output.reply || undefined,
            },
            { quoted: quotedMsg }
          );
        } catch {
          sentVid = await activeSock.sendMessage(jid, {
            video: videoResolved.buffer,
            mimetype: videoResolved.mime,
            caption: output.reply || undefined,
          });
        }
        trackSentId(ctx, sentVid?.key?.id);
        maybeAutoReactToBotMessage(ctx, activeSock, jid, sentVid?.key, settings);
        return;
      } catch (err) {
        await logError("wa_md_video_buffer_send", err);
      }
    }
    if (output.videoDataUrl.startsWith("http")) {
      try {
        const sentVid = await activeSock.sendMessage(
          jid,
          {
            video: { url: output.videoDataUrl },
            mimetype: "video/mp4",
            caption: output.reply || undefined,
          },
          { quoted: quotedMsg }
        );
        trackSentId(ctx, sentVid?.key?.id);
        maybeAutoReactToBotMessage(ctx, activeSock, jid, sentVid?.key, settings);
        return;
      } catch (err) {
        await logError("wa_md_video_url_send", err);
      }
    }
    if (output.reply) {
      const sent = await activeSock.sendMessage(
        jid,
        { text: `${output.reply}\n\n🔗 *Direct Video Link:* ${output.videoDataUrl}` },
        { quoted: quotedMsg }
      );
      trackSentId(ctx, sent?.key?.id);
    }
    return;
  }

  // 4. Document / APK / PDF / Binary File output (.img2pdf, .pdfsplit, .apk, etc.)
  if (output.fileDataUrl) {
    if (output.fileDataUrl.startsWith("data:")) {
      const parsed = dataUrlToBuffer(output.fileDataUrl);
      if (parsed) {
        const isApk = (output.fileName || "").toLowerCase().endsWith(".apk");
        const docMime = isApk
          ? "application/vnd.android.package-archive"
          : parsed.mimeType || "application/octet-stream";
        const sent = await activeSock.sendMessage(
          jid,
          {
            document: parsed.buffer,
            mimetype: docMime,
            fileName: output.fileName || "aladdin-file",
            caption: output.reply || undefined,
          },
          { quoted: quotedMsg }
        );
        trackSentId(ctx, sent?.key?.id);
        maybeAutoReactToBotMessage(ctx, activeSock, jid, sent?.key, settings);
        return;
      }
    } else if (
      output.fileDataUrl.startsWith("https://") ||
      output.fileDataUrl.startsWith("http://")
    ) {
      const isApk =
        (output.fileName || "").toLowerCase().endsWith(".apk") ||
        output.fileDataUrl.toLowerCase().includes(".apk");
      const docMime = isApk
        ? "application/vnd.android.package-archive"
        : "application/octet-stream";
      try {
        const sent = await activeSock.sendMessage(
          jid,
          {
            document: { url: output.fileDataUrl },
            mimetype: docMime,
            fileName: output.fileName || (isApk ? "app.apk" : "aladdin-file"),
            caption: output.reply || undefined,
          },
          { quoted: quotedMsg }
        );
        trackSentId(ctx, sent?.key?.id);
        maybeAutoReactToBotMessage(ctx, activeSock, jid, sent?.key, settings);
        return;
      } catch (docErr) {
        await logError("wa_md_doc_url_send", docErr);
      }
    }
  }

  // 5. Standard single-message fast text reply
  if (output.reply) {
    const sent = await activeSock.sendMessage(
      jid,
      { text: output.reply },
      { quoted: quotedMsg }
    );
    trackSentId(ctx, sent?.key?.id);
    if (output.isAiChatReply) {
      trackAiBotMessageId(ctx, sent?.key?.id);
    }
    maybeAutoReactToBotMessage(ctx, activeSock, jid, sent?.key, settings);

    const ctaList =
      output.ctaButtons && output.ctaButtons.length > 0
        ? output.ctaButtons
        : output.ctaButton
        ? [output.ctaButton]
        : [];
    if (ctaList.length > 0) {
      await sendInteractiveUrlButtons(ctx, activeSock, jid, quotedMsg, ctaList, settings);
    }
  }
}

async function handleInboundMessage(
  ctx: WaSessionContext,
  activeSock: WASocket,
  msg: WAMessage,
  upsertType: string,
  settings: Record<string, string>
): Promise<void> {
  const msgStartedAt = performance.now();
  try {
    if (!msg.message) return;
    const msgId = msg.key.id || "";
    if (msgId && ctx.sentMessageIds.has(msgId)) return;

    const jid = msg.key.remoteJid || "";
    if (!jid) return;
    if (jid === "status@broadcast") {
      rememberStatusMessage(msg);
      const normStatus = normalizeMessageContent(msg.message);
      const isPureProtocol = Boolean(
        normStatus?.protocolMessage &&
          !normStatus?.imageMessage &&
          !normStatus?.videoMessage &&
          !normStatus?.extendedTextMessage &&
          !normStatus?.conversation &&
          !normStatus?.audioMessage
      );
      const tsSec = Number(msg.messageTimestamp || 0);
      const isRecentAppend =
        upsertType === "append" &&
        (!tsSec || Date.now() - tsSec * 1000 < 20 * 60 * 1000);
      if (!msg.key.fromMe && !isPureProtocol && (upsertType === "notify" || isRecentAppend)) {
        void maybeAutoReactToIncomingStatus(ctx, activeSock, msg, settings);
      }
      return;
    }
    if (jid.endsWith("@newsletter")) {
      if (upsertType === "notify") {
        void maybeAutoReactToChannelPost(jid, msg, settings);
      }
      return;
    }
    const altJid = (msg.key as { remoteJidAlt?: string }).remoteJidAlt;

    const isGroup = jid.endsWith("@g.us");
    const senderJid = isGroup ? msg.key.participant || jid : jid;
    const altSenderJid = isGroup
      ? (msg.key as { participantAlt?: string }).participantAlt || senderJid
      : altJid || senderJid;
    const senderPhone = (altSenderJid || senderJid).split(":")[0].split("@")[0];
    const senderName = msg.pushName || senderPhone;

    // 1. Handle Protocol Messages (Anti-Delete Revoke / Anti-Edit)
    const normalized = normalizeMessageContent(msg.message);
    const proto = normalized?.protocolMessage || msg.message.protocolMessage;
    if (proto) {
      const pType = Number(proto.type);
      if (pType === 0 && proto.key?.id) {
        await dispatchRevokeNotification(ctx, activeSock, {
          waMessageId: proto.key.id,
          chatJid: jid,
          altChatJid: altJid,
          isGroup,
        });
      } else if (pType === 14 && proto.key?.id && proto.editedMessage) {
        const newText = extractTextFromWaMessage({
          ...msg,
          message: proto.editedMessage,
        }).trim();
        if (newText) {
          const editAlert = await recordMessageEditEvent({
            waMessageId: proto.key.id,
            chatJid: jid,
            altChatJid: altJid,
            isGroup,
            newText,
          });
          if (editAlert) {
            const sent = await activeSock.sendMessage(jid, { text: editAlert.alertText });
            trackSentId(ctx, sent?.key?.id);
          }
        }
      }
      return;
    }

    // Non-blocking Auto-Read (.autoread) & Auto-React (.autoreact / .autoreaction)
    if (upsertType === "notify") {
      if (!msg.key.fromMe && settings.autoread === "true" && msg.key?.id) {
        void activeSock.readMessages([msg.key]).catch(() => {});
      }
      maybeAutoReactToIncomingMessage(ctx, activeSock, jid, msg, senderPhone, isGroup, settings);
    }

    // 2. Anti-VV / Auto-VV Caching & Recovery BEFORE upsertType gate so offline/append View-Once is saved when antivv !== false
    if (isViewOnceMessage(msg)) {
      if (settings.antivv === "false") {
        return;
      }
      const inner = unwrapDeepMessageContent(msg.message);
      let voBuffer: Buffer | undefined;
      try {
        voBuffer = await downloadBaileysMediaRobust(activeSock, msg, inner);
      } catch {
        voBuffer = undefined;
      }

      if (msgId && inner) {
        rememberViewOnceEntry(msgId, {
          msg,
          inner,
          senderPhone,
          senderName,
          isGroup,
          chatJid: jid,
          buffer: voBuffer,
          storedAt: Date.now(),
        });
      }

      const autoVvOn =
        settings.autovv === "true" ||
        settings.antionce_enabled === "true" ||
        settings.viewonce_notice_enabled === "true";
      if (upsertType === "notify" && !msg.key.fromMe && autoVvOn && voBuffer && inner) {
        const destJid =
          (settings.delpath || "inbox").toLowerCase() === "same"
            ? jid
            : getSelfJid(ctx, activeSock) || jid;
        try {
          const chatLabel = isGroup ? `Group (${jid.split("@")[0]})` : `Private (+${senderPhone})`;
          const origCaption =
            inner.imageMessage?.caption ||
            inner.videoMessage?.caption ||
            "";
          const voCaption = [
            `╭━━〔 👁️ ᴀɴᴛɪ-ᴏɴᴄᴇ ʀᴇᴄᴏᴠᴇʀʏ 〕━━╮`,
            `┃ 💎 ᴏᴡɴᴇʀ: ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ`,
            `┃ 👤 sᴇɴᴅᴇʀ: ${senderName} (${senderPhone})`,
            `┃ 💬 ᴄʜᴀᴛ: ${chatLabel}`,
            `┃ 📊 sᴛᴀᴛᴜs: ᴠɪᴇᴡ-ᴏɴᴄᴇ sᴀᴠᴇᴅ`,
            `╰━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
            origCaption ? `\n*Caption:* ${origCaption}` : "",
            `⚡ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴀʟᴀᴅᴅɪɴ ᴍᴅ𝟽𝟿 👑`,
          ]
            .filter(Boolean)
            .join("\n");

          if (inner.videoMessage) {
            const sentVo = await activeSock.sendMessage(destJid, {
              video: voBuffer,
              caption: voCaption,
              mimetype: inner.videoMessage.mimetype || "video/mp4",
            });
            trackSentId(ctx, sentVo?.key?.id);
          } else if (inner.audioMessage) {
            const sentTxt = await activeSock.sendMessage(destJid, { text: voCaption });
            trackSentId(ctx, sentTxt?.key?.id);
            const sentVoAud = await activeSock.sendMessage(destJid, {
              audio: voBuffer,
              mimetype: inner.audioMessage.mimetype || "audio/ogg; codecs=opus",
              ptt: Boolean(inner.audioMessage.ptt),
            });
            trackSentId(ctx, sentVoAud?.key?.id);
          } else {
            const sentVo = await activeSock.sendMessage(destJid, {
              image: voBuffer,
              caption: voCaption,
              mimetype: inner.imageMessage?.mimetype || "image/jpeg",
            });
            trackSentId(ctx, sentVo?.key?.id);
          }
        } catch (err) {
          await logError("wa_md_antionce", err);
        }
      }
      return;
    }

    if (upsertType !== "notify") return;

    if (!msg.key.fromMe && settings.push_notify_messages === "true") {
      const previewTxt = extractTextFromWaMessage(msg).trim();
      if (previewTxt) {
        void notifyEvent({
          type: "new_message",
          title: `${senderName} (${isGroup ? "Group" : "DM"})`,
          body: previewTxt.slice(0, 140),
          severity: "info",
          meta: { sessionId: ctx.sessionId, senderPhone, isGroup },
        });
      }
    }

    // 1B. Handle Interactive Sticker Mute / Unmute Button Replies
    const interactiveResp = getInteractiveResponse(msg);
    const btnId =
      interactiveResp && "id" in interactiveResp && typeof interactiveResp.id === "string"
        ? interactiveResp.id
        : normalized?.buttonsResponseMessage?.selectedButtonId ||
          normalized?.templateButtonReplyMessage?.selectedId ||
          "";
    if (btnId && (btnId.startsWith("stk_mute:") || btnId.startsWith("stk_unmute:"))) {
      const [action, stkToken] = btnId.split(":");
      const entry = stkToken ? stickerAudioCache.get(stkToken) : undefined;
      if (!entry) {
        const s = await activeSock.sendMessage(
          jid,
          { text: "⚠️ Sticker audio cache expired. Send `.sticker` on the video again." },
          { quoted: msg }
        );
        trackSentId(ctx, s?.key?.id);
        return;
      }
      if (action === "stk_mute") {
        if (entry.audioMsgKey) {
          void activeSock.sendMessage(entry.jid, { delete: entry.audioMsgKey }).catch(() => {});
          entry.audioMsgKey = undefined;
        }
        entry.muted = true;
        try {
          const mCard = await activeSock.sendMessage(
            jid,
            {
              interactive: {
                body: "🔇 *Sticker Audio Muted*",
                footer: "Tap Unmute to play original video audio anytime",
                nativeFlow: {
                  buttons: [{ type: "quick_reply", id: `stk_unmute:${stkToken}`, text: "🔊 Unmute" }],
                },
              },
            },
            { quoted: msg }
          );
          trackSentId(ctx, mCard?.key?.id);
        } catch {
          const mTxt = await activeSock.sendMessage(jid, { text: "🔇 *Sticker Audio Muted*" }, { quoted: msg });
          trackSentId(ctx, mTxt?.key?.id);
        }
      } else {
        entry.muted = false;
        const audSent = await activeSock.sendMessage(
          jid,
          {
            audio: entry.audioBuf,
            mimetype: entry.audioMime,
            ptt: false,
          },
          { quoted: msg }
        );
        entry.audioMsgKey = audSent?.key;
        trackSentId(ctx, audSent?.key?.id);
      }
      return;
    }

    const prefix = settings.prefix || ".";
    const text = extractTextFromWaMessage(msg).trim();

    // Determine command name early so we only download media when actually needed
    let commandName = "";
    let commandRawArgs = "";
    if (text.startsWith(prefix)) {
      const body = text.slice(prefix.length).trim();
      const spaceIdx = body.search(/\s+/);
      commandName = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toLowerCase();
      commandRawArgs = spaceIdx === -1 ? "" : body.slice(spaceIdx).trim();
    }

    // 2A. Quoted View-Once Extractor (.vv / .viewonce / .antionce / .antiviewonce without toggle args)
    if (
      (commandName === "vv" ||
        commandName === "viewonce" ||
        commandName === "antionce" ||
        commandName === "antiviewonce") &&
      !commandRawArgs
    ) {
      const deepNorm = unwrapDeepMessageContent(msg.message);
      const qCtx =
        deepNorm?.extendedTextMessage?.contextInfo ||
        deepNorm?.imageMessage?.contextInfo ||
        deepNorm?.videoMessage?.contextInfo ||
        deepNorm?.audioMessage?.contextInfo ||
        deepNorm?.documentMessage?.contextInfo ||
        normalized?.extendedTextMessage?.contextInfo ||
        normalized?.imageMessage?.contextInfo ||
        normalized?.videoMessage?.contextInfo ||
        normalized?.audioMessage?.contextInfo ||
        msg.message?.extendedTextMessage?.contextInfo ||
        msg.message?.ephemeralMessage?.message?.extendedTextMessage?.contextInfo;

      const stanzaId = qCtx?.stanzaId || "";
      const cachedVo =
        (stanzaId ? recentViewOnceCache.get(stanzaId) : undefined) ||
        (stanzaId ? loadViewOnceFromDisk(stanzaId) : undefined);
      const cachedOrigMsgPayload = stanzaId ? recentMessageCache.get(stanzaId) : undefined;
      const qPayload = cachedOrigMsgPayload || qCtx?.quotedMessage || cachedVo?.msg?.message;

      if (qCtx || cachedVo) {
        const selfJid = getSelfJid(ctx, activeSock) || jid;
        const innerQuoted =
          cachedVo?.inner ||
          unwrapDeepMessageContent(qPayload) ||
          unwrapDeepMessageContent(qCtx?.quotedMessage);

        const targetOwnerRaw =
          qCtx?.participant || cachedVo?.msg?.key?.participant || senderJid;
        const targetOwnerPhone = targetOwnerRaw.split(":")[0].split("@")[0];

        if (innerQuoted?.imageMessage || innerQuoted?.videoMessage || innerQuoted?.audioMessage) {
          try {
            let voBuf: Buffer | undefined = cachedVo?.buffer;
            let rescuedThumbnailOnly = false;

            if (!voBuf || voBuf.byteLength === 0) {
              const targetWaMsg = {
                key: {
                  remoteJid: qCtx?.remoteJid || jid,
                  id: stanzaId || msgId,
                  participant: qCtx?.participant,
                  fromMe: Boolean(qCtx?.participant && qCtx.participant.split(":")[0].split("@")[0] === selfJid.split(":")[0].split("@")[0]),
                },
                message: qPayload || innerQuoted,
              } as WAMessage;

              try {
                voBuf = await downloadBaileysMediaRobust(activeSock, targetWaMsg, innerQuoted);
              } catch (dlErr) {
                // If original quoted message lacked url/directPath, also try raw qCtx.quotedMessage explicitly or rescue jpegThumbnail
                if (qCtx?.quotedMessage && qPayload !== qCtx.quotedMessage) {
                  try {
                    voBuf = await downloadBaileysMediaRobust(
                      activeSock,
                      { key: targetWaMsg.key, message: qCtx.quotedMessage } as WAMessage,
                      unwrapDeepMessageContent(qCtx.quotedMessage)
                    );
                  } catch {
                    // Fall through to thumbnail rescue check
                  }
                }
                if (!voBuf || voBuf.byteLength === 0) {
                  const thumb = innerQuoted.imageMessage?.jpegThumbnail || innerQuoted.videoMessage?.jpegThumbnail;
                  if (thumb && thumb.byteLength > 100) {
                    voBuf = Buffer.from(thumb);
                    rescuedThumbnailOnly = true;
                  } else {
                    throw dlErr;
                  }
                }
              }
            }

            if (!voBuf || voBuf.byteLength === 0) {
              throw new Error("Could not recover View-Once media stream.");
            }

            const origCaption =
              innerQuoted.imageMessage?.caption || innerQuoted.videoMessage?.caption || "";
            const vvCaption = [
              `╭─〔 👑 ᴀʟᴀᴅᴅɪɴ ᴍᴅ𝟽𝟿 〕─╮`,
              `┃ ⚡ *.ᴠᴠ* · ✅ ᴅᴏɴᴇ`,
              `╰──────────────────╯`,
              ``,
              `╭━━〔 👁️ ᴠɪᴇᴡ-ᴏɴᴄᴇ sᴀᴠᴇᴅ (.ᴠᴠ) 〕━━╮`,
              `┃ 👤 *From:* +${targetOwnerPhone}`,
              `┃ 💬 *Chat:* ${isGroup ? "Group" : "Private DM"}`,
              rescuedThumbnailOnly
                ? `┃ ⚠️ *Note:* Full stream purged by WhatsApp after view; preview rescued.`
                : `┃ ✅ *Quality:* Full Original Recovery`,
              `╰━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
              origCaption ? `\n*Caption:* ${origCaption}` : "",
              ``,
              `\`◈ ᴛᴇᴀᴍ 𝟽ᴛ𝟿  👑 ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ\``,
            ]
              .filter((line, idx, arr) => line !== "" || (idx > 0 && arr[idx - 1] !== ""))
              .join("\n");

            const sendVoToTarget = async (destJid: string) => {
              if (!rescuedThumbnailOnly && innerQuoted.videoMessage) {
                const s = await activeSock.sendMessage(destJid, {
                  video: voBuf!,
                  caption: vvCaption,
                  mimetype: innerQuoted.videoMessage.mimetype || "video/mp4",
                });
                trackSentId(ctx, s?.key?.id);
              } else if (!rescuedThumbnailOnly && innerQuoted.audioMessage) {
                const sTxt = await activeSock.sendMessage(destJid, { text: vvCaption });
                trackSentId(ctx, sTxt?.key?.id);
                const sAud = await activeSock.sendMessage(destJid, {
                  audio: voBuf!,
                  mimetype: innerQuoted.audioMessage.mimetype || "audio/ogg; codecs=opus",
                  ptt: Boolean(innerQuoted.audioMessage.ptt),
                });
                trackSentId(ctx, sAud?.key?.id);
              } else {
                const s = await activeSock.sendMessage(destJid, {
                  image: voBuf!,
                  caption: vvCaption,
                  mimetype: innerQuoted.imageMessage?.mimetype || "image/jpeg",
                });
                trackSentId(ctx, s?.key?.id);
              }
            };

            try {
              await sendVoToTarget(selfJid);
            } catch {
              if (jid !== selfJid) {
                await sendVoToTarget(jid);
              }
            }

            void activeSock
              .sendMessage(jid, { react: { text: "👁️", key: msg.key } })
              .then((r) => trackSentId(ctx, r?.key?.id))
              .catch(() => {});
            ctx.runtime.messagesHandled += 1;
            ctx.runtime.updatedAt = new Date().toISOString();
            return;
          } catch (err) {
            await logError("wa_md_vv_extract", err);
            const rawMsg = err instanceof Error ? err.message : "";
            const friendly = /no valid media url|directpath|expired|410|404/i.test(rawMsg)
              ? "WhatsApp already purged this View-Once media link before the bot cached it (it may have arrived before pairing or was already opened on phone). New incoming View-Once messages are auto-cached permanently for `.vv`."
              : rawMsg || "Media expired or unavailable.";
            const errSent = await activeSock.sendMessage(selfJid, {
              text: `⚠️ *View-Once recovery unavailable:* ${friendly}`,
            });
            trackSentId(ctx, errSent?.key?.id);
            return;
          }
        }
      }
    }

    // 2B. Status Saver (.sv / .save / .statussave) — reply .sv to any WhatsApp Status or media
    if (commandName === "sv" || commandName === "save" || commandName === "statussave") {
      const qCtx =
        normalized?.extendedTextMessage?.contextInfo ||
        normalized?.imageMessage?.contextInfo ||
        normalized?.videoMessage?.contextInfo;
      const stanzaId = qCtx?.stanzaId || "";
      const cachedStatus = stanzaId ? recentStatusCache.get(stanzaId) : undefined;
      const targetMsgPayload = qCtx?.quotedMessage || cachedStatus?.message;
      if (targetMsgPayload) {
        const selfJid = getSelfJid(ctx, activeSock) || jid;
        const statusOwnerRaw = qCtx?.participant || cachedStatus?.key?.participant || senderJid;
        const statusOwnerPhone = statusOwnerRaw.split(":")[0].split("@")[0];
        const statusOwnerName = cachedStatus?.pushName || statusOwnerPhone;
        const targetWaMsg = (cachedStatus && !qCtx?.quotedMessage
          ? cachedStatus
          : {
              key: {
                remoteJid: qCtx?.remoteJid || "status@broadcast",
                id: stanzaId || msgId,
                participant: qCtx?.participant || statusOwnerRaw,
              },
              message: targetMsgPayload,
            }) as WAMessage;

        const innerQuoted = normalizeMessageContent(
          targetMsgPayload.viewOnceMessage?.message ||
            targetMsgPayload.viewOnceMessageV2?.message ||
            targetMsgPayload.viewOnceMessageV2Extension?.message ||
            targetMsgPayload
        );
        const origCaption =
          innerQuoted?.videoMessage?.caption ||
          innerQuoted?.imageMessage?.caption ||
          innerQuoted?.documentMessage?.caption ||
          "";
        const svCaption = [
          `╭─〔 👑 ᴀʟᴀᴅᴅɪɴ ᴍᴅ𝟽𝟿 〕─╮`,
          `┃ ⚡ *.sᴠ* · ✅ ᴅᴏɴᴇ`,
          `╰──────────────────╯`,
          ``,
          `📥 *sᴛᴀᴛᴜs sᴀᴠᴇᴅ — ALADDIN MD𝟽𝟿*`,
          `• *From:* ${statusOwnerName} (+${statusOwnerPhone})`,
          origCaption ? `• *Caption:* ${origCaption}` : "",
          ``,
          `\`◈ ᴛᴇᴀᴍ 𝟽ᴛ𝟿  👑 ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ\``,
        ]
          .filter((line, idx, arr) => line !== "" || (idx > 0 && arr[idx - 1] !== ""))
          .join("\n");

        try {
          if (
            innerQuoted?.videoMessage ||
            innerQuoted?.imageMessage ||
            innerQuoted?.audioMessage ||
            innerQuoted?.stickerMessage ||
            innerQuoted?.documentMessage
          ) {
            const mediaBuf = (await downloadMediaMessage(
              targetWaMsg,
              "buffer",
              {},
              {
                logger: pino({ level: "silent" }),
                reuploadRequest: activeSock.updateMediaMessage,
              }
            )) as Buffer;

            if (innerQuoted.videoMessage) {
              const sent = await activeSock.sendMessage(selfJid, {
                video: mediaBuf,
                caption: svCaption,
                mimetype: innerQuoted.videoMessage.mimetype || "video/mp4",
              });
              trackSentId(ctx, sent?.key?.id);
            } else if (innerQuoted.imageMessage) {
              const sent = await activeSock.sendMessage(selfJid, {
                image: mediaBuf,
                caption: svCaption,
                mimetype: innerQuoted.imageMessage.mimetype || "image/jpeg",
              });
              trackSentId(ctx, sent?.key?.id);
            } else if (innerQuoted.audioMessage) {
              const sentTxt = await activeSock.sendMessage(selfJid, { text: svCaption });
              trackSentId(ctx, sentTxt?.key?.id);
              const sent = await activeSock.sendMessage(selfJid, {
                audio: mediaBuf,
                mimetype: innerQuoted.audioMessage.mimetype || "audio/ogg",
                ptt: Boolean(innerQuoted.audioMessage.ptt),
              });
              trackSentId(ctx, sent?.key?.id);
            } else if (innerQuoted.stickerMessage) {
              const sent = await activeSock.sendMessage(selfJid, { sticker: mediaBuf });
              trackSentId(ctx, sent?.key?.id);
            } else if (innerQuoted.documentMessage) {
              const sent = await activeSock.sendMessage(selfJid, {
                document: mediaBuf,
                mimetype: innerQuoted.documentMessage.mimetype || "application/octet-stream",
                fileName: innerQuoted.documentMessage.fileName || "saved-status-file",
                caption: svCaption,
              });
              trackSentId(ctx, sent?.key?.id);
            }
          } else {
            const statusText =
              innerQuoted?.extendedTextMessage?.text || innerQuoted?.conversation || "";
            if (!statusText) {
              throw new Error("Unsupported or expired status message.");
            }
            const textSvReply = [
              `╭─〔 👑 ᴀʟᴀᴅᴅɪɴ ᴍᴅ𝟽𝟿 〕─╮`,
              `┃ ⚡ *.sᴠ* · ✅ ᴅᴏɴᴇ`,
              `╰──────────────────╯`,
              ``,
              `📥 *sᴛᴀᴛᴜs sᴀᴠᴇᴅ — ALADDIN MD𝟽𝟿*`,
              `• *From:* ${statusOwnerName} (+${statusOwnerPhone})`,
              ``,
              `💬 *Text Status:*`,
              statusText,
              ``,
              `\`◈ ᴛᴇᴀᴍ 𝟽ᴛ𝟿  👑 ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ\``,
            ].join("\n");
            const sent = await activeSock.sendMessage(selfJid, {
              text: textSvReply,
            });
            trackSentId(ctx, sent?.key?.id);
          }

          // Confirm silently with reaction so the contact's chat isn't spammed
          void activeSock
            .sendMessage(jid, { react: { text: "✅", key: msg.key } })
            .then((r) => trackSentId(ctx, r?.key?.id))
            .catch(() => {});
          ctx.runtime.messagesHandled += 1;
          ctx.runtime.updatedAt = new Date().toISOString();
          return;
        } catch (err) {
          await logError("wa_md_status_save", err);
          const errSent = await activeSock.sendMessage(
            selfJid,
            {
              text: `⚠️ Could not download that status media: ${
                err instanceof Error ? err.message : "Status expired or unavailable."
              }`,
            }
          );
          trackSentId(ctx, errSent?.key?.id);
          return;
        }
      }
    }

    const needsMediaForCommand = MEDIA_COMMANDS.has(commandName);
    let extracted: Awaited<ReturnType<typeof extractAttachmentFromWaMessage>> | undefined;
    if (needsMediaForCommand) {
      extracted = await extractAttachmentFromWaMessage(msg, activeSock);
    }

    // Retain incoming messages/media asynchronously so DB & disk I/O never stall command responses
    const retentionStatus = await isRetentionActiveForChat(jid, isGroup);
    if (retentionStatus.antiDelete || retentionStatus.antiEdit) {
      const hasMedia = Boolean(
        normalized?.imageMessage ||
          normalized?.videoMessage ||
          normalized?.audioMessage ||
          normalized?.stickerMessage ||
          normalized?.documentMessage
      );
      if (msgId && (text || hasMedia || extracted)) {
        const currentExtracted = extracted;
        void (async () => {
          let mediaEx = currentExtracted;
          if (!mediaEx && hasMedia && retentionStatus.antiDelete) {
            mediaEx = await extractAttachmentFromWaMessage(msg, activeSock).catch(() => undefined);
          }
          if (text || mediaEx) {
            await recordMessageForRetention({
              waMessageId: msgId,
              chatJid: jid,
              isGroup,
              senderPhone,
              senderName,
              msgType: mediaEx?.retentionType || "text",
              body: text || `[${mediaEx?.retentionType || "media"}]`,
              mediaBuffer: mediaEx?.retentionBuffer,
              mediaMimeType: mediaEx?.retentionMime,
            });
          }
        })().catch(() => {});
      }
    }

    // Prevent self-loop on non-command messages sent manually by host
    if (msg.key.fromMe && !text.startsWith(prefix)) return;

    const isStatusMentionOrForward = Boolean(
      isGroup &&
        !msg.key.fromMe &&
        ((normalized as Record<string, unknown> | undefined)?.groupStatusMentionMessage ||
          (msg.message as Record<string, unknown> | undefined)?.groupStatusMentionMessage ||
          normalized?.extendedTextMessage?.contextInfo?.remoteJid === "status@broadcast" ||
          normalized?.imageMessage?.contextInfo?.remoteJid === "status@broadcast" ||
          normalized?.videoMessage?.contextInfo?.remoteJid === "status@broadcast")
    );

    if (!text && !isStatusMentionOrForward) return;

    // Auto-translate incoming English messages -> Roman English in own DM when .translatern is ON
    if (!msg.key.fromMe && text && !text.startsWith(prefix)) {
      void maybeAutoTranslateIncomingEnglishToSelfDm({
        ctx,
        activeSock,
        msg,
        msgId,
        text,
        senderPhone,
        senderName,
        isGroup,
        jid,
        settings,
      });
    }

    const attachment = extracted?.commandAttachment;
    const quotedText = extractQuotedTextFromWaMessage(msg);
    const mentionedPhones = extractMentionedPhones(msg);
    const isCommand = text.startsWith(prefix);
    const deepForReply = unwrapDeepMessageContent(msg.message);
    const replyStanzaId =
      normalized?.extendedTextMessage?.contextInfo?.stanzaId ||
      deepForReply?.extendedTextMessage?.contextInfo?.stanzaId ||
      normalized?.imageMessage?.contextInfo?.stanzaId ||
      normalized?.videoMessage?.contextInfo?.stanzaId ||
      "";
    const isReplyToBotAi = Boolean(replyStanzaId && ctx.aiBotMessageIds.has(replyStanzaId));
    let isGroupAdmin = false;

    // Group Moderation Enforcement (@g.us) — load cached policy + snap once
    if (isGroup) {
      const grp = await getOrCreateGroupPolicy(jid);
      const antiStatusMode = (settings.antistatus || "off").toLowerCase();
      const antiLinkMode = (settings.antilink_mode || (grp.antilink === 1 ? "delete" : "off")).toLowerCase();
      const hasAntiLink = grp.antilink === 1 || antiLinkMode !== "off";
      const hasAntiStatus = antiStatusMode !== "off";
      const hasGroupMod =
        hasAntiLink ||
        hasAntiStatus ||
        grp.antibadword === 1 ||
        grp.antitag === 1 ||
        grp.antibot === 1 ||
        grp.antispam === 1 ||
        grp.muted === 1;

      let botIsGroupAdmin = false;
      if (hasGroupMod || isCommand) {
        const snap = await getGroupAdminSnapshot(activeSock, jid);
        botIsGroupAdmin = snap.botIsAdmin;
        if (snap.subject && snap.subject !== jid && grp.name !== snap.subject) {
          void getOrCreateGroupPolicy(jid, snap.subject);
        }
        isGroupAdmin =
          snap.adminPhones.has(senderPhone) ||
          isOwnerPhone(senderPhone) ||
          Boolean(msg.key.fromMe);
      } else {
        isGroupAdmin = isOwnerPhone(senderPhone) || Boolean(msg.key.fromMe);
      }

      if (hasGroupMod) {
        const adminAction = (settings.adminaction || "warn").toLowerCase();
        const LINK_PATTERN =
          /(?:https?:\/\/\S+|www\.\S+|chat\.whatsapp\.com\/\S+|whatsapp\.com\/channel\/\S+|wa\.me\/\S+|t\.me\/\S+|discord\.gg\/\S+|bit\.ly\/\S+|youtu\.be\/\S+|youtube\.com\/\S+|tiktok\.com\/\S+|instagram\.com\/\S+|facebook\.com\/\S+|[a-z0-9-]{2,}\.(?:com|net|org|pk|in|io|xyz|tk|ml|ga|cf|gq|club|online|site)\b\S*)/i;

        // Anti-Status (.antistatus warn/delete/on/off)
        if (hasAntiStatus && isStatusMentionOrForward && !isGroupAdmin) {
          if (antiStatusMode === "delete" || antiStatusMode === "on" || adminAction === "kick") {
            void activeSock.sendMessage(jid, { delete: msg.key }).catch(() => {});
          }
          const warnMsg = await activeSock.sendMessage(
            jid,
            {
              text: `📣 *Anti-Status Triggered*\n@${senderPhone}, group status mentions/forwards are disabled here.`,
              mentions: [senderJid],
            },
            { quoted: msg }
          );
          trackSentId(ctx, warnMsg?.key?.id);
          maybeAutoReactToBotMessage(ctx, activeSock, jid, warnMsg?.key, settings);
          if (adminAction === "kick" && botIsGroupAdmin) {
            await activeSock.groupParticipantsUpdate(jid, [senderJid], "remove").catch(() => {});
          }
          return;
        }

        // Anti-Link honors warn/delete/on + adminaction
        if (hasAntiLink && LINK_PATTERN.test(text)) {
          if (antiLinkMode !== "warn") {
            void activeSock.sendMessage(jid, { delete: msg.key }).catch(() => {});
          }
          const warnMsg = await activeSock.sendMessage(
            jid,
            {
              text:
                antiLinkMode === "warn"
                  ? `🔗 *Anti-Link Warning*\n@${senderPhone}, external links are prohibited in this group.`
                  : `🔗 *Anti-Link Triggered*\n@${senderPhone}, external links are not allowed in this group (deleted automatically).`,
              mentions: [senderJid],
            },
            { quoted: msg }
          );
          trackSentId(ctx, warnMsg?.key?.id);
          maybeAutoReactToBotMessage(ctx, activeSock, jid, warnMsg?.key, settings);
          if (!isGroupAdmin && adminAction === "kick" && botIsGroupAdmin) {
            await activeSock.groupParticipantsUpdate(jid, [senderJid], "remove").catch(() => {});
          }
          return;
        }

        if (!isGroupAdmin) {
          if (grp.antibadword === 1) {
            const lower = text.toLowerCase();
            const hit = grp.badwords.find((w) => w && lower.includes(w.toLowerCase()));
            if (hit) {
              void activeSock.sendMessage(jid, { delete: msg.key }).catch(() => {});
              const warnMsg = await activeSock.sendMessage(
                jid,
                {
                  text: `🤬 *Anti-Badword Alert*\n@${senderPhone}, please keep the chat respectful.`,
                  mentions: [senderJid],
                },
                { quoted: msg }
              );
              trackSentId(ctx, warnMsg?.key?.id);
              maybeAutoReactToBotMessage(ctx, activeSock, jid, warnMsg?.key, settings);
              return;
            }
          }

          if (grp.antitag === 1 && mentionedPhones.length >= 6) {
            void activeSock.sendMessage(jid, { delete: msg.key }).catch(() => {});
            const warnMsg = await activeSock.sendMessage(
              jid,
              {
                text: `🏷️ *Anti-Tag Triggered*\n@${senderPhone}, mass tagging (${mentionedPhones.length} users) is disabled here.`,
                mentions: [senderJid],
              },
              { quoted: msg }
            );
            trackSentId(ctx, warnMsg?.key?.id);
            maybeAutoReactToBotMessage(ctx, activeSock, jid, warnMsg?.key, settings);
            return;
          }

          if (grp.antibot === 1 && /powered by .*md|baileys-bot|whatsapp-web\.js/i.test(text)) {
            const warnMsg = await activeSock.sendMessage(
              jid,
              { text: `🤖 *Anti-Bot Notice*: Automated external bot messages are restricted here.` },
              { quoted: msg }
            );
            trackSentId(ctx, warnMsg?.key?.id);
            maybeAutoReactToBotMessage(ctx, activeSock, jid, warnMsg?.key, settings);
            return;
          }

          if (grp.antispam === 1) {
            const key = `${jid}:${senderPhone}`;
            const nowMs = Date.now();
            const bucket = antiSpamBuckets.get(key) || { timestamps: [], lastWarnAt: 0 };
            bucket.timestamps = bucket.timestamps.filter((t) => nowMs - t < 10000);
            bucket.timestamps.push(nowMs);
            if (bucket.timestamps.length >= 6 && nowMs - bucket.lastWarnAt > 15000) {
              bucket.lastWarnAt = nowMs;
              antiSpamBuckets.set(key, bucket);
              const warnMsg = await activeSock.sendMessage(
                jid,
                {
                  text: `🚫 *Anti-Spam Warning*\n@${senderPhone}, slow down! Rapid flooding is restricted.`,
                  mentions: [senderJid],
                },
                { quoted: msg }
              );
              trackSentId(ctx, warnMsg?.key?.id);
              maybeAutoReactToBotMessage(ctx, activeSock, jid, warnMsg?.key, settings);
              return;
            }
            antiSpamBuckets.set(key, bucket);
          }

          if (grp.muted === 1 && isCommand) {
            return;
          }
        }
      }
    }

    // Fast-path: skip DB/bot engine on ordinary messages that are not commands, AI replies, auto-replies, or AFK
    if (
      !isCommand &&
      !isReplyToBotAi &&
      settings.auto_reply_enabled !== "true" &&
      mentionedPhones.length === 0 &&
      !(await isPhoneAfk(senderPhone))
    ) {
      return;
    }

    const db = getDb();
    void db
      .execute({
        sql: `INSERT INTO wa_messages (direction, phone, wa_message_id, body, msg_type, status, created_at)
              VALUES ('inbound', ?, ?, ?, ?, 'received_md', ?)`,
        args: [
          senderPhone,
          msgId || null,
          text.slice(0, 1500),
          extracted?.retentionType || "text",
          new Date().toISOString(),
        ],
      })
      .catch(() => {});

    const isSessionHost =
      Boolean(msg.key.fromMe) ||
      Boolean(ctx.runtime.connectedPhone && senderPhone === ctx.runtime.connectedPhone);

    const sessionPhone = ctx.runtime.connectedPhone
      ? normalizeWaPairingPhone(ctx.runtime.connectedPhone)
      : "";
    if (
      sessionPhone &&
      settings[`protectionwp_session:${sessionPhone}`] === "true" &&
      isCommand &&
      !isSessionHost
    ) {
      const bucketKey = `${sessionPhone}:${senderPhone}`;
      const nowMs = Date.now();
      const hits = (protectionCmdBuckets.get(bucketKey) || []).filter((t) => nowMs - t < 12000);
      if (hits.length >= 5) {
        return;
      }
      hits.push(nowMs);
      protectionCmdBuckets.set(bucketKey, hits);
    }

    if (isCommand && settings.autotyping === "true") {
      void activeSock.sendPresenceUpdate("composing", jid).catch(() => {});
    }

    const dispatchInput = {
      phone: senderPhone,
      senderName,
      text,
      attachment,
      quotedText,
      channel: "whatsapp_md" as const,
      chatJid: jid,
      altChatJid: altJid,
      isGroup,
      isGroupAdmin,
      isSessionHost,
      sessionOwnerPhone: ctx.runtime.connectedPhone || undefined,
      isReplyToBotAi,
      mentionedPhones,
      onIntermediateMessage: async (stepText: string) => {
        const sentStep = await activeSock.sendMessage(jid, { text: stepText });
        trackSentId(ctx, sentStep?.key?.id);
        maybeAutoReactToBotMessage(ctx, activeSock, jid, sentStep?.key, settings);
      },
    };

    const result = MEDIA_COMMANDS.has(commandName)
      ? await runWithHeavyConcurrencyLimit(() => processBotMessage(dispatchInput))
      : await processBotMessage(dispatchInput);

    if (result.handled) {
      await dispatchRichReply(ctx, activeSock, jid, msg, result, settings);
      if (settings.autotyping === "true") {
        void activeSock.sendPresenceUpdate("paused", jid).catch(() => {});
      }
      ctx.runtime.lastMessageLatencyMs = Math.max(1, Math.round(performance.now() - msgStartedAt));
      ctx.runtime.messagesHandled += 1;
      ctx.runtime.updatedAt = new Date().toISOString();
      void db
        .execute({
          sql: `INSERT INTO wa_messages (direction, phone, wa_message_id, body, msg_type, status, created_at)
                VALUES ('outbound', ?, NULL, ?, 'text', 'sent_md', ?)`,
          args: [
            senderPhone,
            (result.reply || "[media]").slice(0, 1500),
            new Date().toISOString(),
          ],
        })
        .catch(() => {});
    }
  } catch (err) {
    await logError("wa_md_message", err);
  }
}

function generateAldPairingCode(): string {
  const chars = "123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let suffix = "";
  for (let i = 0; i < 5; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `ALD${suffix}`;
}

function cleanupOldSocket(sock: WASocket | null): void {
  if (!sock) return;
  try {
    sock.ev.removeAllListeners("creds.update");
    sock.ev.removeAllListeners("connection.update");
    sock.ev.removeAllListeners("messages.upsert");
    sock.ev.removeAllListeners("messages.update");
    sock.ev.removeAllListeners("group-participants.update");
    sock.ev.removeAllListeners("call");
    sock.end(undefined);
  } catch {
    // Ignore close error
  }
}

export async function startWhatsAppSession(options?: {
  sessionId?: string;
  pairingPhone?: string;
  resetSession?: boolean;
}): Promise<{ state: WaMdRuntimeState; clientToken: string }> {
  const cleanPairingPhone = options?.pairingPhone
    ? normalizeWaPairingPhone(options.pairingPhone)
    : "";

  const resolvedSessionId = sanitizeSessionId(
    options?.sessionId ||
      (cleanPairingPhone ? `n_${cleanPairingPhone}` : `qr_${crypto.randomBytes(3).toString("hex")}`)
  );

  // Prevent concurrent duplicate socket creation (which triggers WhatsApp 440 connectionReplaced)
  const inFlight = startingPromises.get(resolvedSessionId);
  if (inFlight && !options?.resetSession) {
    return inFlight;
  }

  const startPromise = (async (): Promise<{ state: WaMdRuntimeState; clientToken: string }> => {
    const ctx = getOrCreateSessionContext(resolvedSessionId);

    if (ctx.reconnectTimer) {
      clearTimeout(ctx.reconnectTimer);
      ctx.reconnectTimer = null;
    }

    if (options?.resetSession && fs.existsSync(ctx.authDir)) {
      cleanupOldSocket(ctx.sock);
      ctx.sock = null;
      await removeSessionAuthBackup(ctx.sessionId);
      fs.rmSync(ctx.authDir, { recursive: true, force: true });
      fs.mkdirSync(ctx.authDir, { recursive: true });
      ctx.clientToken = loadOrCreateSessionToken(ctx.authDir);
    } else if (ctx.sock && ctx.runtime.status === "connected" && !options?.pairingPhone) {
      return { state: { ...ctx.runtime }, clientToken: ctx.clientToken };
    } else if (ctx.sock) {
      const wsState = (
        ctx.sock as unknown as {
          ws?: { isOpen?: boolean; isClosed?: boolean; isConnecting?: boolean };
        } | null
      )?.ws;
      const activelyConnecting =
        ctx.runtime.status === "connecting" &&
        !options?.pairingPhone &&
        wsState?.isClosed !== true &&
        Boolean(ctx.connectingSince && Date.now() - ctx.connectingSince < 45_000);
      if (activelyConnecting) {
        return { state: { ...ctx.runtime }, clientToken: ctx.clientToken };
      }
      cleanupOldSocket(ctx.sock);
      ctx.sock = null;
    }

    ctx.manualStop = false;
    ctx.connectingSince = Date.now();
    setSessionRuntime(ctx, {
      status: "connecting",
      qrDataUrl: null,
      pairingCode: null,
      lastError: null,
    });

    try {
      const [{ state, saveCreds }, initSettings] = await Promise.all([
        useMultiFileAuthState(ctx.authDir),
        getSettingsMap(),
      ]);
      const version = await getFastBaileysVersion();
      const logger = pino({ level: "silent" });
      const alwaysOnEnabled =
        initSettings.alwayson_enabled === "true" || initSettings.online === "true";

      const activeSock = makeWASocket({
        version,
        auth: state,
        logger,
        browser: Browsers.ubuntu("Chrome"),
        markOnlineOnConnect: alwaysOnEnabled,
        syncFullHistory: false,
        fireInitQueries: false,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 45_000,
        defaultQueryTimeoutMs: 30_000,
        keepAliveIntervalMs: 25_000,
        retryRequestDelayMs: 500,
        msgRetryCounterCache: createBoundedCacheStore(10 * 60 * 1000, 1000),
        cachedGroupMetadata: getCachedBaileysGroupMetadata,
        shouldIgnoreJid: (jid) =>
          jid !== "status@broadcast" &&
          !jid.endsWith("@newsletter") &&
          jid.endsWith("@broadcast"),
        getMessage: async (key) => {
          if (key?.id && recentMessageCache.has(key.id)) {
            return recentMessageCache.get(key.id);
          }
          return undefined;
        },
      });

      ctx.sock = activeSock;
      let pairingRequested = false;

      let resolvePairingWait: (() => void) | null = null;
      const pairingWaitPromise = cleanPairingPhone
        ? new Promise<void>((resolve) => {
            resolvePairingWait = resolve;
            setTimeout(resolve, 15000);
          })
        : null;

      activeSock.ev.on("creds.update", () => {
        ctx.credsWriteQueue = ctx.credsWriteQueue
          .then(() => saveCreds())
          .catch(() => {});
        scheduleSessionAuthBackup(ctx.sessionId, ctx.authDir);
      });

      activeSock.ev.on("connection.update", async (update) => {
        if (ctx.sock !== activeSock) return;

        if (update.qr && cleanPairingPhone && !state.creds.registered && !pairingRequested) {
          pairingRequested = true;
          try {
            await new Promise((r) => setTimeout(r, 400));
            const customCode = generateAldPairingCode();
            let code: string;
            try {
              code = await activeSock.requestPairingCode(cleanPairingPhone, customCode);
            } catch (customErr) {
              const cMsg = customErr instanceof Error ? customErr.message : String(customErr);
              if (/rate-overlimit|closed|timeout|unavailable/i.test(cMsg)) {
                throw customErr;
              }
              code = await activeSock.requestPairingCode(cleanPairingPhone);
            }
            const formatted =
              code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
            setSessionRuntime(ctx, {
              status: "pairing_ready",
              pairingCode: formatted,
              qrDataUrl: null,
              lastError: null,
            });
          } catch (err) {
            const rawMsg =
              err instanceof Error ? err.message : "Failed to generate pairing code";
            await logError("wa_md_pairing_code", err);
            const friendly = /rate-overlimit/i.test(rawMsg)
              ? "WhatsApp rate-overlimit: Pairing requests are temporarily limited on this server IP for this number. Wait 1–2 minutes and retry, or scan via QR Option."
              : rawMsg;
            ctx.manualStop = true;
            ctx.connectingSince = null;
            cleanupOldSocket(activeSock);
            ctx.sock = null;
            setSessionRuntime(ctx, {
              status: "error",
              pairingCode: null,
              qrDataUrl: null,
              lastError: friendly,
            });
          } finally {
            resolvePairingWait?.();
          }
          return;
        }

        if (update.qr && !cleanPairingPhone) {
          try {
            const qrDataUrl = await QRCode.toDataURL(update.qr, {
              width: 320,
              margin: 2,
              color: { dark: "#05060a", light: "#ffffff" },
            });
            setSessionRuntime(ctx, {
              status: "qr_ready",
              qrDataUrl,
              pairingCode: null,
            });
          } catch {
            // Ignore QR conversion error
          }
        }

        if (update.connection === "open") {
          const prevAttempts = ctx.reconnectAttempts;
          const recoveryDurationMs = ctx.reconnectStartAt
            ? Math.max(0, Date.now() - ctx.reconnectStartAt)
            : 0;
          ctx.reconnectAttempts = 0;
          ctx.reconnectStartAt = null;
          ctx.connectingSince = null;
          ctx.staleWsStrikes = 0;
          ctx.lastConnectOpenAt = Date.now();
          const rawId = activeSock.user?.id || "";
          const phone = rawId.split(":")[0].split("@")[0];
          const resolvedPhone = phone || cleanPairingPhone || null;
          const nowIso = new Date().toISOString();
          setSessionRuntime(ctx, {
            status: "connected",
            qrDataUrl: null,
            pairingCode: null,
            connectedPhone: resolvedPhone,
            connectedName: activeSock.user?.name || "ALADDIN MD𝟽𝟿",
            lastError: null,
            reconnectAttempts: 0,
            lastReconnectAt: prevAttempts > 0 ? nowIso : ctx.runtime.lastReconnectAt,
            uptimeStartedAt: ctx.runtime.uptimeStartedAt || nowIso,
          });
          scheduleSessionAuthBackup(ctx.sessionId, ctx.authDir);
          void getSettingsMap()
            .then((s) => {
              if (s.alwayson_enabled === "true" || s.online === "true") {
                return activeSock.sendPresenceUpdate("available");
              }
              return undefined;
            })
            .catch(() => {});

          if (prevAttempts > 0) {
            recordReconnectionEvent({
              sessionId: ctx.sessionId,
              eventType: "reconnected",
              attempt: prevAttempts,
              durationMs: recoveryDurationMs,
              reason: `Session +${resolvedPhone || ctx.sessionId} recovered`,
            });
            void notifyEvent({
              type: "wa_reconnected",
              title: "WhatsApp Reconnected",
              body: `Session +${resolvedPhone || ctx.sessionId} recovered in ${(recoveryDurationMs / 1000).toFixed(1)}s (after ${prevAttempts} attempt${prevAttempts === 1 ? "" : "s"}).`,
              severity: "success",
              meta: { sessionId: ctx.sessionId, phone: resolvedPhone, attempts: prevAttempts, durationMs: recoveryDurationMs },
            });
          } else {
            recordReconnectionEvent({
              sessionId: ctx.sessionId,
              eventType: "connected",
              attempt: 0,
              reason: `Session +${resolvedPhone || ctx.sessionId} connected`,
            });
            void notifyEvent({
              type: "wa_connected",
              title: "WhatsApp Connected",
              body: `Multi-Device session +${resolvedPhone || ctx.sessionId} is now online and ready.`,
              severity: "success",
              meta: { sessionId: ctx.sessionId, phone: resolvedPhone },
            });
          }

          resolvePairingWait?.();
        }

        if (update.connection === "close") {
          ctx.connectingSince = null;
          const errObj = update.lastDisconnect?.error as
            | { output?: { statusCode?: number }; message?: string }
            | undefined;
          const statusCode = errObj?.output?.statusCode;
          const disconnectMsg = errObj?.message || "";
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;
          const isRestartRequired = statusCode === DisconnectReason.restartRequired;
          const isReplaced = statusCode === DisconnectReason.connectionReplaced;
          const currentRetry = (options as { _retryAttempt?: number } | undefined)?._retryAttempt || 0;

          if (!ctx.reconnectStartAt) {
            ctx.reconnectStartAt = Date.now();
          }

          if (isLoggedOut) {
            cleanupOldSocket(activeSock);
            ctx.sock = null;
            await removeSessionAuthBackup(ctx.sessionId);
            if (fs.existsSync(ctx.authDir)) {
              fs.rmSync(ctx.authDir, { recursive: true, force: true });
            }
            recordReconnectionEvent({
              sessionId: ctx.sessionId,
              eventType: "logged_out",
              statusCode: statusCode ?? null,
              reason: "Logged out from phone Linked Devices",
            });
            setSessionRuntime(ctx, {
              status: "logged_out",
              qrDataUrl: null,
              pairingCode: null,
              connectedPhone: null,
              connectedName: null,
              uptimeStartedAt: null,
              lastDisconnectCode: statusCode ?? null,
              lastError: "WhatsApp session logged out from phone Linked Devices.",
            });
            void notifyEvent({
              type: "wa_disconnected",
              title: "WhatsApp Logged Out",
              body: `Session ${ctx.sessionId} was unlinked from phone. Re-pairing required.`,
              severity: "error",
              meta: { sessionId: ctx.sessionId, statusCode },
            });
            resolvePairingWait?.();
            return;
          }

          if (
            !ctx.manualStop &&
            !isGlobalShuttingDown &&
            cleanPairingPhone &&
            !state.creds.registered &&
            !pairingRequested &&
            currentRetry < 2 &&
            (statusCode === 428 || statusCode === 515 || statusCode === 405 || !statusCode)
          ) {
            cleanupOldSocket(activeSock);
            ctx.sock = null;
            setSessionRuntime(ctx, {
              status: "connecting",
              lastDisconnectCode: statusCode ?? null,
              lastError: null,
            });
            setTimeout(() => {
              void (startWhatsAppSession as (opts: Record<string, unknown>) => Promise<unknown>)({
                sessionId: ctx.sessionId,
                pairingPhone: cleanPairingPhone,
                resetSession: false,
                _retryAttempt: currentRetry + 1,
              })
                .catch(() => {})
                .finally(() => resolvePairingWait?.());
            }, 600);
            return;
          }

          const diskCreds = validateSavedCredsFile(path.join(ctx.authDir, "creds.json"));
          if (!ctx.manualStop && !isGlobalShuttingDown && (state.creds.registered || isRestartRequired || diskCreds.registered)) {
            cleanupOldSocket(activeSock);
            ctx.sock = null;
            ctx.reconnectAttempts += 1;
            const attempt = ctx.reconnectAttempts;
            const delayMs = isRestartRequired
              ? 500
              : isReplaced
              ? 12_000
              : Math.min(
                  45_000,
                  Math.round(2000 * Math.pow(1.75, Math.min(6, attempt - 1)) * (0.85 + Math.random() * 0.3))
                );

            recordReconnectionEvent({
              sessionId: ctx.sessionId,
              eventType: "reconnecting",
              statusCode: statusCode ?? null,
              attempt,
              reason: disconnectMsg || `Socket closed (code ${statusCode || "network"})`,
            });

            setSessionRuntime(ctx, {
              status: "connecting",
              reconnectAttempts: attempt,
              lastDisconnectCode: statusCode ?? null,
              lastError: isReplaced
                ? "Duplicate connection detected; stabilizing background socket..."
                : `Auto-reconnecting 24/7 Multi-Device socket (attempt ${attempt}, next retry ${Math.round(delayMs / 1000)}s)...`,
            });

            if (!isRestartRequired && (attempt === 2 || attempt % 5 === 0)) {
              void notifyEvent({
                type: "wa_reconnecting",
                title: "Bot Reconnecting",
                body: `WhatsApp session ${ctx.sessionId} dropped (code ${statusCode || "network"}). Auto-reconnect attempt #${attempt} scheduled in ${Math.round(delayMs / 1000)}s.`,
                severity: "warning",
                meta: { sessionId: ctx.sessionId, statusCode, attempt, delayMs },
              });
            }

            ctx.connectingSince = Date.now();
            if (ctx.reconnectTimer) clearTimeout(ctx.reconnectTimer);
            ctx.reconnectTimer = setTimeout(() => {
              ctx.reconnectTimer = null;
              startWhatsAppSession({ sessionId: ctx.sessionId }).catch((err) =>
                logError("wa_md_reconnect", err)
              );
            }, delayMs);
          } else if (
            !ctx.manualStop &&
            (ctx.runtime.status === "pairing_ready" || ctx.runtime.status === "qr_ready")
          ) {
            cleanupOldSocket(activeSock);
            ctx.sock = null;
            setSessionRuntime(ctx, {
              status: "error",
              pairingCode: null,
              qrDataUrl: null,
              lastDisconnectCode: statusCode ?? null,
              lastError: `WhatsApp socket closed (code ${statusCode || "unknown"}). Click Generate ALD Code to retry.`,
            });
          } else {
            cleanupOldSocket(activeSock);
            ctx.sock = null;
            setSessionRuntime(ctx, {
              status: "error",
              qrDataUrl: null,
              pairingCode: null,
              lastDisconnectCode: statusCode ?? null,
              lastError: cleanPairingPhone
                ? `WhatsApp connection closed before pairing code arrived (code ${statusCode || "network"}). Tap Generate ALD Code to try again.`
                : null,
            });
          }
          resolvePairingWait?.();
        }
      });

    activeSock.ev.on("messages.update", async (updates) => {
      for (const item of updates) {
        try {
          const jid = item.key?.remoteJid || "";
          const targetMsgId = item.key?.id || "";
          if (!jid || !targetMsgId || jid === "status@broadcast") continue;
          const isGroup = jid.endsWith("@g.us");
          const altJid = (item.key as { remoteJidAlt?: string } | undefined)?.remoteJidAlt;

          const isRevoke =
            item.update?.messageStubType === WAMessageStubType.REVOKE ||
            item.update?.message === null;

          if (isRevoke) {
            await dispatchRevokeNotification(ctx, activeSock, {
              waMessageId: targetMsgId,
              chatJid: jid,
              altChatJid: altJid,
              isGroup,
            });
            continue;
          }

          const editedInner = item.update?.message?.editedMessage?.message;
          if (editedInner) {
            const newText = extractTextFromWaMessage({
              key: item.key,
              message: editedInner,
            } as WAMessage).trim();
            if (newText) {
              const editAlert = await recordMessageEditEvent({
                waMessageId: targetMsgId,
                chatJid: jid,
                altChatJid: altJid,
                isGroup,
                newText,
              });
              if (editAlert) {
                const sent = await activeSock.sendMessage(jid, { text: editAlert.alertText });
                trackSentId(ctx, sent?.key?.id);
              }
            }
          }
        } catch (err) {
          await logError("wa_md_messages_update", err);
        }
      }
    });

    activeSock.ev.on("messages.upsert", async (upsert) => {
      const settings = await getSettingsMap();
      const nowMs = Date.now();
      for (const msg of upsert.messages) {
        rememberMessageForRetry(msg.key?.id, msg.message);
        // Skip stale offline history bursts (>10m old) so reconnect never chokes the socket
        if (upsert.type !== "notify") {
          const tsSec = Number(msg.messageTimestamp || 0);
          if (tsSec > 0 && nowMs - tsSec * 1000 > 10 * 60 * 1000) {
            continue;
          }
        }
        // Dispatch every message concurrently for sub-second multi-chat responsiveness
        void handleInboundMessage(ctx, activeSock, msg, upsert.type, settings);
      }
    });

    activeSock.ev.on("group-participants.update", async (ev) => {
      try {
        const [settings, grp] = await Promise.all([
          getSettingsMap(),
          getOrCreateGroupPolicy(ev.id),
        ]);
        const welcomeOverride = settings[`welcome_group:${ev.id}`];
        const goodbyeOverride = settings[`goodbye_group:${ev.id}`];
        const isWelcomeOn =
          welcomeOverride === "true" ||
          (welcomeOverride !== "false" && settings.welcome_enabled === "true" && grp.welcome_enabled === 1);
        const isGoodbyeOn =
          goodbyeOverride === "true" ||
          (goodbyeOverride !== "false" && settings.goodbye_enabled === "true" && grp.goodbye_enabled === 1);

        let template = "";
        if (ev.action === "add" && isWelcomeOn) {
          template = settings.welcome_message || "Welcome {user} to {group}!";
        } else if (ev.action === "remove" && isGoodbyeOn) {
          template = settings.goodbye_message || "Goodbye {user} from {group}!";
        }
        if (!template) return;

        const participantJids = (ev.participants || [])
          .map((p) => (typeof p === "string" ? p : p.id))
          .filter(Boolean);
        const userTags = participantJids.map((j) => `@${j.split(":")[0].split("@")[0]}`).join(", ");
        const snap = await getGroupAdminSnapshot(activeSock, ev.id);
        const rendered = template
          .replace(/\{user\}/gi, userTags || "Member")
          .replace(/\{group\}/gi, snap.subject || "this group");

        const sent = await activeSock.sendMessage(ev.id, {
          text: rendered,
          mentions: participantJids,
        });
        trackSentId(ctx, sent?.key?.id);
        maybeAutoReactToBotMessage(ctx, activeSock, ev.id, sent?.key, settings);
      } catch (err) {
        await logError("wa_md_group_event", err);
      }
    });

    activeSock.ev.on("call", async (calls) => {
      try {
        const settings = await getSettingsMap();
        if (settings.anticall !== "true") return;
        for (const call of calls) {
          if (call.status !== "offer" || !call.from || !call.id) continue;
          await activeSock.rejectCall(call.id, call.from).catch(() => {});
          if (settings.anticallmsg === "true" && settings.anticallmsg_text) {
            const now = Date.now();
            const lastAt = antiCallMsgCooldowns.get(call.from) || 0;
            if (now - lastAt > 60_000) {
              antiCallMsgCooldowns.set(call.from, now);
              const sent = await activeSock.sendMessage(call.from, {
                text: settings.anticallmsg_text,
              });
              trackSentId(ctx, sent?.key?.id);
            }
          }
        }
      } catch (err) {
        await logError("wa_md_anticall", err);
      }
    });

    if (pairingWaitPromise) {
      await pairingWaitPromise;
    }

    return { state: { ...ctx.runtime }, clientToken: ctx.clientToken };
    } catch (err) {
      await logError("wa_md_start", err);
      ctx.connectingSince = null;
      setSessionRuntime(ctx, {
        status: "error",
        lastError: err instanceof Error ? err.message : "Failed to start WhatsApp MD",
      });
      return { state: { ...ctx.runtime }, clientToken: ctx.clientToken };
    }
  })();

  startingPromises.set(resolvedSessionId, startPromise);
  try {
    return await startPromise;
  } finally {
    if (startingPromises.get(resolvedSessionId) === startPromise) {
      startingPromises.delete(resolvedSessionId);
    }
  }
}

export async function startWhatsAppMd(options?: {
  pairingPhone?: string;
  resetSession?: boolean;
}): Promise<WaMdRuntimeState> {
  const { state } = await startWhatsAppSession({
    sessionId: options?.pairingPhone ? `n_${normalizeWaPairingPhone(options.pairingPhone)}` : "primary",
    pairingPhone: options?.pairingPhone,
    resetSession: options?.resetSession,
  });
  return state;
}

export async function stopWhatsAppSession(
  sessionId: string,
  logout = false
): Promise<WaMdRuntimeState> {
  const cleanId = sanitizeSessionId(sessionId);
  const ctx = sessions.get(cleanId);
  if (!ctx) {
    return getWhatsAppMdStatus();
  }

  ctx.manualStop = true;
  if (ctx.reconnectTimer) {
    clearTimeout(ctx.reconnectTimer);
    ctx.reconnectTimer = null;
  }

  if (ctx.sock) {
    try {
      if (logout) {
        await ctx.sock.logout();
      } else {
        ctx.sock.end(undefined);
      }
    } catch {
      // Ignore socket close failure
    }
    ctx.sock = null;
  }

  if (logout) {
    await removeSessionAuthBackup(cleanId);
    if (fs.existsSync(ctx.authDir)) {
      fs.rmSync(ctx.authDir, { recursive: true, force: true });
    }
    sessions.delete(cleanId);
    return {
      ...ctx.runtime,
      status: "logged_out",
      qrDataUrl: null,
      pairingCode: null,
      connectedPhone: null,
      connectedName: null,
      uptimeStartedAt: null,
      lastError: null,
    };
  }

  setSessionRuntime(ctx, {
    status: "disconnected",
    qrDataUrl: null,
    pairingCode: null,
    uptimeStartedAt: null,
    lastError: null,
  });
  return { ...ctx.runtime };
}

export async function stopWhatsAppMd(logout = false): Promise<WaMdRuntimeState> {
  const firstConnected = Array.from(sessions.values()).find(
    (s) => s.runtime.status === "connected"
  );
  const targetId = firstConnected?.sessionId || Array.from(sessions.keys())[0] || "primary";
  return stopWhatsAppSession(targetId, logout);
}

export async function sendWhatsAppMdText(
  toPhone: string,
  text: string,
  sessionId?: string
): Promise<{ ok: boolean; error?: string }> {
  const target = sessionId
    ? sessions.get(sanitizeSessionId(sessionId))
    : Array.from(sessions.values()).find((s) => s.runtime.status === "connected");

  if (!target || !target.sock || target.runtime.status !== "connected") {
    return {
      ok: false,
      error: "WhatsApp Linked Device is not currently connected.",
    };
  }
  const clean = normalizeWaPairingPhone(toPhone);
  if (!clean) return { ok: false, error: "Invalid phone number." };
  const jid = `${clean}@s.whatsapp.net`;
  const sent = await target.sock.sendMessage(jid, { text });
  trackSentId(target, sent?.key?.id);
  return { ok: true };
}

export async function sendWhatsAppMdDocument(params: {
  toPhone?: string;
  buffer: Buffer;
  fileName: string;
  mimetype: string;
  caption?: string;
  sessionId?: string;
}): Promise<{ ok: boolean; sentTo?: string; error?: string }> {
  const target = params.sessionId
    ? sessions.get(sanitizeSessionId(params.sessionId))
    : Array.from(sessions.values()).find((s) => s.runtime.status === "connected");

  if (!target || !target.sock || target.runtime.status !== "connected") {
    return {
      ok: false,
      error: "No WhatsApp Linked Device is currently connected.",
    };
  }
  const clean = params.toPhone
    ? normalizeWaPairingPhone(params.toPhone)
    : target.runtime.connectedPhone
    ? normalizeWaPairingPhone(target.runtime.connectedPhone)
    : "";
  const jid = clean ? `${clean}@s.whatsapp.net` : getSelfJid(target, target.sock);
  if (!jid) return { ok: false, error: "Target WhatsApp number could not be resolved." };

  const sent = await target.sock.sendMessage(jid, {
    document: params.buffer,
    mimetype: params.mimetype,
    fileName: params.fileName,
    caption: params.caption,
  });
  trackSentId(target, sent?.key?.id);
  return { ok: true, sentTo: jid.split("@")[0] };
}

function migrateLegacySessionIfPresent(): void {
  const legacyCreds = path.join(LEGACY_SESSION_DIR, "creds.json");
  if (!fs.existsSync(legacyCreds)) return;
  fs.mkdirSync(SESSIONS_ROOT, { recursive: true });
  const primaryDir = path.join(SESSIONS_ROOT, "primary");
  if (!fs.existsSync(path.join(primaryDir, "creds.json"))) {
    try {
      fs.cpSync(LEGACY_SESSION_DIR, primaryDir, { recursive: true });
    } catch {
      // Non-fatal
    }
  }
}

export async function autoResumeWhatsAppMdIfLinked(): Promise<void> {
  migrateLegacySessionIfPresent();
  fs.mkdirSync(SESSIONS_ROOT, { recursive: true });
  await restoreMissingSessionsFromDb();

  const entries = fs.readdirSync(SESSIONS_ROOT, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);

  for (let i = 0; i < dirs.length; i++) {
    const id = dirs[i];
    const credsPath = path.join(SESSIONS_ROOT, id, "creds.json");
    if (!fs.existsSync(credsPath)) continue;
    try {
      const creds = JSON.parse(fs.readFileSync(credsPath, "utf8")) as { registered?: boolean };
      if (creds.registered) {
        if (i > 0) await new Promise((r) => setTimeout(r, 250));
        void startWhatsAppSession({ sessionId: id }).catch((err) =>
          logError("wa_md_autoresume_session", err)
        );
      }
    } catch {
      // Ignore corrupt creds
    }
  }

  // 24/7 Smart Watchdog (20s): only intervenes when a socket is genuinely closed or wedged
  if (!watchdogStarted) {
    watchdogStarted = true;
    setInterval(() => {
      if (isGlobalShuttingDown) return;
      for (const ctx of sessions.values()) {
        if (ctx.manualStop) continue;
        if (startingPromises.has(ctx.sessionId) || ctx.reconnectTimer) continue;

        if (ctx.runtime.status === "connected") {
          if (ctx.lastConnectOpenAt && Date.now() - ctx.lastConnectOpenAt < 15_000) {
            ctx.staleWsStrikes = 0;
            continue;
          }
          const wsState = (
            ctx.sock as unknown as {
              ws?: { isOpen?: boolean; isClosed?: boolean; isConnecting?: boolean };
            } | null
          )?.ws;
          if (ctx.sock && (wsState?.isOpen === true || wsState?.isConnecting === true)) {
            ctx.staleWsStrikes = 0;
            continue;
          }
          ctx.staleWsStrikes = (ctx.staleWsStrikes || 0) + 1;
          if (wsState?.isClosed !== true && ctx.staleWsStrikes < 2) {
            continue;
          }
          // Confirmed dead/closed socket without close event: recycle cleanly
          ctx.staleWsStrikes = 0;
          cleanupOldSocket(ctx.sock);
          ctx.sock = null;
          setSessionRuntime(ctx, {
            status: "connecting",
            lastError: "Detected closed socket; auto-recovering connection...",
          });
          ctx.connectingSince = Date.now();
        } else if (
          ctx.runtime.status === "qr_ready" ||
          ctx.runtime.status === "pairing_ready" ||
          ctx.runtime.status === "logged_out"
        ) {
          continue;
        }
        // If stuck in "connecting" without an active reconnectTimer for > 55s, recover it
        if (ctx.runtime.status === "connecting") {
          if (ctx.connectingSince && Date.now() - ctx.connectingSince < 55_000) {
            continue;
          }
        }
        const credsPath = path.join(ctx.authDir, "creds.json");
        if (fs.existsSync(credsPath)) {
          try {
            const creds = JSON.parse(fs.readFileSync(credsPath, "utf8")) as {
              registered?: boolean;
            };
            if (creds.registered) {
              void startWhatsAppSession({ sessionId: ctx.sessionId }).catch(() => {});
            }
          } catch {
            // Ignore
          }
        }
      }
    }, 20_000);

    // Always-On WhatsApp Presence Heartbeat (45s): keeps "online" visible even when mobile WhatsApp is closed
    setInterval(() => {
      void getSettingsMap()
        .then((s) => {
          if (s.alwayson_enabled !== "true" && s.online !== "true") return;
          for (const ctx of sessions.values()) {
            const wsOpen = (ctx.sock as unknown as { ws?: { isOpen?: boolean } } | null)?.ws?.isOpen;
            if (ctx.sock && ctx.runtime.status === "connected" && wsOpen !== false) {
              void ctx.sock.sendPresenceUpdate("available").catch(() => {});
            }
          }
        })
        .catch(() => {});
    }, 45_000);
  }
}

export async function shutdownWhatsAppSessionsGracefully(): Promise<void> {
  isGlobalShuttingDown = true;
  for (const ctx of sessions.values()) {
    ctx.manualStop = true;
    if (ctx.reconnectTimer) {
      clearTimeout(ctx.reconnectTimer);
      ctx.reconnectTimer = null;
    }
    const timer = backupTimers.get(ctx.sessionId);
    if (timer) {
      clearTimeout(timer);
      backupTimers.delete(ctx.sessionId);
    }
    try {
      await ctx.credsWriteQueue;
      await backupSessionAuthToDb(ctx.sessionId, ctx.authDir);
    } catch {
      // Non-fatal shutdown flush
    }
    if (ctx.sock) {
      cleanupOldSocket(ctx.sock);
      ctx.sock = null;
    }
    if (ctx.runtime.status === "connected" || ctx.runtime.status === "connecting") {
      setSessionRuntime(ctx, {
        status: "disconnected",
        lastError: "Server shutting down cleanly (session credentials preserved).",
      });
    }
  }
}

