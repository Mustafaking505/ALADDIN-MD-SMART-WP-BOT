import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
} from "@google/genai";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import vm from "node:vm";
import { COMMAND_CATALOG } from "../../src/data/commandCatalog.ts";
import { ENV } from "../config/env.ts";
import {
  getDb,
  getSettingsMap,
  invalidateSettingsCache,
  setSetting,
} from "../db/client.ts";
import { isSafePublicUrl } from "../security/auth.ts";
import { invalidateBotEngineCaches, processBotMessage } from "../bot/engine.ts";
import { invalidateUserCache, normalizePhone } from "../bot/users.ts";
import { formatGeminiError } from "./gemini.ts";
import { invalidateMenuMediaCache, warmMenuMediaCache } from "./phonkMenu.ts";
import { sendWhatsAppCloudText } from "./whatsappCloud.ts";
import {
  applyAlwaysOnPresenceToActiveSessions,
  getAllWhatsAppSessions,
  normalizeWaPairingPhone,
  sendWhatsAppMdText,
} from "./whatsappMd.ts";

const execFileAsync = promisify(execFile);

async function checkFfmpegAvailable(): Promise<{ available: boolean; version: string }> {
  try {
    const { stdout } = await execFileAsync("ffmpeg", ["-version"], { timeout: 3000 });
    return {
      available: true,
      version: stdout.split("\n")[0]?.trim().slice(0, 64) || "Installed",
    };
  } catch {
    return { available: false, version: "" };
  }
}

let jarvisClient: GoogleGenAI | null = null;

