import { runCustomCommandRecord } from "../services/customCommandRunner.ts";
import { getDb, getSettingsMap, logError } from "../db/client.ts";
import { generateAiText } from "../services/gemini.ts";
import { handleAiCommand, isAladdinAiEnabled } from "./commands/ai.ts";
import { handleAttitudeFunCommand } from "./commands/attitude_fun.ts";
import { handleChannelAndApkCommand } from "./commands/channel_apk.ts";
import { handleDelightAndVipCommand } from "./commands/delight_vip.ts";
import { handleDownloadAndAnimeCommand } from "./commands/download_anime.ts";
import { handleExtraCommand } from "./commands/extra.ts";
import { handleFunCommand } from "./commands/fun.ts";
import { handleGroupAndAntiDeleteCommand } from "./commands/group_antidelete.ts";
import { handleHeavyCommand } from "./commands/heavy.ts";
import { handleHeavyProCommand } from "./commands/heavy_pro.ts";
import { handleIllusionSoundToolsCommand } from "./commands/illusion_sound_tools.ts";
import { handleImageStudio30Command } from "./commands/image_studio30.ts";
import { handleInternetCommand } from "./commands/internet.ts";
import { handleIslamicCommand } from "./commands/islamic.ts";
import { handleMediaCommand } from "./commands/media.ts";
import { handleMegaHeavy40Command } from "./commands/mega_heavy40.ts";
import { handleMusicCommand } from "./commands/music.ts";
import { handleSocialCommand } from "./commands/social.ts";
import { handleSettingsMasterCommand } from "./commands/settings_master.ts";
import { handleSystemCommand, toSmallCaps } from "./commands/system.ts";
import { handleUltraPro20Command } from "./commands/ultra_pro20.ts";
import {
  handleOwnerCommand,
  handleVipAndAutomationCommand,
} from "./commands/vip_automation.ts";
import { notifyEvent } from "../services/notificationService.ts";
import type {
  BotLanguage,
  CommandAttachment,
  CommandContext,
  CommandResult,
} from "./types.ts";
import {
  awardUserProgress,
  detectLanguage,
  getOrCreateUser,
  isPrivileged,
  isSudoPhone,
  normalizePhone,
} from "./users.ts";

export interface IncomingMessageInput {
  phone: string;
  senderName?: string;
  text: string;
  isAdminSession?: boolean;
  attachment?: CommandAttachment;
  quotedText?: string;
  channel?: "whatsapp_cloud" | "whatsapp_md" | "simulator";
  chatJid?: string;
  altChatJid?: string;
  isGroup?: boolean;
  isGroupAdmin?: boolean;
  isSessionHost?: boolean;
  sessionOwnerPhone?: string;
  isReplyToBotAi?: boolean;
  mentionedPhones?: string[];
  onIntermediateMessage?: (text: string) => Promise<void>;
  stepDelayMs?: number;
}

export interface BotDispatchOutput extends CommandResult {
  handled: boolean;
  commandUsed: string | null;
  language: BotLanguage;
  latencyMs: number;
  userRole: string;
}

const SEQUENTIAL_LOCKED_COMMANDS = new Set(["hack", "attack"]);
const activeSequenceLocks = new Map<string, number>();

interface CachedCustomCmd {
  trigger: string;
  response: string;
  category: string;
  handler_type: string;
  handler_code: string;
  api_url: string;
  vip_only: number;
  enabled: number;
}

let customCmdCache: Map<string, CachedCustomCmd> | null = null;
let customCmdCacheAt = 0;
let autoReplyCache: Array<{ keyword: string; response: string; match_type: string }> | null = null;
let autoReplyCacheAt = 0;
let afkCache: Map<string, { reason: string; since: string }> | null = null;
const mentionCooldowns = new Map<string, number>();

export function invalidateBotEngineCaches(): void {
  customCmdCache = null;
  customCmdCacheAt = 0;
  autoReplyCache = null;
  autoReplyCacheAt = 0;
  afkCache = null;
}

