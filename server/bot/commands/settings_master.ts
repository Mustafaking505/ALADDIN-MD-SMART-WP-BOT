import { getDb, invalidateSettingsCache, setSetting } from "../../db/client.ts";
import {
  getOrCreateGroupPolicy,
  purgeRetainedMessages,
  updateGroupPolicy,
} from "../../services/messageRetention.ts";
import {
  applyAlwaysOnPresenceToActiveSessions,
  normalizeWaPairingPhone,
  updateWhatsAppProfileBio,
} from "../../services/whatsappMd.ts";
import { broadcastRealtimeEvent } from "../../services/realtimeHub.ts";
import type { CommandContext, CommandResult } from "../types.ts";
import {
  getSudoPhonesSet,
  invalidateSudoCache,
  isOwnerPhone,
  isPrivileged,
  isSudoPhone,
  normalizePhone,
} from "../users.ts";

function parseToggle(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (v === "on" || v === "enable" || v === "true" || v === "1" || v === "yes") return true;
  if (v === "off" || v === "disable" || v === "false" || v === "0" || v === "no") return false;
  return null;
}

export function parseEmojiListInput(raw: string): string[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];
  const parts = cleaned.includes(",")
    ? cleaned.split(",")
    : cleaned.split(/\s+/);
  const tokens = parts
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= 16);
  if (tokens.length === 1 && Array.from(tokens[0]).length > 1 && !/^[a-z0-9_+-]+$/i.test(tokens[0])) {
    // Handle packed emoji string without spaces/commas via Intl.Segmenter if available
    try {
      const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
      const segs = Array.from(segmenter.segment(tokens[0]), (s) => s.segment.trim()).filter(Boolean);
      if (segs.length > 1) return segs.slice(0, 24);
    } catch {
      // Fallback to single token
    }
  }
  return Array.from(new Set(tokens)).slice(0, 24);
}

function resolveTargetPhone(ctx: CommandContext, rawArgs: string): string | null {
  const mentioned = ctx.mentionedPhones?.[0];
  if (mentioned) {
    const clean = normalizeWaPairingPhone(mentioned);
    if (clean.length >= 7) return clean;
  }
  const argDigits = rawArgs.replace(/@/g, "").trim();
  if (!argDigits) return null;
  const clean = normalizeWaPairingPhone(argDigits);
  return clean.length >= 7 ? clean : null;
}

const SETTINGS_COMMANDS = new Set([
  "settings",
  "setting",
  "sudo",
  "delsudo",
  "listsudo",
  "statusemoji",
  "statuslike",
  "statusview",
  "welcome",
  "goodbye",
  "setwelcome",
  "setgoodbye",
  "autoread",
  "antilink",
  "antistatus",
  "antidelete",
  "recording",
  "autoreact",
  "autoreaction",
  "autoreactall",
  "reactbot",
  "anticall",
  "anticallmsg",
  "adminaction",
  "autotyping",
  "online",
  "alwayson",
  "alwaysonline",
  "forceonline",
  "mode",
  "prefix",
  "description",
  "stickername",
  "delpath",
  "reactemojis",
  "owneremojis",
  "mentionreply",
  "setmentionreply",
  "antivv",
  "autovv",
]);

