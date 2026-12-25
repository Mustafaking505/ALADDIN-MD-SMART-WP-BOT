import { createClient, type Client } from "@libsql/client";
import fs from "node:fs";
import path from "node:path";
import { ENV } from "../config/env.ts";

let client: Client | null = null;
let settingsCache: Record<string, string> | null = null;
let settingsCacheAt = 0;
const SETTINGS_CACHE_TTL_MS = 120_000;

export function invalidateSettingsCache(): void {
  settingsCache = null;
  settingsCacheAt = 0;
}

export function getDb(): Client {
  if (client) return client;

  if (ENV.DATABASE_URL.startsWith("file:")) {
    const filePath = ENV.DATABASE_URL.replace(/^file:/, "");
    const dir = path.dirname(path.resolve(process.cwd(), filePath));
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  client = createClient({
    url: ENV.DATABASE_URL,
    authToken: ENV.TURSO_AUTH_TOKEN || undefined,
  });

  return client;
}

export async function initDatabase(): Promise<void> {
  const db = getDb();

  if (ENV.DATABASE_URL.startsWith("file:")) {
    const pragmas = [
      `PRAGMA journal_mode = WAL`,
      `PRAGMA synchronous = NORMAL`,
      `PRAGMA busy_timeout = 5000`,
      `PRAGMA temp_store = MEMORY`,
      `PRAGMA cache_size = -16000`,
    ];
    for (const p of pragmas) {
      try {
        await db.execute(p);
      } catch {
        // Ignore if unsupported
      }
    }
  }

  const statements = [
    `CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS users (
      phone TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'free',
      level INTEGER NOT NULL DEFAULT 1,
      xp INTEGER NOT NULL DEFAULT 0,
      coins INTEGER NOT NULL DEFAULT 100,
      vip_until TEXT,
      banned INTEGER NOT NULL DEFAULT 0,
      blocked INTEGER NOT NULL DEFAULT 0,
      daily_last_claim TEXT,
      command_count INTEGER NOT NULL DEFAULT 0,
      ai_calls_today INTEGER NOT NULL DEFAULT 0,
      ai_calls_date TEXT,
      language TEXT NOT NULL DEFAULT 'en',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS custom_commands (
      trigger TEXT PRIMARY KEY,
      response TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Custom',
      vip_only INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      usage_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS auto_replies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      keyword TEXT UNIQUE NOT NULL,
      response TEXT NOT NULL,
      match_type TEXT NOT NULL DEFAULT 'contains',
      language TEXT NOT NULL DEFAULT 'all',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      message TEXT NOT NULL,
      trigger_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      type TEXT NOT NULL,
      content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      votes_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS games (
      phone TEXT PRIMARY KEY,
      game_type TEXT NOT NULL,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS command_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      command TEXT NOT NULL,
      args TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      language TEXT NOT NULL DEFAULT 'en',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS error_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      message TEXT NOT NULL,
      stack TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS broadcasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message TEXT NOT NULL,
      target_role TEXT NOT NULL DEFAULT 'all',
      recipient_count INTEGER NOT NULL DEFAULT 0,
      delivered_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS auth_credentials (
      id TEXT PRIMARY KEY,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      claimed_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      label TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tasbeeh_counts (
      phone TEXT PRIMARY KEY,
      phrase TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS wa_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      direction TEXT NOT NULL,
      phone TEXT NOT NULL,
      wa_message_id TEXT,
      body TEXT NOT NULL,
      msg_type TEXT NOT NULL DEFAULT 'text',
      status TEXT NOT NULL DEFAULT 'logged',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS groups (
      jid TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      welcome_enabled INTEGER NOT NULL DEFAULT 1,
      goodbye_enabled INTEGER NOT NULL DEFAULT 1,
      antilink INTEGER NOT NULL DEFAULT 0,
      antispam INTEGER NOT NULL DEFAULT 0,
      antibadword INTEGER NOT NULL DEFAULT 0,
      badwords_json TEXT NOT NULL DEFAULT '[]',
      antitag INTEGER NOT NULL DEFAULT 0,
      antibot INTEGER NOT NULL DEFAULT 0,
      muted INTEGER NOT NULL DEFAULT 0,
      antidelete INTEGER NOT NULL DEFAULT 0,
      antiedit INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS warnings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_jid TEXT NOT NULL,
      phone TEXT NOT NULL,
      reason TEXT NOT NULL,
      issued_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS message_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wa_message_id TEXT NOT NULL,
      chat_jid TEXT NOT NULL,
      is_group INTEGER NOT NULL DEFAULT 0,
      sender_phone TEXT NOT NULL,
      sender_name TEXT NOT NULL DEFAULT '',
      msg_type TEXT NOT NULL DEFAULT 'text',
      body TEXT NOT NULL DEFAULT '',
      media_path TEXT NOT NULL DEFAULT '',
      edit_history_json TEXT NOT NULL DEFAULT '[]',
      deleted_at TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_msg_history_msgid ON message_history(wa_message_id, chat_jid)`,
    `CREATE TABLE IF NOT EXISTS afk_status (
      phone TEXT PRIMARY KEY,
      reason TEXT NOT NULL DEFAULT 'AFK',
      since TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS battle_stats (
      phone TEXT PRIMARY KEY,
      wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0,
      draws INTEGER NOT NULL DEFAULT 0,
      total_battles INTEGER NOT NULL DEFAULT 0,
      best_power INTEGER NOT NULL DEFAULT 0,
      total_xp_earned INTEGER NOT NULL DEFAULT 0,
      total_coins_earned INTEGER NOT NULL DEFAULT 0,
      last_hero TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS wa_session_backups (
      session_id TEXT PRIMARY KEY,
      creds_bundle_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS sudo_users (
      phone TEXT PRIMARY KEY,
      label TEXT NOT NULL DEFAULT '',
      added_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      read INTEGER NOT NULL DEFAULT 0,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(id DESC)`,
    `CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      endpoint TEXT UNIQUE NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS reconnection_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      status_code INTEGER,
      reason TEXT NOT NULL DEFAULT '',
      attempt INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
  ];

  for (const sql of statements) {
    await db.execute(sql);
  }

  // Safe schema evolution for live command code/API handlers
  const alterStatements = [
    `ALTER TABLE custom_commands ADD COLUMN handler_type TEXT NOT NULL DEFAULT 'template'`,
    `ALTER TABLE custom_commands ADD COLUMN handler_code TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE custom_commands ADD COLUMN api_url TEXT NOT NULL DEFAULT ''`,
  ];
  for (const sql of alterStatements) {
    try {
      await db.execute(sql);
    } catch {
      // Column already exists
    }
  }

  const now = new Date().toISOString();

  const defaultSettings: Record<string, string> = {
    bot_name: "ALADDIN MD𝟽𝟿",
    owner_name: "MUSTAFA KING",
    owner_phone: ENV.OWNER_DISPLAY_PHONE || "03113921794",
    prefix: ".",
    bio: "Public Multi-Device WhatsApp Automation & AI Assistant by MUSTAFA KING.",
    online_status: "online",
    maintenance_mode: "false",
    auto_reply_enabled: "false",
    aladdinmdai_enabled: "false",
    auto_lang_detect: "true",
    welcome_message:
      "Assalam-o-Alaikum! Welcome to ALADDIN MD𝟽𝟿. Type .menu to explore AI, Islamic, Music, Media, and Utility commands.",
    goodbye_message:
      "Allah Hafiz! Thank you for using ALADDIN MD𝟽𝟿 by MUSTAFA KING.",
    custom_menu_header:
      "ALADDIN MD𝟽𝟿 — ROYAL COMMAND MATRIX",
    menu_style: "team79",
    custom_menu_template: "",
    menu_song_mode: "audius",
    menu_song_audius_id: "oRojRZ7",
    menu_song_title: "ATLXS - PASSO BEM SOLTO (Slowed)",
    menu_song_url: "",
    menu_song_path: "",
    menu_image_mode: "default",
    menu_image_url: "",
    bot_image_version: "1",
    free_daily_ai_limit: "15",
    vip_daily_ai_limit: "150",
    default_language: "en",
    theme_preset: "sea_green_shadow",
    antidelete_gc: "false",
    antidelete_pm: "false",
    antiedit_enabled: "false",
    message_retention_hours: "24",
    hosted_media_ttl_hours: "72",
    privacy_notice_ack: "true",
    viewonce_notice_enabled: "false",
    antionce_enabled: "false",
    autoreact_enabled: "false",
    autoreact_mode: "all",
    reactemojis: "⚡,👑,🔥,💎,🚀,✨,❤️,💜",
    owneremojis: "👑,⭐,💎,⚡,🔥",
    alwayson_enabled: "false",
    online: "true",
    autoread: "false",
    autotyping: "false",
    recording: "false",
    statusview: "false",
    statuslike: "false",
    statusemoji: "❤️,🔥,😍,⚡,👑,✨,💯",
    mentionreply: "false",
    setmentionreply:
      "Assalam-o-Alaikum! Main ALADDIN MD𝟽𝟿 hoon — koi madad chahiye to .menu bhejein ya mujhse poochein.",
    mentionreply_ai: "false",
    mentionreply_groups_json: "{}",
    welcome_enabled: "false",
    goodbye_enabled: "false",
    antistatus: "off",
    antilink_mode: "off",
    anticall: "false",
    anticallmsg: "false",
    anticallmsg_text:
      "📵 Calls are automatically declined on this WhatsApp Bot number. Please send a text message instead.",
    adminaction: "warn",
    antivv: "false",
    autovv: "false",
    mode: "public",
    description:
      "ALADDIN MD𝟽𝟿 — Multi-Device WhatsApp Automation & AI Assistant by MUSTAFA KING.",
    stickername: "ALADDIN MD𝟽𝟿|TEAM 7T9",
    delpath: "inbox",
    push_notify_connection: "true",
    push_notify_commands: "false",
    push_notify_messages: "false",
    push_notify_errors: "true",
    wa_connect_lock_enabled: "false",
    wa_connect_passcode_hash: "",
    wa_connect_passcode_salt: "",
  };

  for (const [key, value] of Object.entries(defaultSettings)) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)`,
      args: [key, value, now],
    });
  }

  // One-time migration to switch bot default image to user's uploaded 7T9 Multi Device banner
  const imgMigCheck = await db.execute({
    sql: `SELECT value FROM settings WHERE key = 'bot_image_v7t9_applied'`,
    args: [],
  });
  if (imgMigCheck.rows.length === 0) {
    await db.execute({
      sql: `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('menu_image_mode', 'default', ?)`,
      args: [now],
    });
    await db.execute({
      sql: `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('menu_image_url', '', ?)`,
      args: [now],
    });
    await db.execute({
      sql: `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('bot_image_version', ?, ?)`,
      args: [String(Date.now()), now],
    });
    await db.execute({
      sql: `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('bot_image_v7t9_applied', 'true', ?)`,
      args: [now],
    });
  }

  // One-time migration: disable unsolicited auto-replies in chats by default unless explicitly enabled
  const arMigCheck = await db.execute({
    sql: `SELECT value FROM settings WHERE key = 'auto_reply_default_off_v2'`,
    args: [],
  });
  if (arMigCheck.rows.length === 0) {
    await db.execute({
      sql: `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('auto_reply_enabled', 'false', ?)`,
      args: [now],
    });
    await db.execute({
      sql: `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('aladdinmdai_enabled', 'false', ?)`,
      args: [now],
    });
    await db.execute({
      sql: `INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('auto_reply_default_off_v2', 'true', ?)`,
      args: [now],
    });
  }

  await db.execute({
    sql: `INSERT INTO users (phone, name, role, level, xp, coins, created_at, updated_at)
          VALUES (?, ?, 'owner', 99, 99999, 99999, ?, ?)
          ON CONFLICT(phone) DO UPDATE SET role = 'owner', updated_at = excluded.updated_at`,
    args: [ENV.OWNER_PHONE, "MUSTAFA KING", now, now],
  });

  // Ensure built-in .owner command isn't shadowed by an outdated seeded template without the owner number
  await db.execute({
    sql: `DELETE FROM custom_commands WHERE trigger = 'owner' AND response NOT LIKE '%03113921794%'`,
    args: [],
  });

  // Ensure legacy secondary owner branding ("LAIBA QUEEN") is completely absent from DB
  await db.execute({
    sql: `DELETE FROM users WHERE LOWER(name) LIKE '%laiba%'`,
    args: [],
  });
  await db.execute({
    sql: `DELETE FROM custom_commands WHERE LOWER(trigger) LIKE '%laiba%' OR LOWER(response) LIKE '%laiba%'`,
    args: [],
  });
  await db.execute({
    sql: `DELETE FROM auto_replies WHERE LOWER(keyword) LIKE '%laiba%' OR LOWER(response) LIKE '%laiba%'`,
    args: [],
  });
  await db.execute({
    sql: `UPDATE settings SET value = 'MUSTAFA KING' WHERE LOWER(value) LIKE '%laiba%'`,
    args: [],
  });

  const defaultAutoReplies = [
    {
      keyword: "assalam",
      response:
        "Wa Alaikum Assalam! Main ALADDIN MD𝟽𝟿 hoon (Owner: MUSTAFA KING). Commands dekhne ke liye .menu likhein.",
      match_type: "contains",
      language: "roman_ur",
    },
    {
      keyword: "who is your owner",
      response:
        "ALADDIN MD𝟽𝟿 is created and owned by MUSTAFA KING (03113921794).",
      match_type: "contains",
      language: "en",
    },
    {
      keyword: "bot info",
      response:
        "ALADDIN MD𝟽𝟿 — Public WhatsApp Automation Bot by MUSTAFA KING (03113921794). Type .menu for all commands.",
      match_type: "exact",
      language: "en",
    },
  ];

  for (const ar of defaultAutoReplies) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO auto_replies (keyword, response, match_type, language, enabled, created_at)
            VALUES (?, ?, ?, ?, 1, ?)`,
      args: [ar.keyword, ar.response, ar.match_type, ar.language, now],
    });
  }

  const defaultCustomCommands = [
    {
      trigger: "rules",
      response:
        "ALADDIN MD𝟽𝟿 Public Policy:\n1. No spamming or automated flooding.\n2. Respect copyright & platform rules.\n3. Use .report <issue> for bugs.",
      category: "General",
    },
  ];

  for (const cmd of defaultCustomCommands) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO custom_commands (trigger, response, category, vip_only, enabled, created_by, usage_count, updated_at)
            VALUES (?, ?, ?, 0, 1, 'MUSTAFA KING', 0, ?)`,
      args: [cmd.trigger, cmd.response, cmd.category, now],
    });
  }

  invalidateSettingsCache();
}