async function getAutoRepliesList(): Promise<Array<{ keyword: string; response: string; match_type: string }>> {
  const now = Date.now();
  if (autoReplyCache && now - autoReplyCacheAt < 60_000) {
    return autoReplyCache;
  }
  const res = await getDb().execute(`SELECT keyword, response, match_type FROM auto_replies WHERE enabled = 1`);
  autoReplyCache = res.rows.map((r) => ({
    keyword: String(r.keyword).toLowerCase(),
    response: String(r.response),
    match_type: String(r.match_type || "contains"),
  }));
  autoReplyCacheAt = now;
  return autoReplyCache;
}

export function setAfkCacheEntry(phone: string, reason: string, since: string): void {
  if (!afkCache) afkCache = new Map();
  afkCache.set(phone, { reason, since });
}

async function getCustomCommandsMap(): Promise<Map<string, CachedCustomCmd>> {
  const now = Date.now();
  if (customCmdCache && now - customCmdCacheAt < 30000) {
    return customCmdCache;
  }
  const res = await getDb().execute(`SELECT * FROM custom_commands WHERE enabled = 1`);
  const next = new Map<string, CachedCustomCmd>();
  for (const r of res.rows) {
    next.set(String(r.trigger).toLowerCase(), {
      trigger: String(r.trigger),
      response: String(r.response || ""),
      category: String(r.category || "Custom"),
      handler_type: String(r.handler_type || "template"),
      handler_code: String(r.handler_code || ""),
      api_url: String(r.api_url || ""),
      vip_only: Number(r.vip_only || 0),
      enabled: Number(r.enabled ?? 1),
    });
  }
  customCmdCache = next;
  customCmdCacheAt = now;
  return next;
}

async function getAfkMap(): Promise<Map<string, { reason: string; since: string }>> {
  if (afkCache) return afkCache;
  const res = await getDb().execute(`SELECT phone, reason, since FROM afk_status`);
  const next = new Map<string, { reason: string; since: string }>();
  for (const r of res.rows) {
    next.set(String(r.phone), { reason: String(r.reason), since: String(r.since) });
  }
  afkCache = next;
  return next;
}

export async function isPhoneAfk(phone: string): Promise<boolean> {
  if (!phone) return false;
  const map = await getAfkMap();
  return map.has(phone);
}

const aladdinChatMemory = new Map<
  string,
  { lastActiveAt: number; turns: Array<{ role: "user" | "assistant"; text: string }> }
>();

export function formatLuxuryCommandCard(params: {
  botName: string;
  ownerName: string;
  commandName: string;
  rawArgs: string;
  userName: string;
  prefix: string;
  result: CommandResult;
  latencyMs: number;
}): string {
  const { botName, ownerName, commandName, rawArgs, prefix, result, latencyMs } = params;
  if (result.singleStickerAudioMode || !result.reply.trim()) {
    return result.reply;
  }

  const scBot = toSmallCaps(botName.replace(/𝟽𝟿/g, "79"));
  const scOwner = toSmallCaps(ownerName);
  const scCmd = toSmallCaps(`${prefix}${commandName}`);
  const isErrorLike =
    result.status === "error" ||
    /^(⚠️|⛔|❌|❓|Usage:)/i.test(result.reply.trim());
  const statusBadge = isErrorLike ? "⚠️ ᴀʟᴇʀᴛ" : "✅ ᴅᴏɴᴇ";

  const headerLines = [
    `╭─〔 👑 ${scBot} 〕─╮`,
    `┃ ⚡ *${scCmd}* · ${statusBadge} (${latencyMs}ms)`,
    rawArgs ? `┃ 💬 _${rawArgs.slice(0, 42)}_` : "",
    `╰──────────────────╯`,
  ].filter(Boolean);

  return [
    ...headerLines,
    ``,
    result.reply.trim(),
    ``,
    `\`◈ ᴛᴇᴀᴍ 𝟽ᴛ𝟿  👑 ${scOwner}\``,
  ].join("\n");
}

