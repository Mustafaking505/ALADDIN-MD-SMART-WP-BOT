import { invalidateSettingsCache, setSetting } from "../../db/client.ts";
import { generateFreeAiImage } from "../../services/freeImageGen.ts";
import { freeTranslateText } from "../../services/freeTranslate.ts";
import {
  formatGeminiError,
  generateAiImage,
  generateAiText,
  generateSpeechTts,
  transcribeAudioStt,
  translateEnglishToRomanEnglish,
  translateRomanToEnglish,
} from "../../services/gemini.ts";
import type { CommandContext, CommandResult } from "../types.ts";
import { checkAndConsumeAiQuota, isPrivileged, normalizePhone } from "../users.ts";

export function isAladdinAiEnabled(
  settings: Record<string, string>,
  sessionOwnerPhone?: string
): boolean {
  if (sessionOwnerPhone) {
    const clean = normalizePhone(sessionOwnerPhone);
    const perSession = settings[`aladdinmdai_session:${clean}`];
    if (perSession !== undefined) {
      return perSession === "true";
    }
  }
  return settings.aladdinmdai_enabled === "true";
}

export async function handleAiCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  // Completely Free AI Image Generator (.igm <prompt>) — zero API key or quota block
  if (ctx.command === "igm" || ctx.command === "freeimg") {
    if (!ctx.rawArgs) {
      return {
        category: "AI",
        status: "error",
        reply: `Usage: ${ctx.settings.prefix || "."}igm <image prompt>\nExample: ${ctx.settings.prefix || "."}igm cyberpunk lion in neon rain`,
      };
    }
    try {
      const freeImg = await generateFreeAiImage(ctx.rawArgs);
      return {
        category: "AI",
        reply: `🎨 *Free AI Image Generated*\n• Prompt: _${ctx.rawArgs}_\n• Engine: ${freeImg.provider}`,
        imageDataUrl: freeImg.dataUrl,
      };
    } catch (err) {
      return {
        category: "AI",
        status: "error",
        reply: `⚠️ Free AI Imager Error: ${formatGeminiError(err)}`,
      };
    }
  }

  // Auto-Translator Mode (.translatern on | off | status) — converts incoming English msgs -> Roman English in your own DM
  if (ctx.command === "translatern" || ctx.command === "autotranslate" || ctx.command === "trnsrn") {
    const p = ctx.settings.prefix || ".";
    const targetPhone = ctx.sessionOwnerPhone
      ? normalizePhone(ctx.sessionOwnerPhone)
      : ctx.user.phone;
    const settingKey = `translatern_session:${targetPhone}`;
    const arg = (ctx.args[0] || "").toLowerCase();
    const currentlyOn = ctx.settings[settingKey] === "true";

    if (!arg || arg === "status") {
      return {
        category: "Automation",
        reply: [
          `💬 *English → Roman English Auto-Translator*`,
          `• Status: *${currentlyOn ? "ON ✅" : "OFF ❌"}*`,
          `• Account: +${targetPhone}`,
          `• How it works: When *ON*, every incoming *English* message you receive in chats/groups is automatically translated into clear *Roman English* and delivered privately to your own WhatsApp DM.`,
          `• Turn ON: \`${p}translatern on\``,
          `• Turn OFF: \`${p}translatern off\``,
          `• Convert Roman → English anytime: \`${p}trans <roman text>\` (or reply to a message with \`${p}trans\`)`,
        ].join("\n"),
      };
    }

    if (arg !== "on" && arg !== "off") {
      return {
        category: "Automation",
        status: "error",
        reply: `Usage: \`${p}translatern on\` | \`${p}translatern off\` | \`${p}translatern status\``,
      };
    }

    const enable = arg === "on";
    await setSetting(settingKey, enable ? "true" : "false");
    invalidateSettingsCache();
    return {
      category: "Automation",
      reply: enable
        ? `✅ *English → Roman English Auto-Translator ENABLED!*\n• Linked Number: +${targetPhone}\n• Every incoming English message from your chats/groups will now be translated into easy *Roman English* and sent privately to your own WhatsApp DM.\n• Send \`${p}translatern off\` anytime to disable.`
        : `🛑 *English → Roman English Auto-Translator DISABLED* for +${targetPhone}.`,
    };
  }

  // ALADDIN MD AI Mode Toggle (.aladdinmdai on | off | status)
  if (
    ctx.command === "aladdinmdai" ||
    ctx.command === "aladdinai" ||
    ctx.command === "mdai"
  ) {
    const p = ctx.settings.prefix || ".";
    const targetPhone = ctx.sessionOwnerPhone
      ? normalizePhone(ctx.sessionOwnerPhone)
      : "";
    const settingKey = targetPhone
      ? `aladdinmdai_session:${targetPhone}`
      : "aladdinmdai_enabled";
    const arg = (ctx.args[0] || "").toLowerCase();
    const currentlyOn = isAladdinAiEnabled(ctx.settings, ctx.sessionOwnerPhone);

    if (!arg || arg === "status") {
      return {
        category: "AI",
        reply: [
          `🤖 *ALADDIN MD AI Mode (${p}aladdinmdai)*`,
          `• Status: *${currentlyOn ? "ON ✅" : "OFF 🛑"}*`,
          targetPhone ? `• Account: +${targetPhone}` : "",
          `• Rule: Jab *ON* ho, AI sirf \`${p}ai <sawal>\` likhne par ya AI ke apne message par *Reply* karne par jawab dega — normal chats ke beech kabhi nahi bolega.`,
          `• Turn ON: \`${p}aladdinmdai on\``,
          `• Turn OFF: \`${p}aladdinmdai off\``,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }

    const canToggle =
      Boolean(ctx.isSessionHost) ||
      Boolean(ctx.isGroupAdmin) ||
      ctx.channel === "simulator" ||
      isPrivileged(ctx.user, ctx.isAdminSession);

    if (!canToggle) {
      return {
        category: "AI",
        status: "error",
        reply: `⛔ Only the connected WhatsApp account holder, Group Admin, or Bot Owner can turn \`${p}aladdinmdai\` ON or OFF.`,
      };
    }

    if (arg !== "on" && arg !== "off") {
      return {
        category: "AI",
        status: "error",
        reply: `Usage: \`${p}aladdinmdai on\` | \`${p}aladdinmdai off\` | \`${p}aladdinmdai status\``,
      };
    }

    const enable = arg === "on";
    await setSetting(settingKey, enable ? "true" : "false");
    invalidateSettingsCache();
    return {
      category: "AI",
      reply: enable
        ? [
            `✅ *ALADDIN MD AI ENABLED!*`,
            targetPhone ? `• Account: +${targetPhone}` : "",
            `• Ab \`${p}ai <your question>\` se AI jawab dega, aur agar aap AI ke message par *Reply* karenge to baat aage chalegi.`,
            `• Normal chats mein AI bilkul silent rahega. Band karne ke liye: \`${p}aladdinmdai off\``,
          ]
            .filter(Boolean)
            .join("\n")
        : `🛑 *ALADDIN MD AI DISABLED!*\n• Ab AI na \`${p}ai\` par aur na kisi chat mein jawab dega.\n• Dobara ON karne ke liye \`${p}aladdinmdai on\` likhein.`,
    };
  }

  // 100% Free Forever Unlimited Translators (.translate / .trans / .transrn) — ZERO daily AI quota
  if (ctx.command === "translate") {
    const p = ctx.settings.prefix || ".";
    const raw = (ctx.rawArgs || "").trim();
    const pipeParts = raw.split("|");
    const targetLang = pipeParts.length > 1 ? pipeParts[0].trim() : "Urdu";
    const textToTranslate = (
      pipeParts.length > 1 ? pipeParts.slice(1).join("|").trim() : raw || ctx.quotedText || ""
    ).trim();

    if (!textToTranslate) {
      return {
        category: "AI",
        status: "error",
        reply: [
          `🌐 *Free Unlimited Translator (${p}translate)*`,
          `• Usage: \`${p}translate <language> | <text>\``,
          `• Or reply to any message: \`${p}translate Urdu\``,
          `• Example: \`${p}translate Urdu | Welcome to Aladdin Bot\``,
          `• Roman → English: \`${p}trans <text>\` | English → Roman: \`${p}transrn <text>\``,
        ].join("\n"),
      };
    }

    try {
      const targetCodeLabel = pipeParts.length > 1 ? targetLang : /[\u0600-\u06FF]/.test(textToTranslate) ? "English" : "Urdu";
      const result = await freeTranslateText(textToTranslate, targetCodeLabel);
      return {
        category: "AI",
        reply: [
          `🌐 *ᴛʀᴀɴsʟᴀᴛɪᴏɴ (${targetCodeLabel.toUpperCase()})*`,
          ``,
          result.translated,
          result.transliteration ? `\n🔤 *Roman / Pronunciation:*\n${result.transliteration}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "AI",
        status: "error",
        reply: `⚠️ Translator error: ${err instanceof Error ? err.message : "Retry in a moment"}`,
      };
    }
  }

  if (ctx.command === "trans") {
    const p = ctx.settings.prefix || ".";
    const sourceText = (ctx.rawArgs || ctx.quotedText || "").trim();
    if (!sourceText) {
      return {
        category: "AI",
        status: "error",
        reply: [
          `🔤 *Roman English → English Converter (${p}trans)*`,
          `• Usage: \`${p}trans <Roman English text>\``,
          `• Or reply to any chat message with \`${p}trans\``,
          `• Example: \`${p}trans mujhe kal subah office jaldi jana hai\``,
        ].join("\n"),
      };
    }
    try {
      const english = await translateRomanToEnglish(sourceText);
      return {
        category: "AI",
        reply: [
          `🔤 *ʀᴏᴍᴀɴ ᴇɴɢʟɪsʜ → ᴇɴɢʟɪsʜ*`,
          ``,
          `💬 *Roman Input:*`,
          sourceText.slice(0, 600),
          ``,
          `✨ *Natural English:*`,
          english,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "AI",
        status: "error",
        reply: `⚠️ Translation error: ${err instanceof Error ? err.message : "Try again"}`,
      };
    }
  }

  if (ctx.command === "transrn") {
    const p = ctx.settings.prefix || ".";
    const sourceText = (ctx.rawArgs || ctx.quotedText || "").trim();
    if (!sourceText) {
      return {
        category: "AI",
        status: "error",
        reply: [
          `💬 *English → Roman English Converter (${p}transrn)*`,
          `• Usage: \`${p}transrn <English text>\` (or reply to any English message with \`${p}transrn\`)`,
          `• Auto mode for all chats: \`${p}translatern on\``,
        ].join("\n"),
      };
    }
    try {
      const roman =
        (await translateEnglishToRomanEnglish(sourceText)) ||
        "Yeh message pehle se hi Roman Urdu / non-English lag raha hai.";
      return {
        category: "AI",
        reply: [
          `💬 *ᴇɴɢʟɪsʜ → ʀᴏᴍᴀɴ ᴇɴɢʟɪsʜ*`,
          ``,
          `📝 *English Input:*`,
          sourceText.slice(0, 600),
          ``,
          `✨ *Roman English:*`,
          roman,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "AI",
        status: "error",
        reply: `⚠️ Translation error: ${err instanceof Error ? err.message : "Try again"}`,
      };
    }
  }

  const aiCommands = new Set([
    "ai",
    "gemini",
    "ask",
    "imagine",
    "logo",
    "summarize",
    "caption",
    "story",
    "code",
    "math",
    "tts",
    "stt",
  ]);
  if (!aiCommands.has(ctx.command)) return null;

  // Gate .ai / .gemini / .ask behind .aladdinmdai on/off toggle
  if (ctx.command === "ai" || ctx.command === "gemini" || ctx.command === "ask") {
    const p = ctx.settings.prefix || ".";
    if (!isAladdinAiEnabled(ctx.settings, ctx.sessionOwnerPhone)) {
      return {
        category: "AI",
        status: "error",
        reply: [
          `🛑 *ALADDIN MD AI is currently OFF.*`,
          `• Pehle AI mode ON karein: \`${p}aladdinmdai on\``,
          `• ON karne ke baad \`${p}ai <sawal>\` likhein ya AI ke message par reply karein.`,
          `• Band karne ke liye: \`${p}aladdinmdai off\``,
        ].join("\n"),
      };
    }
  }

  const quota = await checkAndConsumeAiQuota(ctx.user, ctx.settings);
  if (!quota.allowed) {
    return {
      category: "AI",
      reply: `⚠️ Daily AI limit reached (${quota.limit} requests/day for ${ctx.user.role.toUpperCase()} tier). Upgrade to VIP or try again tomorrow.`,
    };
  }

  const langHint =
    ctx.language === "ur"
      ? "Reply in clear Urdu script unless asked otherwise."
      : ctx.language === "roman_ur"
      ? "Reply in natural Roman Urdu unless asked otherwise."
      : "Reply in clear English unless asked otherwise.";

  const baseInstruction = `You are ${ctx.settings.bot_name || "ALADDIN MD79"}, a helpful public WhatsApp assistant owned by ${ctx.settings.owner_name || "MUSTAFA KING"}. Keep formatting clean for WhatsApp messages. ${langHint}`;

  const imgAttach =
    ctx.attachment && ctx.attachment.type === "image"
      ? { base64: ctx.attachment.base64, mimeType: ctx.attachment.mimeType || "image/jpeg" }
      : undefined;

  try {
    if (ctx.command === "ai" || ctx.command === "gemini" || ctx.command === "ask") {
      const effectivePrompt = (ctx.rawArgs || ctx.quotedText || "").trim();
      if (!effectivePrompt && !imgAttach) {
        return {
          category: "AI",
          status: "error",
          reply: `Usage: ${ctx.settings.prefix || "."}${ctx.command} <your question or reply to an image/message>`,
        };
      }
      const prompt = effectivePrompt || "Describe and analyze this image clearly.";
      const reply = await generateAiText(prompt, baseInstruction, ctx.command === "ask", imgAttach);
      return {
        category: "AI",
        isAiChatReply: true,
        reply: `${reply}\n\n_Quota remaining today: ${quota.remaining}_`,
      };
    }

    if (ctx.command === "summarize") {
      if (!ctx.rawArgs && !imgAttach) {
        return {
          category: "AI",
          status: "error",
          reply: `Usage: ${ctx.settings.prefix || "."}summarize <paragraph or article text>`,
        };
      }
      const reply = await generateAiText(
        imgAttach
          ? `Extract and summarize key points from this image${ctx.rawArgs ? ` (${ctx.rawArgs})` : ""}.`
          : `Summarize this concisely into key bullet points:\n\n${ctx.rawArgs}`,
        baseInstruction,
        true,
        imgAttach
      );
      return { category: "AI", reply };
    }

    if (ctx.command === "caption") {
      if (!ctx.rawArgs && !imgAttach) {
        return {
          category: "AI",
          status: "error",
          reply: `Usage: ${ctx.settings.prefix || "."}caption <topic or reply to an image>`,
        };
      }
      const reply = await generateAiText(
        `Write 5 engaging social media / WhatsApp status captions (with relevant hashtags) for: ${
          ctx.rawArgs || "this photo"
        }`,
        baseInstruction,
        true,
        imgAttach
      );
      return { category: "AI", reply };
    }

    if (ctx.command === "story") {
      if (!ctx.rawArgs) {
        return {
          category: "AI",
          status: "error",
          reply: `Usage: ${ctx.settings.prefix || "."}story <theme or characters>`,
        };
      }
      const reply = await generateAiText(
        `Write an engaging short story (around 220 words) about: ${ctx.rawArgs}`,
        baseInstruction,
        true
      );
      return { category: "AI", reply };
    }

    if (ctx.command === "code") {
      if (!ctx.rawArgs && !imgAttach) {
        return {
          category: "AI",
          status: "error",
          reply: `Usage: ${ctx.settings.prefix || "."}code <language> | <problem description>`,
        };
      }
      const reply = await generateAiText(
        `Provide clean, production-ready code and brief explanation for:\n${
          ctx.rawArgs || "Solve the coding problem shown in this image"
        }`,
        "You are a senior software engineer. Output concise, well-formatted code blocks and clear explanations.",
        true,
        imgAttach
      );
      return { category: "AI", reply };
    }

    if (ctx.command === "math") {
      if (!ctx.rawArgs && !imgAttach) {
        return {
          category: "AI",
          status: "error",
          reply: `Usage: ${ctx.settings.prefix || "."}math <equation or reply to a math photo>`,
        };
      }
      const reply = await generateAiText(
        `Solve this step-by-step and state the final answer clearly:\n${
          ctx.rawArgs || "Solve the equation shown in this image"
        }`,
        "You are an expert mathematics tutor. Show clean steps and verify arithmetic carefully.",
        true,
        imgAttach
      );
      return { category: "AI", reply };
    }

    if (ctx.command === "imagine" || ctx.command === "logo") {
      if (!ctx.rawArgs) {
        return {
          category: "AI",
          status: "error",
          reply:
            ctx.command === "logo"
              ? `Usage: ${ctx.settings.prefix || "."}logo <brand name and style>`
              : `Usage: ${ctx.settings.prefix || "."}imagine <detailed image prompt>`,
        };
      }
      const prompt =
        ctx.command === "logo"
          ? `Minimalist luxury emblem logo design for "${ctx.rawArgs}", obsidian black background with metallic gold and emerald neon accents, sharp vector symmetry, clean centered composition, studio lighting`
          : ctx.rawArgs;
      try {
        const freeImg = await generateFreeAiImage(prompt);
        return {
          category: "AI",
          reply:
            ctx.command === "logo"
              ? `🏷️ Generated logo concept for: _${ctx.rawArgs}_ (${freeImg.provider})`
              : `🎨 Generated image for: _${ctx.rawArgs}_ (${freeImg.provider})`,
          imageDataUrl: freeImg.dataUrl,
        };
      } catch {
        const img = await generateAiImage(prompt, "1:1");
        return {
          category: "AI",
          reply:
            ctx.command === "logo"
              ? `🏷️ Generated logo concept for: _${ctx.rawArgs}_${img.caption ? `\n${img.caption}` : ""}`
              : `🎨 Generated image for: _${ctx.rawArgs}_${img.caption ? `\n${img.caption}` : ""}`,
          imageDataUrl: img.dataUrl,
        };
      }
    }

    if (ctx.command === "tts") {
      if (!ctx.rawArgs) {
        return {
          category: "AI",
          status: "error",
          reply: `Usage: ${ctx.settings.prefix || "."}tts <text to convert to speech>`,
        };
      }
      const speech = await generateSpeechTts(ctx.rawArgs.slice(0, 600));
      return {
        category: "AI",
        reply: `🔊 Generated AI Voice Note for: "${ctx.rawArgs.slice(0, 120)}"`,
        audioDataUrl: speech.audioDataUrl,
        isVoiceNote: true,
      };
    }

    if (ctx.command === "stt") {
      const isAudio =
        ctx.attachment &&
        (ctx.attachment.type === "audio" || ctx.attachment.mimeType.startsWith("audio/"));
      if (!ctx.attachment || !isAudio) {
        return {
          category: "AI",
          status: "error",
          reply: `🎙️ Attach or reply to an audio/voice note (OGG, MP3, WAV, WebM) and run ${ctx.settings.prefix || "."}stt to transcribe it.`,
        };
      }
      const transcript = await transcribeAudioStt(
        ctx.attachment.base64,
        ctx.attachment.mimeType || "audio/ogg"
      );
      return {
        category: "AI",
        reply: `📝 *Audio Transcription:*\n${transcript}`,
      };
    }
  } catch (err) {
    return {
      category: "AI",
      status: "error",
      reply: `⚠️ AI Error: ${formatGeminiError(err)}`,
    };
  }

  return null;
}
