import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb, getSettingsMap, logError } from "../db/client.ts";

const RETAINED_MEDIA_DIR = path.resolve(process.cwd(), "data/retained_media");
const HOSTED_MEDIA_DIR = path.resolve(process.cwd(), "data/hosted_media");
const MAX_RETAINED_MEDIA_BYTES = 20 * 1024 * 1024; // 20 MB safety cap for videos/images
const groupPolicyCache = new Map<string, { policy: GroupPolicy; cachedAt: number }>();
const inFlightGroupPolicyLoads = new Map<string, Promise<GroupPolicy>>();
const GROUP_POLICY_CACHE_TTL_MS = 180_000;

interface RecentRetainedEntry {
  waMessageId: string;
  chatJid: string;
  isGroup: boolean;
  senderPhone: string;
  senderName: string;
  msgType: string;
  body: string;
  mediaBuffer?: Buffer;
  mediaExt: string;
  deleted: boolean;
}
const recentRetentionCache = new Map<string, RecentRetainedEntry>();

function cacheRecentRetention(entry: RecentRetainedEntry) {
  recentRetentionCache.set(entry.waMessageId, entry);
  if (recentRetentionCache.size > 120) {
    const oldest = recentRetentionCache.keys().next().value;
    if (oldest) recentRetentionCache.delete(oldest);
  }
}

export interface GroupPolicy {
  jid: string;
  name: string;
  welcome_enabled: number;
  goodbye_enabled: number;
  antilink: number;
  antispam: number;
  antibadword: number;
  badwords: string[];
  antitag: number;
  antibot: number;
  muted: number;
  antidelete: number;
  antiedit: number;
  updated_at: string;
}