async function generateNaturalAladdinReply(params: {
  chatKey: string;
  userName: string;
  userText: string;
  botName: string;
  ownerName: string;
  prefix: string;
}): Promise<string> {
  const { chatKey, userName, userText, botName, ownerName, prefix } = params;
  const now = Date.now();
  const prev = aladdinChatMemory.get(chatKey);
  const history =
    prev && now - prev.lastActiveAt < 10 * 60 * 1000 ? prev.turns.slice(-6) : [];
  const historyContext =
    history.length > 0
      ? `\nRecent conversation:\n${history
          .map((t) => `${t.role === "user" ? userName : botName}: ${t.text}`)
          .join("\n")}\n`
      : "";

  const isGreeting = /\b(hi|hello|hey|salam|assalam|aoa|how are you|kya haal|kaise ho|bhai|bro)\b/i.test(
    userText
  );

  const systemPrompt = [
    `You are ${botName}, an intelligent, respectful, charismatic WhatsApp assistant crafted by ${ownerName} (Team 7T9).`,
    `CRITICAL LANGUAGE RULE: Reply naturally in BOTH Roman English (Roman Urdu) AND clear English so the user enjoys talking in either style.`,
    isGreeting
      ? `The user just greeted you. Give a warm, energetic greeting in Roman English + English (e.g., "Walaikum Assalam / Hey ${userName}! Main bilkul theek aur active hoon — tell me, aaj main aapki kya madad kar sakta hoon?").`
      : `Respond helpfully and concisely to their message in clear Roman English + English. Keep it natural like a smart friend, 2-5 short sentences max.`,
    `Do NOT dump command lists unless the user asks for commands/help (if they do, mention ${prefix}menu).`,
  ].join("\n");

  let replyText = "";
  try {
    replyText = await generateAiText(
      `${historyContext}User (${userName}) says: ${userText.slice(0, 800)}`,
      systemPrompt,
      true
    );
  } catch {
    replyText = "";
  }

  if (!replyText || /No response generated/i.test(replyText)) {
    replyText = isGreeting
      ? `Walaikum Assalam & Hey *${userName}*! 👑\n\nMain *${botName}* hoon — bilkul active aur ready! Bataiye aaj kya madad karoon? (Aap bina \`${prefix}\` ke bhi mujhse Roman English ya English mein baat kar sakte hain, ya \`${prefix}menu\` likh kar saare tools dekh sakte hain.)\n\n_Hello ${userName}! I'm ${botName}, online and ready to help — feel free to chat with me in English or Roman English anytime!_`
      : `Jee *${userName}*! Main aapki baat samajh gaya hoon. Aap mujhse seedha Roman English ya English mein sawal pooch sakte hain, ya \`${prefix}menu\` bhej kar saare commands explore kar sakte hain.\n\n_Got it! Feel free to ask me anything in Roman English or English._`;
  }

  const nextTurns = [
    ...history,
    { role: "user" as const, text: userText.slice(0, 300) },
    { role: "assistant" as const, text: replyText.slice(0, 400) },
  ].slice(-6);
  aladdinChatMemory.set(chatKey, { lastActiveAt: now, turns: nextTurns });
  if (aladdinChatMemory.size > 400) {
    const oldest = aladdinChatMemory.keys().next().value;
    if (oldest) aladdinChatMemory.delete(oldest);
  }

  const scBot = toSmallCaps(botName.replace(/𝟽𝟿/g, "79"));
  return `👑 *${scBot}*\n\n${replyText}`;
}