export async function getSettingsMap(): Promise<Record<string, string>> {
  const now = Date.now();
  if (settingsCache && now - settingsCacheAt < SETTINGS_CACHE_TTL_MS) {
    return settingsCache;
  }
  const db = getDb();
  const res = await db.execute(`SELECT key, value FROM settings`);
  const map: Record<string, string> = {};
  for (const row of res.rows) {
    map[String(row.key)] = String(row.value);
  }
  settingsCache = map;
  settingsCacheAt = now;
  return map;
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = getDb();
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [key, value, now],
  });
  if (settingsCache) {
    settingsCache[key] = value;
    settingsCacheAt = Date.now();
  }
}

let errorNotifier: ((source: string, message: string) => void) | null = null;

export function setErrorNotifier(fn: (source: string, message: string) => void): void {
  errorNotifier = fn;
}

export async function logError(source: string, err: unknown): Promise<void> {
  try {
    const db = getDb();
    const message = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack || "" : "";
    await db.execute({
      sql: `INSERT INTO error_logs (source, message, stack, created_at) VALUES (?, ?, ?, ?)`,
      args: [source, message.slice(0, 1000), stack.slice(0, 2000), new Date().toISOString()],
    });
    if (errorNotifier) {
      errorNotifier(source, message.slice(0, 300));
    }
  } catch {
    // Ignore recursive logging failure
  }
}