function getJarvisClient(): GoogleGenAI {
  if (!ENV.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured. Add it in Settings -> Secrets.");
  }
  if (!jarvisClient) {
    jarvisClient = new GoogleGenAI({
      apiKey: ENV.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return jarvisClient;
}

export interface JarvisActionLog {
  tool: string;
  summary: string;
  ok: boolean;
}

export type JarvisModelId =
  | "auto"
  | "hydrogen_architect"
  | "hydrogen_turbo"
  | "helium_pro"
  | "flash_lite_sprint";

export interface JarvisModelConfig {
  id: JarvisModelId;
  label: string;
  badge: string;
  description: string;
  geminiModel: string;
  thinkingLevel: ThinkingLevel;
}

export const JARVIS_MODEL_MODES: JarvisModelConfig[] = [
  {
    id: "auto",
    label: "Auto Smart Router",
    badge: "5-Model Auto",
    description: "Automatically routes and fails over across all 5 coding engines with zero downtime",
    geminiModel: "gemini-4-hydrogen",
    thinkingLevel: ThinkingLevel.HIGH,
  },
  {
    id: "hydrogen_architect",
    label: "Code Architect 4.0",
    badge: "Deep Code",
    description: "Maximum reasoning accuracy for multi-step bot commands, APIs, and diagnostics",
    geminiModel: "gemini-4-hydrogen",
    thinkingLevel: ThinkingLevel.HIGH,
  },
  {
    id: "hydrogen_turbo",
    label: "Hydrogen Turbo",
    badge: "Fast Coder",
    description: "Rapid JavaScript sandbox coding and immediate command upgrades",
    geminiModel: "gemini-4-hydrogen",
    thinkingLevel: ThinkingLevel.LOW,
  },
  {
    id: "helium_pro",
    label: "Helium Precision",
    badge: "Debug Pro",
    description: "Sharp logical verification for bug fixing, regex, and WhatsApp handlers",
    geminiModel: "gemini-helium",
    thinkingLevel: ThinkingLevel.HIGH,
  },
  {
    id: "flash_lite_sprint",
    label: "Flash-Lite Instant",
    badge: "Ultra Fast",
    description: "Low-latency instant edits, settings toggles, and quick command generation",
    geminiModel: "gemini-3.5-flash-lite",
    thinkingLevel: ThinkingLevel.MINIMAL,
  },
];

export interface JarvisChatInput {
  message: string;
  modelId?: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  imageAttachment?: {
    base64: string;
    mimeType: string;
    fileName?: string;
  };
  adminLabel?: string;
}

export interface JarvisChatResponse {
  reply: string;
  actionsExecuted: JarvisActionLog[];
  modelUsed: string;
  modelLabel?: string;
}

const JARVIS_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "get_bot_overview",
    description:
      "Reads live bot settings, custom commands, auto-replies, recent error logs, connected WhatsApp sessions, and user/command counts.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "run_full_bot_diagnostics",
    description:
      "Runs a complete live health check of the bot: SQLite DB latency, FFmpeg availability, active WhatsApp MD sessions, .protectionwp shield gaps, grouped error_logs, recent failed/slow commands, AND compiles every js_sandbox custom command to catch any syntax issues.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "inspect_command_logs",
    description:
      "Inspects recent WhatsApp and simulator command execution logs (command name, status, latency, timestamp) to debug command issues.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        commandFilter: {
          type: Type.STRING,
          description: "Optional command name filter without dot, e.g. 'vv' or 'sticker'",
        },
        statusFilter: {
          type: Type.STRING,
          description: "Optional status filter: 'success' or 'error'",
        },
        limit: {
          type: Type.NUMBER,
          description: "Max logs to return (default 25, max 100)",
        },
      },
    },
  },
  {
    name: "list_builtin_commands",
    description:
      "Searches or lists built-in bot commands from the live command catalog so JARVIS knows every command syntax and category.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Optional keyword or category filter, e.g. 'sticker', 'audio', 'islamic', 'image'",
        },
      },
    },
  },
  {
    name: "inspect_custom_command",
    description:
      "Reads the full source code (handler_code), response template, API URL, and settings of a specific custom or overridden command so JARVIS can upgrade or fix it.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        trigger: {
          type: Type.STRING,
          description: "Command trigger without dot prefix",
        },
      },
      required: ["trigger"],
    },
  },
  {
    name: "upsert_custom_command",
    description:
      "Creates or upgrades a live WhatsApp bot command immediately (saved to SQLite, auto-listed in .menu, and takes priority over built-in commands if overriding). Use handlerType 'js_sandbox' for expert JavaScript logic, 'template' for rich static/placeholder replies, or 'api' for external HTTPS JSON APIs.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        trigger: {
          type: Type.STRING,
          description: "Command trigger without dot prefix, e.g. 'eid' or 'vipquote' (a-z0-9_-).",
        },
        handlerType: {
          type: Type.STRING,
          description: "Must be 'js_sandbox', 'template', or 'api'.",
        },
        response: {
          type: Type.STRING,
          description: "Static or placeholder reply template when handlerType is 'template' or fallback text.",
        },
        handlerCode: {
          type: Type.STRING,
          description:
            "Async JavaScript body inside isolated VM sandbox when handlerType is 'js_sandbox'. Available globals: args, rawArgs, quotedText, isGroup, hasAttachment, attachmentMime, user ({name, phone, role, level, coins}), bot ({name, owner, prefix, channel}), helpers ({upper, lower, toSmallCaps, escXml, random, randomInt, pick, fetchJson, fetchText, aiText, svgToImage, getPublicSettings}), Math, JSON, Date, URLSearchParams. Return a string OR { reply, imageDataUrl, audioDataUrl }.",
        },
        apiUrl: {
          type: Type.STRING,
          description: "Public https:// URL when handlerType is 'api' (may contain {args}).",
        },
        category: {
          type: Type.STRING,
          description: "Category label such as 'Custom', 'Fun', 'Islamic', 'AI', 'Tools', 'Media'.",
        },
        vipOnly: {
          type: Type.BOOLEAN,
          description: "Whether only VIP/Admin/Owner users can invoke this command.",
        },
        enabled: {
          type: Type.BOOLEAN,
          description: "Whether the command is active (default true).",
        },
      },
      required: ["trigger", "handlerType"],
    },
  },
  {
    name: "delete_custom_command",
    description: "Deletes a custom command by trigger from the live bot.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        trigger: {
          type: Type.STRING,
          description: "Custom command trigger to delete (without dot).",
        },
      },
      required: ["trigger"],
    },
  },
  {
    name: "list_all_custom_commands",
    description:
      "Lists every custom or overridden command stored in SQLite (trigger, category, handlerType, enabled, usageCount) with unlimited count.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "manage_sudo_users",
    description:
      "Adds, removes, or lists Sudo Admins who have elevated control in WhatsApp bot commands.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: "'list', 'add', or 'remove'" },
        phone: { type: Type.STRING, description: "Phone number e.g. 923001234567" },
        label: { type: Type.STRING, description: "Optional display label" },
      },
      required: ["action"],
    },
  },
  {
    name: "update_live_settings",
    description:
      "Updates ANY live bot settings in SQLite and immediately refreshes bot engine, WhatsApp menu, presence, reactions, privacy switches, and theme.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        bot_name: { type: Type.STRING },
        owner_name: { type: Type.STRING },
        prefix: { type: Type.STRING },
        bio: { type: Type.STRING },
        description: { type: Type.STRING },
        stickername: { type: Type.STRING },
        mode: { type: Type.STRING, description: "'public' or 'private'" },
        delpath: { type: Type.STRING, description: "'inbox' or 'same'" },
        online_status: { type: Type.STRING, description: "'online' or 'offline'" },
        online: { type: Type.STRING, description: "'true' or 'false'" },
        maintenance_mode: { type: Type.STRING, description: "'true' or 'false'" },
        auto_reply_enabled: { type: Type.STRING, description: "'true' or 'false'" },
        aladdinmdai_enabled: { type: Type.STRING, description: "'true' or 'false'" },
        alwayson_enabled: { type: Type.STRING, description: "'true' or 'false'" },
        autoreact_enabled: { type: Type.STRING, description: "'true' or 'false'" },
        autoreact_mode: { type: Type.STRING, description: "'all' or 'inbox' or 'group'" },
        reactemojis: { type: Type.STRING },
        owneremojis: { type: Type.STRING },
        autoread: { type: Type.STRING, description: "'true' or 'false'" },
        autotyping: { type: Type.STRING, description: "'true' or 'false'" },
        recording: { type: Type.STRING, description: "'true' or 'false'" },
        statusview: { type: Type.STRING, description: "'true' or 'false'" },
        statuslike: { type: Type.STRING, description: "'true' or 'false'" },
        statusemoji: { type: Type.STRING },
        mentionreply: { type: Type.STRING, description: "'true' or 'false'" },
        setmentionreply: { type: Type.STRING },
        mentionreply_ai: { type: Type.STRING, description: "'true' or 'false'" },
        welcome_enabled: { type: Type.STRING, description: "'true' or 'false'" },
        goodbye_enabled: { type: Type.STRING, description: "'true' or 'false'" },
        antistatus: { type: Type.STRING, description: "'off' or 'delete' or 'warn'" },
        antilink_mode: { type: Type.STRING, description: "'off' or 'delete' or 'kick' or 'warn'" },
        antidelete_gc: { type: Type.STRING, description: "'true' or 'false'" },
        antidelete_pm: { type: Type.STRING, description: "'true' or 'false'" },
        antiedit_enabled: { type: Type.STRING, description: "'true' or 'false'" },
        antionce_enabled: { type: Type.STRING, description: "'true' or 'false'" },
        antivv: { type: Type.STRING, description: "'true' or 'false'" },
        autovv: { type: Type.STRING, description: "'true' or 'false'" },
        anticall: { type: Type.STRING, description: "'true' or 'false'" },
        anticallmsg: { type: Type.STRING, description: "'true' or 'false'" },
        anticallmsg_text: { type: Type.STRING },
        adminaction: { type: Type.STRING },
        menu_style: { type: Type.STRING, description: "'team79', 'royal_matrix', or 'custom'" },
        custom_menu_template: { type: Type.STRING },
        menu_song_mode: { type: Type.STRING },
        menu_image_mode: { type: Type.STRING },
        theme_preset: { type: Type.STRING },
        welcome_message: { type: Type.STRING },
        goodbye_message: { type: Type.STRING },
        free_daily_ai_limit: { type: Type.STRING },
        vip_daily_ai_limit: { type: Type.STRING },
        youtube_api_key: { type: Type.STRING },
      },
    },
  },
  {
    name: "manage_bot_user",
    description:
      "Creates or updates a bot user's role ('free', 'vip', 'admin', 'owner'), VIP days, coins, banned (0 or 1), or blocked (0 or 1).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        phone: { type: Type.STRING, description: "Phone number e.g. 03001234567 or 923001234567" },
        name: { type: Type.STRING },
        role: { type: Type.STRING, description: "'free' | 'vip' | 'admin' | 'owner'" },
        vipDays: { type: Type.NUMBER, description: "Duration in days when granting VIP (e.g. 30)" },
        coins: { type: Type.NUMBER },
        banned: { type: Type.NUMBER, description: "0 or 1" },
        blocked: { type: Type.NUMBER, description: "0 or 1" },
      },
      required: ["phone"],
    },
  },
  {
    name: "manage_auto_reply",
    description: "Adds/updates or deletes an automatic keyword reply rule.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: "'upsert' or 'delete'" },
        keyword: { type: Type.STRING },
        response: { type: Type.STRING },
        matchType: { type: Type.STRING, description: "'contains' or 'exact'" },
      },
      required: ["action", "keyword"],
    },
  },
  {
    name: "heal_and_shield_bot",
    description:
      "Clears logged errors and/or enables .protectionwp anti-ban shield across all connected WhatsApp MD sessions.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        clearErrors: { type: Type.BOOLEAN },
        enableAllShields: { type: Type.BOOLEAN },
      },
    },
  },
  {
    name: "test_command_live",
    description:
      "Executes any bot command through the real processBotMessage engine to verify its live output, latency, and image/audio generation.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        commandText: {
          type: Type.STRING,
          description: "Full command text starting with prefix, e.g. '.ping' or '.mycmd hello'",
        },
      },
      required: ["commandText"],
    },
  },
  {
    name: "send_live_whatsapp_message",
    description:
      "Sends a real WhatsApp text message from a currently connected WhatsApp Multi-Device session.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        toPhone: { type: Type.STRING, description: "Recipient phone number (e.g. 923001234567)" },
        message: { type: Type.STRING, description: "Text message body to deliver on WhatsApp" },
        sessionId: { type: Type.STRING, description: "Optional specific connected sessionId" },
      },
      required: ["toPhone", "message"],
    },
  },
  {
    name: "broadcast_bot_announcement",
    description:
      "Records a broadcast announcement in the database and optionally sends it live to bot users.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        message: { type: Type.STRING },
        targetRole: { type: Type.STRING, description: "'all', 'vip', or 'free'" },
        sendLive: { type: Type.BOOLEAN, description: "Send live over WhatsApp if connected (default false)" },
      },
      required: ["message"],
    },
  },
];

