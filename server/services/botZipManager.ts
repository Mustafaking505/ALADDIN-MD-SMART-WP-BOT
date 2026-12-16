import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { z } from "zod";
import { setCachedServerProfileId } from "../config/serverProfiles.ts";
import { getDb, getSettingsMap, invalidateSettingsCache, setSetting } from "../db/client.ts";
import { invalidateBotEngineCaches } from "../bot/engine.ts";
import { invalidateMenuMediaCache, warmMenuMediaCache } from "./phonkMenu.ts";
import {
  applyAlwaysOnPresenceToActiveSessions,
  autoResumeWhatsAppMdIfLinked,
  getPublicSessionsOverview,
} from "./whatsappMd.ts";

const MAX_ZIP_FILES = 800;
const MAX_UNCOMPRESSED_BYTES = 80 * 1024 * 1024; // 80 MB decompression bomb guard

const ALLOWED_ROOT_FILES = new Set([
  ".env.example",
  ".gitignore",
  "README.md",
  "favicon.ico",
  "index.html",
  "metadata.json",
  "package.json",
  "server.ts",
  "tsconfig.json",
  "vite.config.ts",
]);

const ALLOWED_TOP_DIRS = new Set(["server", "src", "public"]);

const ALLOWED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".css",
  ".html",
  ".md",
  ".txt",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".ico",
  ".mp3",
  ".wav",
  ".ogg",
]);

const PROTECTED_SETTING_KEYS = new Set([
  "admin_passcode_hash",
  "admin_passcode_salt",
  "wa_connect_passcode_hash",
  "wa_connect_passcode_salt",
  "learned_public_origin",
]);

const backupPayloadSchema = z.object({
  bot: z.string().optional(),
  settings: z.array(z.object({ key: z.string().min(1).max(120), value: z.string().max(10000) })).optional(),
  customCommands: z
    .array(
      z.object({
        trigger: z.string().min(1).max(60),
        response: z.string().max(15000),
        category: z.string().max(60).optional(),
        handler_type: z.string().max(40).optional(),
        handler_code: z.string().max(30000).optional(),
        api_url: z.string().max(1000).optional(),
        vip_only: z.number().optional(),
        enabled: z.number().optional(),
      })
    )
    .optional(),
  autoReplies: z
    .array(
      z.object({
        keyword: z.string().min(1).max(120),
        response: z.string().max(10000),
        match_type: z.string().max(20).optional(),
        language: z.string().max(20).optional(),
        enabled: z.number().optional(),
      })
    )
    .optional(),
});

export interface BotZipImportResult {
  ok: true;
  filesRestored: number;
  skippedEntries: number;
  settingsRestored: number;
  commandsRestored: number;
  autoRepliesRestored: number;
  sourceUpdated: boolean;
  connectedDevices: number;
  totalSessions: number;
  message: string;
}

function isDisallowedSegment(seg: string): boolean {
  const lower = seg.toLowerCase();
  if (!seg || seg === "." || seg === "..") return true;
  if (seg.includes("\0")) return true;
  if (lower === "node_modules" || lower === ".git" || lower === "dist" || lower === ".aistudio" || lower === "data") {
    return true;
  }
  if (lower.startsWith(".env") && lower !== ".env.example") return true;
  return false;
}

function isDisallowedExtension(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (
    lower.endsWith(".db") ||
    lower.endsWith(".db-wal") ||
    lower.endsWith(".db-shm") ||
    lower.endsWith(".sqlite") ||
    lower.endsWith(".log") ||
    lower.endsWith(".zip")
  ) {
    return true;
  }
  const ext = path.posix.extname(lower);
  if (!ext) {
    return lower !== ".gitignore" && lower !== ".env.example";
  }
  return !ALLOWED_EXTENSIONS.has(ext);
}

function detectWrapperPrefix(rawPaths: string[]): string {
  const firstSegments = new Set<string>();
  for (const p of rawPaths) {
    const clean = p.replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = clean.split("/").filter(Boolean);
    if (parts.length < 2) return "";
    firstSegments.add(parts[0]);
    if (firstSegments.size > 1) return "";
  }
  const candidate = Array.from(firstSegments)[0] || "";
  if (!candidate || ALLOWED_TOP_DIRS.has(candidate) || isDisallowedSegment(candidate)) {
    return "";
  }
  return `${candidate}/`;
}

