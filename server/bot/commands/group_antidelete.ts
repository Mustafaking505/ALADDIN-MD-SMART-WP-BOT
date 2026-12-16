import { getDb, setSetting } from "../../db/client.ts";
import {
  getOrCreateGroupPolicy,
  purgeRetainedMessages,
  updateGroupPolicy,
} from "../../services/messageRetention.ts";
import {
  applyAlwaysOnPresenceToActiveSessions,
  normalizeWaPairingPhone,
} from "../../services/whatsappMd.ts";
import { setAfkCacheEntry } from "../engine.ts";
import {
  isSessionAutoReactEnabled,
  isSessionAutoReadEnabled,
  isSessionAutoTypingEnabled,
  isSessionPublicModeEnabled,
  normalizeSessionPhoneKey,
} from "../sessionSecurity.ts";
import type { BotLanguage, CommandContext, CommandResult } from "../types.ts";
import { isPrivileged, normalizePhone } from "../users.ts";

function parseToggle(raw: string): number | null {
  const v = raw.trim().toLowerCase();
  if (v === "on" || v === "enable" || v === "true" || v === "1") return 1;
  if (v === "off" || v === "disable" || v === "false" || v === "0") return 0;
  return null;
}

export async function handleGroupAndAntiDeleteCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, user } = ctx;
  const prefix = settings.prefix || ".";
  const db = getDb();
  const chatJid = ctx.chatJid || `sim:${user.phone}`;
  const isGroup = Boolean(ctx.isGroup);
  const canModerate =
    isPrivileged(user, ctx.isAdminSession) ||
    Boolean(ctx.isGroupAdmin) ||
    Boolean(ctx.isSessionHost);

  // =========================================================================
  // USER FEATURES: .afk, .language / .lang, .myinfo
  // =========================================================================
  if (command === "afk") {
    const reason = rawArgs.trim() || "Busy / Away from WhatsApp";
    const now = new Date().toISOString();
    setAfkCacheEntry(user.phone, reason.slice(0, 200), now);
    await db.execute({
      sql: `INSERT INTO afk_status (phone, reason, since) VALUES (?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET reason = excluded.reason, since = excluded.since`,
      args: [user.phone, reason.slice(0, 200), now],
    });
    return {
      category: "User",
      reply: `🌙 *AFK Status Enabled*\n• User: *${user.name}*\n• Reason: ${reason}\n• Note: Your AFK status will automatically clear when you send your next message.`,
    };
  }

  if (command === "language" || command === "lang") {
    const input = rawArgs.trim().toLowerCase();
    const map: Record<string, BotLanguage> = {
      en: "en",
      english: "en",
      ur: "ur",
      urdu: "ur",
      roman: "roman_ur",
      roman_ur: "roman_ur",
      "roman urdu": "roman_ur",
    };
    const nextLang = map[input];
    if (!nextLang) {
      return {
        category: "User",
        status: "error",
        reply: `Usage: ${prefix}language <en | ur | roman_ur>\n• Current language: *${user.language.toUpperCase()}*\n• Example: ${prefix}language roman_ur`,
      };
    }
    await db.execute({
      sql: `UPDATE users SET language = ?, updated_at = ? WHERE phone = ?`,
      args: [nextLang, new Date().toISOString(), user.phone],
    });
    return {
      category: "User",
      reply: `🌐 Preferred language updated to *${nextLang.toUpperCase()}* for ${user.name}.`,
    };
  }

  if (command === "myinfo") {
    return {
      category: "User",
      reply: [
        `🪪 *My Account Overview*`,
        `• Name: *${user.name}*`,
        `• Number: ${user.phone}`,
        `• Plan: *${user.role.toUpperCase()}*${user.vip_until ? ` (expires ${user.vip_until.slice(0, 10)})` : ""}`,
        `• Level: ${user.level} (${user.xp} XP)`,
        `• Coins: ${user.coins}`,
        `• Language: ${user.language.toUpperCase()}`,
        `• Commands Used: ${user.command_count}`,
      ].join("\n"),
    };
  }

  // =========================================================================
  // PUBLIC / PRIVATE MODE (.publicmode / .public on | off | status) — Per-User Isolated
  // =========================================================================
  if (
    command === "public" ||
    command === "publicmode" ||
    command === "private" ||
    command === "privatemode" ||
    command === "self" ||
    command === "selfmode"
  ) {
    const rawArg = rawArgs.trim().toLowerCase();
    const rawTarget = ctx.sessionOwnerPhone || (ctx.channel === "simulator" ? user.phone : "");
    const targetSessionPhone = normalizeSessionPhoneKey(rawTarget);
    const settingKey = targetSessionPhone ? `public_session:${targetSessionPhone}` : "public_mode";
    const currentlyPublic = isSessionPublicModeEnabled(settings, targetSessionPhone);

    if (!rawArg || rawArg === "status") {
      return {
        category: "Privacy & Anti-Delete",
        reply: [
          `🔒 *Per-User Bot Access Mode (${prefix}publicmode)*`,
          `• Account: *+${targetSessionPhone || normalizeWaPairingPhone(user.phone)}*`,
          `• Current Mode: *${currentlyPublic ? "PUBLIC 🌐 (Sab Use Kar Sakte Hain)" : "PRIVATE 🔒 (Sirf Aap Khud Use Kar Sakte Hain)"}*`,
          ``,
          `📌 *Commands:*`,
          `• \`${prefix}publicmode on\` — Koi bhi user aapke bot ke public commands use kar sakega`,
          `• \`${prefix}publicmode off\` — Sirf aap khud apna bot use kar sakenge (baki sab blocked)`,
        ].join("\n"),
      };
    }

    const isOwnAccount =
      Boolean(ctx.isSessionHost) ||
      ctx.channel === "simulator" ||
      isPrivileged(user, ctx.isAdminSession);

    if (!isOwnAccount) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply:
          "⛔ Only the connected WhatsApp account holder can change `.publicmode on/off` for their own bot.",
      };
    }

    const parsedToggle = parseToggle(rawArg);
    if (parsedToggle === null) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: `Usage: ${prefix}publicmode <on | off | status>`,
      };
    }

    const isPrivateAlias =
      command === "private" || command === "privatemode" || command === "self" || command === "selfmode";
    const nextPublic = isPrivateAlias ? parsedToggle === 0 : parsedToggle === 1;

    await setSetting(settingKey, nextPublic ? "true" : "false");
    return {
      category: "Privacy & Anti-Delete",
      reply: nextPublic
        ? `🌐 *PUBLIC MODE ENABLED (+${targetSessionPhone || "Global"})*\n• Ab doosre users bhi aapke WhatsApp bot ke allowed commands (e.g. \`.menu\`, \`.song\`, \`.down\`) use kar sakte hain.\n• Security shield active: aapki apni settings aur personal tools sirf aapke control mein rahenge.`
        : `🔒 *PRIVATE MODE ENABLED (${prefix}publicmode off)*\n• Account: *+${targetSessionPhone || "Global"}*\n• Ab **SIRF AAP** apna bot use kar sakte hain — kisi aur user ke command ya message par aapka bot reply nahi karega.`,
    };
  }

  // =========================================================================
  // AUTO-REACT COMMAND (.autoreaction / .autoreact on | off | status)
  // =========================================================================
  if (command === "autoreact" || command === "autoreaction" || command === "reactbot") {
    const arg = rawArgs.trim().toLowerCase();
    const rawTarget = ctx.sessionOwnerPhone || (ctx.channel === "simulator" ? user.phone : "");
    const targetSessionPhone = normalizeSessionPhoneKey(rawTarget);
    const settingKey =
      targetSessionPhone && ctx.channel !== "simulator"
        ? `autoreact_session:${targetSessionPhone}`
        : targetSessionPhone && ctx.sessionOwnerPhone
        ? `autoreact_session:${targetSessionPhone}`
        : "autoreact_enabled";
    const currentlyOn = isSessionAutoReactEnabled(settings, targetSessionPhone);

    if (!arg || arg === "status") {
      return {
        category: "Automation",
        reply: [
          `⚡ *Auto-Reaction Status (${prefix}autoreaction)*`,
          `• Account: *+${targetSessionPhone || normalizeWaPairingPhone(user.phone)}*`,
          `• Status: *${currentlyOn ? "ON ✅" : "OFF ⚪"}*`,
          `• Mode: On hone par chats mein jisse baat kar rahe ho uske **har aane wale message** aur bot replies par automatic emoji react karta hai!`,
          `• Usage: \`${prefix}autoreaction on\` | \`${prefix}autoreaction off\``,
        ].join("\n"),
      };
    }

    const isOwnAccount =
      Boolean(ctx.isSessionHost) ||
      ctx.channel === "simulator" ||
      isPrivileged(user, ctx.isAdminSession);

    if (!isOwnAccount && !canModerate) {
      return {
        category: "Automation",
        status: "error",
        reply: "⛔ Only the connected WhatsApp account holder or Owner can toggle Auto-Reaction.",
      };
    }

    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Automation",
        status: "error",
        reply: `Usage: ${prefix}autoreaction <on | off | status>`,
      };
    }

    await setSetting(settingKey, val === 1 ? "true" : "false");
    return {
      category: "Automation",
      reply:
        val === 1
          ? `⚡ *Auto-Reaction ENABLED (+${targetSessionPhone || "Global"})*\n• Ab chats mein jisse baat ho rahi hai uske **har aane wale message** aur bot replies par automatically alag-alag emojis react honge.`
          : `⚪ *Auto-Reaction DISABLED (+${targetSessionPhone || "Global"})*\n• Ab chats mein auto emoji reactions band kar diye gaye hain.`,
    };
  }

  // =========================================================================
  // AUTO-READ COMMAND (.autoread / .seen on | off | status)
  // =========================================================================
  if (command === "autoread" || command === "seen" || command === "readreceipt") {
    const arg = rawArgs.trim().toLowerCase();
    const rawTarget = ctx.sessionOwnerPhone || (ctx.channel === "simulator" ? user.phone : "");
    const targetSessionPhone = normalizeSessionPhoneKey(rawTarget);
    const settingKey = targetSessionPhone ? `autoread_session:${targetSessionPhone}` : "autoread_enabled";
    const currentlyOn = isSessionAutoReadEnabled(settings, targetSessionPhone);

    if (!arg || arg === "status") {
      return {
        category: "Automation",
        reply: [
          `👁️ *Auto-Read Status (${prefix}autoread)*`,
          `• Account: *+${targetSessionPhone || normalizeWaPairingPhone(user.phone)}*`,
          `• Status: *${currentlyOn ? "ON ✅" : "OFF ⚪"}*`,
          `• Mode: On hone par aane wale incoming messages automatically **Seen (Blue Ticks)** ho jayenge!`,
          `• Usage: \`${prefix}autoread on\` | \`${prefix}autoread off\``,
        ].join("\n"),
      };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return { category: "Automation", status: "error", reply: `Usage: ${prefix}autoread <on | off | status>` };
    }
    await setSetting(settingKey, val === 1 ? "true" : "false");
    return {
      category: "Automation",
      reply: val === 1 ? `👁️ *Auto-Read ENABLED* (Incoming chats will show blue ticks automatically)` : `⚪ *Auto-Read DISABLED*`,
    };
  }

  // =========================================================================
  // AUTO-TYPING COMMAND (.autotyping / .typing on | off | status)
  // =========================================================================
  if (command === "autotyping" || command === "typing" || command === "composing") {
    const arg = rawArgs.trim().toLowerCase();
    const rawTarget = ctx.sessionOwnerPhone || (ctx.channel === "simulator" ? user.phone : "");
    const targetSessionPhone = normalizeSessionPhoneKey(rawTarget);
    const settingKey = targetSessionPhone ? `autotyping_session:${targetSessionPhone}` : "autotyping_enabled";
    const currentlyOn = isSessionAutoTypingEnabled(settings, targetSessionPhone);

    if (!arg || arg === "status") {
      return {
        category: "Automation",
        reply: [
          `⌨️ *Auto-Typing Status (${prefix}autotyping)*`,
          `• Account: *+${targetSessionPhone || normalizeWaPairingPhone(user.phone)}*`,
          `• Status: *${currentlyOn ? "ON ✅" : "OFF ⚪"}*`,
          `• Mode: On hone par incoming messages aane par bot automatically **Typing... (Composing)** show karega!`,
          `• Usage: \`${prefix}autotyping on\` | \`${prefix}autotyping off\``,
        ].join("\n"),
      };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return { category: "Automation", status: "error", reply: `Usage: ${prefix}autotyping <on | off | status>` };
    }
    await setSetting(settingKey, val === 1 ? "true" : "false");
    return {
      category: "Automation",
      reply: val === 1 ? `⌨️ *Auto-Typing ENABLED* (Chats will show 'typing...' presence)` : `⚪ *Auto-Typing DISABLED*`,
    };
  }

  // =========================================================================
  // AUTO STATUS VIEW & REACT (.reactst on | off | status) — Per-User Session Only
  // =========================================================================
  if (command === "reactst" || command === "reactstatus" || command === "autostatusreact") {
    const arg = rawArgs.trim().toLowerCase();
    const rawTarget = ctx.sessionOwnerPhone || (ctx.channel === "simulator" ? user.phone : "");
    const targetSessionPhone = rawTarget ? normalizeWaPairingPhone(rawTarget) : "";
    const settingKey = targetSessionPhone ? `reactst_session:${targetSessionPhone}` : "";
    const currentlyOn = settingKey ? settings[settingKey] === "true" : false;

    if (!arg || arg === "status") {
      return {
        category: "Automation",
        reply: [
          `💖 *Auto Status View & React (${prefix}reactst)*`,
          `• Account: *+${targetSessionPhone || normalizeWaPairingPhone(user.phone)}*`,
          `• Status: *${currentlyOn ? "ON ✅" : "OFF ⚪"}*`,
          `• Mode: Jab bhi aapke apne contacts ka naya WhatsApp Status aaye ga, bot automatically usko **Seen/View** karega aur us par **alag-alag emojis React** karega!`,
          ``,
          `📌 *On / Off Karne Ka Tarika:*`,
          `1. Apne connected WhatsApp se likhein: \`${prefix}reactst on\``,
          `2. Band karne ke liye likhein: \`${prefix}reactst off\``,
          `3. Check karne ke liye likhein: \`${prefix}reactst status\``,
        ].join("\n"),
      };
    }

    const isOwnAccount =
      Boolean(ctx.isSessionHost) ||
      ctx.channel === "simulator" ||
      isPrivileged(user, ctx.isAdminSession);

    if (!isOwnAccount || !settingKey) {
      return {
        category: "Automation",
        status: "error",
        reply:
          "⛔ Only the connected WhatsApp account holder can enable or disable `.reactst` for their own contacts' statuses. Send `.reactst on` from your own connected WhatsApp number!",
      };
    }

    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Automation",
        status: "error",
        reply: `Usage: ${prefix}reactst <on | off | status>`,
      };
    }

    await setSetting(settingKey, val === 1 ? "true" : "false");
    return {
      category: "Automation",
      reply:
        val === 1
          ? [
              `💖 *Auto Status View & React ENABLED (+${targetSessionPhone})*`,
              `• Ab aapke apne contacts ke jitne bhi naye status aayenge:`,
              `  1. Automatically **Seen / View** honge 👁️`,
              `  2. Aate hi un par **alag-alag emojis Auto-React** honge 🔥❤️👑`,
              `• Sirf aapke apne connected WhatsApp par kaam karega!`,
            ].join("\n")
          : `⚪ *Auto Status View & React DISABLED (+${targetSessionPhone})*\n• Ab aapke contacts ke statuses par auto-view aur auto-react band kar diya gaya hai.`,
    };
  }

  // =========================================================================
  // WHATSAPP ANTI-BAN PROTECTION (.protectionwp on | off | status)
  // =========================================================================
  if (command === "protectionwp" || command === "wpprotect" || command === "antiban") {
    const arg = rawArgs.trim().toLowerCase();
    const rawTarget = ctx.sessionOwnerPhone || (ctx.channel === "simulator" ? user.phone : "");
    const targetSessionPhone = rawTarget ? normalizeWaPairingPhone(rawTarget) : "";
    const settingKey = targetSessionPhone ? `protectionwp_session:${targetSessionPhone}` : "";
    const currentlyOn = settingKey ? settings[settingKey] === "true" : false;

    if (!arg || arg === "status") {
      return {
        category: "Privacy & Anti-Delete",
        reply: [
          `🛡️ *WhatsApp Account Protection Shield (${prefix}protectionwp)*`,
          `• Account: *+${targetSessionPhone || normalizeWaPairingPhone(user.phone)}*`,
          `• Shield Status: *${currentlyOn ? "ACTIVE 🛡️" : "OFF ⚪"}*`,
          ``,
          `🔒 *Active Protection Layers:*`,
          `• Human-like typing pacing (no instant spam bursts)`,
          `• Anti-flood command cooldown (blocks rapid spam loops)`,
          `• Safe Status-React spacing (prevents automated flag spikes)`,
          `• Session Auth DB backup & clean device reconnect guard`,
          ``,
          `📌 *Usage:* \`${prefix}protectionwp on\` | \`${prefix}protectionwp off\``,
        ].join("\n"),
      };
    }

    const isOwnAccount =
      Boolean(ctx.isSessionHost) ||
      ctx.channel === "simulator" ||
      isPrivileged(user, ctx.isAdminSession);

    if (!isOwnAccount || !settingKey) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: "⛔ Only the connected WhatsApp account holder can toggle `.protectionwp` for their account.",
      };
    }

    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: `Usage: ${prefix}protectionwp <on | off | status>`,
      };
    }

    await setSetting(settingKey, val === 1 ? "true" : "false");
    return {
      category: "Privacy & Anti-Delete",
      reply:
        val === 1
          ? [
              `🛡️ *WhatsApp Protection Shield ENABLED (+${targetSessionPhone})*`,
              `• Human-like typing pacing: *ON*`,
              `• Anti-flood spam burst guard: *ON*`,
              `• Safe Status-React interval delay: *ON*`,
              `• Note: Mass unsolicited spam/DM blasts se bachein taake aapka number bilkul safe rahe.`,
            ].join("\n")
          : `⚪ *WhatsApp Protection Shield DISABLED (+${targetSessionPhone})*\n• Safe pacing aur flood-shield normal mode par wapas kar di gayi hai.`,
    };
  }

  // =========================================================================
  // ALWAYS-ON PRESENCE (.alwayson on | off | status)
  // =========================================================================
  if (command === "alwayson" || command === "alwaysonline" || command === "forceonline") {
    const arg = rawArgs.trim().toLowerCase();
    const currentlyOn = settings.alwayson_enabled === "true";

    if (!arg || arg === "status") {
      return {
        category: "Automation",
        reply: [
          `🟢 *WhatsApp Always-On Presence*`,
          `• Status: *${currentlyOn ? "ON" : "OFF"}*`,
          `• Mode: Mobile par WhatsApp band hone par bhi aapka number *Online* show hoga`,
          `• Usage: \`${prefix}alwayson on\` | \`${prefix}alwayson off\``,
        ].join("\n"),
      };
    }

    if (!canModerate) {
      return {
        category: "Automation",
        status: "error",
        reply: "⛔ Bot Owner, Session Host, or Group Admin permission required to toggle Always-On mode.",
      };
    }

    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Automation",
        status: "error",
        reply: `Usage: ${prefix}alwayson <on | off | status>`,
      };
    }

    const enabled = val === 1;
    await setSetting("alwayson_enabled", enabled ? "true" : "false");
    await applyAlwaysOnPresenceToActiveSessions(enabled);

    return {
      category: "Automation",
      reply: enabled
        ? `🟢 *Always-On Presence ENABLED*\n• Ab aap mobile se WhatsApp band bhi kar dein tab bhi aapka WhatsApp 24/7 *Online* dikhega!`
        : `⚪ *Always-On Presence DISABLED*\n• WhatsApp ab normal online/last-seen behavior par wapas aa gaya hai.`,
    };
  }

  // =========================================================================
  // ANTI-DELETE & ANTI-EDIT SYSTEM
  // =========================================================================
  if (command === "antidelete") {
    const arg = rawArgs.trim().toLowerCase();
    const retentionHours = settings.message_retention_hours || "24";

    if (!arg || arg === "status") {
      const grp = isGroup ? await getOrCreateGroupPolicy(chatJid) : null;
      const grpLabel = !grp
        ? ""
        : grp.antidelete === 1
        ? "ON (Group Override)"
        : grp.antidelete === 2
        ? "OFF (Group Override)"
        : `INHERIT (${settings.antidelete_gc === "true" ? "ON" : "OFF"})`;
      return {
        category: "Privacy & Anti-Delete",
        reply: [
          `🛡️ *Anti-Delete & Self-Inbox Recovery*`,
          `• Group Anti-Delete: *${settings.antidelete_gc === "true" ? "ON" : "OFF"}*`,
          `• Private Chat Anti-Delete: *${settings.antidelete_pm === "true" ? "ON" : "OFF"}*`,
          `• Anti-Edit History Alerts: *${settings.antiedit_enabled === "true" ? "ON" : "OFF"}*`,
          grp ? `• This Group Setting: *${grpLabel}*` : "",
          `• Recovery Target: *User's Own WhatsApp Number* (Text, Images, Videos, Audio, Stickers & Docs up to 20MB)`,
          `• Retention Window: *${retentionHours} hour(s)*`,
          `• Controls: \`${prefix}antidelete on|off\`, \`${prefix}antidelete gc on|off\`, \`${prefix}antidelete pm on|off\`, \`${prefix}antidelete clear\``,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }

    if (!canModerate) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: "⛔ Admin, Session Host, or Owner permission required to change Anti-Delete settings.",
      };
    }

    if (arg === "clear") {
      const deletedCount = await purgeRetainedMessages(isGroup ? chatJid : undefined);
      return {
        category: "Privacy & Anti-Delete",
        reply: `🗑️ Cleared *${deletedCount}* retained message log(s) and backed-up media files.`,
      };
    }

    if (arg.startsWith("gc ")) {
      const val = parseToggle(arg.slice(3));
      if (val === null) {
        return {
          category: "Privacy & Anti-Delete",
          status: "error",
          reply: `Usage: ${prefix}antidelete gc <on|off>`,
        };
      }
      await setSetting("antidelete_gc", val === 1 ? "true" : "false");
      if (isGroup) {
        await updateGroupPolicy(chatJid, { antidelete: val === 1 ? 1 : 2 });
      }
      return {
        category: "Privacy & Anti-Delete",
        reply: `🛡️ Group Anti-Delete is now *${val === 1 ? "ENABLED" : "DISABLED"}*.\n• Deleted text, images, aur videos automatically aapke apne WhatsApp number par send ho jayenge.`,
      };
    }

    if (arg.startsWith("pm ")) {
      const val = parseToggle(arg.slice(3));
      if (val === null) {
        return {
          category: "Privacy & Anti-Delete",
          status: "error",
          reply: `Usage: ${prefix}antidelete pm <on|off>`,
        };
      }
      await setSetting("antidelete_pm", val === 1 ? "true" : "false");
      return {
        category: "Privacy & Anti-Delete",
        reply: `🛡️ Private Chat Anti-Delete is now *${val === 1 ? "ENABLED" : "DISABLED"}*.\n• Deleted messages, images, aur videos automatically aapke apne WhatsApp number par send ho jayenge.`,
      };
    }

    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: `Usage: ${prefix}antidelete <on|off|status|gc on|gc off|pm on|pm off|clear>`,
      };
    }

    await setSetting("antidelete_gc", val === 1 ? "true" : "false");
    await setSetting("antidelete_pm", val === 1 ? "true" : "false");
    if (isGroup) {
      await updateGroupPolicy(chatJid, { antidelete: val === 1 ? 1 : 2 });
    }
    return {
      category: "Privacy & Anti-Delete",
      reply:
        val === 1
          ? `🛡️ *Anti-Delete ENABLED (GC + PM)*\n• Ab koi bhi message, image, video, voice note, ya document delete karega to woh automatically *aapke khud ke WhatsApp number* par send ho jayega!`
          : `🛡️ *Anti-Delete DISABLED (GC + PM)*`,
    };
  }

  // =========================================================================
  // ANTI-ONCE / VIEW-ONCE RECOVERY (.antionce | .antiviewonce | .viewonce | .vv)
  // =========================================================================
  if (
    command === "antionce" ||
    command === "antiviewonce" ||
    command === "viewonce" ||
    command === "vv"
  ) {
    const arg = rawArgs.trim().toLowerCase();
    const enabled =
      settings.antionce_enabled === "true" || settings.viewonce_notice_enabled === "true";

    if (!arg || arg === "status") {
      return {
        category: "Privacy & Anti-Delete",
        reply: [
          `👁️ *Anti-Once & View-Once Recovery (${prefix}vv)*`,
          `• Auto-Save Status: *${enabled ? "ON ✅" : "OFF ⚪"}*`,
          `• Direct ${prefix}vv: Kisi bhi 1-time View-Once photo/video/audio par reply mein \`${prefix}vv\` likhein — bina kisi setting ke turant *aapke khud ke WhatsApp number* par send ho jayega!`,
          `• Auto Mode (${prefix}antionce on): Jab bhi koi View-Once bhejega, woh bina reply ke bhi automatically aapke apne number par save hota rahega.`,
          `• Controls: \`${prefix}vv\` (reply to View-Once) | \`${prefix}antionce on\` | \`${prefix}antionce off\``,
        ].join("\n"),
      };
    }

    if (!canModerate) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: "⛔ Admin, Session Host, or Owner permission required to toggle Anti-Once.",
      };
    }

    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: `Usage: ${prefix}antionce <on | off | status> (ya kisi View-Once par reply mein ${prefix}vv likhein)`,
      };
    }

    const nextStr = val === 1 ? "true" : "false";
    await Promise.all([
      setSetting("antionce_enabled", nextStr),
      setSetting("viewonce_notice_enabled", nextStr),
    ]);
    return {
      category: "Privacy & Anti-Delete",
      reply:
        val === 1
          ? `👁️ *Anti-Once ENABLED*\n• Ab View-Once photo/video/audio aate hi automatic save hoga.\n• Sath hi kisi bhi View-Once media par reply karke \`${prefix}vv\` likhne par bhi woh turant *aapke apne WhatsApp number* par send ho jayega!`
          : `👁️ *Anti-Once DISABLED*\n• View-Once media ab forward nahi kiya jayega.`,
    };
  }

  if (command === "antiedit") {
    const arg = rawArgs.trim().toLowerCase();
    if (!arg || arg === "status") {
      return {
        category: "Privacy & Anti-Delete",
        reply: [
          `✏️ *Anti-Edit Message Tracker*`,
          `• Status: *${settings.antiedit_enabled === "true" ? "ON" : "OFF"}*`,
          `• Usage: \`${prefix}antiedit on\` | \`${prefix}antiedit off\``,
        ].join("\n"),
      };
    }
    if (!canModerate) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: "⛔ Admin, Session Host, or Owner permission required to toggle Anti-Edit.",
      };
    }
    const val = parseToggle(arg);
    if (val === null) {
      return {
        category: "Privacy & Anti-Delete",
        status: "error",
        reply: `Usage: ${prefix}antiedit <on|off|status>`,
      };
    }
    await setSetting("antiedit_enabled", val === 1 ? "true" : "false");
    if (isGroup) {
      await updateGroupPolicy(chatJid, { antiedit: val });
    }
    return {
      category: "Privacy & Anti-Delete",
      reply: `✏️ Anti-Edit change tracking is now *${val === 1 ? "ENABLED" : "DISABLED"}*.`,
    };
  }

  // =========================================================================
  // GROUP MANAGEMENT COMMANDS
  // =========================================================================
  const groupCommands = new Set([
    "welcome",
    "goodbye",
    "antilink",
    "antispam",
    "antibadword",
    "mute",
    "unmute",
    "warn",
    "warnings",
    "clear",
    "antitag",
    "antibot",
    "groupinfo",
  ]);
  if (!groupCommands.has(command)) return null;

  const grp = await getOrCreateGroupPolicy(chatJid);

  if (command === "groupinfo") {
    const warnCountRes = await db.execute({
      sql: `SELECT COUNT(*) AS c FROM warnings WHERE group_jid = ?`,
      args: [chatJid],
    });
    return {
      category: "Group Management",
      reply: [
        `👥 *Group Protection Profile*`,
        `• Chat ID: \`${grp.jid}\``,
        `• Welcome: *${grp.welcome_enabled ? "ON" : "OFF"}* | Goodbye: *${grp.goodbye_enabled ? "ON" : "OFF"}*`,
        `• Anti-Link: *${grp.antilink ? "ON" : "OFF"}* | Anti-Spam: *${grp.antispam ? "ON" : "OFF"}*`,
        `• Anti-Badword: *${grp.antibadword ? "ON" : "OFF"}* (${grp.badwords.length} words)`,
        `• Anti-Tag: *${grp.antitag ? "ON" : "OFF"}* | Anti-Bot: *${grp.antibot ? "ON" : "OFF"}*`,
        `• Chat Muted: *${grp.muted ? "YES" : "NO"}* | Active Warnings: *${Number(warnCountRes.rows[0].c)}*`,
        `• Channel Note: Linked Devices (Baileys) enforces live group events; Official Cloud API supports 1-to-1 chats only.`,
      ].join("\n"),
    };
  }

  if (command === "warnings") {
    const targetRaw = ctx.mentionedPhones?.[0] || rawArgs.trim();
    const targetPhone = targetRaw ? normalizePhone(targetRaw) : user.phone;
    const res = await db.execute({
      sql: `SELECT reason, issued_by, created_at FROM warnings WHERE group_jid = ? AND phone = ? ORDER BY id DESC LIMIT 10`,
      args: [chatJid, targetPhone],
    });
    if (res.rows.length === 0) {
      return {
        category: "Group Management",
        reply: `✅ *No active warnings* for ${targetPhone} in this chat.`,
      };
    }
    const list = res.rows
      .map(
        (r, i) =>
          `${i + 1}. ${String(r.reason)} — by ${String(r.issued_by)} (${String(r.created_at).slice(0, 10)})`
      )
      .join("\n");
    return {
      category: "Group Management",
      reply: `⚠️ *Warnings for ${targetPhone}* (${res.rows.length} total)\n\n${list}`,
    };
  }

  if (!canModerate) {
    return {
      category: "Group Management",
      status: "error",
      reply: `⛔ Group Admin or Bot Owner permissions are required to use \`${prefix}${command}\`.`,
    };
  }

  if (command === "welcome" || command === "goodbye") {
    const val = parseToggle(rawArgs);
    if (val === null) {
      return {
        category: "Group Management",
        status: "error",
        reply: `Usage: ${prefix}${command} <on|off>`,
      };
    }
    await updateGroupPolicy(
      chatJid,
      command === "welcome" ? { welcome_enabled: val } : { goodbye_enabled: val }
    );
    return {
      category: "Group Management",
      reply: `${command === "welcome" ? "👋 Welcome" : "👋 Goodbye"} messages for this group are now *${
        val === 1 ? "ENABLED" : "DISABLED"
      }*.`,
    };
  }

  if (
    command === "antilink" ||
    command === "antispam" ||
    command === "antitag" ||
    command === "antibot"
  ) {
    const val = parseToggle(rawArgs);
    if (val === null) {
      return {
        category: "Group Management",
        status: "error",
        reply: `Usage: ${prefix}${command} <on|off>`,
      };
    }
    await updateGroupPolicy(chatJid, { [command]: val });
    return {
      category: "Group Management",
      reply: `🛡️ *${command.toUpperCase()}* is now *${val === 1 ? "ENABLED" : "DISABLED"}* for this group.`,
    };
  }

  if (command === "antibadword") {
    const parts = rawArgs.trim().split(/\s+/);
    const sub = (parts[0] || "").toLowerCase();
    const word = parts.slice(1).join(" ").trim().toLowerCase();
    if (sub === "add" && word) {
      const next = Array.from(new Set([...grp.badwords, word]));
      await updateGroupPolicy(chatJid, { antibadword: 1, badwords: next });
      return {
        category: "Group Management",
        reply: `🚫 Added \`${word}\` to filtered bad-words list and enabled Anti-Badword (${next.length} words).`,
      };
    }
    if ((sub === "remove" || sub === "del") && word) {
      const next = grp.badwords.filter((w) => w !== word);
      await updateGroupPolicy(chatJid, { badwords: next });
      return {
        category: "Group Management",
        reply: `✅ Removed \`${word}\` from bad-words filter (${next.length} words remaining).`,
      };
    }
    const val = parseToggle(rawArgs);
    if (val === null) {
      return {
        category: "Group Management",
        status: "error",
        reply: `Usage:\n• ${prefix}antibadword <on|off>\n• ${prefix}antibadword add <word>\n• ${prefix}antibadword remove <word>`,
      };
    }
    await updateGroupPolicy(chatJid, { antibadword: val });
    return {
      category: "Group Management",
      reply: `🤬 *Anti-Badword* filter is now *${val === 1 ? "ENABLED" : "DISABLED"}* (${grp.badwords.length} blocked terms).`,
    };
  }

  if (command === "mute" || command === "unmute") {
    const muted = command === "mute" ? 1 : 0;
    await updateGroupPolicy(chatJid, { muted });
    return {
      category: "Group Management",
      reply:
        muted === 1
          ? `🔇 *Group Muted (Bot Moderation Mode)*\nNon-admin command triggers are paused until \`${prefix}unmute\`.`
          : `🔊 *Group Unmuted*\nAll group members can now use bot commands normally.`,
    };
  }

  if (command === "warn") {
    const parts = rawArgs.trim().split(/\s+/);
    const targetRaw = ctx.mentionedPhones?.[0] || parts[0];
    if (!targetRaw) {
      return {
        category: "Group Management",
        status: "error",
        reply: `Usage: ${prefix}warn <@user or phone> [reason]`,
      };
    }
    const targetPhone = normalizePhone(targetRaw);
    const reason =
      (ctx.mentionedPhones?.length ? rawArgs.replace(/@\S+/g, "").trim() : parts.slice(1).join(" ")) ||
      "Violation of group rules";
    await db.execute({
      sql: `INSERT INTO warnings (group_jid, phone, reason, issued_by, created_at) VALUES (?, ?, ?, ?, ?)`,
      args: [chatJid, targetPhone, reason.slice(0, 300), user.name, new Date().toISOString()],
    });
    const cntRes = await db.execute({
      sql: `SELECT COUNT(*) AS c FROM warnings WHERE group_jid = ? AND phone = ?`,
      args: [chatJid, targetPhone],
    });
    const total = Number(cntRes.rows[0].c);
    return {
      category: "Group Management",
      reply: `⚠️ *Warning Issued*\n• Member: ${targetPhone}\n• Reason: ${reason}\n• Total Warnings: *${total} / 3*${
        total >= 3 ? "\n🚨 _Threshold reached! Group admins should review member status._" : ""
      }`,
    };
  }

  if (command === "clear") {
    const targetRaw = ctx.mentionedPhones?.[0] || rawArgs.trim();
    if (targetRaw && targetRaw.toLowerCase() !== "logs") {
      const targetPhone = normalizePhone(targetRaw);
      const delRes = await db.execute({
        sql: `DELETE FROM warnings WHERE group_jid = ? AND phone = ?`,
        args: [chatJid, targetPhone],
      });
      return {
        category: "Group Management",
        reply: `🧹 Cleared *${Number(delRes.rowsAffected || 0)}* warning(s) for ${targetPhone}.`,
      };
    }
    const warnDel = await db.execute({
      sql: `DELETE FROM warnings WHERE group_jid = ?`,
      args: [chatJid],
    });
    const retainedDel = await purgeRetainedMessages(chatJid);
    return {
      category: "Group Management",
      reply: `🧹 *Chat Cleanup Complete*\n• Warnings Cleared: ${Number(warnDel.rowsAffected || 0)}\n• Retained Logs Cleared: ${retainedDel}`,
    };
  }

  return null;
}