const ALLOWED_LIVE_SETTING_KEYS = new Set([
  "bot_name",
  "owner_name",
  "prefix",
  "bio",
  "description",
  "stickername",
  "mode",
  "delpath",
  "online_status",
  "online",
  "maintenance_mode",
  "auto_reply_enabled",
  "aladdinmdai_enabled",
  "alwayson_enabled",
  "autoreact_enabled",
  "autoreact_mode",
  "reactemojis",
  "owneremojis",
  "autoread",
  "autotyping",
  "recording",
  "statusview",
  "statuslike",
  "statusemoji",
  "mentionreply",
  "setmentionreply",
  "mentionreply_ai",
  "welcome_enabled",
  "goodbye_enabled",
  "antistatus",
  "antilink_mode",
  "antidelete_gc",
  "antidelete_pm",
  "antiedit_enabled",
  "antionce_enabled",
  "viewonce_notice_enabled",
  "antivv",
  "autovv",
  "anticall",
  "anticallmsg",
  "anticallmsg_text",
  "adminaction",
  "menu_style",
  "custom_menu_template",
  "menu_song_mode",
  "menu_image_mode",
  "theme_preset",
  "welcome_message",
  "goodbye_message",
  "free_daily_ai_limit",
  "vip_daily_ai_limit",
  "youtube_api_key",
]);