export async function processBotMessage(
  input: IncomingMessageInput
): Promise<BotDispatchOutput> {
  const startedAt = performance.now();
  const settings = await getSettingsMap();
  const prefix = settings.prefix || ".";
  const botName = settings.bot_name || "ALADDIN MD𝟽𝟿";
  const user = await getOrCreateUser(input.phone, input.senderName);
  const autoLang = settings.auto_lang_detect === "true";
  const detectedLang = autoLang
    ? detectLanguage(input.text, user.language)
    : user.language;

  const db = getDb();
  const now = new Date().toISOString();

  // Check banned / blocked
  if (user.banned === 1 || user.blocked === 1) {
    return {
      handled: true,
      commandUsed: null,
      category: "Moderation",
      reply: `⛔ Your access to ${botName} has been restricted by the administrator.`,
      language: detectedLang,
      latencyMs: Math.round(performance.now() - startedAt),
      userRole: user.role,
    };
  }

  const isAdminSession = Boolean(input.isAdminSession);
  const sudoUser = await isSudoPhone(user.phone);
  const privileged = isPrivileged(user, isAdminSession) || sudoUser || Boolean(input.isSessionHost);

  // Maintenance / Offline check
  if (
    (settings.maintenance_mode === "true" || settings.online_status === "offline") &&
    !privileged
  ) {
    return {
      handled: true,
      commandUsed: null,
      category: "System",
      reply: `🔧 *${botName}* is currently in Maintenance Mode. Please try again shortly.`,
      language: detectedLang,
      latencyMs: Math.round(performance.now() - startedAt),
      userRole: user.role,
    };
  }

  // Bot Mode Check (.mode public | private | group | inbox)
  const botMode = (settings.mode || "public").toLowerCase();
  if (!privileged && input.channel !== "simulator") {
    const trimmedCmdCheck = input.text.trim().startsWith(prefix);
    if (trimmedCmdCheck) {
      if (botMode === "private") {
        return {
          handled: false,
          commandUsed: null,
          category: "System",
          reply: "",
          language: detectedLang,
          latencyMs: Math.round(performance.now() - startedAt),
          userRole: user.role,
        };
      }
      if (botMode === "group" && !input.isGroup) {
        return {
          handled: false,
          commandUsed: null,
          category: "System",
          reply: "",
          language: detectedLang,
          latencyMs: Math.round(performance.now() - startedAt),
          userRole: user.role,
        };
      }
      if (botMode === "inbox" && input.isGroup) {
        return {
          handled: false,
          commandUsed: null,
          category: "System",
          reply: "",
          language: detectedLang,
          latencyMs: Math.round(performance.now() - startedAt),
          userRole: user.role,
        };
      }
    }
  }

  const trimmed = input.text.trim();
  let result: CommandResult | null = null;
  let commandName: string | null = null;
  let rawArgs = "";
  let afkNotes: string[] = [];

  try {
    // Check AFK return using fast in-memory AFK index
    const afkMap = await getAfkMap();
    const lowerTrim = trimmed.toLowerCase();
    const isSettingAfk =
      lowerTrim === `${prefix}afk` || lowerTrim.startsWith(`${prefix}afk `);
    if (!isSettingAfk && afkMap.has(user.phone)) {
      afkMap.delete(user.phone);
      void db
        .execute({ sql: `DELETE FROM afk_status WHERE phone = ?`, args: [user.phone] })
        .catch(() => {});
      afkNotes.push(`🌙 Welcome back *${user.name}*! Your AFK status has been cleared.`);
    }

    // Check mentioned users who are AFK
    if (input.mentionedPhones && input.mentionedPhones.length > 0 && afkMap.size > 0) {
      for (const mPhone of input.mentionedPhones.slice(0, 3)) {
        if (mPhone === user.phone) continue;
        const mAfk = afkMap.get(mPhone);
        if (mAfk) {
          afkNotes.push(
            `🌙 User *${mPhone}* is currently AFK: _${mAfk.reason}_ (since ${mAfk.since.slice(
              11,
              16
            )} UTC)`
          );
        }
      }
    }

    if (trimmed.startsWith(prefix)) {
      const body = trimmed.slice(prefix.length).trim();
      const spaceIdx = body.search(/\s+/);
      commandName = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toLowerCase();
      rawArgs = spaceIdx === -1 ? "" : body.slice(spaceIdx).trim();
      const args = rawArgs ? rawArgs.split(/\s+/) : [];

      const ctx: CommandContext = {
        user,
        command: commandName,
        args,
        rawArgs,
        settings,
        language: detectedLang,
        isAdminSession,
        attachment: input.attachment,
        quotedText: input.quotedText,
        chatJid: input.chatJid,
        altChatJid: input.altChatJid,
        isGroup: input.isGroup,
        isGroupAdmin: input.isGroupAdmin,
        isSessionHost: input.isSessionHost,
        sessionOwnerPhone: input.sessionOwnerPhone,
        channel: input.channel,
        mentionedPhones: input.mentionedPhones,
        sendStep: input.onIntermediateMessage,
        stepDelayMs: input.stepDelayMs,
      };

      const lockKey = SEQUENTIAL_LOCKED_COMMANDS.has(commandName)
        ? `${user.phone}:${commandName}`
        : null;
      const existingLockAt = lockKey ? activeSequenceLocks.get(lockKey) : undefined;
      let acquiredLock = false;
      if (lockKey && existingLockAt && Date.now() - existingLockAt < 60000) {
        result = {
          category: "Fun",
          status: "error",
          reply: `⏳ \`${prefix}${commandName}\` is already running for *${user.name}*.\nPlease wait a few seconds for the current sequence to finish before starting another.`,
        };
      } else if (lockKey) {
        activeSequenceLocks.set(lockKey, Date.now());
        acquiredLock = true;
      }

      const RESERVED_OWNER_COMMANDS = new Set([
        "addadmin",
        "removeadmin",
        "ban",
        "unban",
        "block",
        "unblock",
        "maintenance",
        "shutdown",
        "restart",
      ]);

      try {
        // 1. Check live custom/overridden commands first (except reserved security & built-in owner commands)
        if (!result && commandName && !RESERVED_OWNER_COMMANDS.has(commandName) && commandName !== "owner") {
          const customMap = await getCustomCommandsMap();
          const row = customMap.get(commandName);
          if (row) {
            const vipOnly = row.vip_only === 1;
            if (vipOnly && user.role === "free" && !privileged) {
              result = {
                category: "Custom",
                status: "error",
                reply: `💎 Custom command \`${prefix}${commandName}\` is reserved for VIP members.`,
              };
            } else {
              result = await runCustomCommandRecord(
                {
                  trigger: row.trigger,
                  response: row.response,
                  category: row.category,
                  handler_type: row.handler_type,
                  handler_code: row.handler_code,
                  api_url: row.api_url,
                },
                ctx
              );
              void db
                .execute({
                  sql: `UPDATE custom_commands SET usage_count = usage_count + 1 WHERE trigger = ?`,
                  args: [commandName],
                })
                .catch(() => {});
            }
          }
        }

        // 2. Built-in bot handlers
        if (!result) {
          const handlers = [
            handleSystemCommand,
            handleSettingsMasterCommand,
            handleChannelAndApkCommand,
            handleOwnerCommand,
            handleGroupAndAntiDeleteCommand,
            handleVipAndAutomationCommand,
            handleDelightAndVipCommand,
            handleDownloadAndAnimeCommand,
            handleMegaHeavy40Command,
            handleUltraPro20Command,
            handleAttitudeFunCommand,
            handleImageStudio30Command,
            handleIllusionSoundToolsCommand,
            handleAiCommand,
            handleHeavyCommand,
            handleHeavyProCommand,
            handleMediaCommand,
            handleMusicCommand,
            handleSocialCommand,
            handleInternetCommand,
            handleFunCommand,
            handleIslamicCommand,
            handleExtraCommand,
          ];

          for (const handler of handlers) {
            result = await handler(ctx);
            if (result) break;
          }
        }
      } finally {
        if (acquiredLock && lockKey) {
          activeSequenceLocks.delete(lockKey);
        }
      }

      if (!result) {
        result = {
          category: "System",
          status: "error",
          reply: `❓ Unknown command \`${prefix}${commandName}\`.\n• Send \`${prefix}menu\` to view all commands.\n• Or send \`${prefix}explain vv\` / \`${prefix}explain <command>\` for detailed usage guides.`,
        };
      }
    } else if (trimmed.length > 0) {
      if (settings.auto_reply_enabled === "true") {
        const autoReplies = await getAutoRepliesList();
        const lower = trimmed.toLowerCase();
        for (const row of autoReplies) {
          const matched = row.match_type === "exact" ? lower === row.keyword : lower.includes(row.keyword);
          if (matched) {
            result = {
              category: "AutoReply",
              skipEnvelope: true,
              reply: row.response,
            };
            break;
          }
        }
      }

      // Mention Reply (.mentionreply / .setmentionreply)
      if (!result && input.mentionedPhones && input.mentionedPhones.length > 0) {
        const botTargetPhone = normalizePhone(input.sessionOwnerPhone || settings.owner_phone || "");
        const ownerTargetPhone = normalizePhone(settings.owner_phone || "");
        const isBotMentioned = input.mentionedPhones.some((mp) => {
          const norm = normalizePhone(mp);
          return norm === botTargetPhone || norm === ownerTargetPhone;
        });

        let groupMentionOverride: boolean | undefined;
        if (input.isGroup && input.chatJid) {
          try {
            const grpMap = JSON.parse(settings.mentionreply_groups_json || "{}") as Record<string, boolean>;
            if (typeof grpMap[input.chatJid] === "boolean") {
              groupMentionOverride = grpMap[input.chatJid];
            }
          } catch {
            // Ignore malformed JSON
          }
        }

        const mentionActive =
          typeof groupMentionOverride === "boolean"
            ? groupMentionOverride
            : settings.mentionreply === "true";

        if (isBotMentioned && mentionActive) {
          const cdKey = `${input.chatJid || user.phone}:${user.phone}`;
          const nowMs = Date.now();
          const lastAt = mentionCooldowns.get(cdKey) || 0;
          if (nowMs - lastAt >= 8000) {
            mentionCooldowns.set(cdKey, nowMs);
            if (mentionCooldowns.size > 300) {
              const oldest = mentionCooldowns.keys().next().value;
              if (oldest) mentionCooldowns.delete(oldest);
            }
            if (settings.mentionreply_ai === "true") {
              const chatKey = `mention:${input.chatJid || user.phone}:${user.phone}`;
              const aiMentionText = await generateNaturalAladdinReply({
                chatKey,
                userName: user.name,
                userText: trimmed,
                botName,
                ownerName: settings.owner_name || "MUSTAFA KING",
                prefix,
              });
              result = {
                category: "Reply Settings",
                skipEnvelope: true,
                reply: aiMentionText,
              };
            } else {
              const template = (
                settings.setmentionreply ||
                `Assalam-o-Alaikum {user}! Main ${botName} hoon — commands ke liye ${prefix}menu bhejein.`
              )
                .replace(/\{user\}/gi, user.name)
                .replace(/\{bot\}/gi, botName)
                .replace(/\{prefix\}/gi, prefix);
              result = {
                category: "Reply Settings",
                skipEnvelope: true,
                reply: template,
              };
            }
          }
        }
      }

      // Natural AI chat ONLY runs when .aladdinmdai is ON AND the user directly replies to an AI message!
      const aiEnabledForSession = isAladdinAiEnabled(settings, input.sessionOwnerPhone);
      if (!result && aiEnabledForSession && input.isReplyToBotAi) {
        const chatKey = `${input.chatJid || user.phone}:${user.phone}`;
        const naturalReply = await generateNaturalAladdinReply({
          chatKey,
          userName: user.name,
          userText: trimmed,
          botName,
          ownerName: settings.owner_name || "MUSTAFA KING",
          prefix,
        });
        result = {
          category: "AI",
          skipEnvelope: true,
          isAiChatReply: true,
          reply: naturalReply,
        };
      }
    }

    // Record .ai conversation turn so direct replies to the bot's AI response carry context
    if (
      result?.isAiChatReply &&
      commandName &&
      trimmed.startsWith(prefix) &&
      result.status !== "error"
    ) {
      const chatKey = `${input.chatJid || user.phone}:${user.phone}`;
      const prev = aladdinChatMemory.get(chatKey);
      const turns = prev ? [...prev.turns] : [];
      turns.push({ role: "user", text: (rawArgs || input.quotedText || "").slice(0, 300) });
      turns.push({ role: "assistant", text: result.reply.slice(0, 400) });
      aladdinChatMemory.set(chatKey, { lastActiveAt: Date.now(), turns: turns.slice(-6) });
    }

    if (!result && afkNotes.length > 0) {
      result = {
        category: "User",
        skipEnvelope: true,
        reply: afkNotes.join("\n"),
      };
      afkNotes = [];
    }

    const latencyMs = Math.round(performance.now() - startedAt);

    const ownerName = settings.owner_name || "MUSTAFA KING";
    if (result && commandName) {
      const decorated = formatLuxuryCommandCard({
        botName,
        ownerName,
        commandName,
        rawArgs,
        userName: user.name,
        prefix,
        result,
        latencyMs,
      });
      result = {
        ...result,
        reply: afkNotes.length > 0 ? `${afkNotes.join("\n")}\n\n${decorated}` : decorated,
      };
    }

    if (commandName) {
      // Non-blocking metrics, XP, and live WebSocket/Push command notification
      void db
        .execute({
          sql: `INSERT INTO command_logs (phone, command, args, category, status, latency_ms, language, created_at)
                VALUES (?, ?, ?, ?, 'ok', ?, ?, ?)`,
          args: [
            user.phone,
            commandName,
            rawArgs.slice(0, 300),
            result?.category || "System",
            latencyMs,
            detectedLang,
            now,
          ],
        })
        .catch(() => {});
      void awardUserProgress(user.phone, 5, 2).catch(() => {});
      void notifyEvent({
        type: "command_executed",
        title: `Command ${prefix}${commandName}`,
        body: `${user.name} (+${user.phone}) ran ${prefix}${commandName} (${latencyMs}ms)`,
        severity: result?.status === "error" ? "warning" : "info",
        meta: {
          command: commandName,
          phone: user.phone,
          latencyMs,
          channel: input.channel || "whatsapp_md",
        },
        wsEventType: "command:executed",
        wsData: {
          command: commandName,
          phone: user.phone,
          userName: user.name,
          latencyMs,
        },
      }).catch(() => {});
    }

    if (input.channel === "simulator") {
      void db
        .execute({
          sql: `INSERT INTO wa_messages (direction, phone, wa_message_id, body, msg_type, status, created_at)
                VALUES ('inbound', ?, NULL, ?, 'text', 'received', ?)`,
          args: [user.phone, trimmed.slice(0, 1000), now],
        })
        .catch(() => {});
      if (result) {
        void db
          .execute({
            sql: `INSERT INTO wa_messages (direction, phone, wa_message_id, body, msg_type, status, created_at)
                  VALUES ('outbound', ?, NULL, ?, 'text', 'simulated', ?)`,
            args: [user.phone, result.reply.slice(0, 1500), now],
          })
          .catch(() => {});
      }
    }

    return {
      handled: Boolean(result),
      commandUsed: commandName,
      category: result?.category || "None",
      status: result?.status,
      reply: result?.reply || "",
      imageDataUrl: result?.imageDataUrl,
      stickerWebpBase64: result?.stickerWebpBase64,
      audioDataUrl: result?.audioDataUrl,
      videoDataUrl: result?.videoDataUrl,
      setProfilePictureBase64: result?.setProfilePictureBase64,
      fileDataUrl: result?.fileDataUrl,
      fileName: result?.fileName,
      ctaButton: result?.ctaButton,
      ctaButtons: result?.ctaButtons,
      isVoiceNote: result?.isVoiceNote,
      stickerHasAudioToggle: result?.stickerHasAudioToggle,
      singleStickerAudioMode: result?.singleStickerAudioMode,
      isAiChatReply: result?.isAiChatReply,
      language: detectedLang,
      latencyMs,
      userRole: user.role,
    };
  } catch (err) {
    await logError("bot_engine", err);
    const isNetworkError =
      err instanceof Error && (err.name === "TimeoutError" || /fetch failed|aborted/i.test(err.message));
    const errMsg = isNetworkError
      ? "⚠️ Website ya server se rabta nahi ho saka. Link / domain check karein aur dobara koshish karein."
      : "⚠️ An internal error occurred while executing that command. The error has been logged.";
    return {
      handled: true,
      commandUsed: commandName,
      category: "Error",
      reply: commandName
        ? [
            `╭─〔 👑 ᴀʟᴀᴅᴅɪɴ ᴍᴅ𝟽𝟿 〕─╮`,
            `┃ ⚡ *${toSmallCaps(`.${commandName}`)}* · ⚠️ ᴀʟᴇʀᴛ`,
            `╰──────────────────╯`,
            ``,
            errMsg,
            ``,
            `\`◈ ᴛᴇᴀᴍ 𝟽ᴛ𝟿  👑 ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ\``,
          ].join("\n")
        : errMsg,
      language: detectedLang,
      latencyMs: Math.round(performance.now() - startedAt),
      userRole: user.role,
    };
  }
}