export async function importAndRunBotZipBuffer(zipBuffer: Buffer): Promise<BotZipImportResult> {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.byteLength < 22) {
    throw new Error("Uploaded file is empty or not a valid .zip archive.");
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBuffer);
  } catch {
    throw new Error("Invalid or corrupted .zip archive. Please upload a valid bot .zip file.");
  }

  const fileEntries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (fileEntries.length === 0) {
    throw new Error("The uploaded ZIP archive contains no files.");
  }
  if (fileEntries.length > MAX_ZIP_FILES) {
    throw new Error(`ZIP archive contains too many entries (${fileEntries.length} > ${MAX_ZIP_FILES}).`);
  }

  const wrapperPrefix = detectWrapperPrefix(fileEntries.map((e) => e.name));
  const rootDir = path.resolve(process.cwd());

  const stagedFiles: Array<{ relPath: string; targetAbs: string; buf: Buffer }> = [];
  const backupJsonCandidates: z.infer<typeof backupPayloadSchema>[] = [];
  let totalUncompressedBytes = 0;
  let skippedEntries = 0;

  for (const entry of fileEntries) {
    // Reject symlinks stored inside archive metadata
    if (typeof entry.unixPermissions === "number" && (entry.unixPermissions & 0o170000) === 0o120000) {
      throw new Error(`Security block: symlink entry detected (${entry.name}).`);
    }

    const rawUnix = entry.name.replace(/\\/g, "/");
    if (rawUnix.includes("\0") || rawUnix.startsWith("/") || /^[a-zA-Z]:/.test(rawUnix)) {
      throw new Error(`Security block: unsafe path detected in ZIP (${entry.name}).`);
    }
    if (rawUnix.split("/").some((seg) => seg === "..")) {
      throw new Error(`Security block: path traversal ('..') detected in ZIP (${entry.name}).`);
    }

    const unwrapped =
      wrapperPrefix && rawUnix.startsWith(wrapperPrefix)
        ? rawUnix.slice(wrapperPrefix.length)
        : rawUnix;
    const normalizedRel = path.posix.normalize(unwrapped).replace(/^\/+/, "");
    if (!normalizedRel || normalizedRel === "." || normalizedRel.startsWith("..")) {
      skippedEntries++;
      continue;
    }

    const segments = normalizedRel.split("/");
    if (segments.some(isDisallowedSegment)) {
      skippedEntries++;
      continue;
    }

    const buf = await entry.async("nodebuffer");
    totalUncompressedBytes += buf.byteLength;
    if (totalUncompressedBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new Error("ZIP uncompressed content exceeds the 80 MB safety limit.");
    }

    const baseName = segments[segments.length - 1];
    // Allow optional bot backup JSON anywhere at top-level or backup/*.json
    if (
      baseName.toLowerCase().endsWith(".json") &&
      (segments.length === 1 || /backup|settings|commands/i.test(baseName)) &&
      baseName !== "package.json" &&
      baseName !== "tsconfig.json" &&
      baseName !== "metadata.json"
    ) {
      try {
        const parsedJson = JSON.parse(buf.toString("utf8"));
        const validated = backupPayloadSchema.safeParse(parsedJson);
        if (
          validated.success &&
          ((validated.data.settings && validated.data.settings.length > 0) ||
            (validated.data.customCommands && validated.data.customCommands.length > 0) ||
            (validated.data.autoReplies && validated.data.autoReplies.length > 0))
        ) {
          backupJsonCandidates.push(validated.data);
          continue;
        }
      } catch {
        // Not a JSON backup payload; treat as regular file check below
      }
    }

    if (isDisallowedExtension(baseName)) {
      skippedEntries++;
      continue;
    }

    const isAllowedTarget =
      segments.length === 1
        ? ALLOWED_ROOT_FILES.has(baseName)
        : ALLOWED_TOP_DIRS.has(segments[0]);

    if (!isAllowedTarget) {
      skippedEntries++;
      continue;
    }

    const targetAbs = path.resolve(rootDir, ...segments);
    if (!targetAbs.startsWith(rootDir + path.sep)) {
      throw new Error(`Security block: path escaped workspace (${normalizedRel}).`);
    }

    stagedFiles.push({ relPath: normalizedRel, targetAbs, buf });
  }

  if (stagedFiles.length === 0 && backupJsonCandidates.length === 0) {
    throw new Error(
      "No valid ALADDIN MD bot source files (server/, src/, public/) or backup JSON found inside this ZIP."
    );
  }

  // Write validated bot source/asset files cleanly
  let sourceUpdated = false;
  for (const item of stagedFiles) {
    await fs.promises.mkdir(path.dirname(item.targetAbs), { recursive: true });
    await fs.promises.writeFile(item.targetAbs, item.buf);
    if (item.relPath.startsWith("server/") || item.relPath.startsWith("src/")) {
      sourceUpdated = true;
    }
  }

  // Apply any validated JSON backup records into SQLite safely (preserving auth secrets)
  const db = getDb();
  const now = new Date().toISOString();
  let settingsRestored = 0;
  let commandsRestored = 0;
  let autoRepliesRestored = 0;

  for (const backup of backupJsonCandidates) {
    for (const s of backup.settings || []) {
      if (PROTECTED_SETTING_KEYS.has(s.key)) continue;
      await setSetting(s.key, s.value);
      settingsRestored++;
    }
    for (const c of backup.customCommands || []) {
      await db.execute({
        sql: `INSERT INTO custom_commands (trigger, response, category, handler_type, handler_code, api_url, vip_only, enabled, created_by, usage_count, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ZIP Deploy', 0, ?)
              ON CONFLICT(trigger) DO UPDATE SET
                response = excluded.response,
                category = excluded.category,
                handler_type = excluded.handler_type,
                handler_code = excluded.handler_code,
                api_url = excluded.api_url,
                vip_only = excluded.vip_only,
                enabled = excluded.enabled,
                updated_at = excluded.updated_at`,
        args: [
          c.trigger.toLowerCase(),
          c.response,
          c.category || "Custom",
          c.handler_type || "template",
          c.handler_code || "",
          c.api_url || "",
          c.vip_only ?? 0,
          c.enabled ?? 1,
          now,
        ],
      });
      commandsRestored++;
    }
    for (const ar of backup.autoReplies || []) {
      await db.execute({
        sql: `INSERT OR IGNORE INTO auto_replies (keyword, response, match_type, language, enabled, created_at)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [
          ar.keyword.toLowerCase(),
          ar.response,
          ar.match_type || "contains",
          ar.language || "en",
          ar.enabled ?? 1,
          now,
        ],
      });
      autoRepliesRestored++;
    }
  }

  // Hot-refresh caches, media, server profile, and active WhatsApp Multi-Device sessions
  invalidateSettingsCache();
  invalidateBotEngineCaches();
  invalidateMenuMediaCache();
  const latestSettings = await getSettingsMap();
  if (latestSettings.active_server_profile) {
    setCachedServerProfileId(latestSettings.active_server_profile);
  }
  await applyAlwaysOnPresenceToActiveSessions(latestSettings.alwayson_enabled === "true").catch(() => {});
  void warmMenuMediaCache().catch(() => {});
  void autoResumeWhatsAppMdIfLinked().catch(() => {});

  const overview = getPublicSessionsOverview();
  const parts: string[] = [];
  if (stagedFiles.length > 0) {
    parts.push(`${stagedFiles.length} bot file(s) deployed`);
  }
  if (settingsRestored > 0) parts.push(`${settingsRestored} setting(s)`);
  if (commandsRestored > 0) parts.push(`${commandsRestored} command(s)`);
  if (autoRepliesRestored > 0) parts.push(`${autoRepliesRestored} auto-reply rule(s)`);

  return {
    ok: true,
    filesRestored: stagedFiles.length,
    skippedEntries,
    settingsRestored,
    commandsRestored,
    autoRepliesRestored,
    sourceUpdated,
    connectedDevices: overview.connectedCount,
    totalSessions: overview.totalSessions,
    message: `Bot ZIP deployed & activated cleanly (${parts.join(", ")}). Caches refreshed and ${overview.connectedCount} WhatsApp device(s) kept online.`,
  };
}
