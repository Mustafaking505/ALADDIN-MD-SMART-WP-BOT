import crypto from "node:crypto";
import QRCode from "qrcode";
import sharp from "sharp";
import { ENV, fetchWithTimeout } from "../../config/env.ts";
import { getDb } from "../../db/client.ts";
import { isSafePublicUrl } from "../../security/auth.ts";
import { generateFreeAiImage } from "../../services/freeImageGen.ts";
import {
  formatGeminiError,
  generateAiImage,
  generateAiText,
  generateSpeechTts,
} from "../../services/gemini.ts";
import { getMenuBannerDataUrl } from "../../services/phonkMenu.ts";
import { normalizeWaPairingPhone } from "../../services/whatsappMd.ts";
import type { CommandContext, CommandResult } from "../types.ts";
import { isPrivileged } from "../users.ts";
import { OFFICIAL_CHANNEL_URL, toSmallCaps } from "./system.ts";

export const ALADDIN_GAME_HUB_URL = "https://aladdin-md-game-7t9.netlify.app/";

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\r?\n/g, " ").trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) {
      cur = w.slice(0, maxChars);
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += ` ${w}`;
    } else {
      lines.push(cur);
      cur = w.slice(0, maxChars);
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function deterministicScore(seedStr: string, min = 1, max = 100): number {
  const digest = crypto.createHash("sha256").update(seedStr.toLowerCase()).digest();
  const num = digest.readUInt32BE(0);
  return min + (num % (max - min + 1));
}

function hasVipAccess(ctx: CommandContext): boolean {
  if (isPrivileged(ctx.user, ctx.isAdminSession)) return true;
  if (ctx.user.role !== "vip") return false;
  if (!ctx.user.vip_until) return true;
  const exp = Date.parse(ctx.user.vip_until);
  return Number.isNaN(exp) || exp > Date.now();
}

export async function handleDelightAndVipCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, args, settings, user, attachment } = ctx;
  const prefix = settings.prefix || ".";

  // =========================================================================
  // 1. .GAMEHUB — Heavy Team 7T9 Game Portal Showcase + How-To-Play Guide
  // =========================================================================
  if (command === "gamehub" || command === "games" || command === "gameweb") {
    const bannerDataUrl = await getMenuBannerDataUrl(settings);
    const botTitle = toSmallCaps(settings.bot_name || "ALADDIN MD 79");
    const reply = [
      `┏━━〔 🎮 *${botTitle} ɢᴀᴍᴇ ʜᴜʙ* 〕━━┓`,
      `┃ 👑 *ᴘᴏʀᴛᴀʟ:* ALADDIN MD — TEAM 7T9 ARCADE`,
      `┃ ⚡ *sᴛᴀᴛᴜs:* 24/7 ONLINE · ZERO LAG`,
      `┃ 🕹️ *ɢᴀᴍᴇs:* Arcade, Racing, Action & Mind Games`,
      `┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛`,
      ``,
      `🎮 *ᴏғғɪᴄɪᴀʟ ɢᴀᴍᴇ ᴄᴇɴᴛᴇʀ:*`,
      ALADDIN_GAME_HUB_URL,
      ``,
      `╭━━〔 🚀 *ᴏɴ / ᴏᴘᴇɴ ᴋᴀʀɴᴇ ᴋᴀ ᴛᴀʀɪᴋᴀ* 〕━━╮`,
      `┃ 1️⃣ Neeche diye gaye *OPEN ALADDIN GAME HUB* button par tap karein.`,
      `┃ 2️⃣ Apna pasandeeda game select karke *Play Now* press karein.`,
      `┃ 3️⃣ Chat mein khelne ke liye \`.wordle\`, \`.slots\`, \`.tictactoe\`, \`.attack\`, \`.hack\` use karein.`,
      `┃ 4️⃣ Official updates ke liye *JOIN OFFICIAL CHANNEL* button par tap karein.`,
      `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
      ``,
      `💎 _Provided by MUSTAFA KING (TEAM 7T9)_`,
    ].join("\n");

    return {
      category: "Fun",
      reply,
      imageDataUrl: bannerDataUrl,
      ctaButtons: [
        {
          label: "OPEN ALADDIN GAME HUB 🎮",
          url: ALADDIN_GAME_HUB_URL,
        },
        {
          label: "JOIN OFFICIAL CHANNEL 🔔",
          url: OFFICIAL_CHANNEL_URL,
        },
      ],
    };
  }

  // =========================================================================
  // 2. 22+ PUBLIC USER-DELIGHTING COMMANDS
  // =========================================================================

  // Image Fun: .wasted
  if (command === "wasted") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        status: "error",
        reply: `🟥 Kisi bhi photo ko attach ya reply karke \`${prefix}wasted\` likhein.`,
      };
    }
    const base = await sharp(Buffer.from(attachment.base64, "base64"))
      .resize(720, 720, { fit: "cover" })
      .modulate({ saturation: 0.25, brightness: 0.72 })
      .tint({ r: 120, g: 24, b: 24 })
      .toBuffer();

    const overlaySvg = Buffer.from(
      `<svg width="720" height="720" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="255" width="720" height="190" fill="rgba(0,0,0,0.68)"/>
        <rect x="0" y="255" width="720" height="4" fill="#ef4444"/>
        <rect x="0" y="441" width="720" height="4" fill="#ef4444"/>
        <text x="360" y="368" font-family="DejaVu Sans, Arial, sans-serif" font-size="108" font-weight="900" fill="#ef4444" stroke="#000000" stroke-width="5" text-anchor="middle" letter-spacing="10">WASTED</text>
        <text x="360" y="418" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700" fill="#f8fafc" text-anchor="middle" letter-spacing="4">ALADDIN MD 7T9 ARENA</text>
      </svg>`
    );

    const out = await sharp(base)
      .composite([{ input: overlaySvg, top: 0, left: 0 }])
      .jpeg({ quality: 90 })
      .toBuffer();

    return {
      category: "Media",
      reply: `🟥 *WASTED!*`,
      imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
    };
  }

  // Image Fun: .wanted
  if (command === "wanted") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        status: "error",
        reply: `🤠 Kisi bhi photo ko attach ya reply karke \`${prefix}wanted [name]\` likhein.`,
      };
    }
    const suspectName = escapeXml((rawArgs || user.name || "OUTLAW 7T9").slice(0, 26).toUpperCase());
    const portrait = await sharp(Buffer.from(attachment.base64, "base64"))
      .resize(470, 440, { fit: "cover" })
      .modulate({ saturation: 0.45, brightness: 0.95 })
      .tint({ r: 196, g: 154, b: 108 })
      .toBuffer();

    const posterBg = Buffer.from(
      `<svg width="640" height="820" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="p" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ebd5ad"/>
            <stop offset="100%" stop-color="#c9a26b"/>
          </linearGradient>
        </defs>
        <rect width="640" height="820" fill="url(#p)"/>
        <rect x="24" y="24" width="592" height="772" fill="none" stroke="#3b2313" stroke-width="10"/>
        <rect x="40" y="40" width="560" height="740" fill="none" stroke="#5c3921" stroke-width="3"/>
        <text x="320" y="118" font-family="DejaVu Serif, Georgia, serif" font-size="82" font-weight="900" fill="#2b170a" text-anchor="middle" letter-spacing="8">WANTED</text>
        <text x="320" y="156" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="700" fill="#5c2814" text-anchor="middle" letter-spacing="4">DEAD OR ALIVE</text>
        <rect x="81" y="176" width="478" height="448" fill="#2b170a"/>
        <text x="320" y="684" font-family="DejaVu Sans, Arial, sans-serif" font-size="34" font-weight="900" fill="#2b170a" text-anchor="middle">${suspectName}</text>
        <text x="320" y="734" font-family="DejaVu Serif, Georgia, serif" font-size="38" font-weight="900" fill="#7c2d12" text-anchor="middle">REWARD $79,000</text>
        <text x="320" y="768" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="700" fill="#4a2c16" text-anchor="middle">ALADDIN MD 7T9 SHERIFF OFFICE</text>
      </svg>`
    );

    const out = await sharp(posterBg)
      .composite([{ input: portrait, top: 180, left: 85 }])
      .jpeg({ quality: 90 })
      .toBuffer();

    return {
      category: "Media",
      reply: `🤠 *WANTED POSTER GENERATED!*`,
      imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
    };
  }

  // Image Fun: .mirror
  if (command === "mirror") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        status: "error",
        reply: `🪞 Attach or reply to an image with \`${prefix}mirror\` to create a symmetrical reflection.`,
      };
    }
    const raw = Buffer.from(attachment.base64, "base64");
    const leftHalf = await sharp(raw)
      .resize(600, 600, { fit: "cover" })
      .extract({ left: 0, top: 0, width: 300, height: 600 })
      .toBuffer();
    const rightHalf = await sharp(leftHalf).flop().toBuffer();

    const out = await sharp({
      create: { width: 600, height: 600, channels: 3, background: { r: 2, g: 10, b: 8 } },
    })
      .composite([
        { input: leftHalf, top: 0, left: 0 },
        { input: rightHalf, top: 0, left: 300 },
      ])
      .jpeg({ quality: 90 })
      .toBuffer();

    return {
      category: "Media",
      reply: `🪞 *Mirror Symmetry Applied*`,
      imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
    };
  }

  // Image Fun: .blur
  if (command === "blur") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        status: "error",
        reply: `🌫️ Attach or reply to an image with \`${prefix}blur [1-30]\`.`,
      };
    }
    const sigma = Math.min(30, Math.max(2, Number(args[0]) || 10));
    const out = await sharp(Buffer.from(attachment.base64, "base64"))
      .blur(sigma)
      .jpeg({ quality: 90 })
      .toBuffer();
    return {
      category: "Media",
      reply: `🌫️ *Gaussian Blur Applied (σ=${sigma})*`,
      imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
    };
  }

  // Image Fun: .bw / .grayscale
  if (command === "bw" || command === "grayscale") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        status: "error",
        reply: `🖤 Attach or reply to an image with \`${prefix}bw\` for cinematic black-and-white noir.`,
      };
    }
    const out = await sharp(Buffer.from(attachment.base64, "base64"))
      .grayscale()
      .normalize()
      .jpeg({ quality: 92 })
      .toBuffer();
    return {
      category: "Media",
      reply: `🖤 *Cinematic Monochrome Noir Ready*`,
      imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
    };
  }

  // Image Fun: .circle
  if (command === "circle") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        status: "error",
        reply: `⭕ Attach or reply to an image with \`${prefix}circle\` for a clean circular PNG avatar.`,
      };
    }
    const circleMask = Buffer.from(
      `<svg width="640" height="640" xmlns="http://www.w3.org/2000/svg">
        <circle cx="320" cy="320" r="308" fill="#ffffff"/>
      </svg>`
    );
    const ringOverlay = Buffer.from(
      `<svg width="640" height="640" xmlns="http://www.w3.org/2000/svg">
        <circle cx="320" cy="320" r="306" fill="none" stroke="#10b981" stroke-width="10"/>
      </svg>`
    );
    const clipped = await sharp(Buffer.from(attachment.base64, "base64"))
      .resize(640, 640, { fit: "cover" })
      .ensureAlpha()
      .composite([{ input: circleMask, blend: "dest-in" }])
      .png()
      .toBuffer();
    const finalPng = await sharp(clipped)
      .composite([{ input: ringOverlay, top: 0, left: 0 }])
      .png()
      .toBuffer();

    const dataUrl = `data:image/png;base64,${finalPng.toString("base64")}`;
    return {
      category: "Media",
      reply: `⭕ *Circular Avatar PNG Ready*`,
      imageDataUrl: dataUrl,
      fileDataUrl: dataUrl,
      fileName: "aladdin-circle-avatar.png",
    };
  }

  // Image Fun: .meme
  if (command === "meme") {
    const [topRaw, bottomRaw] = rawArgs.split("|").map((s) => s.trim());
    if (!topRaw && !bottomRaw) {
      return {
        category: "Fun",
        status: "error",
        reply: `😂 Usage: \`${prefix}meme Top Text | Bottom Text\` (photo attach karein ya bina photo card banayein)`,
      };
    }
    const topLines = wrapLines((topRaw || "").toUpperCase(), 24, 2);
    const bottomLines = wrapLines((bottomRaw || "").toUpperCase(), 24, 2);
    const topSvg = topLines
      .map(
        (l, i) =>
          `<text x="360" y="${64 + i * 52}" font-family="DejaVu Sans, Arial, sans-serif" font-size="44" font-weight="900" fill="#ffffff" stroke="#000000" stroke-width="6" paint-order="stroke" text-anchor="middle">${escapeXml(l)}</text>`
      )
      .join("");
    const botSvg = bottomLines
      .map(
        (l, i) =>
          `<text x="360" y="${665 - (bottomLines.length - 1 - i) * 52}" font-family="DejaVu Sans, Arial, sans-serif" font-size="44" font-weight="900" fill="#ffffff" stroke="#000000" stroke-width="6" paint-order="stroke" text-anchor="middle">${escapeXml(l)}</text>`
      )
      .join("");

    const memeOverlay = Buffer.from(
      `<svg width="720" height="720" xmlns="http://www.w3.org/2000/svg">${topSvg}${botSvg}</svg>`
    );

    const base =
      attachment && attachment.type === "image"
        ? await sharp(Buffer.from(attachment.base64, "base64"))
            .resize(720, 720, { fit: "cover" })
            .toBuffer()
        : await sharp(
            Buffer.from(
              `<svg width="720" height="720" xmlns="http://www.w3.org/2000/svg">
                <defs>
                  <radialGradient id="bg" cx="50%" cy="45%" r="65%">
                    <stop offset="0%" stop-color="#065f46"/>
                    <stop offset="60%" stop-color="#022c22"/>
                    <stop offset="100%" stop-color="#020504"/>
                  </radialGradient>
                </defs>
                <rect width="720" height="720" fill="url(#bg)"/>
                <text x="360" y="370" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" font-weight="700" fill="rgba(167,243,208,0.3)" text-anchor="middle">ALADDIN MD 7T9 MEME STUDIO</text>
              </svg>`
            )
          )
            .png()
            .toBuffer();

    const out = await sharp(base)
      .composite([{ input: memeOverlay, top: 0, left: 0 }])
      .jpeg({ quality: 92 })
      .toBuffer();

    return {
      category: "Fun",
      reply: `😂 *Meme Created!*`,
      imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
    };
  }

  // Visual Card: .quoteimg
  if (command === "quoteimg") {
    if (!rawArgs) {
      return {
        category: "Fun",
        status: "error",
        reply: `🖼️ Usage: \`${prefix}quoteimg Believe in silence, execute like thunder | Mustafa King\``,
      };
    }
    const [qText, qAuthor] = rawArgs.split("|").map((s) => s.trim());
    const lines = wrapLines(qText || rawArgs, 32, 6);
    const author = escapeXml(qAuthor || user.name || "ALADDIN MD 7T9");
    const tspans = lines
      .map(
        (l, idx) =>
          `<text x="90" y="${230 + idx * 54}" font-family="DejaVu Serif, Georgia, serif" font-size="38" font-weight="700" fill="#ecfdf5">${escapeXml(l)}</text>`
      )
      .join("");

    const svg = Buffer.from(
      `<svg width="1000" height="640" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#020806"/>
            <stop offset="55%" stop-color="#041c14"/>
            <stop offset="100%" stop-color="#010302"/>
          </linearGradient>
        </defs>
        <rect width="1000" height="640" fill="url(#g)"/>
        <rect x="34" y="34" width="932" height="572" rx="28" fill="none" stroke="#10b981" stroke-opacity="0.48" stroke-width="2.5"/>
        <text x="90" y="136" font-family="DejaVu Sans, Arial, sans-serif" font-size="88" font-weight="900" fill="#10b981" fill-opacity="0.45">“</text>
        ${tspans}
        <line x1="90" y1="528" x2="290" y2="528" stroke="#10b981" stroke-width="3"/>
        <text x="90" y="566" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700" fill="#6ee7b7">— ${author}</text>
        <text x="910" y="566" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="600" fill="#94a3b8" text-anchor="end">ALADDIN MD 7T9</text>
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "Fun",
      reply: `🖼️ *Luxury Quote Card Generated*`,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // Visual Card: .carbon
  if (command === "carbon") {
    if (!rawArgs) {
      return {
        category: "Heavy",
        status: "error",
        reply: `💻 Usage: \`${prefix}carbon const bot = "ALADDIN MD 7T9"; console.log(bot);\``,
      };
    }
    const rawLines = rawArgs
      .replace(/\r/g, "")
      .split("\n")
      .flatMap((line) => {
        if (line.length <= 58) return [line];
        return wrapLines(line, 58, 4);
      })
      .slice(0, 12);
    const height = Math.max(380, 190 + rawLines.length * 32);
    const codeSvg = rawLines
      .map(
        (line, i) =>
          `<text x="92" y="${165 + i * 32}" font-family="DejaVu Sans Mono, monospace" font-size="20" fill="#a7f3d0">${escapeXml(line || " ")}</text>`
      )
      .join("");

    const svg = Buffer.from(
      `<svg width="960" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#059669"/>
            <stop offset="100%" stop-color="#022c22"/>
          </linearGradient>
        </defs>
        <rect width="960" height="${height}" fill="url(#bg)"/>
        <rect x="44" y="42" width="872" height="${height - 84}" rx="18" fill="#060c0a" stroke="rgba(110,231,183,0.35)" stroke-width="2"/>
        <circle cx="82" cy="78" r="8" fill="#ef4444"/>
        <circle cx="108" cy="78" r="8" fill="#f59e0b"/>
        <circle cx="134" cy="78" r="8" fill="#10b981"/>
        <text x="884" y="84" font-family="DejaVu Sans Mono, monospace" font-size="14" fill="#64748b" text-anchor="end">aladdin-7t9.ts</text>
        ${codeSvg}
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "Heavy",
      reply: `💻 *Code Snippet Screenshot Ready*`,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // Visual Card: .fakechat
  if (command === "fakechat") {
    const [senderRaw, msgRaw] = rawArgs.split("|").map((s) => s.trim());
    if (!senderRaw || !msgRaw) {
      return {
        category: "Fun",
        status: "error",
        reply: `💬 Usage: \`${prefix}fakechat Mustafa King | ALADDIN MD 7T9 is unstoppable!\``,
      };
    }
    const sender = escapeXml(senderRaw.slice(0, 28));
    const lines = wrapLines(msgRaw, 38, 5);
    const bubbleH = 120 + lines.length * 36;
    const height = Math.max(280, bubbleH + 90);
    const msgSvg = lines
      .map(
        (l, i) =>
          `<text x="150" y="${152 + i * 36}" font-family="DejaVu Sans, Arial, sans-serif" font-size="25" fill="#f8fafc">${escapeXml(l)}</text>`
      )
      .join("");
    const initial = escapeXml((senderRaw[0] || "A").toUpperCase());

    const svg = Buffer.from(
      `<svg width="860" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <rect width="860" height="${height}" fill="#0b141a"/>
        <circle cx="72" cy="84" r="34" fill="#10b981"/>
        <text x="72" y="96" font-family="DejaVu Sans, Arial, sans-serif" font-size="32" font-weight="800" fill="#02120c" text-anchor="middle">${initial}</text>
        <rect x="122" y="44" width="690" height="${bubbleH}" rx="20" fill="#1f2c34" stroke="rgba(16,185,129,0.3)" stroke-width="1.5"/>
        <text x="150" y="96" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700" fill="#34d399">${sender}</text>
        ${msgSvg}
        <text x="784" y="${44 + bubbleH - 18}" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" fill="#94a3b8" text-anchor="end">${new Date().toISOString().slice(11, 16)} ✓✓</text>
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "Fun",
      reply: `💬 *WhatsApp Chat Card Generated*`,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // Visual Swatch: .color
  if (command === "color") {
    let hex = rawArgs.trim().replace(/^#/, "");
    if (!hex || hex.toLowerCase() === "random") {
      hex = crypto.randomBytes(3).toString("hex");
    }
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
      return {
        category: "Media",
        status: "error",
        reply: `🎨 Usage: \`${prefix}color #10b981\` or \`${prefix}color random\``,
      };
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const textCol = luma > 145 ? "#06110d" : "#ecfdf5";
    const upperHex = `#${hex.toUpperCase()}`;

    const svg = Buffer.from(
      `<svg width="640" height="380" xmlns="http://www.w3.org/2000/svg">
        <rect width="640" height="380" rx="28" fill="${upperHex}"/>
        <rect x="28" y="256" width="584" height="96" rx="18" fill="rgba(0,0,0,0.52)"/>
        <text x="52" y="302" font-family="DejaVu Sans Mono, monospace" font-size="34" font-weight="800" fill="#ffffff">${upperHex}</text>
        <text x="52" y="334" font-family="DejaVu Sans Mono, monospace" font-size="20" fill="#a7f3d0">rgb(${r}, ${g}, ${b})</text>
        <text x="590" y="64" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="700" fill="${textCol}" text-anchor="end">ALADDIN 7T9 COLOR STUDIO</text>
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "Media",
      reply: `🎨 *Color Swatch:* \`${upperHex}\`\n• RGB: \`rgb(${r}, ${g}, ${b})\``,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // .couple / .ship
  if (command === "couple" || command === "ship") {
    const parts = rawArgs.split("|").map((s) => s.trim()).filter(Boolean);
    const name1 = parts[0] || user.name || "You";
    const name2 = parts[1] || "Mystery Soulmate";
    const key = [name1.toLowerCase(), name2.toLowerCase()].sort().join(":");
    const score = deterministicScore(key, 35, 100);
    const filled = Math.round(score / 10);
    const bar = "💚".repeat(filled) + "🖤".repeat(10 - filled);
    const verdict =
      score >= 90
        ? "🔥 Soulmate Level! Rab Ne Bana Di Jodi!"
        : score >= 75
        ? "💖 Strong Chemistry! Bohat Pyari Vibe Hai!"
        : score >= 55
        ? "✨ Cute Match! Thori Dosti Aur Thora Pyaar."
        : "😅 Spicy Dynamic! Tom & Jerry wali Nok-Jhok!";
    return {
      category: "Fun",
      reply: [
        `💘 *ALADDIN LOVE & VIBE METER*`,
        `• Pair: *${name1}* 💞 *${name2}*`,
        `• Compatibility: *${score}%*`,
        `• Meter: ${bar}`,
        `• Verdict: ${verdict}`,
      ].join("\n"),
    };
  }

  // .rizz
  if (command === "rizz") {
    const lines = [
      "Are you a Wi-Fi signal? Kyunke jab bhi tum paas hoti ho, dil full bars pe connect ho jata hai.",
      "Do you have a map? Main tumhari muskurahat ke shehar mein rasta bhool gaya hoon.",
      "Even Google can't find someone as rare as you in 0.001 seconds.",
      "Log kehte hain perfection sirf khayalon mein hoti hai, lagta hai unhon ne tumhein dekha nahi.",
      "Are you caffeine? Kyunke ek nazar ke baad neend hi ud gayi!",
      "Tumhara naam Wi-Fi password jaisa hona chahiye — sab puchhein, par sirf mujhe mile.",
    ];
    const target = rawArgs ? `Hey *${rawArgs}* — ` : "";
    const pick = lines[Math.floor(Math.random() * lines.length)];
    return {
      category: "Fun",
      reply: `😎 *Royal Rizz Drop*\n${target}_${pick}_`,
    };
  }

  // .shayari
  if (command === "shayari") {
    const shayaris = [
      "خاموشی سے بھی ادا ہوتی ہے گفتگو کبھی،\nہر بات لفظوں کی محتاج نہیں ہوتی۔\n\n_Khamoshi se bhi ada hoti hai guftagu kabhi, har baat lafzon ki mohtaj nahi hoti._",
      "ہم سمندر کی طرح ظرف رکھتے ہیں اپنا،\nخاموش رہتے ہیں مگر طوفان سنبھالے ہوئے۔\n\n_Hum samandar ki tarah zarf rakhte hain apna, khamosh rehte hain magar toofan sambhale hue._",
      "وقت سب کا آتا ہے بس صبر کا ہنر سیکھ لو،\nتخت بدلنے میں دیر نہیں لگتی جب نیت صاف ہو۔",
      "ستاروں سے آگے جہاں اور بھی ہیں،\nابھی عشق کے امتحاں اور بھی ہیں۔ — علامہ اقبال",
      "Apne usoolon par chalna sikho,\nBheed ka hissa toh har koi ban jata hai.",
    ];
    const pick = shayaris[Math.floor(Math.random() * shayaris.length)];
    return {
      category: "Fun",
      reply: `🥀 *Team 7T9 Shayari Collection*\n\n${pick}`,
    };
  }

  // .motivation / .zindagi
  if (command === "motivation" || command === "zindagi") {
    const quotes = [
      "🔥 *Mehnat khamoshi se karo, kaamyabi khud shor machaye gi.* Allah par bharosa aur khud par yaqeen rakho!",
      "👑 *Discipline beats motivation.* Aaj ka 1 ghanta kal ki poori zindagi badal sakta hai.",
      "⚡ *Har mushkil ke baad asaani hai (Quran 94:6).* Kabhi haar mat maano, aapki baari zaroor aayegi.",
      "💎 *Logon ki baaton par waqt zaya mat karo;* unhein apne results se jawab do.",
    ];
    return {
      category: "Fun",
      reply: quotes[Math.floor(Math.random() * quotes.length)],
    };
  }

  // .bio
  if (command === "bio") {
    const bios = [
      "👑 Silent moves, loud results | Team 7T9 ✨",
      "🌙 Trusting Allah's timing • Living in peace 🕊️",
      "💻 Building the future line by line ⚡",
      "🖤 Rare vibe, zero fake energy.",
      "💎 Respect earns loyalty. Attitude depends on you.",
    ];
    return {
      category: "Fun",
      reply: `🪪 *Aesthetic Bio Pack (Copy & Paste)*\n\n${bios.map((b, i) => `${i + 1}. ${b}`).join("\n")}`,
    };
  }

  // .nick
  if (command === "nick") {
    const name = (rawArgs || user.name || "Aladdin").trim().slice(0, 20);
    const sc = toSmallCaps(name);
    const variants = [
      `『7T9』★${name}★`,
      `꧁༺ ${name} ༻꧂`,
      `么 ${sc} ×͜×`,
      `♛ ʟᴇɢᴇɴᴅ・${sc} ♛`,
      `⚡ ᴛᴇᴀᴍ 𝟽ᴛ𝟿 | ${name.toUpperCase()}`,
      `亗 ${name} 々`,
      `🌑 ᴅᴀʀᴋ・${sc}`,
      `💎 ᴠɪᴘ・${name}・𝟽𝟿`,
    ];
    return {
      category: "Fun",
      reply: `✨ *Stylish Nicknames for "${name}"*\n\n${variants.join("\n")}`,
    };
  }

  // .wa (Direct WhatsApp link + QR)
  if (command === "wa") {
    const [phoneRaw, ...msgParts] = rawArgs.trim().split(/\s+/);
    if (!phoneRaw) {
      return {
        category: "Internet",
        status: "error",
        reply: `📱 Usage: \`${prefix}wa 03113921794 [optional message]\``,
      };
    }
    const cleanPhone = normalizeWaPairingPhone(phoneRaw);
    if (!cleanPhone || cleanPhone.length < 7) {
      return {
        category: "Internet",
        status: "error",
        reply: "⚠️ Enter a valid WhatsApp phone number (e.g. `03113921794` or `923113921794`).",
      };
    }
    const msg = msgParts.join(" ").trim();
    const link = msg
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/${cleanPhone}`;
    const qrDataUrl = await QRCode.toDataURL(link, {
      width: 480,
      margin: 2,
      color: { dark: "#064e3b", light: "#ffffff" },
    });
    return {
      category: "Internet",
      reply: `📲 *Direct WhatsApp Chat Link*\n• Number: +${cleanPhone}\n• Link: ${link}`,
      imageDataUrl: qrDataUrl,
      ctaButton: { label: "OPEN WHATSAPP CHAT", url: link },
    };
  }

  // .rate
  if (command === "rate") {
    const target = (rawArgs || user.name || "Your Vibe").trim();
    const aura = deterministicScore(`${target}:aura`, 40, 100);
    const loyalty = deterministicScore(`${target}:loyal`, 45, 100);
    const drip = deterministicScore(`${target}:drip`, 40, 100);
    const luck = deterministicScore(`${target}:luck:${new Date().toISOString().slice(0, 10)}`, 30, 100);
    return {
      category: "Fun",
      reply: [
        `📊 *Rating Card — ${target}*`,
        `• ✨ Aura: *${aura}%*`,
        `• 🤝 Loyalty: *${loyalty}%*`,
        `• 🕶️ Style/Drip: *${drip}%*`,
        `• 🍀 Today's Luck: *${luck}%*`,
      ].join("\n"),
    };
  }

  // .tod / .truthordare
  if (command === "tod" || command === "truthordare") {
    const truths = [
      "What is the funniest excuse you ever gave to skip class or work?",
      "Who in this chat replies the slowest?",
      "What is one secret talent nobody here knows about you?",
    ];
    const dares = [
      "Send a voice note saying 'Team 7T9 Zindabad' like a news anchor!",
      "Change your WhatsApp About/Status to 'ALADDIN MD 7T9 Fan' for 30 minutes.",
      "Reply to the last 3 messages in this chat using only emojis.",
    ];
    const t = truths[Math.floor(Math.random() * truths.length)];
    const d = dares[Math.floor(Math.random() * dares.length)];
    return {
      category: "Fun",
      reply: `🎲 *Truth OR Dare Spinner*\n\n• 🟢 *TRUTH:* ${t}\n• 🔥 *DARE:* ${d}`,
    };
  }

  // .speedtest
  if (command === "speedtest") {
    const tDb0 = performance.now();
    await getDb().execute("SELECT 1");
    const dbMs = Math.round((performance.now() - tDb0) * 10) / 10;

    const pingHost = async (url: string): Promise<string> => {
      const t0 = performance.now();
      try {
        const res = await fetchWithTimeout(url, { method: "HEAD", timeoutMs: 4500 });
        const ms = Math.round(performance.now() - t0);
        return `${ms} ms (HTTP ${res.status})`;
      } catch {
        return "Timeout / Unreachable";
      }
    };

    const [cf, google] = await Promise.all([
      pingHost("https://1.1.1.1/cdn-cgi/trace"),
      pingHost("https://www.google.com/generate_204"),
    ]);

    return {
      category: "System",
      reply: [
        `⚡ *ALADDIN MD 7T9 Live Network Benchmark*`,
        `• Database Roundtrip: *${dbMs} ms*`,
        `• Cloudflare Edge (1.1.1.1): *${cf}*`,
        `• Google Global Edge: *${google}*`,
        `• Node.js Heap RSS: *${Math.round(process.memoryUsage().rss / 1048576)} MB*`,
      ].join("\n"),
    };
  }

  // .cryptoalert
  if (command === "cryptoalert") {
    const coinMap: Record<string, string> = {
      btc: "bitcoin",
      eth: "ethereum",
      sol: "solana",
      bnb: "binancecoin",
      ton: "the-open-network",
      doge: "dogecoin",
      xrp: "ripple",
    };
    const key = (args[0] || "btc").toLowerCase();
    const coinId = coinMap[key] || key;
    try {
      const res = await fetchWithTimeout(
        `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coinId)}&vs_currencies=usd,pkr&include_24hr_change=true`,
        { timeoutMs: 7000 }
      );
      const data = (await res.json()) as Record<
        string,
        { usd?: number; pkr?: number; usd_24h_change?: number }
      >;
      const info = data[coinId];
      if (!info || typeof info.usd !== "number") {
        return {
          category: "Internet",
          status: "error",
          reply: `⚠️ Coin "${key}" not found. Try: \`${prefix}cryptoalert btc\`, \`eth\`, \`sol\`, \`bnb\`, \`ton\`.`,
        };
      }
      const chg = Number(info.usd_24h_change || 0);
      const sign = chg >= 0 ? "📈 +" : "📉 ";
      return {
        category: "Internet",
        reply: [
          `🪙 *Live Crypto Alert — ${coinId.toUpperCase()}*`,
          `• USD Price: *$${info.usd.toLocaleString()}*`,
          info.pkr ? `• PKR Rate: *Rs ${Math.round(info.pkr).toLocaleString()}*` : "",
          `• 24h Trend: ${sign}${chg.toFixed(2)}%`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch {
      return {
        category: "Internet",
        status: "error",
        reply: "⚠️ Live crypto market feed temporarily busy. Try again in a few seconds.",
      };
    }
  }

  // =========================================================================
  // 3. 12 EXCLUSIVE VIP COMMANDS (Strictly VIP / Admin / Owner Only)
  // =========================================================================
  const VIP_ONLY_COMMANDS = new Set([
    "vipmenu",
    "vipcard",
    "vipai",
    "vipimg",
    "aivoice",
    "qrpro",
    "ghosttext",
    "ghostdecode",
    "bulkpass",
    "seoaudit",
    "whois",
    "vipstory",
    "vvipstatus",
  ]);

  if (!VIP_ONLY_COMMANDS.has(command)) {
    return null;
  }

  if (!hasVipAccess(ctx)) {
    return {
      category: "VIP",
      status: "error",
      reply: [
        `💎 *VIP EXCLUSIVE COMMAND LOCKED*`,
        `• Command \`${prefix}${command}\` sirf *VIP Members* aur *Owners* ke liye hai.`,
        `• Aapka current tier: *${user.role.toUpperCase()}*`,
        `• VIP lene ke liye Owner (*${settings.owner_phone || "03113921794"}*) se rabta karein — Owner website panel ya \`.addvip\` se aapka number VIP add kar sakte hain!`,
      ].join("\n"),
    };
  }

  // 1. .vipmenu
  if (command === "vipmenu") {
    const exp = user.vip_until ? user.vip_until.slice(0, 10) : "Lifetime / Owner";
    return {
      category: "VIP",
      imageDataUrl: await getMenuBannerDataUrl(settings),
      reply: [
        `┏━━〔 💎 *ᴀʟᴀᴅᴅɪɴ ᴠɪᴘ ʀᴏʏᴀʟ ᴍᴇɴᴜ* 〕━━┓`,
        `┃ 👑 *ᴍᴇᴍʙᴇʀ:* ${user.name}`,
        `┃ 🎫 *ᴛɪᴇʀ:* ${user.role.toUpperCase()} | ⏳ *ᴇxᴘɪʀʏ:* ${exp}`,
        `┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛`,
        ``,
        `┏━━〔 🌟 *𝟷𝟸 ᴠɪᴘ ᴇxᴄʟᴜsɪᴠᴇ ᴄᴏᴍᴍᴀɴᴅs* 〕━━┓`,
        `┃ ⬡ 🪪 ${prefix}ᴠɪᴘᴄᴀʀᴅ — Custom VIP Membership Card PNG`,
        `┃ ⬡ 🧠 ${prefix}ᴠɪᴘᴀɪ <prompt> — Zero-Quota Priority AI`,
        `┃ ⬡ 🎨 ${prefix}ᴠɪᴘɪᴍɢ <prompt> — Priority HD AI Art Studio`,
        `┃ ⬡ 🎙️ ${prefix}ᴀɪᴠᴏɪᴄᴇ <text> — Neural Voice TTS (900 chars)`,
        `┃ ⬡ 🔳 ${prefix}ǫʀᴘʀᴏ <url> [#hex] — Branded Emerald HQ QR`,
        `┃ ⬡ 👻 ${prefix}ɢʜᴏsᴛᴛᴇxᴛ <secret> — Hidden Zero-Width Cipher`,
        `┃ ⬡ 🔐 ${prefix}ʙᴜʟᴋᴘᴀss [count] — Enterprise Password Pack`,
        `┃ ⬡ 📈 ${prefix}sᴇᴏᴀᴜᴅɪᴛ <url> — Live Webpage SEO Audit`,
        `┃ ⬡ 🌐 ${prefix}ᴡʜᴏɪs <domain> — Live RDAP Domain Lookup`,
        `┃ ⬡ 📖 ${prefix}ᴠɪᴘsᴛᴏʀʏ <topic> — Creative VIP Story Writer`,
        `┃ ⬡ 💎 ${prefix}ᴠᴠɪᴘsᴛᴀᴛᴜs — Full VIP & Security Status`,
        `┃ ⬡ 📋 ${prefix}ᴠɪᴘᴍᴇɴᴜ — Show this VIP Portal`,
        `┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛`,
        ``,
        `ᴘʀᴏᴠɪᴅᴇ ʙʏ ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ`,
      ].join("\n"),
    };
  }

  // 2. .vipcard
  if (command === "vipcard") {
    const memberName = escapeXml((rawArgs || user.name || "VIP MEMBER").slice(0, 26).toUpperCase());
    const phoneDisplay = escapeXml(`+${user.phone}`);
    const expText = escapeXml(user.vip_until ? `VALID THRU ${user.vip_until.slice(0, 10)}` : "ELITE ROYAL ACCESS");
    const tierText = escapeXml(user.role.toUpperCase());

    const svg = Buffer.from(
      `<svg width="1020" height="600" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="card" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#020705"/>
            <stop offset="50%" stop-color="#063b2a"/>
            <stop offset="100%" stop-color="#020504"/>
          </linearGradient>
          <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#fbbf24"/>
            <stop offset="50%" stop-color="#fef08a"/>
            <stop offset="100%" stop-color="#10b981"/>
          </linearGradient>
        </defs>
        <rect width="1020" height="600" rx="34" fill="url(#card)"/>
        <rect x="20" y="20" width="980" height="560" rx="26" fill="none" stroke="url(#gold)" stroke-width="3.5"/>
        <circle cx="880" cy="110" r="140" fill="#10b981" fill-opacity="0.12"/>
        <text x="68" y="96" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="800" fill="url(#gold)" letter-spacing="4">ALADDIN MD 7T9 · VVIP PASS</text>
        <text x="952" y="96" font-family="DejaVu Sans Mono, monospace" font-size="22" font-weight="700" fill="#6ee7b7" text-anchor="end">${tierText}</text>
        <rect x="68" y="156" width="94" height="68" rx="12" fill="url(#gold)" fill-opacity="0.88"/>
        <text x="68" y="308" font-family="DejaVu Sans, Arial, sans-serif" font-size="46" font-weight="900" fill="#ffffff">${memberName}</text>
        <text x="68" y="360" font-family="DejaVu Sans Mono, monospace" font-size="28" fill="#a7f3d0">${phoneDisplay}</text>
        <text x="68" y="454" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" fill="#cbd5e1">LEVEL ${user.level}  ·  ${user.xp} XP  ·  ${user.coins} COINS</text>
        <text x="68" y="514" font-family="DejaVu Sans Mono, monospace" font-size="20" font-weight="700" fill="#fbbf24">${expText}</text>
        <text x="952" y="514" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" fill="#94a3b8" text-anchor="end">TEAM 7T9 · OFFICIAL</text>
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "VIP",
      reply: `🪪 *VIP Membership Card Generated for ${user.name}!*`,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // 3. .vipai
  if (command === "vipai") {
    if (!rawArgs) {
      return {
        category: "VIP",
        status: "error",
        reply: `🧠 Usage: \`${prefix}vipai <priority question or task>\``,
      };
    }
    try {
      const reply = await generateAiText(
        rawArgs,
        `You are ALADDIN MD 7T9 VIP Priority Assistant serving VIP Member ${user.name}. Deliver thorough, sharp, structured answers.`,
        false
      );
      return {
        category: "VIP",
        reply: `💎 *VIP Priority AI Response*\n\n${reply}`,
      };
    } catch (err) {
      return {
        category: "VIP",
        status: "error",
        reply: `⚠️ VIP AI Error: ${formatGeminiError(err)}`,
      };
    }
  }

  // 4. .vipimg
  if (command === "vipimg") {
    if (!rawArgs) {
      return {
        category: "VIP",
        status: "error",
        reply: `🎨 Usage: \`${prefix}vipimg <ultra detailed art prompt>\``,
      };
    }
    try {
      const img = ENV.GEMINI_API_KEY
        ? await generateAiImage(rawArgs, "1:1")
        : await generateFreeAiImage(rawArgs);
      return {
        category: "VIP",
        reply: `💎 *VIP Studio Artwork Ready*\n• Prompt: _${rawArgs}_`,
        imageDataUrl: img.dataUrl,
      };
    } catch {
      const freeImg = await generateFreeAiImage(rawArgs);
      return {
        category: "VIP",
        reply: `💎 *VIP Studio Artwork Ready* (${freeImg.provider})`,
        imageDataUrl: freeImg.dataUrl,
      };
    }
  }

  // 5. .aivoice
  if (command === "aivoice") {
    if (!rawArgs) {
      return {
        category: "VIP",
        status: "error",
        reply: `🎙️ Usage: \`${prefix}aivoice <script up to 900 chars>\``,
      };
    }
    try {
      const speech = await generateSpeechTts(rawArgs.slice(0, 900));
      return {
        category: "VIP",
        reply: `🎙️ *VIP Neural Voice Generated*`,
        audioDataUrl: speech.audioDataUrl,
      };
    } catch (err) {
      return {
        category: "VIP",
        status: "error",
        reply: `⚠️ VIP Voice Error: ${formatGeminiError(err)}`,
      };
    }
  }

  // 6. .qrpro
  if (command === "qrpro") {
    const content = args.filter((a) => !/^#[0-9a-fA-F]{6}$/.test(a)).join(" ").trim();
    const customDark = args.find((a) => /^#[0-9a-fA-F]{6}$/.test(a)) || "#047857";
    if (!content) {
      return {
        category: "VIP",
        status: "error",
        reply: `🔳 Usage: \`${prefix}qrpro https://aladdin-md-game-7t9.netlify.app/ #047857\``,
      };
    }
    const dataUrl = await QRCode.toDataURL(content, {
      width: 720,
      margin: 2,
      errorCorrectionLevel: "H",
      color: { dark: customDark, light: "#ecfdf5" },
    });
    return {
      category: "VIP",
      reply: `🔳 *VIP Branded HD QR Code* (${customDark})\n• Target: ${content}`,
      imageDataUrl: dataUrl,
      fileDataUrl: dataUrl,
      fileName: "aladdin-vip-qr.png",
    };
  }

  // 7. .ghosttext / .ghostdecode
  if (command === "ghosttext" || command === "ghostdecode") {
    const ZW_ZERO = "\u200B";
    const ZW_ONE = "\u200C";
    const isDecode = command === "ghostdecode" || args[0]?.toLowerCase() === "dec";
    if (isDecode) {
      const payload = rawArgs.replace(/^dec\s*/i, "");
      const bits = [...payload]
        .filter((ch) => ch === ZW_ZERO || ch === ZW_ONE)
        .map((ch) => (ch === ZW_ONE ? "1" : "0"))
        .join("");
      if (bits.length < 8) {
        return {
          category: "VIP",
          status: "error",
          reply: "👻 No hidden zero-width GhostText cipher detected in that message.",
        };
      }
      const bytes: number[] = [];
      for (let i = 0; i + 8 <= bits.length; i += 8) {
        bytes.push(parseInt(bits.slice(i, i + 8), 2));
      }
      const decoded = Buffer.from(bytes).toString("utf8");
      return {
        category: "VIP",
        reply: `👻 *Hidden GhostText Decoded:*\n\`\`\`\n${decoded}\n\`\`\``,
      };
    }
    if (!rawArgs) {
      return {
        category: "VIP",
        status: "error",
        reply: `👻 Usage: \`${prefix}ghosttext <secret text>\` or \`${prefix}ghosttext dec <hidden message>\``,
      };
    }
    const bytes = Buffer.from(rawArgs.slice(0, 120), "utf8");
    let hidden = "";
    for (const byte of bytes) {
      const bin = byte.toString(2).padStart(8, "0");
      for (const bit of bin) hidden += bit === "1" ? ZW_ONE : ZW_ZERO;
    }
    return {
      category: "VIP",
      reply: `👻 *VIP Zero-Width Steganography Ready*\nCopy the line below (looks invisible to humans, decodes with \`${prefix}ghosttext dec\`):\n\n🔒[${hidden}]`,
    };
  }

  // 8. .bulkpass
  if (command === "bulkpass") {
    const count = Math.min(15, Math.max(1, Number(args[0]) || 5));
    const len = Math.min(32, Math.max(8, Number(args[1]) || 16));
    const charset = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*?";
    const list: string[] = [];
    for (let i = 0; i < count; i++) {
      let pw = "";
      const bytes = crypto.randomBytes(len);
      for (let j = 0; j < len; j++) {
        pw += charset[bytes[j] % charset.length];
      }
      list.push(`${i + 1}. \`${pw}\``);
    }
    return {
      category: "VIP",
      reply: `🔐 *VIP Crypto Password Pack (${count} × ${len} chars)*\n\n${list.join("\n")}`,
    };
  }

  // 9. .seoaudit
  if (command === "seoaudit") {
    const targetUrl = args[0]?.startsWith("http") ? args[0] : args[0] ? `https://${args[0]}` : "";
    if (!targetUrl || !isSafePublicUrl(targetUrl)) {
      return {
        category: "VIP",
        status: "error",
        reply: `📈 Usage: \`${prefix}seoaudit https://example.com\``,
      };
    }
    try {
      const t0 = performance.now();
      const res = await fetchWithTimeout(targetUrl, { timeoutMs: 8000, redirect: "follow" });
      const ms = Math.round(performance.now() - t0);
      const html = (await res.text()).slice(0, 200000);
      const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || "(Missing)";
      const desc =
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1]?.trim() ||
        html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i)?.[1]?.trim() ||
        "(Missing)";
      const hasOg = /property=["']og:title["']/i.test(html);
      const hasViewport = /name=["']viewport["']/i.test(html);
      const h1Count = (html.match(/<h1[\s>]/gi) || []).length;

      return {
        category: "VIP",
        reply: [
          `📈 *VIP Live SEO Audit — ${targetUrl}*`,
          `• HTTP Status: *${res.status}* (${ms} ms)`,
          `• Title (${title.length} chars): ${title.slice(0, 90)}`,
          `• Meta Desc (${desc.length} chars): ${desc.slice(0, 120)}`,
          `• H1 Headings: *${h1Count}*`,
          `• OpenGraph Tags: *${hasOg ? "Present ✅" : "Missing ⚠️"}*`,
          `• Mobile Viewport: *${hasViewport ? "Present ✅" : "Missing ⚠️"}*`,
        ].join("\n"),
      };
    } catch {
      return {
        category: "VIP",
        status: "error",
        reply: "⚠️ Could not reach that public URL for SEO inspection.",
      };
    }
  }

  // 10. .whois
  if (command === "whois") {
    const domain = (args[0] || "").replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
    if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
      return {
        category: "VIP",
        status: "error",
        reply: `🌐 Usage: \`${prefix}whois openai.com\``,
      };
    }
    const tld = domain.split(".").pop() || "";
    const rdapEndpoints: string[] = [];
    if (tld === "com") rdapEndpoints.push(`https://rdap.verisign.com/com/v1/domain/${encodeURIComponent(domain)}`);
    else if (tld === "net") rdapEndpoints.push(`https://rdap.verisign.com/net/v1/domain/${encodeURIComponent(domain)}`);
    else if (tld === "org") rdapEndpoints.push(`https://rdap.publicinterestregistry.org/rdap/domain/${encodeURIComponent(domain)}`);
    else if (tld === "io") rdapEndpoints.push(`https://rdap.nic.io/domain/${encodeURIComponent(domain)}`);
    else if (tld === "ai") rdapEndpoints.push(`https://rdap.nic.ai/domain/${encodeURIComponent(domain)}`);
    rdapEndpoints.push(`https://rdap.org/domain/${encodeURIComponent(domain)}`);

    for (const endpoint of rdapEndpoints) {
      try {
        const res = await fetchWithTimeout(endpoint, {
          timeoutMs: 4500,
          headers: {
            "User-Agent": "ALADDIN-MD79-RDAP/2.3",
            Accept: "application/rdap+json, application/json",
          },
        });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          ldhName?: string;
          status?: string[];
          events?: Array<{ eventAction?: string; eventDate?: string }>;
          nameservers?: Array<{ ldhName?: string }>;
        };
        const reg = data.events?.find((e) => e.eventAction === "registration")?.eventDate?.slice(0, 10) || "Unknown";
        const exp = data.events?.find((e) => e.eventAction === "expiration")?.eventDate?.slice(0, 10) || "Unknown";
        const ns = (data.nameservers || [])
          .map((n) => n.ldhName)
          .filter(Boolean)
          .slice(0, 4)
          .join(", ");

        return {
          category: "VIP",
          reply: [
            `🌐 *VIP RDAP WHOIS — ${data.ldhName || domain}*`,
            `• Registered: *${reg}*`,
            `• Expires: *${exp}*`,
            `• Nameservers: ${ns || "N/A"}`,
            `• Status: ${(data.status || []).slice(0, 3).join(", ") || "Active"}`,
          ].join("\n"),
        };
      } catch {
        // Try next RDAP server
      }
    }

    // DNS fallback when registry RDAP rate-limits
    try {
      const [aRes, nsRes, mxRes] = await Promise.all([
        fetchWithTimeout(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=A`, { timeoutMs: 4000 }),
        fetchWithTimeout(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=NS`, { timeoutMs: 4000 }),
        fetchWithTimeout(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`, { timeoutMs: 4000 }),
      ]);
      const aJson = aRes.ok ? ((await aRes.json()) as { Answer?: Array<{ data: string }>; Status?: number }) : {};
      const nsJson = nsRes.ok ? ((await nsRes.json()) as { Answer?: Array<{ data: string }> }) : {};
      const mxJson = mxRes.ok ? ((await mxRes.json()) as { Answer?: Array<{ data: string }> }) : {};
      const ips = (aJson.Answer || []).map((x) => x.data).slice(0, 4).join(", ");
      const nss = (nsJson.Answer || []).map((x) => x.data.replace(/\.$/, "")).slice(0, 4).join(", ");
      const mxs = (mxJson.Answer || []).map((x) => x.data.replace(/\.$/, "")).slice(0, 3).join(", ");
      if (ips || nss || mxs) {
        return {
          category: "VIP",
          reply: [
            `🌐 *VIP Domain Intelligence — ${domain}*`,
            `• DNS Status: *Active ✅*`,
            ips ? `• IPv4 Records: ${ips}` : "",
            nss ? `• Nameservers: ${nss}` : "",
            mxs ? `• Mail Servers: ${mxs}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }
    } catch {
      // Ignore
    }

    return {
      category: "VIP",
      status: "error",
      reply: `⚠️ Domain lookup failed for \`${domain}\`. Please check the domain spelling.`,
    };
  }

  // 11. .vipstory
  if (command === "vipstory") {
    if (!rawArgs) {
      return {
        category: "VIP",
        status: "error",
        reply: `📖 Usage: \`${prefix}vipstory Two hackers discovering a hidden emerald city\``,
      };
    }
    try {
      const story = await generateAiText(
        `Write an immersive, cinematic ~320-word VIP story about: ${rawArgs}`,
        "You are an acclaimed fiction writer crafting crisp, atmospheric stories suitable for WhatsApp reading.",
        false
      );
      return {
        category: "VIP",
        reply: `📖 *VIP Story Studio*\n\n${story}`,
      };
    } catch (err) {
      return {
        category: "VIP",
        status: "error",
        reply: `⚠️ VIP Story Error: ${formatGeminiError(err)}`,
      };
    }
  }

  // 12. .vvipstatus
  if (command === "vvipstatus") {
    const vipCountRes = await getDb().execute(
      `SELECT COUNT(*) AS c FROM users WHERE role IN ('vip', 'admin', 'owner')`
    );
    const totalVip = Number(vipCountRes.rows[0]?.c || 0);
    return {
      category: "VIP",
      reply: [
        `💎 *VVIP ACCESS & PERKS STATUS*`,
        `• Member: *${user.name}* (+${user.phone})`,
        `• Role Tier: *${user.role.toUpperCase()}*`,
        `• Valid Until: *${user.vip_until ? user.vip_until.slice(0, 10) : "Unlimited"}*`,
        `• Daily AI Quota: *${user.role === "owner" || user.role === "admin" ? "Unlimited" : settings.vip_daily_ai_limit || "150"}*`,
        `• Priority Commands: \`${prefix}vipmenu\`, \`${prefix}vipcard\`, \`${prefix}vipai\`, \`${prefix}vipimg\``,
        `• Active Privileged Members Globally: *${totalVip}*`,
      ].join("\n"),
    };
  }

  return null;
}