export async function handleSettingsMasterCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, user } = ctx;
  if (!SETTINGS_COMMANDS.has(command)) return null;

  const prefix = settings.prefix || ".";
  const db = getDb();
  const chatJid = ctx.chatJid || `sim:${user.phone}`;
  const isGroup = Boolean(ctx.isGroup);
  const isOwnerOrAdminSession =
    isOwnerPhone(user.phone) || ctx.isAdminSession || user.role === "owner" || user.role === "admin";
  const isSudo = isOwnerOrAdminSession || (await isSudoPhone(user.phone));
  const canConfigure =
    isPrivileged(user, ctx.isAdminSession) ||
    isSudo ||
    Boolean(ctx.isSessionHost) ||
    Boolean(ctx.isGroupAdmin);

  const rawSessionPhone = ctx.sessionOwnerPhone || (ctx.channel === "simulator" ? user.phone : "");
  const sessionPhone = rawSessionPhone ? normalizeWaPairingPhone(rawSessionPhone) : "";

  const notifySettingsChange = () => {
    invalidateSettingsCache();
    broadcastRealtimeEvent("settings:updated", { updatedBy: user.phone, command });
  };

  // =========================================================================
  // .settings / .setting — Live Complete Configuration Overview
  // =========================================================================
  if (command === "settings" || command === "setting") {
    const [sudoSet, grp] = await Promise.all([
      getSudoPhonesSet(),
      isGroup ? getOrCreateGroupPolicy(chatJid) : Promise.resolve(null),
    ]);
    const welcomeState = grp
      ? grp.welcome_enabled === 1
        ? "ON"
        : "OFF"
      : settings.welcome_enabled === "true"
      ? "ON"
      : "OFF";
    const goodbyeState = grp
      ? grp.goodbye_enabled === 1
        ? "ON"
        : "OFF"
      : settings.goodbye_enabled === "true"
      ? "ON"
      : "OFF";
    const antilinkState = grp && grp.antilink === 1
      ? "ON (Group)"
      : (settings.antilink_mode || "off").toUpperCase();
    const antideleteOn =
      settings.antidelete_gc === "true" || settings.antidelete_pm === "true";
    const statusLikeOn =
      settings.statuslike === "true" ||
      Boolean(sessionPhone && settings[`reactst_session:${sessionPhone}`] === "true");
    const mentionGroupMap = (() => {
      try {
        return JSON.parse(settings.mentionreply_groups_json || "{}") as Record<string, boolean>;
      } catch {
        return {};
      }
    })();
    const mentionState =
      isGroup && typeof mentionGroupMap[chatJid] === "boolean"
        ? mentionGroupMap[chatJid]
          ? "ON (Group)"
          : "OFF (Group)"
        : settings.mentionreply === "true"
        ? "ON"
        : "OFF";

    return {
      category: "Settings",
      reply: [
        `⚙️ *${settings.bot_name || "ALADDIN MD𝟽𝟿"} — LIVE SETTINGS*`,
        ``,
        `📁 *GENERAL SETTINGS*`,
        `├─ welcome: *${welcomeState}* (\`${prefix}welcome on/off\`)`,
        `├─ goodbye: *${goodbyeState}* (\`${prefix}goodbye on/off\`)`,
        `├─ setwelcome: _${(settings.welcome_message || "").slice(0, 40)}_`,
        `└─ setgoodbye: _${(settings.goodbye_message || "").slice(0, 40)}_`,
        ``,
        `📁 *AUTO FEATURES*`,
        `├─ autoread: *${settings.autoread === "true" ? "ON" : "OFF"}*`,
        `├─ autoreact / autoreaction: *${settings.autoreact_enabled === "true" ? `ON (${settings.autoreact_mode || "all"})` : "OFF"}*`,
        `├─ autotyping: *${settings.autotyping === "true" ? "ON" : "OFF"}*`,
        `├─ statusview: *${settings.statusview === "true" ? "ON" : "OFF"}*`,
        `├─ statuslike: *${statusLikeOn ? "ON" : "OFF"}*`,
        `├─ recording: *${settings.recording === "true" ? "ON" : "OFF"}*`,
        `└─ online: *${settings.online !== "false" && settings.alwayson_enabled !== "false" ? "ON" : settings.alwayson_enabled === "true" ? "ON" : "OFF"}*`,
        ``,
        `📁 *REPLY & VIEW-ONCE SETTINGS*`,
        `├─ mentionreply: *${mentionState}*${settings.mentionreply_ai === "true" ? " (AI)" : ""}`,
        `├─ setmentionreply: _${(settings.setmentionreply || "").slice(0, 40)}_`,
        `├─ antivv: *${settings.antivv === "true" || settings.antionce_enabled === "true" ? "ON" : "OFF"}*`,
        `└─ autovv: *${settings.autovv === "true" || settings.antionce_enabled === "true" ? "ON" : "OFF"}*`,
        ``,
        `📁 *ANTI FEATURES & SECURITY*`,
        `├─ antistatus: *${(settings.antistatus || "off").toUpperCase()}*`,
        `├─ antilink: *${antilinkState}*`,
        `├─ antidelete: *${antideleteOn ? "ON" : "OFF"}*`,
        `├─ delpath: *${(settings.delpath || "inbox").toUpperCase()}*`,
        `├─ anticall: *${settings.anticall === "true" ? "ON" : "OFF"}*`,
        `├─ anticallmsg: *${settings.anticallmsg === "true" ? "ON" : "OFF"}*`,
        `└─ adminaction: *${(settings.adminaction || "warn").toUpperCase()}*`,
        ``,
        `📁 *USER MANAGEMENT*`,
        `├─ sudo count: *${sudoSet.size}* (\`${prefix}sudo @user\`)`,
        `├─ delsudo: \`${prefix}delsudo @user\``,
        `└─ listsudo: \`${prefix}listsudo\``,
        ``,
        `📁 *BOT CONFIGURATION*`,
        `├─ mode: *${(settings.mode || "public").toUpperCase()}*`,
        `├─ prefix: \`${prefix}\``,
        `├─ stickername: *${settings.stickername || "ALADDIN MD𝟽𝟿|TEAM 7T9"}*`,
        `├─ description: _${(settings.description || settings.bio || "").slice(0, 45)}_`,
        `├─ statusemoji: ${settings.statusemoji || "❤️,🔥,😍,⚡,👑"}`,
        `├─ reactemojis: ${settings.reactemojis || "⚡,👑,🔥,💎"}`,
        `└─ owneremojis: ${settings.owneremojis || "👑,⭐,💎"}`,
        `▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰`,
        `💡 *Usage:* \`${prefix}<command> <option>\``,
        `📌 *Example:* \`${prefix}mentionreply on\``,
        `> Powered by ALADDIN-MD𝟽𝟿 👑`,
      ].join("\n"),
    };
  }

  // =========================================================================
  // .sudo / .delsudo / .listsudo
  // =========================================================================
  if (command === "sudo") {
    if (!isOwnerOrAdminSession) {
      return {
        category: "Owner",
        status: "error",
        reply: "⛔ Only the Bot Owner can grant Sudo access.",
      };
    }
    const target = resolveTargetPhone(ctx, rawArgs);
    if (!target) {
      return {
        category: "Owner",
        status: "error",
        reply: `Usage: \`${prefix}sudo @user\` or \`${prefix}sudo 923001234567\``,
      };
    }
    const now = new Date().toISOString();
    await db.execute({
      sql: `INSERT INTO sudo_users (phone, label, added_by, created_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET added_by = excluded.added_by`,
      args: [target, `Sudo +${target}`, user.phone, now],
    });
    invalidateSudoCache();
    return {
      category: "Owner",
      reply: `👑 *Sudo Added:* +${target}\n• User now has elevated bot configuration permissions.`,
    };
  }

  if (command === "delsudo") {
    if (!isOwnerOrAdminSession) {
      return {
        category: "Owner",
        status: "error",
        reply: "⛔ Only the Bot Owner can revoke Sudo access.",
      };
    }
    const target = resolveTargetPhone(ctx, rawArgs);
    if (!target) {
      return {
        category: "Owner",
        status: "error",
        reply: `Usage: \`${prefix}delsudo @user\` or \`${prefix}delsudo 923001234567\``,
      };
    }
    if (isOwnerPhone(target)) {
      return {
        category: "Owner",
        status: "error",
        reply: "⛔ Primary Owner cannot be removed from Sudo privileges.",
      };
    }
    const delRes = await db.execute({
      sql: `DELETE FROM sudo_users WHERE phone = ?`,
      args: [target],
    });
    invalidateSudoCache();
    return {
      category: "Owner",
      reply:
        Number(delRes.rowsAffected || 0) > 0
          ? `🗑️ Removed *+${target}* from Sudo list.`
          : `ℹ️ Number *+${target}* was not in the Sudo list.`,
    };
  }

  if (command === "listsudo") {
    if (!isSudo && !canConfigure) {
      return {
        category: "Owner",
        status: "error",
        reply: "⛔ Owner or Sudo access required to view the Sudo list.",
      };
    }
    const res = await db.execute(`SELECT phone, created_at FROM sudo_users ORDER BY created_at DESC`);
    const lines = res.rows.map(
      (r, idx) => `${idx + 1}. +${normalizePhone(String(r.phone))} _(${String(r.created_at).slice(0, 10)})_`
    );
    return {
      category: "Owner",
      reply: [
        `👑 *Authorized Sudo Users*`,
        `• Primary Owner: *+${normalizeWaPairingPhone(settings.owner_phone || "923113921794")}*`,
        lines.length ? lines.join("\n") : `• No additional sudo users added yet.`,
        `\nUsage: \`${prefix}sudo <phone/@user>\` | \`${prefix}delsudo <phone/@user>\``,
      ].join("\n"),
    };
  }

  // Permission check for all mutating configuration commands
  if (!canConfigure && rawArgs.trim().toLowerCase() !== "status" && rawArgs.trim() !== "") {
    return {
      category: "Settings",
      status: "error",
      reply: `⛔ Owner, Sudo, Session Host, or Group Admin permission required for \`${prefix}${command}\`.`,
    };
  }

  // =========================================================================
  // .prefix <new_prefix>
  // =========================================================================
  if (command === "prefix") {
    const p = rawArgs.trim().slice(0, 3);
    if (!p) {
      return {
        category: "Settings",
        reply: `⚙️ Current command prefix: \`${prefix}\`\nUsage: \`${prefix}prefix !\``,
      };
    }
    if (!isSudo) {
      return {
        category: "Settings",
        status: "error",
        reply: "⛔ Only Owner or Sudo can change the global command prefix.",
      };
    }
    await setSetting("prefix", p);
    notifySettingsChange();
    return {
      category: "Settings",
      reply: `⚙️ Command prefix updated live to \`${p}\``,
    };
  }

  // =========================================================================
  // .mode <public | private | group | inbox>
  // =========================================================================
  if (command === "mode") {
    const arg = rawArgs.trim().toLowerCase();
    const cur = (settings.mode || "public").toLowerCase();
    if (!arg || arg === "status") {
      return {
        category: "Settings",
        reply: [
          `🌐 *Bot Access Mode:* *${cur.toUpperCase()}*`,
          `• \`public\`: Works in all groups & private DMs`,
          `• \`private\`: Owner, Sudo & Session Host only`,
          `• \`group\`: Responds only in group chats (Owner/Sudo bypass)`,
          `• \`inbox\`: Responds only in private DMs (Owner/Sudo bypass)`,
        ].join("\n"),
      };
    }
    if (!isSudo && !ctx.isSessionHost) {
      return {
        category: "Settings",
        status: "error",
        reply: "⛔ Only Owner, Sudo, or Session Host can change Bot Mode.",
      };
    }
    if (!["public", "private", "group", "inbox"].includes(arg)) {
      return {
        category: "Settings",
        status: "error",
        reply: `Usage: \`${prefix}mode <public | private | group | inbox>\``,
      };
    }
    await setSetting("mode", arg);
    notifySettingsChange();
    return {
      category: "Settings",
      reply: `✅ Bot mode switched to *${arg.toUpperCase()}*.`,
    };
  }

  // =========================================================================
  // .description <text> & .stickername <name> & .owneremojis & .reactemojis & .statusemoji
  // =========================================================================
  if (command === "description") {
    if (!rawArgs.trim()) {
      return {
        category: "Settings",
        reply: `📝 *Bot Description / Status:*\n${settings.description || settings.bio || "Not set"}\n\nUsage: \`${prefix}description <text>\``,
      };
    }
    const text = rawArgs.trim().slice(0, 139);
    await Promise.all([setSetting("description", text), setSetting("bio", text)]);
    notifySettingsChange();
    const waUpdated = await updateWhatsAppProfileBio(text, ctx.sessionOwnerPhone).catch(() => false);
    return {
      category: "Settings",
      reply: `📝 *Bot Description Updated*\n• Text: ${text}\n• WhatsApp Profile Status Sync: *${waUpdated ? "Applied Live" : "Saved locally"}*`,
    };
  }

  if (command === "stickername") {
    if (!rawArgs.trim()) {
      return {
        category: "Settings",
        reply: `🖼️ *Sticker Pack Name:* *${settings.stickername || "ALADDIN MD𝟽𝟿|TEAM 7T9"}*\nUsage: \`${prefix}stickername PackName | AuthorName\``,
      };
    }
    const cleanName = rawArgs.trim().slice(0, 80);
    await setSetting("stickername", cleanName);
    notifySettingsChange();
    return {
      category: "Settings",
      reply: `🖼️ Sticker pack metadata updated to *${cleanName}*.`,
    };
  }

  if (command === "reactemojis" || command === "owneremojis" || command === "statusemoji") {
    const key =
      command === "reactemojis"
        ? "reactemojis"
        : command === "owneremojis"
        ? "owneremojis"
        : "statusemoji";
    if (!rawArgs.trim() || rawArgs.trim().toLowerCase() === "status") {
      return {
        category: "Settings",
        reply: `🎭 *${command}:* ${settings[key] || "Default"}\nUsage: \`${prefix}${command} ❤️,🔥,✨,👑\``,
      };
    }
    const parsed = parseEmojiListInput(rawArgs);
    if (parsed.length === 0) {
      return {
        category: "Settings",
        status: "error",
        reply: `Usage: \`${prefix}${command} 😍,❤️,🔥,✨\``,
      };
    }
    const saved = parsed.join(",");
    await setSetting(key, saved);
    notifySettingsChange();
    return {
      category: "Settings",
      reply: `🎭 *${command.toUpperCase()} Updated:* ${parsed.join(" ")}`,
    };
  }

  // =========================================================================
  // .autoreact / .autoreaction <on | off | all | incoming | outgoing | private | groups | status>
  // =========================================================================
  if (command === "autoreact" || command === "autoreaction" || command === "autoreactall" || command === "reactbot") {
    const arg = rawArgs.trim().toLowerCase();
    const currentlyOn = settings.autoreact_enabled === "true";
    const curMode = settings.autoreact_mode || "all";

    if (!arg || arg === "status") {
      return {
        category: "Automation",
        reply: [
          `🤖 *Auto-Reaction Engine (.autoreaction / .autoreact)*`,
          `• Status: *${currentlyOn ? "ON" : "OFF"}*`,
          `• Target Scope: *${curMode.toUpperCase()}*`,
          `• Mode: Varied random emoji reaction on every message (zero delay, loop-safe)`,
          `• Custom Emojis: ${settings.reactemojis || "Diverse 45+ Emoji Pool"}`,
          `• Usage: \`${prefix}autoreaction on\` | \`${prefix}autoreaction off\` | \`${prefix}autoreact private|groups\``,
        ].join("\n"),
      };
    }

    const scopeModes = new Set(["all", "incoming", "outgoing", "private", "groups"]);
    if (scopeModes.has(arg)) {
      await Promise.all([
        setSetting("autoreact_enabled", "true"),
        setSetting("autoreact_mode", arg),
      ]);
      notifySettingsChange();
      return {
        category: "Automation",
        reply: `🤖 *Auto-Reaction ENABLED* (${arg.toUpperCase()} chats/messages)\n• Instant varied emoji reaction on every message.`,
      };
    }

    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Automation",
        status: "error",
        reply: `Usage: \`${prefix}${command} <on|off|all|incoming|outgoing|private|groups|status>\``,
      };
    }

    await Promise.all([
      setSetting("autoreact_enabled", val ? "true" : "false"),
      ...(val && !settings.autoreact_mode ? [setSetting("autoreact_mode", "all")] : []),
    ]);
    notifySettingsChange();
    return {
      category: "Automation",
      reply: val
        ? `🤖 *Auto-Reaction ENABLED* (Scope: *${curMode.toUpperCase()}*)\n• Every incoming message now gets an instant, varied emoji reaction with anti-loop protection.`
        : `🤖 *Auto-Reaction DISABLED*`,
    };
  }

  // =========================================================================
  // .statusview & .statuslike
  // =========================================================================
  if (command === "statusview") {
    const arg = rawArgs.trim().toLowerCase();
    if (!arg || arg === "status") {
      return {
        category: "Automation",
        reply: `👁️ *Auto Status View:* *${settings.statusview === "true" ? "ON" : "OFF"}*\nUsage: \`${prefix}statusview on|off\``,
      };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return { category: "Automation", status: "error", reply: `Usage: \`${prefix}statusview <on|off>\`` };
    }
    await setSetting("statusview", val ? "true" : "false");
    notifySettingsChange();
    return {
      category: "Automation",
      reply: `👁️ Auto Status View is now *${val ? "ENABLED" : "DISABLED"}*.`,
    };
  }

  if (command === "statuslike") {
    const arg = rawArgs.trim().toLowerCase();
    const sessionKey = sessionPhone ? `reactst_session:${sessionPhone}` : "";
    const isOn =
      settings.statuslike === "true" || Boolean(sessionKey && settings[sessionKey] === "true");
    if (!arg || arg === "status") {
      return {
        category: "Automation",
        reply: [
          `💖 *Auto Status Like / Reaction:* *${isOn ? "ON" : "OFF"}*`,
          `• Emojis: ${settings.statusemoji || "❤️,🔥,😍,⚡"}`,
          `• Usage: \`${prefix}statuslike on|off\` & \`${prefix}statusemoji ❤️,🔥,😍\``,
        ].join("\n"),
      };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return { category: "Automation", status: "error", reply: `Usage: \`${prefix}statuslike <on|off>\`` };
    }
    await setSetting("statuslike", val ? "true" : "false");
    if (val) await setSetting("statusview", "true");
    if (sessionKey) {
      await setSetting(sessionKey, val ? "true" : "false");
    }
    notifySettingsChange();
    return {
      category: "Automation",
      reply: `💖 Auto Status Like is now *${val ? "ENABLED" : "DISABLED"}* (View synced).`,
    };
  }

  // =========================================================================
  // .welcome / .goodbye / .setwelcome / .setgoodbye
  // =========================================================================
  if (command === "welcome" || command === "goodbye") {
    const parts = rawArgs.trim().toLowerCase().split(/\s+/);
    const arg = parts[0] || "";
    const globalFlag = parts[1] === "all" || parts[1] === "global" || !isGroup;
    const settingKey = command === "welcome" ? "welcome_enabled" : "goodbye_enabled";

    if (!arg || arg === "status") {
      const grp = isGroup ? await getOrCreateGroupPolicy(chatJid) : null;
      const grpVal = grp
        ? command === "welcome"
          ? grp.welcome_enabled === 1
          : grp.goodbye_enabled === 1
        : null;
      return {
        category: "Group Management",
        reply: [
          `👋 *${command === "welcome" ? "Welcome" : "Goodbye"} Messages*`,
          `• Global Default: *${settings[settingKey] === "true" ? "ON" : "OFF"}*`,
          grpVal !== null ? `• This Group: *${grpVal ? "ON" : "OFF"}*` : "",
          `• Template: _${(command === "welcome" ? settings.welcome_message : settings.goodbye_message) || ""}_`,
          `• Usage: \`${prefix}${command} on|off\``,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }

    const val = parseToggle(arg);
    if (val === null) {
      return { category: "Group Management", status: "error", reply: `Usage: \`${prefix}${command} <on|off>\`` };
    }
    if (isGroup) {
      await updateGroupPolicy(
        chatJid,
        command === "welcome" ? { welcome_enabled: val ? 1 : 0 } : { goodbye_enabled: val ? 1 : 0 }
      );
      await setSetting(
        `${command}_group:${chatJid}`,
        val ? "true" : "false"
      );
    }
    if (globalFlag) {
      await setSetting(settingKey, val ? "true" : "false");
    }
    notifySettingsChange();
    return {
      category: "Group Management",
      reply: `👋 ${command === "welcome" ? "Welcome" : "Goodbye"} messages are now *${val ? "ENABLED" : "DISABLED"}*${isGroup ? " for this group" : " globally"}.`,
    };
  }

  if (command === "setwelcome" || command === "setgoodbye") {
    const key = command === "setwelcome" ? "welcome_message" : "goodbye_message";
    if (!rawArgs.trim()) {
      return {
        category: "Group Management",
        reply: `📝 Current message:\n${settings[key] || ""}\n\nSupports \`{user}\` and \`{group}\`.\nUsage: \`${prefix}${command} Assalam-o-Alaikum {user}, welcome to {group}!\``,
      };
    }
    const clean = rawArgs.trim().slice(0, 600);
    await setSetting(key, clean);
    notifySettingsChange();
    return {
      category: "Group Management",
      reply: `✅ ${command === "setwelcome" ? "Welcome" : "Goodbye"} message updated:\n\n_${clean}_`,
    };
  }

  // =========================================================================
  // .mentionreply / .setmentionreply
  // =========================================================================
  if (command === "mentionreply") {
    const parts = rawArgs.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const arg = parts[0] || "";
    let groupMap: Record<string, boolean> = {};
    try {
      groupMap = JSON.parse(settings.mentionreply_groups_json || "{}");
    } catch {
      groupMap = {};
    }

    if (!arg || arg === "status") {
      const grpState = isGroup && typeof groupMap[chatJid] === "boolean"
        ? groupMap[chatJid]
          ? "ON"
          : "OFF"
        : "INHERIT";
      return {
        category: "Reply Settings",
        reply: [
          `💬 *Mention Reply Settings*`,
          `• Global Status: *${settings.mentionreply === "true" ? "ON" : "OFF"}*`,
          isGroup ? `• This Group Override: *${grpState}*` : "",
          `• AI Reply Mode: *${settings.mentionreply_ai === "true" ? "ON (JARVIS AI)" : "OFF (Custom Text)"}*`,
          `• Custom Text: _${settings.setmentionreply || ""}_`,
          `• Usage: \`${prefix}mentionreply on|off|ai\`, \`${prefix}setmentionreply <text>\``,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }

    if (arg === "ai") {
      const aiVal = parts[1] ? parseToggle(parts[1]) : settings.mentionreply_ai !== "true";
      if (aiVal === null) {
        return { category: "Reply Settings", status: "error", reply: `Usage: \`${prefix}mentionreply ai on|off\`` };
      }
      await Promise.all([
        setSetting("mentionreply", "true"),
        setSetting("mentionreply_ai", aiVal ? "true" : "false"),
      ]);
      notifySettingsChange();
      return {
        category: "Reply Settings",
        reply: `✨ Mention Reply JARVIS AI mode is now *${aiVal ? "ENABLED" : "DISABLED"}*.`,
      };
    }

    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Reply Settings",
        status: "error",
        reply: `Usage: \`${prefix}mentionreply <on | off | ai on|off | status>\``,
      };
    }
    if (isGroup && parts[1] === "here") {
      groupMap[chatJid] = val;
      await setSetting("mentionreply_groups_json", JSON.stringify(groupMap));
    } else {
      await setSetting("mentionreply", val ? "true" : "false");
    }
    notifySettingsChange();
    return {
      category: "Reply Settings",
      reply: `✨ Mention Reply is now *${val ? "ENABLED" : "DISABLED"}*${isGroup && parts[1] === "here" ? " for this group" : ""}.`,
    };
  }

  if (command === "setmentionreply") {
    if (!rawArgs.trim()) {
      return {
        category: "Reply Settings",
        reply: `💬 Current Mention Reply:\n_${settings.setmentionreply || ""}_\n\nUsage: \`${prefix}setmentionreply <message>\` or \`${prefix}setmentionreply ai\``,
      };
    }
    if (rawArgs.trim().toLowerCase() === "ai") {
      await Promise.all([
        setSetting("mentionreply", "true"),
        setSetting("mentionreply_ai", "true"),
      ]);
      notifySettingsChange();
      return {
        category: "Reply Settings",
        reply: `✨ Mention Reply switched to smart *JARVIS AI* responses when the bot is mentioned.`,
      };
    }
    const clean = rawArgs.trim().slice(0, 600);
    await Promise.all([
      setSetting("setmentionreply", clean),
      setSetting("mentionreply_ai", "false"),
    ]);
    notifySettingsChange();
    return {
      category: "Reply Settings",
      reply: `✅ Custom mention reply updated:\n\n_${clean}_`,
    };
  }

  // =========================================================================
  // .autoread / .autotyping / .recording / .online / .alwayson
  // =========================================================================
  if (command === "autoread" || command === "autotyping" || command === "recording") {
    const arg = rawArgs.trim().toLowerCase();
    const cur = settings[command] === "true";
    if (!arg || arg === "status") {
      return {
        category: "Auto Features",
        reply: `⚙️ *${command.toUpperCase()}:* *${cur ? "ON" : "OFF"}*\nUsage: \`${prefix}${command} on|off\``,
      };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return { category: "Auto Features", status: "error", reply: `Usage: \`${prefix}${command} <on|off>\`` };
    }
    await setSetting(command, val ? "true" : "false");
    notifySettingsChange();
    return {
      category: "Auto Features",
      reply: `✅ *${command.toUpperCase()}* is now *${val ? "ENABLED" : "DISABLED"}*.`,
    };
  }

  if (command === "online" || command === "alwayson" || command === "alwaysonline" || command === "forceonline") {
    const arg = rawArgs.trim().toLowerCase();
    const currentlyOn = settings.alwayson_enabled === "true";
    if (!arg || arg === "status") {
      return {
        category: "Auto Features",
        reply: `🟢 *Always-On / Online Presence:* *${currentlyOn ? "ON" : "OFF"}*\nUsage: \`${prefix}${command} on|off\``,
      };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return { category: "Auto Features", status: "error", reply: `Usage: \`${prefix}${command} <on|off>\`` };
    }
    await Promise.all([
      setSetting("online", val ? "true" : "false"),
      setSetting("alwayson_enabled", val ? "true" : "false"),
      setSetting("online_status", val ? "online" : "online"),
    ]);
    await applyAlwaysOnPresenceToActiveSessions(val);
    notifySettingsChange();
    return {
      category: "Auto Features",
      reply: val
        ? `🟢 *Online Presence ENABLED* — Active WhatsApp sessions set to available.`
        : `⚪ *Always-On Presence DISABLED* — Normal presence behavior restored.`,
    };
  }

  // =========================================================================
  // ANTI FEATURES: .antilink, .antistatus, .antidelete, .delpath, .anticall, .anticallmsg, .adminaction
  // =========================================================================
  if (command === "antilink") {
    const arg = rawArgs.trim().toLowerCase();
    const grp = await getOrCreateGroupPolicy(chatJid);
    if (!arg || arg === "status") {
      return {
        category: "Anti Features",
        reply: `🔗 *Anti-Link:* Group *${grp.antilink ? "ON" : "OFF"}* · Global Mode *${(settings.antilink_mode || "off").toUpperCase()}*\nUsage: \`${prefix}antilink <on | off | warn | delete>\``,
      };
    }
    if (arg === "on" || arg === "warn" || arg === "delete" || arg === "off") {
      const enabled = arg !== "off";
      await setSetting("antilink_mode", arg === "on" ? "delete" : arg);
      if (isGroup) {
        await updateGroupPolicy(chatJid, { antilink: enabled ? 1 : 0 });
      }
      notifySettingsChange();
      return {
        category: "Anti Features",
        reply: `🔗 *Anti-Link* set to *${arg.toUpperCase()}*${isGroup ? " for this group" : ""}.`,
      };
    }
    return {
      category: "Anti Features",
      status: "error",
      reply: `Usage: \`${prefix}antilink <on | off | warn | delete | status>\``,
    };
  }

  if (command === "antistatus") {
    const arg = rawArgs.trim().toLowerCase();
    const cur = (settings.antistatus || "off").toLowerCase();
    if (!arg || arg === "status") {
      return {
        category: "Anti Features",
        reply: `📣 *Anti-Status Protection:* *${cur.toUpperCase()}*\nBlocks or warns when contacts forward/mention WhatsApp Statuses inside groups.\nUsage: \`${prefix}antistatus <on | off | warn | delete>\``,
      };
    }
    if (!["on", "off", "warn", "delete"].includes(arg)) {
      return {
        category: "Anti Features",
        status: "error",
        reply: `Usage: \`${prefix}antistatus <on | off | warn | delete | status>\``,
      };
    }
    await setSetting("antistatus", arg);
    notifySettingsChange();
    return {
      category: "Anti Features",
      reply: `📣 *Anti-Status* updated to *${arg.toUpperCase()}*.`,
    };
  }

  if (command === "delpath") {
    const arg = rawArgs.trim().toLowerCase();
    const cur = (settings.delpath || "inbox").toLowerCase();
    if (!arg || arg === "status") {
      return {
        category: "Anti Features",
        reply: `📬 *Anti-Delete & Recovery Path:* *${cur.toUpperCase()}*\n• \`inbox\`: Sends recovered messages privately to your own WhatsApp DM\n• \`same\`: Sends recovered messages in the same chat where deleted\nUsage: \`${prefix}delpath <same | inbox>\``,
      };
    }
    if (arg !== "same" && arg !== "inbox") {
      return { category: "Anti Features", status: "error", reply: `Usage: \`${prefix}delpath <same | inbox>\`` };
    }
    await setSetting("delpath", arg);
    notifySettingsChange();
    return {
      category: "Anti Features",
      reply: `📬 Anti-Delete delivery path set to *${arg.toUpperCase()}*.`,
    };
  }

  if (command === "antidelete") {
    const arg = rawArgs.trim().toLowerCase();
    if (!arg || arg === "status") {
      const grp = isGroup ? await getOrCreateGroupPolicy(chatJid) : null;
      return {
        category: "Privacy & Anti-Delete",
        reply: [
          `🛡️ *Anti-Delete Recovery*`,
          `• Group Anti-Delete: *${settings.antidelete_gc === "true" ? "ON" : "OFF"}*`,
          `• Private Chat Anti-Delete: *${settings.antidelete_pm === "true" ? "ON" : "OFF"}*`,
          `• Delivery Target (\`${prefix}delpath\`): *${(settings.delpath || "inbox").toUpperCase()}*`,
          grp ? `• This Group: *${grp.antidelete === 1 ? "ON" : grp.antidelete === 2 ? "OFF" : "INHERIT"}*` : "",
          `• Controls: \`${prefix}antidelete on|off|gc on|pm on|clear\``,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }
    if (arg === "clear") {
      const deletedCount = await purgeRetainedMessages(isGroup ? chatJid : undefined);
      return { category: "Privacy & Anti-Delete", reply: `🗑️ Cleared *${deletedCount}* retained message(s).` };
    }
    if (arg.startsWith("gc ")) {
      const v = parseToggle(arg.slice(3));
      if (v === null) return { category: "Privacy & Anti-Delete", status: "error", reply: `Usage: \`${prefix}antidelete gc <on|off>\`` };
      await setSetting("antidelete_gc", v ? "true" : "false");
      if (isGroup) await updateGroupPolicy(chatJid, { antidelete: v ? 1 : 2 });
      notifySettingsChange();
      return { category: "Privacy & Anti-Delete", reply: `🛡️ Group Anti-Delete *${v ? "ENABLED" : "DISABLED"}*.` };
    }
    if (arg.startsWith("pm ")) {
      const v = parseToggle(arg.slice(3));
      if (v === null) return { category: "Privacy & Anti-Delete", status: "error", reply: `Usage: \`${prefix}antidelete pm <on|off>\`` };
      await setSetting("antidelete_pm", v ? "true" : "false");
      notifySettingsChange();
      return { category: "Privacy & Anti-Delete", reply: `🛡️ Private Anti-Delete *${v ? "ENABLED" : "DISABLED"}*.` };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return { category: "Privacy & Anti-Delete", status: "error", reply: `Usage: \`${prefix}antidelete <on|off|gc on|pm on|clear|status>\`` };
    }
    await Promise.all([
      setSetting("antidelete_gc", val ? "true" : "false"),
      setSetting("antidelete_pm", val ? "true" : "false"),
    ]);
    if (isGroup) await updateGroupPolicy(chatJid, { antidelete: val ? 1 : 2 });
    notifySettingsChange();
    return {
      category: "Privacy & Anti-Delete",
      reply: `🛡️ Anti-Delete *${val ? "ENABLED (GC + PM)" : "DISABLED"}* — Delivery: *${(settings.delpath || "inbox").toUpperCase()}*.`,
    };
  }

  if (command === "anticall") {
    const arg = rawArgs.trim().toLowerCase();
    if (!arg || arg === "status") {
      return {
        category: "Anti Features",
        reply: `📵 *Anti-Call Rejection:* *${settings.anticall === "true" ? "ON" : "OFF"}*\nUsage: \`${prefix}anticall on|off\``,
      };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return { category: "Anti Features", status: "error", reply: `Usage: \`${prefix}anticall <on|off>\`` };
    }
    await setSetting("anticall", val ? "true" : "false");
    notifySettingsChange();
    return {
      category: "Anti Features",
      reply: `📵 Anti-Call auto-rejection is now *${val ? "ENABLED" : "DISABLED"}*.`,
    };
  }

  if (command === "anticallmsg") {
    const trimmed = rawArgs.trim();
    const lower = trimmed.toLowerCase();
    if (!trimmed || lower === "status") {
      return {
        category: "Anti Features",
        reply: [
          `💬 *Anti-Call Auto Message:* *${settings.anticallmsg === "true" ? "ON" : "OFF"}*`,
          `• Message: _${settings.anticallmsg_text || "Not set"}_`,
          `• Usage: \`${prefix}anticallmsg on|off\` or \`${prefix}anticallmsg Please don't call this bot number.\``,
        ].join("\n"),
      };
    }
    const toggle = parseToggle(lower);
    if (toggle !== null) {
      await setSetting("anticallmsg", toggle ? "true" : "false");
      notifySettingsChange();
      return {
        category: "Anti Features",
        reply: `💬 Anti-Call Reply Message is now *${toggle ? "ENABLED" : "DISABLED"}*.`,
      };
    }
    await Promise.all([
      setSetting("anticallmsg", "true"),
      setSetting("anticallmsg_text", trimmed.slice(0, 500)),
    ]);
    notifySettingsChange();
    return {
      category: "Anti Features",
      reply: `✅ Anti-Call Reply Message enabled & saved:\n\n_${trimmed.slice(0, 500)}_`,
    };
  }

  if (command === "adminaction") {
    const arg = rawArgs.trim().toLowerCase();
    const cur = (settings.adminaction || "warn").toLowerCase();
    if (!arg || arg === "status") {
      return {
        category: "Anti Features",
        reply: `🛡️ *Group Admin Action Policy:* *${cur.toUpperCase()}*\n• Options: \`warn\`, \`delete\`, \`kick\`, \`off\` (kick applies only when the bot is a group admin).\nUsage: \`${prefix}adminaction <warn|delete|kick|off>\``,
      };
    }
    const mapped = arg === "on" ? "warn" : arg;
    if (!["off", "warn", "kick", "delete"].includes(mapped)) {
      return {
        category: "Anti Features",
        status: "error",
        reply: `Usage: \`${prefix}adminaction <warn | delete | kick | off>\``,
      };
    }
    await setSetting("adminaction", mapped);
    notifySettingsChange();
    return {
      category: "Anti Features",
      reply: `🛡️ Group Admin Action set to *${mapped.toUpperCase()}*.`,
    };
  }

  // =========================================================================
  // .antivv & .autovv (Honest View-Once Recovery Controls)
  // =========================================================================
  if (command === "antivv" || command === "autovv") {
    const arg = rawArgs.trim().toLowerCase();
    const isAntiVv = command === "antivv";
    const active = isAntiVv
      ? settings.antivv === "true" || settings.antionce_enabled === "true"
      : settings.autovv === "true" || settings.antionce_enabled === "true";

    if (!arg || arg === "status") {
      return {
        category: "Privacy & Anti-Delete",
        reply: [
          `👁️ *${isAntiVv ? "Anti View-Once (.antivv)" : "Auto View-Once (.autovv)"}*`,
          `• Status: *${active ? "ON" : "OFF"}*`,
          `• Delivery Path (\`${prefix}delpath\`): *${(settings.delpath || "inbox").toUpperCase()}*`,
          `• Note: View-Once media can only be cached and recovered when received while your WhatsApp device session is online.`,
          `• Usage: \`${prefix}${command} on|off\``,
        ].join("\n"),
      };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: `Usage: \`${prefix}${command} <on | off | status>\``,
      };
    }
    const flag = val ? "true" : "false";
    if (isAntiVv) {
      await setSetting("antivv", flag);
    } else {
      await Promise.all([
        setSetting("autovv", flag),
        setSetting("antionce_enabled", flag),
        setSetting("viewonce_notice_enabled", flag),
      ]);
    }
    notifySettingsChange();
    return {
      category: "Privacy & Anti-Delete",
      reply: `👁️ *${command.toUpperCase()}* is now *${val ? "ENABLED" : "DISABLED"}*.`,
    };
  }

  return null;
}