const DEFAULT_BADWORDS = ["spamlink", "scam", "phishing"];

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function resolveInsideDir(baseDir: string, relFile: string): string | null {
  const clean = path.basename(relFile);
  if (!clean) return null;
  const resolved = path.resolve(baseDir, clean);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

export async function getOrCreateGroupPolicy(
  jid: string,
  name?: string
): Promise<GroupPolicy> {
  const cached = groupPolicyCache.get(jid);
  if (cached && Date.now() - cached.cachedAt < GROUP_POLICY_CACHE_TTL_MS) {
    if (!name || name === cached.policy.name) {
      return cached.policy;
    }
  }

  const inFlight = inFlightGroupPolicyLoads.get(jid);
  if (inFlight && !name) return inFlight;

  const loadPromise = (async (): Promise<GroupPolicy> => {
    const db = getDb();
    const now = new Date().toISOString();
    const res = await db.execute({
      sql: `SELECT * FROM groups WHERE jid = ?`,
      args: [jid],
    });

    if (res.rows.length > 0) {
      const r = res.rows[0];
      if (name && name !== String(r.name)) {
        void db
          .execute({
            sql: `UPDATE groups SET name = ?, updated_at = ? WHERE jid = ?`,
            args: [name.slice(0, 120), now, jid],
          })
          .catch(() => {});
      }
      let badwords: string[] = DEFAULT_BADWORDS;
      try {
        const parsed = JSON.parse(String(r.badwords_json || "[]")) as string[];
        if (Array.isArray(parsed) && parsed.length > 0) badwords = parsed;
      } catch {
        badwords = DEFAULT_BADWORDS;
      }
      const policy: GroupPolicy = {
        jid: String(r.jid),
        name: name || String(r.name || jid),
        welcome_enabled: Number(r.welcome_enabled ?? 1),
        goodbye_enabled: Number(r.goodbye_enabled ?? 1),
        antilink: Number(r.antilink ?? 0),
        antispam: Number(r.antispam ?? 0),
        antibadword: Number(r.antibadword ?? 0),
        badwords,
        antitag: Number(r.antitag ?? 0),
        antibot: Number(r.antibot ?? 0),
        muted: Number(r.muted ?? 0),
        antidelete: Number(r.antidelete ?? 0),
        antiedit: Number(r.antiedit ?? 0),
        updated_at: String(r.updated_at),
      };
      groupPolicyCache.set(jid, { policy, cachedAt: Date.now() });
      return policy;
    }

    await db.execute({
      sql: `INSERT OR IGNORE INTO groups (jid, name, welcome_enabled, goodbye_enabled, antilink, antispam, antibadword, badwords_json, antitag, antibot, muted, antidelete, antiedit, updated_at)
            VALUES (?, ?, 1, 1, 0, 0, 0, ?, 0, 0, 0, 0, 0, ?)`,
      args: [jid, (name || jid).slice(0, 120), JSON.stringify(DEFAULT_BADWORDS), now],
    });

    const policy: GroupPolicy = {
      jid,
      name: name || jid,
      welcome_enabled: 1,
      goodbye_enabled: 1,
      antilink: 0,
      antispam: 0,
      antibadword: 0,
      badwords: DEFAULT_BADWORDS,
      antitag: 0,
      antibot: 0,
      muted: 0,
      antidelete: 0,
      antiedit: 0,
      updated_at: now,
    };
    groupPolicyCache.set(jid, { policy, cachedAt: Date.now() });
    return policy;
  })();

  if (!name) {
    inFlightGroupPolicyLoads.set(jid, loadPromise);
  }
  try {
    return await loadPromise;
  } finally {
    if (inFlightGroupPolicyLoads.get(jid) === loadPromise) {
      inFlightGroupPolicyLoads.delete(jid);
    }
  }
}

export async function updateGroupPolicy(
  jid: string,
  patch: Partial<{
    name: string;
    welcome_enabled: number;
    goodbye_enabled: number;
    antilink: number;
    antispam: number;
    antibadword: number;
    badwords: string[];
    antitag: number;
    antibot: number;
    muted: number;
    antidelete: number;
    antiedit: number;
  }>
): Promise<GroupPolicy> {
  const current = await getOrCreateGroupPolicy(jid, patch.name);
  const db = getDb();
  const now = new Date().toISOString();

  const next: GroupPolicy = {
    ...current,
    ...patch,
    badwords: patch.badwords ?? current.badwords,
    updated_at: now,
  };

  await db.execute({
    sql: `UPDATE groups
          SET name = ?, welcome_enabled = ?, goodbye_enabled = ?, antilink = ?, antispam = ?,
              antibadword = ?, badwords_json = ?, antitag = ?, antibot = ?, muted = ?,
              antidelete = ?, antiedit = ?, updated_at = ?
          WHERE jid = ?`,
    args: [
      next.name.slice(0, 120),
      next.welcome_enabled,
      next.goodbye_enabled,
      next.antilink,
      next.antispam,
      next.antibadword,
      JSON.stringify(next.badwords),
      next.antitag,
      next.antibot,
      next.muted,
      next.antidelete,
      next.antiedit,
      now,
      jid,
    ],
  });

  groupPolicyCache.set(jid, { policy: next, cachedAt: Date.now() });
  return next;
}

export async function isRetentionActiveForChat(
  chatJid: string,
  isGroup: boolean
): Promise<{ antiDelete: boolean; antiEdit: boolean }> {
  const settings = await getSettingsMap();
  const globalEdit = settings.antiedit_enabled === "true";

  if (isGroup) {
    const grp = await getOrCreateGroupPolicy(chatJid);
    // antidelete: 0 = inherit global antidelete_gc, 1 = explicitly ON, 2 = explicitly OFF
    const antiDelete =
      grp.antidelete === 1
        ? true
        : grp.antidelete === 2
        ? false
        : settings.antidelete_gc === "true";
    const antiEdit =
      grp.antiedit === 1
        ? true
        : grp.antiedit === 2
        ? false
        : globalEdit;
    return { antiDelete, antiEdit };
  }

  return {
    antiDelete: settings.antidelete_pm === "true",
    antiEdit: globalEdit,
  };
}

function getExtensionForMedia(msgType: string, mime?: string): string {
  const m = (mime || "").toLowerCase();
  if (m.includes("png")) return ".png";
  if (m.includes("webp") || msgType === "sticker") return ".webp";
  if (m.includes("mp4") || msgType === "video") return ".mp4";
  if (m.includes("ogg") || m.includes("opus")) return ".ogg";
  if (m.includes("mpeg") || m.includes("mp3")) return ".mp3";
  if (m.includes("wav")) return ".wav";
  if (m.includes("pdf")) return ".pdf";
  if (m.includes("zip")) return ".zip";
  if (msgType === "audio") return ".ogg";
  if (msgType === "document") return ".bin";
  return ".jpg";
}

export async function recordMessageForRetention(params: {
  waMessageId: string;
  chatJid: string;
  isGroup: boolean;
  senderPhone: string;
  senderName: string;
  msgType: string;
  body: string;
  mediaBuffer?: Buffer;
  mediaMimeType?: string;
}): Promise<void> {
  if (!params.waMessageId) return;
  try {
    const active = await isRetentionActiveForChat(params.chatJid, params.isGroup);
    if (!active.antiDelete && !active.antiEdit) return;

    const ext = getExtensionForMedia(params.msgType, params.mediaMimeType);
    const usableBuffer =
      active.antiDelete &&
      params.mediaBuffer &&
      params.mediaBuffer.byteLength > 0 &&
      params.mediaBuffer.byteLength <= MAX_RETAINED_MEDIA_BYTES
        ? params.mediaBuffer
        : undefined;

    if (active.antiDelete) {
      cacheRecentRetention({
        waMessageId: params.waMessageId,
        chatJid: params.chatJid,
        isGroup: params.isGroup,
        senderPhone: params.senderPhone,
        senderName: params.senderName,
        msgType: params.msgType,
        body: params.body,
        mediaBuffer: usableBuffer,
        mediaExt: ext,
        deleted: false,
      });
    }

    let mediaPath = "";
    let mediaNote = "";
    if (usableBuffer) {
      ensureDir(RETAINED_MEDIA_DIR);
      const file = `${crypto.randomBytes(8).toString("hex")}${ext}`;
      const dest = path.resolve(RETAINED_MEDIA_DIR, file);
      await fs.promises.writeFile(dest, usableBuffer);
      mediaPath = file;
    } else if (
      active.antiDelete &&
      params.mediaBuffer &&
      params.mediaBuffer.byteLength > MAX_RETAINED_MEDIA_BYTES
    ) {
      mediaNote = " (media exceeded 20 MB retention limit)";
    }

    const db = getDb();
    await db.execute({
      sql: `INSERT INTO message_history
              (wa_message_id, chat_jid, is_group, sender_phone, sender_name, msg_type, body, media_path, edit_history_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?)`,
      args: [
        params.waMessageId,
        params.chatJid,
        params.isGroup ? 1 : 0,
        params.senderPhone,
        params.senderName.slice(0, 80),
        params.msgType,
        `${params.body}${mediaNote}`.slice(0, 2000),
        mediaPath,
        new Date().toISOString(),
      ],
    });
  } catch (err) {
    await logError("retention_record", err);
  }
}

export async function recordMessageEditEvent(params: {
  waMessageId: string;
  chatJid: string;
  altChatJid?: string;
  isGroup: boolean;
  newText: string;
}): Promise<{ alertText: string } | null> {
  try {
    const active = await isRetentionActiveForChat(params.chatJid, params.isGroup);
    if (!active.antiEdit) return null;

    const db = getDb();
    const alt = params.altChatJid || params.chatJid;
    let res = await db.execute({
      sql: `SELECT * FROM message_history WHERE wa_message_id = ? AND (chat_jid = ? OR chat_jid = ?) ORDER BY id DESC LIMIT 1`,
      args: [params.waMessageId, params.chatJid, alt],
    });
    if (res.rows.length === 0) {
      res = await db.execute({
        sql: `SELECT * FROM message_history WHERE wa_message_id = ? ORDER BY id DESC LIMIT 1`,
        args: [params.waMessageId],
      });
    }
    if (res.rows.length === 0) return null;

    const row = res.rows[0];
    const oldBody = String(row.body || "");
    if (!oldBody || oldBody === params.newText) return null;

    let history: Array<{ oldBody: string; editedAt: string }> = [];
    try {
      history = JSON.parse(String(row.edit_history_json || "[]"));
    } catch {
      history = [];
    }
    history.push({ oldBody, editedAt: new Date().toISOString() });

    await db.execute({
      sql: `UPDATE message_history SET body = ?, edit_history_json = ? WHERE id = ?`,
      args: [params.newText.slice(0, 2000), JSON.stringify(history), Number(row.id)],
    });

    const senderLabel = String(row.sender_name || row.sender_phone);
    const alertText = [
      `╭━━〔 ✏️ ᴀɴᴛɪ-ᴇᴅɪᴛ ᴀʟᴇʀᴛ 〕━━╮`,
      `┃ 💎 ᴏᴡɴᴇʀ: ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ`,
      `┃ 👤 sᴇɴᴅᴇʀ: ${senderLabel} (${String(row.sender_phone)})`,
      `┃ 📊 sᴛᴀᴛᴜs: ᴇᴅɪᴛ ᴅᴇᴛᴇᴄᴛᴇᴅ`,
      `╰━━━━━━━━━━━━━━━━━━━━╯`,
      ``,
      `*Original Message:*`,
      oldBody,
      ``,
      `*Edited To:*`,
      params.newText,
      ``,
      `⚡ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴀʟᴀᴅᴅɪɴ ᴍᴅ𝟽𝟿 👑`,
    ].join("\n");

    return { alertText };
  } catch (err) {
    await logError("retention_edit", err);
    return null;
  }
}

export async function handleMessageRevokeEvent(params: {
  waMessageId: string;
  chatJid: string;
  altChatJid?: string;
  isGroup: boolean;
}): Promise<{
  alertText: string;
  mediaBuffer?: Buffer;
  mediaExt?: string;
  msgType: string;
  targetChatJid: string;
} | null> {
  try {
    const active = await isRetentionActiveForChat(params.chatJid, params.isGroup);
    if (!active.antiDelete) return null;

    const memEntry = recentRetentionCache.get(params.waMessageId);
    const db = getDb();
    const alt = params.altChatJid || params.chatJid;
    let res = await db.execute({
      sql: `SELECT * FROM message_history WHERE wa_message_id = ? AND (chat_jid = ? OR chat_jid = ?) ORDER BY id DESC LIMIT 1`,
      args: [params.waMessageId, params.chatJid, alt],
    });
    if (res.rows.length === 0) {
      res = await db.execute({
        sql: `SELECT * FROM message_history WHERE wa_message_id = ? ORDER BY id DESC LIMIT 1`,
        args: [params.waMessageId],
      });
    }

    if (res.rows.length === 0 && !memEntry) return null;
    if (memEntry?.deleted) return null;

    let senderPhone = memEntry?.senderPhone || "";
    let senderName = memEntry?.senderName || "";
    let body = memEntry?.body || "[Media]";
    let msgType = memEntry?.msgType || "text";
    let targetChatJid = memEntry?.chatJid || params.chatJid;
    let mediaBuffer: Buffer | undefined = memEntry?.mediaBuffer;
    let mediaExt = memEntry?.mediaExt || "";
    let mediaMissingNote = "";

    if (res.rows.length > 0) {
      const row = res.rows[0];
      if (row.deleted_at) return null; // Already notified

      await db.execute({
        sql: `UPDATE message_history SET deleted_at = ? WHERE id = ?`,
        args: [new Date().toISOString(), Number(row.id)],
      });

      senderPhone = String(row.sender_phone || senderPhone);
      senderName = String(row.sender_name || senderPhone);
      body = String(row.body || body || "[Media]");
      msgType = String(row.msg_type || msgType || "text");
      targetChatJid = params.chatJid || String(row.chat_jid);

      const mediaFile = String(row.media_path || "");
      if (mediaFile && !mediaBuffer) {
        mediaExt = path.extname(mediaFile).toLowerCase();
        const resolved = resolveInsideDir(RETAINED_MEDIA_DIR, mediaFile);
        if (resolved && fs.existsSync(resolved)) {
          try {
            mediaBuffer = fs.readFileSync(resolved);
          } catch (readErr) {
            await logError("retention_read_media", readErr);
            mediaMissingNote = "\n⚠️ _Original media file could not be read from disk._";
          }
        } else {
          mediaMissingNote = "\n⚠️ _Original media file expired or is no longer on server._";
        }
      }
    } else if (memEntry) {
      memEntry.deleted = true;
    }

    if (memEntry) {
      memEntry.deleted = true;
    }

    const senderLabel = senderName || senderPhone;
    const chatLabel = targetChatJid.endsWith("@g.us")
      ? `Group (${targetChatJid.split("@")[0]})`
      : `Private (+${senderPhone})`;

    const alertText = [
      `╭━━〔 🛡️ ᴀɴᴛɪ-ᴅᴇʟᴇᴛᴇ ʀᴇᴄᴏᴠᴇʀʏ 〕━━╮`,
      `┃ 💎 ᴏᴡɴᴇʀ: ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ`,
      `┃ 👤 sᴇɴᴅᴇʀ: ${senderLabel} (${senderPhone})`,
      `┃ 💬 ᴄʜᴀᴛ: ${chatLabel}`,
      `┃ 🗂️ ᴛʏᴘᴇ: ${msgType.toUpperCase()}`,
      `┃ 📊 sᴛᴀᴛᴜs: ᴅᴇʟᴇᴛᴇᴅ ᴍᴇssᴀɢᴇ ʀᴇᴄᴏᴠᴇʀᴇᴅ`,
      `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
      ``,
      `*Recovered Content:*`,
      body + mediaMissingNote,
      ``,
      `⚡ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴀʟᴀᴅᴅɪɴ ᴍᴅ𝟽𝟿 👑`,
    ].join("\n");

    return { alertText, mediaBuffer, mediaExt, msgType, targetChatJid };
  } catch (err) {
    await logError("retention_revoke", err);
    return null;
  }
}

export async function purgeRetainedMessages(chatJid?: string): Promise<number> {
  const db = getDb();
  const rows = chatJid
    ? await db.execute({
        sql: `SELECT media_path FROM message_history WHERE chat_jid = ? AND media_path != ''`,
        args: [chatJid],
      })
    : await db.execute(`SELECT media_path FROM message_history WHERE media_path != ''`);

  for (const r of rows.rows) {
    const resolved = resolveInsideDir(RETAINED_MEDIA_DIR, String(r.media_path || ""));
    if (resolved && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  const res = chatJid
    ? await db.execute({ sql: `DELETE FROM message_history WHERE chat_jid = ?`, args: [chatJid] })
    : await db.execute(`DELETE FROM message_history`);
  return Number(res.rowsAffected || 0);
}

export async function cleanupExpiredMediaAndHistory(): Promise<void> {
  try {
    const settings = await getSettingsMap();
    const retentionHours = Math.max(1, Math.min(720, Number(settings.message_retention_hours || 24)));
    const cutoffIso = new Date(Date.now() - retentionHours * 3600000).toISOString();

    const db = getDb();
    const expiredRows = await db.execute({
      sql: `SELECT media_path FROM message_history WHERE created_at < ? AND media_path != ''`,
      args: [cutoffIso],
    });
    for (const r of expiredRows.rows) {
      const resolved = resolveInsideDir(RETAINED_MEDIA_DIR, String(r.media_path || ""));
      if (resolved && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {
          // Ignore file unlink failure
        }
      }
    }
    await db.execute({
      sql: `DELETE FROM message_history WHERE created_at < ?`,
      args: [cutoffIso],
    });

    // Hosted media TTL cleanup (.tourl temporary files)
    const hostedHours = Math.max(1, Math.min(720, Number(settings.hosted_media_ttl_hours || 72)));
    const hostedCutoffMs = Date.now() - hostedHours * 3600000;
    if (fs.existsSync(HOSTED_MEDIA_DIR)) {
      for (const file of fs.readdirSync(HOSTED_MEDIA_DIR)) {
        const resolved = resolveInsideDir(HOSTED_MEDIA_DIR, file);
        if (!resolved) continue;
        try {
          const stat = fs.statSync(resolved);
          if (stat.mtimeMs < hostedCutoffMs) {
            fs.unlinkSync(resolved);
          }
        } catch {
          // Ignore unlink failure
        }
      }
    }
  } catch {
    // Non-fatal cleanup
  }
}