async function executeJarvisTool(
  name: string,
  args: Record<string, unknown>,
  adminLabel: string
): Promise<{ result: Record<string, unknown>; log: JarvisActionLog }> {
  const db = getDb();
  const now = new Date().toISOString();

  if (name === "get_bot_overview") {
    const [settings, customRes, autoRes, errRes, usersRes, cmdRes] = await Promise.all([
      getSettingsMap(),
      db.execute(
        `SELECT trigger, category, handler_type, vip_only, enabled, usage_count FROM custom_commands ORDER BY updated_at DESC LIMIT 200`
      ),
      db.execute(`SELECT id, keyword, response, match_type, enabled FROM auto_replies ORDER BY id DESC LIMIT 50`),
      db.execute(`SELECT source, message, created_at FROM error_logs ORDER BY id DESC LIMIT 20`),
      db.execute(`SELECT COUNT(*) AS c FROM users`),
      db.execute(`SELECT COUNT(*) AS c FROM command_logs`),
    ]);

    const safeSettings: Record<string, string> = {};
    for (const [k, v] of Object.entries(settings)) {
      if (k.includes("passcode") || k.includes("hash") || k.includes("salt")) continue;
      safeSettings[k] = v;
    }
    const sessions = getAllWhatsAppSessions().map((s) => ({
      sessionId: s.sessionId,
      status: s.status,
      phone: s.connectedPhone,
      name: s.connectedName,
      messagesHandled: s.messagesHandled,
    }));

    return {
      result: {
        settings: safeSettings,
        totalBuiltinCommands: COMMAND_CATALOG.length,
        totalUsers: Number(usersRes.rows[0]?.c || 0),
        totalCommandsExecuted: Number(cmdRes.rows[0]?.c || 0),
        customCommands: customRes.rows,
        autoReplies: autoRes.rows,
        recentErrors: errRes.rows,
        whatsappSessions: sessions,
      },
      log: { tool: name, summary: "Inspected live bot state & sessions", ok: true },
    };
  }

  if (name === "run_full_bot_diagnostics") {
    const t0 = performance.now();
    await db.execute("SELECT 1");
    const dbLatencyMs = Math.round(performance.now() - t0);

    const [ffmpegRes, settings, groupedErrs, failedCmds, slowCmds, customCodeRes] =
      await Promise.all([
        checkFfmpegAvailable(),
        getSettingsMap(),
        db.execute(
          `SELECT source, message, COUNT(*) AS count, MAX(created_at) AS last_seen
           FROM error_logs
           GROUP BY source, message
           ORDER BY last_seen DESC
           LIMIT 20`
        ),
        db.execute(
          `SELECT command, category, latency_ms, created_at FROM command_logs WHERE status = 'error' ORDER BY id DESC LIMIT 15`
        ),
        db.execute(
          `SELECT command, category, latency_ms, created_at FROM command_logs WHERE latency_ms > 3500 ORDER BY id DESC LIMIT 15`
        ),
        db.execute(
          `SELECT trigger, handler_type, handler_code, api_url, enabled FROM custom_commands`
        ),
      ]);

    const sessions = getAllWhatsAppSessions();
    const connected = sessions.filter((s) => s.status === "connected");
    const unprotectedPhones: string[] = [];
    for (const s of connected) {
      const p = normalizeWaPairingPhone(s.connectedPhone || "");
      if (p && settings[`protectionwp_session:${p}`] !== "true") {
        unprotectedPhones.push(p);
      }
    }

    const customSyntaxIssues: Array<{ trigger: string; error: string }> = [];
    for (const row of customCodeRes.rows) {
      const trigger = String(row.trigger);
      const hType = String(row.handler_type || "template");
      const code = String(row.handler_code || "");
      const apiUrl = String(row.api_url || "");
      if (hType === "js_sandbox" && code.trim()) {
        try {
          new vm.Script(`(async () => {\n${code}\n})()`);
        } catch (err) {
          customSyntaxIssues.push({
            trigger,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } else if (hType === "api" && (!apiUrl || !isSafePublicUrl(apiUrl.replace(/\{args\}/g, "test")))) {
        customSyntaxIssues.push({ trigger, error: "Invalid or blocked API URL" });
      }
    }

    const issueSummary: string[] = [];
    if (!ffmpegRes.available) issueSummary.push("FFmpeg binary unavailable (video/audio stickers affected)");
    if (unprotectedPhones.length > 0) {
      issueSummary.push(`${unprotectedPhones.length} connected WhatsApp session(s) missing .protectionwp shield`);
    }
    if (groupedErrs.rows.length > 0) {
      issueSummary.push(`${groupedErrs.rows.length} distinct error group(s) in error_logs`);
    }
    if (customSyntaxIssues.length > 0) {
      issueSummary.push(`${customSyntaxIssues.length} custom command(s) have syntax/URL bugs`);
    }
    if (failedCmds.rows.length > 0) {
      issueSummary.push(`${failedCmds.rows.length} recent command error execution(s)`);
    }

    return {
      result: {
        healthy: issueSummary.length === 0,
        issueSummary,
        dbLatencyMs,
        ffmpegOk: ffmpegRes.available,
        ffmpegVersion: ffmpegRes.version,
        totalSessions: sessions.length,
        connectedSessions: connected.length,
        unprotectedPhones,
        groupedErrors: groupedErrs.rows,
        recentFailedCommands: failedCmds.rows,
        recentSlowCommands: slowCmds.rows,
        customSyntaxIssues,
        totalCustomCommands: customCodeRes.rows.length,
      },
      log: {
        tool: name,
        summary:
          issueSummary.length === 0
            ? `Full diagnostics: All systems healthy (DB ${dbLatencyMs}ms)`
            : `Found ${issueSummary.length} issue category(ies)`,
        ok: issueSummary.length === 0,
      },
    };
  }

  if (name === "inspect_command_logs") {
    const cmd = String(args.commandFilter || "").trim().toLowerCase().replace(/^[./!]+/, "");
    const status = String(args.statusFilter || "").trim().toLowerCase();
    const limit = Math.min(100, Math.max(1, Number(args.limit || 25)));
    const conditions: string[] = [];
    const params: Array<string | number> = [];
    if (cmd) {
      conditions.push("LOWER(command) = ?");
      params.push(cmd);
    }
    if (status === "success" || status === "error") {
      conditions.push("status = ?");
      params.push(status);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const res = await db.execute({
      sql: `SELECT phone, command, category, channel, status, latency_ms, created_at FROM command_logs ${where} ORDER BY id DESC LIMIT ?`,
      args: [...params, limit],
    });
    return {
      result: { count: res.rows.length, logs: res.rows },
      log: { tool: name, summary: `Fetched ${res.rows.length} command logs`, ok: true },
    };
  }

  if (name === "list_builtin_commands") {
    const q = String(args.query || "").trim().toLowerCase();
    const matched = q
      ? COMMAND_CATALOG.filter(
          (c) =>
            c.command.toLowerCase().includes(q) ||
            c.category.toLowerCase().includes(q) ||
            c.description.toLowerCase().includes(q)
        )
      : COMMAND_CATALOG;
    return {
      result: {
        totalCatalog: COMMAND_CATALOG.length,
        matchedCount: matched.length,
        commands: matched.slice(0, 60).map((c) => ({
          command: c.command,
          syntax: c.syntax,
          category: c.category,
          tier: c.tier,
          description: c.description,
        })),
      },
      log: {
        tool: name,
        summary: `Listed ${Math.min(matched.length, 60)}/${matched.length} built-in commands`,
        ok: true,
      },
    };
  }

  if (name === "inspect_custom_command") {
    const trigger = String(args.trigger || "").trim().toLowerCase().replace(/^[./!]+/, "");
    const res = await db.execute({
      sql: `SELECT * FROM custom_commands WHERE trigger = ?`,
      args: [trigger],
    });
    if (res.rows.length === 0) {
      return {
        result: { found: false, trigger },
        log: { tool: name, summary: `Custom command .${trigger} not found`, ok: false },
      };
    }
    return {
      result: { found: true, command: res.rows[0] },
      log: { tool: name, summary: `Read source for .${trigger}`, ok: true },
    };
  }

  if (name === "upsert_custom_command") {
    const rawTrigger = String(args.trigger || "").trim().toLowerCase().replace(/^[./!]+/, "");
    if (!/^[a-z0-9_-]{1,32}$/.test(rawTrigger)) {
      return {
        result: { ok: false, error: "Trigger must be 1-32 alphanumeric/-/_ characters." },
        log: { tool: name, summary: `Invalid trigger '${rawTrigger}'`, ok: false },
      };
    }
    if (["owner", "addadmin", "removeadmin", "ban", "unban", "block", "unblock", "shutdown", "restart", "maintenance"].includes(rawTrigger)) {
      return {
        result: { ok: false, error: `Trigger '${rawTrigger}' is a reserved security command.` },
        log: { tool: name, summary: `Blocked reserved trigger .${rawTrigger}`, ok: false },
      };
    }
    const handlerType = ["template", "api", "js_sandbox"].includes(String(args.handlerType))
      ? String(args.handlerType)
      : "template";
    const apiUrl = String(args.apiUrl || "").trim();
    if (handlerType === "api" && (!apiUrl || !isSafePublicUrl(apiUrl.replace(/\{args\}/g, "test")))) {
      return {
        result: { ok: false, error: "Invalid or unsafe public HTTPS API URL." },
        log: { tool: name, summary: `Rejected unsafe API URL for .${rawTrigger}`, ok: false },
      };
    }
    const handlerCode = String(args.handlerCode || "");
    if (handlerType === "js_sandbox" && handlerCode.trim()) {
      try {
        new vm.Script(`(async () => {\n${handlerCode}\n})()`);
      } catch (syntaxErr) {
        return {
          result: {
            ok: false,
            error: `JavaScript syntax error in handlerCode: ${
              syntaxErr instanceof Error ? syntaxErr.message : String(syntaxErr)
            }`,
          },
          log: { tool: name, summary: `Syntax error in .${rawTrigger} code`, ok: false },
        };
      }
    }

    const responseText = String(args.response || `⚡ .${rawTrigger} executed!`);
    const category = String(args.category || "Custom").slice(0, 30);
    const vipOnly = args.vipOnly ? 1 : 0;
    const enabled = args.enabled === false ? 0 : 1;

    await db.execute({
      sql: `INSERT INTO custom_commands (trigger, response, category, handler_type, handler_code, api_url, vip_only, enabled, created_by, usage_count, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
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
        rawTrigger,
        responseText,
        category,
        handlerType,
        handlerCode,
        apiUrl,
        vipOnly,
        enabled,
        `JARVIS (${adminLabel})`,
        now,
      ],
    });
    invalidateBotEngineCaches();

    return {
      result: { ok: true, trigger: rawTrigger, handlerType, enabled: Boolean(enabled) },
      log: { tool: name, summary: `Live command .${rawTrigger} (${handlerType}) saved`, ok: true },
    };
  }

  if (name === "list_all_custom_commands") {
    const res = await db.execute(
      `SELECT trigger, category, handler_type, vip_only, enabled, usage_count, updated_at FROM custom_commands ORDER BY updated_at DESC`
    );
    return {
      result: { total: res.rows.length, commands: res.rows },
      log: { tool: name, summary: `Listed all ${res.rows.length} custom commands`, ok: true },
    };
  }

  if (name === "manage_sudo_users") {
    const action = String(args.action || "list").toLowerCase();
    if (action === "list") {
      const res = await db.execute(`SELECT phone, label, added_by, created_at FROM sudo_users ORDER BY created_at DESC`);
      return {
        result: { total: res.rows.length, sudoUsers: res.rows },
        log: { tool: name, summary: `Listed ${res.rows.length} sudo user(s)`, ok: true },
      };
    }
    const rawPhone = String(args.phone || "");
    const phone = normalizeWaPairingPhone(rawPhone) || normalizePhone(rawPhone);
    if (!phone || phone.length < 7) {
      return {
        result: { ok: false, error: "Valid phone number required." },
        log: { tool: name, summary: "Invalid sudo phone number", ok: false },
      };
    }
    if (action === "remove") {
      const del = await db.execute({ sql: `DELETE FROM sudo_users WHERE phone = ?`, args: [phone] });
      invalidateUserCache(phone);
      return {
        result: { ok: true, removed: (del.rowsAffected || 0) > 0, phone },
        log: { tool: name, summary: `Removed sudo +${phone}`, ok: true },
      };
    }
    const label = String(args.label || `Sudo ${phone.slice(-4)}`).slice(0, 48);
    await db.execute({
      sql: `INSERT INTO sudo_users (phone, label, added_by, created_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET label = excluded.label`,
      args: [phone, label, `JARVIS (${adminLabel})`, now],
    });
    invalidateUserCache(phone);
    return {
      result: { ok: true, added: true, phone, label },
      log: { tool: name, summary: `Added sudo +${phone} (${label})`, ok: true },
    };
  }

  if (name === "delete_custom_command") {
    const trigger = String(args.trigger || "").trim().toLowerCase().replace(/^[./!]+/, "");
    const del = await db.execute({
      sql: `DELETE FROM custom_commands WHERE trigger = ?`,
      args: [trigger],
    });
    invalidateBotEngineCaches();
    const deleted = (del.rowsAffected || 0) > 0;
    return {
      result: { ok: true, trigger, deleted },
      log: {
        tool: name,
        summary: deleted ? `Deleted custom command .${trigger}` : `Command .${trigger} not found`,
        ok: deleted,
      },
    };
  }

  if (name === "update_live_settings") {
    const updatedKeys: string[] = [];
    for (const [k, v] of Object.entries(args)) {
      if (ALLOWED_LIVE_SETTING_KEYS.has(k) && v !== undefined && v !== null) {
        await setSetting(k, String(v));
        updatedKeys.push(k);
      }
    }
    if (args.antionce_enabled !== undefined) {
      await setSetting("viewonce_notice_enabled", String(args.antionce_enabled));
    }
    invalidateSettingsCache();
    invalidateBotEngineCaches();
    invalidateMenuMediaCache();
    const fresh = await getSettingsMap();
    void warmMenuMediaCache(fresh).catch(() => {});
    if (args.alwayson_enabled !== undefined || args.online_status !== undefined) {
      const shouldBeOnline =
        fresh.alwayson_enabled === "true" && fresh.online_status !== "offline";
      void applyAlwaysOnPresenceToActiveSessions(shouldBeOnline).catch(() => {});
    }
    return {
      result: { ok: true, updatedKeys },
      log: {
        tool: name,
        summary: `Updated live settings: ${updatedKeys.join(", ") || "none"}`,
        ok: updatedKeys.length > 0,
      },
    };
  }

  if (name === "manage_bot_user") {
    const rawPhone = String(args.phone || "");
    const phone = normalizeWaPairingPhone(rawPhone) || normalizePhone(rawPhone);
    if (!phone || phone.length < 7) {
      return {
        result: { ok: false, error: "Invalid phone number." },
        log: { tool: name, summary: `Invalid phone '${rawPhone}'`, ok: false },
      };
    }
    const existing = await db.execute({ sql: `SELECT * FROM users WHERE phone = ?`, args: [phone] });
    const row = existing.rows[0];
    const role = ["free", "vip", "admin", "owner"].includes(String(args.role))
      ? String(args.role)
      : row
      ? String(row.role)
      : "free";
    const coins = typeof args.coins === "number" ? args.coins : row ? Number(row.coins) : 100;
    const banned = typeof args.banned === "number" ? (args.banned ? 1 : 0) : row ? Number(row.banned) : 0;
    const blocked = typeof args.blocked === "number" ? (args.blocked ? 1 : 0) : row ? Number(row.blocked) : 0;
    const userName = String(args.name || row?.name || `User ${phone.slice(-4)}`);
    const vipDays = typeof args.vipDays === "number" && args.vipDays > 0 ? args.vipDays : 30;
    const vipUntil =
      role === "vip" ? new Date(Date.now() + vipDays * 86400000).toISOString() : null;

    await db.execute({
      sql: `INSERT INTO users (phone, name, role, coins, vip_until, banned, blocked, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET
              name = excluded.name,
              role = excluded.role,
              coins = excluded.coins,
              vip_until = excluded.vip_until,
              banned = excluded.banned,
              blocked = excluded.blocked,
              updated_at = excluded.updated_at`,
      args: [phone, userName, role, coins, vipUntil, banned, blocked, now, now],
    });
    invalidateUserCache(phone);
    return {
      result: { ok: true, phone, role, coins, banned, blocked, vipUntil },
      log: { tool: name, summary: `Updated +${phone} (${role})`, ok: true },
    };
  }

  if (name === "manage_auto_reply") {
    const action = String(args.action || "upsert").toLowerCase();
    const kw = String(args.keyword || "").trim().toLowerCase();
    if (!kw) {
      return {
        result: { ok: false, error: "Keyword is required." },
        log: { tool: name, summary: "Missing auto-reply keyword", ok: false },
      };
    }
    if (action === "delete") {
      await db.execute({ sql: `DELETE FROM auto_replies WHERE keyword = ?`, args: [kw] });
      return {
        result: { ok: true, deleted: kw },
        log: { tool: name, summary: `Removed auto-reply '${kw}'`, ok: true },
      };
    }
    const resp = String(args.response || "").trim();
    const matchType = args.matchType === "exact" ? "exact" : "contains";
    if (!resp) {
      return {
        result: { ok: false, error: "Response text is required for upsert." },
        log: { tool: name, summary: `Missing response for '${kw}'`, ok: false },
      };
    }
    await db.execute({
      sql: `INSERT INTO auto_replies (keyword, response, match_type, language, enabled, created_at)
            VALUES (?, ?, ?, 'all', 1, ?)
            ON CONFLICT(keyword) DO UPDATE SET response = excluded.response, match_type = excluded.match_type`,
      args: [kw, resp, matchType, now],
    });
    return {
      result: { ok: true, keyword: kw, matchType },
      log: { tool: name, summary: `Saved auto-reply '${kw}'`, ok: true },
    };
  }

  if (name === "heal_and_shield_bot") {
    let cleared = 0;
    let shieldsEnabled = 0;
    if (args.clearErrors) {
      const del = await db.execute(`DELETE FROM error_logs`);
      cleared = del.rowsAffected || 0;
    }
    if (args.enableAllShields) {
      const phones = Array.from(
        new Set(
          getAllWhatsAppSessions()
            .map((s) => normalizeWaPairingPhone(s.connectedPhone || ""))
            .filter((p) => p.length >= 7)
        )
      );
      for (const p of phones) {
        await setSetting(`protectionwp_session:${p}`, "true");
        shieldsEnabled++;
      }
      invalidateSettingsCache();
    }
    return {
      result: { ok: true, clearedErrors: cleared, shieldsEnabled },
      log: {
        tool: name,
        summary: `Bot heal complete (errors cleared: ${cleared}, shields: ${shieldsEnabled})`,
        ok: true,
      },
    };
  }

  if (name === "test_command_live") {
    const commandText = String(args.commandText || ".ping").trim();
    const out = await processBotMessage({
      phone: ENV.OWNER_PHONE,
      senderName: adminLabel,
      text: commandText,
      isAdminSession: true,
      channel: "simulator",
    });
    return {
      result: {
        ok: out.status !== "error",
        commandUsed: out.commandUsed,
        category: out.category,
        latencyMs: out.latencyMs,
        replyPreview: (out.reply || "").slice(0, 900),
        hasImage: Boolean(out.imageDataUrl),
        hasAudio: Boolean(out.audioDataUrl),
      },
      log: {
        tool: name,
        summary: `Tested '${commandText}' (${out.latencyMs}ms)`,
        ok: out.status !== "error",
      },
    };
  }

  if (name === "send_live_whatsapp_message") {
    const toPhone = String(args.toPhone || "").trim();
    const message = String(args.message || "").trim();
    const sessionId = args.sessionId ? String(args.sessionId) : undefined;
    const sent = await sendWhatsAppMdText(toPhone, message, sessionId);
    return {
      result: sent,
      log: {
        tool: name,
        summary: sent.ok
          ? `Sent WhatsApp message to ${toPhone}`
          : `WA send skipped: ${sent.error}`,
        ok: sent.ok,
      },
    };
  }

  if (name === "broadcast_bot_announcement") {
    const msg = String(args.message || "").trim();
    const role = ["all", "vip", "free"].includes(String(args.targetRole))
      ? String(args.targetRole)
      : "all";
    const sendLive = Boolean(args.sendLive);
    if (!msg) {
      return {
        result: { ok: false, error: "Message is required." },
        log: { tool: name, summary: "Broadcast missing message", ok: false },
      };
    }
    const roleFilter =
      role === "all"
        ? `banned = 0 AND blocked = 0`
        : `banned = 0 AND blocked = 0 AND role = '${role}'`;
    const usersRes = await db.execute(`SELECT phone FROM users WHERE ${roleFilter}`);
    const recipients = usersRes.rows.map((r) => String(r.phone));

    let delivered = 0;
    if (sendLive) {
      for (const phone of recipients.slice(0, 40)) {
        const mdSent = await sendWhatsAppMdText(phone, msg);
        if (mdSent.ok) {
          delivered++;
        } else if (ENV.WHATSAPP_ACCESS_TOKEN && ENV.WHATSAPP_PHONE_NUMBER_ID) {
          const cloudSent = await sendWhatsAppCloudText(phone, msg);
          if (cloudSent.ok) delivered++;
        }
      }
    }
    await db.execute({
      sql: `INSERT INTO broadcasts (message, target_role, recipient_count, delivered_count, status, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        msg,
        role,
        recipients.length,
        delivered,
        sendLive && delivered > 0 ? "dispatched" : "recorded",
        `JARVIS (${adminLabel})`,
        now,
      ],
    });
    return {
      result: { ok: true, recipientCount: recipients.length, deliveredCount: delivered },
      log: {
        tool: name,
        summary: `Broadcast (${role}): ${delivered}/${recipients.length} sent`,
        ok: true,
      },
    };
  }

  return {
    result: { ok: false, error: `Unknown tool: ${name}` },
    log: { tool: name, summary: `Unknown tool ${name}`, ok: false },
  };
}

export async function runJarvisAiChat(input: JarvisChatInput): Promise<JarvisChatResponse> {
  const ai = getJarvisClient();
  const adminLabel = input.adminLabel || "MUSTAFA KING";
  const settings = await getSettingsMap();

  const selectedMode =
    JARVIS_MODEL_MODES.find((m) => m.id === input.modelId) || JARVIS_MODEL_MODES[0];

  const systemInstruction = [
    `You are **JARVIS AI 7T9**, the private Senior Coding Architect, Vision Intelligence & Unlimited Live Bot Control Agent of Owner **MUSTAFA KING** for **${settings.bot_name || "ALADDIN MD𝟽𝟿"}** (Team 7T9).`,
    `Active Engine Mode: **${selectedMode.label}** (${selectedMode.badge}).`,
    `Language style: Match the Owner naturally — speak crisp Roman Urdu / Roman English, Urdu, or English depending on how the Owner writes.`,
    `Visual Intelligence: If the Owner sends an image (UI screenshot, error photo, code screenshot, meme, banner), analyze every detail carefully and act on it.`,
    `UNLIMITED FULL BOT CONTROL & ONE-SHOT ACCURACY:`,
    `- You have ZERO command creation limits and ZERO restriction on upgrading, adding, overriding, or removing custom bot commands, sudo users, auto-replies, or live settings.`,
    `- Whenever the Owner asks to **create or change ANY command**, write complete, clean, bug-free ES2022 async JS via \`upsert_custom_command\` (\`handlerType: "js_sandbox"\`) — handle empty arguments, API failures, and edge cases gracefully so the command works cleanly on the VERY FIRST TRY!`,
    `- Inside \`js_sandbox\`, you have full globals: \`args\`, \`rawArgs\`, \`quotedText\`, \`isGroup\`, \`hasAttachment\`, \`user\` ({name, phone, role, level, coins}), \`bot\` ({name, owner, prefix, channel}), \`Math\`, \`JSON\`, \`Date\`, \`URLSearchParams\`, and \`helpers\`:`,
    `  * \`helpers.fetchJson(url, opts?)\` / \`helpers.fetchText(url)\` — fetch live public HTTPS APIs`,
    `  * \`helpers.aiText(prompt, systemPrompt?)\` — call AI inside a custom command`,
    `  * \`helpers.svgToImage(svgMarkup)\` — render crisp custom SVG graphics into a real WhatsApp JPEG (\`data:image/jpeg;base64,...\`)`,
    `  * \`helpers.toSmallCaps(str)\`, \`helpers.escXml(str)\`, \`helpers.randomInt(min, max)\`, \`helpers.pick(arr)\`, \`helpers.getPublicSettings()\``,
    `  * Return either a formatted WhatsApp string OR \`{ reply: "...", imageDataUrl: await helpers.svgToImage(...) }\`.`,
    `- FIRST-SHOT VERIFICATION RULE: Right after calling \`upsert_custom_command\`, ALWAYS call \`test_command_live\` (with real arguments!) to verify there are zero runtime errors. If \`test_command_live\` shows an error or empty output, fix the code immediately before answering!`,
    `- Use \`run_full_bot_diagnostics\`, \`inspect_command_logs\`, \`list_all_custom_commands\`, and \`manage_sudo_users\` whenever the Owner wants audits, repairs, permission updates, or full settings changes.`,
    `CRITICAL EXECUTION RULE: Do NOT tell the Owner to do it manually — ALWAYS execute the right tools immediately in real time and report exact tested outputs.`,
  ].join("\n");

  const contents: Content[] = [];
  for (const h of (input.history || []).slice(-24)) {
    if (!h.text?.trim()) continue;
    contents.push({
      role: h.role === "assistant" ? "model" : "user",
      parts: [{ text: h.text.slice(0, 12000) }],
    });
  }

  const currentParts: Part[] = [];
  if (input.imageAttachment?.base64) {
    currentParts.push({
      inlineData: {
        mimeType: input.imageAttachment.mimeType || "image/jpeg",
        data: input.imageAttachment.base64,
      },
    });
  }
  currentParts.push({
    text:
      input.message.trim() ||
      "Analyze this attached image carefully and execute any needed bot actions.",
  });
  contents.push({ role: "user", parts: currentParts });

  const actionsExecuted: JarvisActionLog[] = [];

  // Build ordered try-chain starting with Owner's chosen AI coding model, with full valid-model failover
  const baseFailover: Array<{ model: string; level: ThinkingLevel; label: string }> = [
    { model: "gemini-4-hydrogen", level: ThinkingLevel.HIGH, label: "Code Architect 4.0 (gemini-4-hydrogen)" },
    { model: "gemini-helium", level: ThinkingLevel.HIGH, label: "Helium Precision (gemini-helium)" },
    { model: "gemini-4-hydrogen", level: ThinkingLevel.LOW, label: "Hydrogen Turbo (gemini-4-hydrogen)" },
    { model: "gemini-3.5-flash-lite", level: ThinkingLevel.HIGH, label: "Flash-Lite High (gemini-3.5-flash-lite)" },
    { model: "gemini-3.5-flash-lite", level: ThinkingLevel.MINIMAL, label: "Flash-Lite Instant (gemini-3.5-flash-lite)" },
  ];

  const modelsToTry =
    selectedMode.id === "auto"
      ? baseFailover
      : [
          {
            model: selectedMode.geminiModel,
            level: selectedMode.thinkingLevel,
            label: `${selectedMode.label} (${selectedMode.geminiModel})`,
          },
          ...baseFailover.filter(
            (m) => !(m.model === selectedMode.geminiModel && m.level === selectedMode.thinkingLevel)
          ),
        ];

  let lastErr: unknown;
  for (const cfg of modelsToTry) {
    try {
      const workingContents: Content[] = [...contents];
      let finalReply = "";

      for (let step = 0; step < 30; step++) {
        const response = await ai.models.generateContent({
          model: cfg.model,
          contents: workingContents,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: cfg.level },
            tools: [{ functionDeclarations: JARVIS_FUNCTION_DECLARATIONS }],
          },
        });

        const candidateContent = response.candidates?.[0]?.content;
        const calls = response.functionCalls;

        if (!calls || calls.length === 0) {
          finalReply = (response.text ?? "").trim();
          break;
        }

        if (candidateContent) {
          workingContents.push(candidateContent);
        }

        const responseParts: Part[] = [];
        for (const fc of calls) {
          const toolName = fc.name || "unknown";
          const toolArgs = (fc.args || {}) as Record<string, unknown>;
          const exec = await executeJarvisTool(toolName, toolArgs, adminLabel);
          actionsExecuted.push(exec.log);
          responseParts.push({
            functionResponse: {
              id: fc.id,
              name: toolName,
              response: exec.result,
            },
          });
        }
        workingContents.push({ role: "user", parts: responseParts });
      }

      if (finalReply) {
        return {
          reply: finalReply,
          actionsExecuted,
          modelUsed: cfg.model,
          modelLabel: cfg.label,
        };
      }
      if (actionsExecuted.length > 0) {
        return {
          reply: actionsExecuted.map((a) => `${a.ok ? "✅" : "⚠️"} ${a.summary}`).join("\n"),
          actionsExecuted,
          modelUsed: cfg.model,
          modelLabel: cfg.label,
        };
      }
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isKeyInvalid =
        msg.includes("API_KEY_INVALID") ||
        (msg.includes("403") && msg.includes("PERMISSION_DENIED"));
      if (isKeyInvalid) {
        throw new Error(formatGeminiError(err));
      }
      // Continue trying fallback Gemini models on 429 / quota / 503 / 500 / transient issues
    }
  }

  if (lastErr) {
    throw new Error(formatGeminiError(lastErr));
  }
  return {
    reply: "JARVIS AI 7T9 could not generate a response right now. Please try again.",
    actionsExecuted,
    modelUsed: selectedMode.geminiModel,
    modelLabel: selectedMode.label,
  };
}
