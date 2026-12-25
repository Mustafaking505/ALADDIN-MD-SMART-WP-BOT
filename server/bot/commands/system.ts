import fs from "node:fs";
import os from "node:os";
import { ENV } from "../../config/env.ts";
import { getDb } from "../../db/client.ts";
import {
  getMenuBannerDataUrl,
  getMenuPhonkAudioDataUrl,
} from "../../services/phonkMenu.ts";
import type { BotLanguage, CommandContext, CommandResult } from "../types.ts";
import { isPrivileged } from "../users.ts";
import {
  buildCommandExplanation,
  buildIxUpdateSectionBlock,
  buildMainFeaturesBlock,
} from "./channel_apk.ts";

import { OFFICIAL_CHANNEL_URL, toSmallCaps } from "../../config/constants.ts";
export { OFFICIAL_CHANNEL_URL, toSmallCaps };

export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${d}d ${h}h ${m}m ${s}s`;
}

export interface MenuLiveMetrics {
  uptime: string;
  totalUsers: number;
  totalGroups: number;
  botStatus: string;
}

const TOP_50_LINES = (p: string): string[] => [
  `┏「 👑 ᴀʟᴀᴅᴅɪɴ ᴍᴅ⁷⁹ — ᴛᴏᴘ 𝟻𝟶 」`,
  `┃ ⬡ 👁️ ${p}ᴠᴠ`,
  `┃ ⬡ 🛡️ ${p}ᴀɴᴛɪᴅᴇʟᴇᴛᴇ`,
  `┃ ⬡ 👁️ ${p}ᴀɴᴛɪᴏɴᴄᴇ`,
  `┃ ⬡ ✏️ ${p}ᴀɴᴛɪᴇᴅɪᴛ`,
  `┃ ⬡ 🧠 ${p}ɢᴇᴍɪɴɪ`,
  `┃ ⬡ 🎨 ${p}ɪᴍᴀɢɪɴᴇ`,
  `┃ ⬡ ✨ ${p}ʀᴇᴍɪɴɪ`,
  `┃ ⬡ 🔍 ${p}ᴇɴʜᴀɴᴄᴇ`,
  `┃ ⬡ ✂️ ${p}ʀᴇᴍᴏᴠᴇʙɢ`,
  `┃ ⬡ 🏷️ ${p}ʟᴏɢᴏ`,
  `┃ ⬡ 🧠 ${p}ᴠɪᴘᴀɪ`,
  `┃ ⬡ 🎨 ${p}ᴠɪᴘɪᴍɢ`,
  `┃ ⬡ 🎙️ ${p}ᴀɪᴠᴏɪᴄᴇ`,
  `┃ ⬡ 🎙️ ${p}ᴀᴜᴅɪᴏsᴛɪᴄᴋᴇʀ`,
  `┃ ⬡ ✨ ${p}ᴜᴘsᴄᴀʟᴇ𝟷𝟼`,
  `┃ ⬡ 🔍 ${p}ᴜɴʙʟᴜʀ`,
  `┃ ⬡ 🙈 ${p}ʙʟᴜʀғᴀᴄᴇ`,
  `┃ ⬡ 🎧 ${p}ʏᴛᴍᴘ𝟹`,
  `┃ ⬡ 📽️ ${p}ʏᴛᴍᴘ𝟺`,
  `┃ ⬡ 🎵 ${p}sᴏɴɢ`,
  `┃ ⬡ ▶️ ${p}ᴘʟᴀʏ`,
  `┃ ⬡ 🎬 ${p}ᴠɪᴅᴇᴏ`,
  `┃ ⬡ 🎵 ${p}ᴛɪᴋᴛᴏᴋ`,
  `┃ ⬡ 📸 ${p}ɪɴsᴛᴀɢʀᴀᴍ`,
  `┃ ⬡ 📘 ${p}ғᴀᴄᴇʙᴏᴏᴋ`,
  `┃ ⬡ 📌 ${p}ᴘɪɴᴛᴇʀᴇsᴛ`,
  `┃ ⬡ 📦 ${p}ᴀᴘᴋ`,
  `┃ ⬡ 🕹️ ${p}ɢᴀᴍᴇʜᴜʙ`,
  `┃ ⬡ 💘 ${p}ᴄᴏᴜᴘʟᴇ`,
  `┃ ⬡ 😎 ${p}ʀɪᴢᴢ`,
  `┃ ⬡ 🥀 ${p}sʜᴀʏᴀʀɪ`,
  `┃ ⬡ ❓ ${p}ᴏ̨ᴜɪᴢ`,
  `┃ ⬡ 🧠 ${p}ᴛʀɪᴠɪᴀ`,
  `┃ ⬡ 🟩 ${p}ᴡᴏʀᴅʟᴇ`,
  `┃ ⬡ 👾 ${p}ʜᴀᴄᴋ`,
  `┃ ⬡ ⚔️ ${p}ᴀᴛᴛᴀᴄᴋ`,
  `┃ ⬡ ⚡ ${p}sᴘᴇᴇᴅᴛᴇsᴛ`,
  `┃ ⬡ ₿ ${p}ᴄʀʏᴘᴛᴏ`,
  `┃ ⬡ 🌐 ${p}ᴡʜᴏɪs`,
  `┃ ⬡ 🛰️ ${p}ᴘᴏʀᴛsᴄᴀɴ`,
  `┃ ⬡ 🪪 ${p}ᴊᴡᴛ`,
  `┃ ⬡ 🔐 ${p}ʜᴍᴀᴄ`,
  `┃ ⬡ 🐳 ${p}ᴅᴏᴄᴋᴇʀ`,
  `┃ ⬡ 📈 ${p}sᴇᴏ`,
  `┃ ⬡ 📦 ${p}ᴀᴘᴋ𝟸`,
  `┃ ⬡ 🌦️ ${p}ᴡᴇᴀᴛʜᴇʀ`,
  `┃ ⬡ 📖 ${p}ᴏ̨ᴜʀᴀɴ`,
  `┃ ⬡ 📜 ${p}ʜᴀᴅɪᴛʜ`,
  `┃ ⬡ 🤲 ${p}ᴘʀᴀʏᴇʀ`,
  `┃ ⬡ 🧭 ${p}ᴏ̨ɪʙʟᴀ`,
  `┗━「 ⚡ ᴛᴇᴀᴍ 𝟳𝗧𝟵 」━┛ᴍᴏʀᴇ+`,
];

const IMAGE_30_KEYS = [
  "imgneon", "imgcyber", "imggold", "imgmatrix", "imgfire", "imgice",
  "imggalaxy", "imgroyal", "imgglitch", "imgvapor", "imgpixel", "imgmanga",
  "imgsmoke", "imgholo", "imgcrystal", "imgshadow", "imglightning", "imgaurora",
  "imgemerald", "imgcrimson", "img3d", "imgposter", "imgbanner", "imgthumb",
  "imgavatar", "imgshield", "imgcrown", "imgdragon", "imgskull", "imgminimal",
];

const ILLUSION_ANIM_KEYS = [
  "diviner", "seer", "prophet", "astral", "medium", "telepath", "chumi", "loading",
  "cd", "wthr", "type", "spinner", "rocket", "clock", "fing", "happy", "heart",
  "angry", "sad", "shy", "moon", "confused", "nikal",
];

const RPG_TOOL_KEYS = [
  "earthquake", "tsunami", "volcano", "tornado", "hurricane", "alieninvasion", "zombie",
  "vampire", "werewolf", "wizardmagic", "fairy", "mermaid", "dragonfire", "phoenix",
  "pegasus", "centaur", "griffin", "cyborg", "ninja", "samurai", "viking", "pirate",
  "knight", "gladiator", "spartan", "pharaoh", "mayan", "atlantis", "olympus", "valhalla",
  "shaman", "witchspell", "necromancer", "alchemist", "monk", "yogi", "guru", "sage",
  "mystic", "oracle", "sorcerer", "enchanter", "conjurer",
];

const STUDIO_FX_KEYS = [
  "duotone", "vignette", "emboss", "sharpenpro", "asciiart", "pixelart", "watermark",
  "collagegrid", "polaroid", "glitchimg", "thermal", "nightvision", "sketch", "oilpaint",
  "comicbook", "neonframe", "shipcard", "rankcard", "levelup", "welcomeimg", "byeimg", "pollcard",
];

const ATTITUDE_FUN_LIST: Array<[string, string]> = [
  ["aura", "✨"], ["swag", "😎"], ["sigma", "🐺"], ["savage", "🔥"],
  ["flex", "💎"], ["kingmode", "👑"], ["queenmode", "👑"], ["boss", "🕴️"],
  ["respect", "🫡"], ["ego", "🦁"], ["attitude", "⚡"], ["hatercheck", "🧿"],
  ["loyalty", "🤝"], ["vibe", "🌊"], ["drip", "🧥"], ["legend", "🏆"],
  ["beastmode", "🦍"], ["chill", "🧊"], ["alpha", "🦅"], ["slay", "💅"],
  ["toxic", "☠️"], ["villain", "🖤"], ["mainchar", "🎬"], ["nomercy", "⚔️"],
];

function buildUpscaleLines(p: string): string[] {
  const out: string[] = [];
  for (let i = 1; i <= 16; i++) {
    out.push(`┃ ⬡ ✨ ${p}${toSmallCaps(`upscale${i}`)}`);
  }
  return out;
}

function buildFontLines(p: string): string[] {
  const out: string[] = [
    `┃ ⬡ 🔤 ${p}ғᴏɴᴛ`,
    `┃ ⬡ ✨ ${p}ғᴀɴᴄʏ`,
    `┃ ⬡ 📦 ${p}ɴᴘᴍ`,
  ];
  for (let i = 1; i <= 105; i++) {
    out.push(`┃ ⬡ 🔡 ${p}${toSmallCaps(`font${i}`)}`);
  }
  return out;
}

function buildSoundLines(p: string): string[] {
  const out: string[] = [`┃ ⬡ 🔊 ${p}sᴏᴜɴᴅ`];
  for (let i = 2; i <= 16; i++) {
    out.push(`┃ ⬡ 🔊 ${p}${toSmallCaps(`sound${i}`)}`);
  }
  return out;
}

const DOWNLOAD_MENU_KEYS = [
  "ig", "insta", "instagram", "igdl", "igmp3", "tiktok", "tt", "ttdl", "ttmp3",
  "facebook", "fb", "fbdl", "fbmp3", "pindl", "megadl", "apk", "dl", "dl2", "dlnpm",
  "tiktoksearch", "save", "tsticker", "surah", "tts", "gitclone", "play", "song", "song2",
  "ytmp3", "ytmp4", "ytdl", "yts", "video", "video2", "movie", "movie2",
  "cartoon", "cartoon2", "drama", "drama2",
];

const ANIME_MENU_KEYS = ["garl", "waifu", "neko", "megumin", "maid", "awoo"];

const MEGA_HEAVY_40_KEYS = [
  "fx", "stocks", "gold", "bins", "tempemail", "tempmail", "readmail", "wayback", "shortlink", "unshort", "ssweb",
  "wallpaper", "quote", "tweet", "ytcard", "spotifycard", "idvip", "certificate", "newspaper", "wanted2", "glitchtext",
  "cv", "emailpro", "captionpro", "bio2", "roast", "compliment", "pickup", "shayari2", "recipe", "fitness",
  "whois2", "techstack", "ping2", "password", "qrcode2", "ocr", "mathpro", "nasa", "pokedex", "country2",
];

const ULTRA_PRO_20_MENU_KEYS: Array<[string, string]> = [
  ["bannerpro", "🖼️"],
  ["logo3d", "👑"],
  ["matrixcard", "🟩"],
  ["lovecard", "💘"],
  ["vs", "⚔️"],
  ["profilecard", "🪪"],
  ["invoice", "🧾"],
  ["countdown2", "⏳"],
  ["colorgrade", "🎨"],
  ["text3d", "🧊"],
  ["crypto2", "🪙"],
  ["ip2", "📡"],
  ["dnspro", "🌐"],
  ["ytinfo", "📺"],
  ["ttinfo", "🎵"],
  ["github2", "🐙"],
  ["hadith2", "📜"],
  ["quran2", "📖"],
  ["aiwrite", "✍️"],
  ["codefix", "🛠️"],
];

export function buildTeam79MenuTemplate(
  prefix: string,
  botName: string,
  ownerName: string,
  lang: BotLanguage,
  customTriggers: string[] = [],
  metrics?: MenuLiveMetrics
): string {
  const langLabel =
    lang === "ur" ? "ᴜʀᴅᴜ (اردو)" : lang === "roman_ur" ? "ʀᴏᴍᴀɴ ᴜʀᴅᴜ" : "ᴇɴɢʟɪsʜ";
  const m = metrics || {
    uptime: formatUptime(process.uptime()),
    totalUsers: 1,
    totalGroups: 0,
    botStatus: "ONLINE",
  };
  const scUptime = toSmallCaps(m.uptime);
  const scUsers = toSmallCaps(String(m.totalUsers));
  const scGroups = toSmallCaps(String(m.totalGroups));
  const scBot = toSmallCaps((botName || "ALADDIN MD 79").replace(/𝟽𝟿/g, "79"));
  const cleanOwner = (ownerName || "MUSTAFA KING").trim();
  const isDefaultOwner = cleanOwner.toUpperCase() === "MUSTAFA KING";
  const scOwner = toSmallCaps(cleanOwner);
  const ownerLines = [`┃ 💎 ᴏᴡɴᴇʀ  : ${isDefaultOwner ? "ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ" : scOwner}`];

  const customBlock =
    customTriggers.length > 0
      ? [
          ``,
          `┏━━「 ✨ ᴄᴜsᴛᴏᴍ ᴄᴍᴅs 」━━┓`,
          ...customTriggers.map((t) => `┃ ⬡ ⚡ ${prefix}${toSmallCaps(t)}`),
          `┗━━━━━━━━━━━━━━━━━━┛`,
        ]
      : [];

  return [
    `━「 👑 ${scBot} ━╮`,
    ...ownerLines,
    `┃ 🪐 ᴛᴇᴀᴍ   : 𝟳𝗧𝟵 🚩`,
    `┃ ⚡ ᴘʀᴇғɪx : ${prefix}`,
    `┃ 🌐 ʟᴀɴɢ   : ${langLabel}`,
    `┃ ⏳ ᴜᴘᴛɪᴍᴇ : ${scUptime}`,
    `┃ 👥 ᴜsᴇʀs  : ${scUsers} · ɢʀᴏᴜᴘs: ${scGroups}`,
    `┃ 💚 sᴛᴀᴛᴜs : ${toSmallCaps(m.botStatus)}`,
    `╰━━━━━━━━━━━━━━━━━━╯`,
    ``,
    `┏━━「 🎧 ᴍᴜsɪᴄ & ᴠɪᴅᴇᴏ 」━━┓`,
    `┃ ⬡ 🎵 ${prefix}sᴏɴɢ`,
    `┃ ⬡ 🎬 ${prefix}sᴏɴɢ𝟸`,
    `┃ ⬡ ▶️ ${prefix}ᴘʟᴀʏ`,
    `┃ ⬡ 🔥 ${prefix}ᴘʟᴀʏ𝟸`,
    `┃ ⬡ 🎶 ${prefix}ᴍᴜsɪᴄ`,
    `┃ ⬡ 🎬 ${prefix}ᴠɪᴅᴇᴏ`,
    `┃ ⬡ 🎶 ${prefix}ᴀᴜᴅɪᴏ`,
    `┃ ⬡ 🎧 ${prefix}ʏᴛᴍᴘ𝟹`,
    `┃ ⬡ 📽️ ${prefix}ʏᴛᴍᴘ𝟺`,
    `┃ ⬡ 🎼 ${prefix}ʟʏʀɪᴄs`,
    `┃ ⬡ 📻 ${prefix}ʀᴀᴅɪᴏ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎙️ ᴀᴜᴅɪᴏ & ᴠᴏɪᴄᴇ ᴇғғᴇᴄᴛs (𝟷𝟾) 」━━┓`,
    `┃ ⬡ 🔊 ${prefix}ʙᴀss`,
    `┃ ⬡ 🕳️ ${prefix}ᴅᴇᴇᴘ`,
    `┃ ⬡ 🧈 ${prefix}sᴍᴏᴏᴛʜ`,
    `┃ ⬡ 🐘 ${prefix}ғᴀᴛ`,
    `┃ ⬡ 🐿️ ${prefix}ᴛᴜᴘᴀɪ`,
    `┃ ⬡ 💥 ${prefix}ʙʟᴏᴡɴ`,
    `┃ ⬡ 📻 ${prefix}ʀᴀᴅɪᴏ`,
    `┃ ⬡ 🤖 ${prefix}ʀᴏʙᴏᴛ`,
    `┃ ⬡ 🎙️ ${prefix}ᴄʜɪᴘᴍᴜɴᴋ`,
    `┃ ⬡ ⚡ ${prefix}ɴɪɢʜᴛᴄᴏʀᴇ`,
    `┃ ⬡ 🔥 ${prefix}ᴇᴀʀʀᴀᴘᴇ`,
    `┃ ⬡ ⏪ ${prefix}ʀᴇᴠᴇʀsᴇ`,
    `┃ ⬡ 🐢 ${prefix}sʟᴏᴡ`,
    `┃ ⬡ 🚀 ${prefix}ғᴀsᴛ`,
    `┃ ⬡ 👶 ${prefix}ʙᴀʙʏ`,
    `┃ ⬡ 👹 ${prefix}ᴅᴇᴍᴏɴ`,
    `┃ ⬡ 🎵 ${prefix}ᴛᴏᴍᴘ𝟹`,
    `┃ ⬡ 🎤 ${prefix}ᴛᴏᴘᴛᴛ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    ...TOP_50_LINES(prefix),
    ``,
    `┏━━「 🔥 ᴜʟᴛʀᴀ ᴘʀᴏ (𝟸𝟶) 」━━┓`,
    ...ULTRA_PRO_20_MENU_KEYS.map(([cmd, em]) => `┃ ⬡ ${em} ${prefix}${toSmallCaps(cmd)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🤖 ᴀɪ ᴛᴏᴏʟs 」━━┓`,
    `┃ ⬡ 🤖 ${prefix}ᴀʟᴀᴅᴅɪɴᴍᴅᴀɪ`,
    `┃ ⬡ 🧠 ${prefix}ɢᴇᴍɪɴɪ`,
    `┃ ⬡ ⚡ ${prefix}ᴀɪ`,
    `┃ ⬡ ⚡ ${prefix}ᴀsᴋ`,
    `┃ ⬡ 🖼️ ${prefix}ɪɢᴍ`,
    `┃ ⬡ 🖼️ ${prefix}ғʀᴇᴇɪᴍɢ`,
    `┃ ⬡ 🎨 ${prefix}ɪᴍᴀɢɪɴᴇ`,
    `┃ ⬡ 🏷️ ${prefix}ʟᴏɢᴏ`,
    `┃ ⬡ ✨ ${prefix}ʀᴇᴍɪɴɪ`,
    `┃ ⬡ ✨ ${prefix}ᴇɴʜᴀɴᴄᴇ`,
    `┃ ⬡ ✂️ ${prefix}ʀᴇᴍᴏᴠᴇʙɢ`,
    `┃ ⬡ 💬 ${prefix}ᴄᴀᴘᴛɪᴏɴ`,
    `┃ ⬡ 🌐 ${prefix}ᴛʀᴀɴsʟᴀᴛᴇ`,
    `┃ ⬡ 🔤 ${prefix}ᴛʀᴀɴs`,
    `┃ ⬡ 💬 ${prefix}ᴛʀᴀɴsʀɴ`,
    `┃ ⬡ 🔄 ${prefix}ᴀᴜᴛᴏᴛʀᴀɴsʟᴀᴛᴇ`,
    `┃ ⬡ 📝 ${prefix}sᴜᴍᴍᴀʀɪᴢᴇ`,
    `┃ ⬡ 💻 ${prefix}ᴄᴏᴅᴇ`,
    `┃ ⬡ 📖 ${prefix}sᴛᴏʀʏ`,
    `┃ ⬡ 📐 ${prefix}ᴍᴀᴛʜ`,
    `┃ ⬡ 🎙️ ${prefix}sᴛᴛ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🛠️ ʜᴇᴀᴠʏ & ᴅᴇᴠ ᴛᴏᴏʟs 」━━┓`,
    `┃ ⬡ 🌐 ${prefix}ᴅɴs`,
    `┃ ⬡ 📡 ${prefix}ɪᴘɪɴғᴏ`,
    `┃ ⬡ 🔍 ${prefix}ʜᴇᴀᴅᴇʀs`,
    `┃ ⬡ 🔒 ${prefix}ssʟ`,
    `┃ ⬡ 🔐 ${prefix}ʙᴀsᴇ𝟼𝟺`,
    `┃ ⬡ 🔑 ${prefix}ʜᴀsʜ`,
    `┃ ⬡ 🛡️ ${prefix}ᴘᴀssɢᴇɴ`,
    `┃ ⬡ 🆔 ${prefix}ᴜᴜɪᴅ`,
    `┃ ⬡ 📋 ${prefix}ᴊsᴏɴ`,
    `┃ ⬡ 🔎 ${prefix}ʀᴇɢᴇx`,
    `┃ ⬡ 📧 ${prefix}ᴇᴍᴀɪʟɢᴇɴ`,
    `┃ ⬡ 📝 ${prefix}ᴇssᴀʏ`,
    `┃ ⬡ 🐛 ${prefix}ᴅᴇʙᴜɢ`,
    `┃ ⬡ 📈 ${prefix}sᴇᴏ`,
    `┃ ⬡ 💻 ${prefix}ʙɪɴᴀʀʏ`,
    `┃ ⬡ ⚖️ ${prefix}ʙᴍɪ`,
    `┃ ⬡ 🎂 ${prefix}ᴀɢᴇ`,
    `┃ ⬡ 📦 ${prefix}ɴᴘᴍ`,
    `┃ ⬡ 🎌 ${prefix}ᴀɴɪᴍᴇ`,
    `┃ ⬡ 🌍 ${prefix}ᴄᴏᴜɴᴛʀʏ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 ⚡ ʜᴇᴀᴠʏ ᴘʀᴏ & ɴᴀᴍᴇ ᴀʀᴛ (𝟻𝟸) 」━━┓`,
    `┃ ⬡ ✍️ ${prefix}ʟᴏɢᴏɴ`,
    `┃ ⬡ ✍️ ${prefix}ɴᴀᴍᴇᴀʀᴛ`,
    `┃ ⬡ 🤖 ${prefix}ʀᴏʙᴏᴛs`,
    `┃ ⬡ 🗺️ ${prefix}sɪᴛᴇᴍᴀᴘ`,
    `┃ ⬡ 🛰️ ${prefix}ᴘᴏʀᴛsᴄᴀɴ`,
    `┃ ⬡ 📶 ${prefix}ᴘɪɴɢʜᴏsᴛ`,
    `┃ ⬡ 🪪 ${prefix}ᴊᴡᴛ`,
    `┃ ⬡ 🔐 ${prefix}ʜᴍᴀᴄ`,
    `┃ ⬡ 🌐 ${prefix}ᴄɪᴅʀ`,
    `┃ ⬡ 🔌 ${prefix}ᴍᴀᴄ`,
    `┃ ⬡ 🧭 ${prefix}ᴜsᴇʀᴀɢᴇɴᴛ`,
    `┃ ⬡ 📡 ${prefix}ʜᴛᴛᴘᴄᴏᴅᴇ`,
    `┃ ⬡ 🛡️ ${prefix}ᴄʜᴍᴏᴅ`,
    `┃ ⬡ ⏰ ${prefix}ᴄʀᴏɴ`,
    `┃ ⬡ 📑 ${prefix}ᴄsᴠ𝟸ᴊsᴏɴ`,
    `┃ ⬡ 📊 ${prefix}ᴊsᴏɴ𝟸ᴄsᴠ`,
    `┃ ⬡ 🗄️ ${prefix}sǫʟғᴍᴛ`,
    `┃ ⬡ 📄 ${prefix}xᴍʟғᴍᴛ`,
    `┃ ⬡ 🧾 ${prefix}ʏᴀᴍʟғᴍᴛ`,
    `┃ ⬡ 🔀 ${prefix}ᴅɪғғ`,
    `┃ ⬡ 🔄 ${prefix}ʀᴏᴛ𝟷𝟹`,
    `┃ ⬡ 🔢 ${prefix}ᴀsᴄɪɪ`,
    `┃ ⬡ 🌍 ${prefix}ᴘᴜɴʏᴄᴏᴅᴇ`,
    `┃ ⬡ 📦 ${prefix}sᴇᴍᴠᴇʀ`,
    `┃ ⬡ 🚫 ${prefix}ɢɪᴛɪɢɴᴏʀᴇ`,
    `┃ ⬡ 🐳 ${prefix}ᴅᴏᴄᴋᴇʀ`,
    `┃ ⬡ 🏷️ ${prefix}ʙᴀᴅɢᴇ`,
    `┃ ⬡ 🎓 ${prefix}ᴄᴇʀᴛ`,
    `┃ ⬡ 🪪 ${prefix}ɪᴅᴄᴀʀᴅ`,
    `┃ ⬡ 📶 ${prefix}ǫʀᴡɪғɪ`,
    `┃ ⬡ 👤 ${prefix}ǫʀᴠᴄᴀʀᴅ`,
    `┃ ⬡ 🏷️ ${prefix}ʙᴀʀᴄᴏᴅᴇ`,
    `┃ ⬡ 🎨 ${prefix}ɪɴᴠᴇʀᴛ`,
    `┃ ⬡ 🎞️ ${prefix}sᴇᴘɪᴀ`,
    `┃ ⬡ 👾 ${prefix}ᴘɪxᴇʟᴀᴛᴇ`,
    `┃ ⬡ 🔃 ${prefix}ғʟɪᴘɪᴍɢ`,
    `┃ ⬡ 💰 ${prefix}ᴄᴏᴍᴘᴏᴜɴᴅ`,
    `┃ ⬡ 🏦 ${prefix}ᴇᴍɪ`,
    `┃ ⬡ 📈 ${prefix}ᴘʀᴏғɪᴛ`,
    `┃ ⬡ 🎓 ${prefix}ɢᴘᴀ`,
    `┃ ⬡ 📐 ${prefix}ǫᴜᴀᴅʀᴀᴛɪᴄ`,
    `┃ ⬡ 🧮 ${prefix}ᴍᴀᴛʀɪx`,
    `┃ ⬡ 📊 ${prefix}sᴛᴀᴛs`,
    `┃ ⬡ 🏛️ ${prefix}ʀᴏᴍᴀɴ`,
    `┃ ⬡ ⏳ ${prefix}ᴇᴘᴏᴄʜ`,
    `┃ ⬡ 🕒 ${prefix}ᴛɪᴍᴇᴢᴏɴᴇ`,
    `┃ ⬡ 🖼️ ${prefix}ᴀsᴘᴇᴄᴛ`,
    `┃ ⬡ 📏 ${prefix}ᴘx𝟸ʀᴇᴍ`,
    `┃ ⬡ 🎨 ${prefix}ᴄᴏʟᴏʀᴘᴀʟᴇᴛᴛᴇ`,
    `┃ ⬡ 📝 ${prefix}ᴡᴏʀᴅғʀᴇǫ`,
    `┃ ⬡ 📃 ${prefix}ʟᴏʀᴇᴍ`,
    `┃ ⬡ 🍅 ${prefix}ᴘᴏᴍᴏᴅᴏʀᴏ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🧰 ᴇxᴛʀᴀ ᴜᴛɪʟɪᴛɪᴇs (𝟹𝟶) 」━━┓`,
    `┃ ⬡ 🔁 ${prefix}ʀᴇᴠᴇʀsᴇ`,
    `┃ ⬡ 🔠 ${prefix}ᴜᴘᴘᴇʀ`,
    `┃ ⬡ 🔡 ${prefix}ʟᴏᴡᴇʀ`,
    `┃ ⬡ 📊 ${prefix}ᴡᴏʀᴅᴄᴏᴜɴᴛ`,
    `┃ ⬡ 🪞 ${prefix}ᴘᴀʟɪɴᴅʀᴏᴍᴇ`,
    `┃ ⬡ 📡 ${prefix}ᴍᴏʀsᴇ`,
    `┃ ⬡ 🔣 ${prefix}ʜᴇx`,
    `┃ ⬡ 🔗 ${prefix}ᴜʀʟᴇɴᴄ`,
    `┃ ⬡ 🔖 ${prefix}sʟᴜɢ`,
    `┃ ⬡ ✨ ${prefix}ғᴀɴᴄʏ`,
    `┃ ⬡ 📐 ${prefix}ᴘᴇʀᴄᴇɴᴛ`,
    `┃ ⬡ 🏷️ ${prefix}ᴅɪsᴄᴏᴜɴᴛ`,
    `┃ ⬡ 🧾 ${prefix}ᴛɪᴘ`,
    `┃ ⬡ 🏦 ${prefix}ʟᴏᴀɴ`,
    `┃ ⬡ 🌡️ ${prefix}ᴛᴇᴍᴘ`,
    `┃ ⬡ 📏 ${prefix}ᴜɴɪᴛ`,
    `┃ ⬡ 🔢 ${prefix}ᴘʀɪᴍᴇ`,
    `┃ ⬡ 🎨 ${prefix}ʜᴇxᴄᴏʟᴏʀ`,
    `┃ ⬡ 🎲 ${prefix}ʀɴᴅɴᴜᴍ`,
    `┃ ⬡ 🎯 ${prefix}ᴘɪᴄᴋ`,
    `┃ ⬡ 🧠 ${prefix}ɪǫ`,
    `┃ ⬡ 🍀 ${prefix}ʟᴜᴄᴋ`,
    `┃ ⬡ ♈ ${prefix}ʜᴏʀᴏsᴄᴏᴘᴇ`,
    `┃ ⬡ 📚 ${prefix}sʏɴᴏɴʏᴍ`,
    `┃ ⬡ 🎤 ${prefix}ʀʜʏᴍᴇ`,
    `┃ ⬡ 🐱 ${prefix}ᴄᴀᴛғᴀᴄᴛ`,
    `┃ ⬡ 🐶 ${prefix}ᴅᴏɢғᴀᴄᴛ`,
    `┃ ⬡ 🎉 ${prefix}ʜᴏʟɪᴅᴀʏs`,
    `┃ ⬡ ⏳ ${prefix}ᴄᴏᴜɴᴛᴅᴏᴡɴ`,
    `┃ ⬡ ⏱️ ${prefix}sᴛᴏᴘᴡᴀᴛᴄʜ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 📁 ғɪʟᴇ & ᴍᴇᴅɪᴀ ᴛᴏᴏʟs 」━━┓`,
    `┃ ⬡ 📥 ${prefix}sᴠ`,
    `┃ ⬡ 📥 ${prefix}sᴛᴀᴛᴜssᴀᴠᴇ`,
    `┃ ⬡ 🖼️ ${prefix}sᴇᴛᴅᴘ`,
    `┃ ⬡ 🖼️ ${prefix}sᴇᴛᴘᴘ`,
    `┃ ⬡ 🧩 ${prefix}sᴛɪᴄᴋᴇʀ`,
    `┃ ⬡ 🧩 ${prefix}s`,
    `┃ ⬡ 🎞️ ${prefix}sᴛɪᴄᴋᴇʀᴠ`,
    `┃ ⬡ 🎞️ ${prefix}ᴠsᴛɪᴄᴋᴇʀ`,
    `┃ ⬡ 🎵 ${prefix}ᴛᴏᴍᴘ𝟹`,
    `┃ ⬡ 🎵 ${prefix}ᴛᴏᴀᴜᴅɪᴏ`,
    `┃ ⬡ 🔊 ${prefix}ᴀᴜᴅɪᴏᴄᴏɴᴠ`,
    `┃ ⬡ 🖼️ ${prefix}ᴛᴏɪᴍɢ`,
    `┃ ⬡ ✨ ${prefix}ʜᴅ`,
    `┃ ⬡ 🟥 ${prefix}ᴡᴀsᴛᴇᴅ`,
    `┃ ⬡ 🤠 ${prefix}ᴡᴀɴᴛᴇᴅ`,
    `┃ ⬡ 🪞 ${prefix}ᴍɪʀʀᴏʀ`,
    `┃ ⬡ 🌫️ ${prefix}ʙʟᴜʀ`,
    `┃ ⬡ 🖤 ${prefix}ʙᴡ`,
    `┃ ⬡ 🖤 ${prefix}ɢʀᴀʏsᴄᴀʟᴇ`,
    `┃ ⬡ ⭕ ${prefix}ᴄɪʀᴄʟᴇ`,
    `┃ ⬡ 😂 ${prefix}ᴍᴇᴍᴇ`,
    `┃ ⬡ 🖼️ ${prefix}ᴏ̨ᴜᴏᴛᴇɪᴍɢ`,
    `┃ ⬡ 💻 ${prefix}ᴄᴀʀʙᴏɴ`,
    `┃ ⬡ 💬 ${prefix}ғᴀᴋᴇᴄʜᴀᴛ`,
    `┃ ⬡ 🎨 ${prefix}ᴄᴏʟᴏʀ`,
    `┃ ⬡ 🔗 ${prefix}ᴛᴏᴜʀʟ`,
    `┃ ⬡ 📄 ${prefix}ᴛᴏᴘᴅғ`,
    `┃ ⬡ 📑 ${prefix}ɪᴍɢ𝟸ᴘᴅғ`,
    `┃ ⬡ 🗣️ ${prefix}ᴛᴛs`,
    `┃ ⬡ 📱 ${prefix}ᴏ̨ʀ`,
    `┃ ⬡ 📐 ${prefix}ʀᴇsɪᴢᴇ`,
    `┃ ⬡ 🗜️ ${prefix}ᴄᴏᴍᴘʀᴇss`,
    `┃ ⬡ ℹ️ ${prefix}ɪᴍɢɪɴғᴏ`,
    `┃ ⬡ ✂️ ${prefix}ᴘᴅғsᴘʟɪᴛ`,
    `┃ ⬡ 🔗 ${prefix}ᴘᴅғᴍᴇʀɢᴇ`,
    `┃ ⬡ 🖼️ ${prefix}ᴘᴅғ𝟸ɪᴍɢ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🌍 ɪɴᴛᴇʀɴᴇᴛ ᴛᴏᴏʟs 」━━┓`,
    `┃ ⬡ 🔎 ${prefix}ɢᴏᴏɢʟᴇ`,
    `┃ ⬡ ▶️ ${prefix}ʏᴛsᴇᴀʀᴄʜ`,
    `┃ ⬡ 🌦️ ${prefix}ᴡᴇᴀᴛʜᴇʀ`,
    `┃ ⬡ 📰 ${prefix}ɴᴇᴡs`,
    `┃ ⬡ 📖 ${prefix}ᴡɪᴋɪᴘᴇᴅɪᴀ`,
    `┃ ⬡ 📖 ${prefix}ᴡɪᴋɪ`,
    `┃ ⬡ 🕒 ${prefix}ᴛɪᴍᴇ`,
    `┃ ⬡ 🌐 ${prefix}ᴡᴏʀʟᴅᴄʟᴏᴄᴋ`,
    `┃ ⬡ 🧮 ${prefix}ᴄᴀʟᴄᴜʟᴀᴛᴏʀ`,
    `┃ ⬡ 🧮 ${prefix}ᴄᴀʟᴄ`,
    `┃ ⬡ 🧮 ${prefix}ᴄᴀʟᴄᴜʟᴀᴛᴇ`,
    `┃ ⬡ 💱 ${prefix}ᴄᴜʀʀᴇɴᴄʏ`,
    `┃ ⬡ ₿ ${prefix}ᴄʀʏᴘᴛᴏ`,
    `┃ ⬡ 🪙 ${prefix}ᴄᴏɪɴ`,
    `┃ ⬡ 🐙 ${prefix}ɢɪᴛʜᴜʙ`,
    `┃ ⬡ 🐙 ${prefix}ɢʜ`,
    `┃ ⬡ 🎬 ${prefix}ᴍᴏᴠɪᴇ`,
    `┃ ⬡ 📚 ${prefix}ᴅᴇғɪɴᴇ`,
    `┃ ⬡ 🔗 ${prefix}sʜᴏʀᴛᴜʀʟ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 📱 sᴏᴄɪᴀʟ ᴛᴏᴏʟs 」━━┓`,
    `┃ ⬡ 📥 ${prefix}ᴅᴏᴡɴ`,
    `┃ ⬡ 📥 ${prefix}ᴅᴏᴡɴʟᴏᴀᴅ`,
    `┃ ⬡ ▶️ ${prefix}ʏᴛ`,
    `┃ ⬡ ▶️ ${prefix}ʏᴏᴜᴛᴜʙᴇ`,
    `┃ ⬡ 🎵 ${prefix}ᴛɪᴋᴛᴏᴋ`,
    `┃ ⬡ 📘 ${prefix}ғᴀᴄᴇʙᴏᴏᴋ`,
    `┃ ⬡ 📸 ${prefix}ɪɴsᴛᴀɢʀᴀᴍ`,
    `┃ ⬡ 📌 ${prefix}ᴘɪɴᴛᴇʀᴇsᴛ`,
    `┃ ⬡ 📌 ${prefix}ᴘɪɴ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🕌 ɪsʟᴀᴍɪᴄ ᴛᴏᴏʟs 」━━┓`,
    `┃ ⬡ 📖 ${prefix}ᴏ̨ᴜʀᴀɴ`,
    `┃ ⬡ 📜 ${prefix}ʜᴀᴅɪᴛʜ`,
    `┃ ⬡ 🤲 ${prefix}ᴘʀᴀʏᴇʀ`,
    `┃ ⬡ 🤲 ${prefix}ɴᴀᴍᴀᴢ`,
    `┃ ⬡ 🤲 ${prefix}sᴀʟᴀʜ`,
    `┃ ⬡ 🕌 ${prefix}ᴅᴜᴀ`,
    `┃ ⬡ 🧭 ${prefix}ᴏ̨ɪʙʟᴀ`,
    `┃ ⬡ 🌙 ${prefix}ɪsʟᴀᴍɪᴄᴅᴀᴛᴇ`,
    `┃ ⬡ 🌙 ${prefix}ʜɪᴊʀɪ`,
    `┃ ⬡ 📅 ${prefix}ᴄᴀʟᴇɴᴅᴀʀ`,
    `┃ ⬡ 📅 ${prefix}ɪsʟᴀᴍɪᴄᴄᴀʟᴇɴᴅᴀʀ`,
    `┃ ⬡ 📿 ${prefix}ᴛᴀsʙᴇᴇʜ`,
    `┃ ⬡ 📿 ${prefix}ᴅʜɪᴋʀ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🔥 ғᴜɴ & ᴀᴛᴛɪᴛᴜᴅᴇ (𝟸𝟺) 」━━┓`,
    ...ATTITUDE_FUN_LIST.map(([cmd, em]) => `┃ ⬡ ${em} ${prefix}${toSmallCaps(cmd)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎮 ɢᴀᴍᴇs & ғᴜɴ 」━━┓`,
    `┃ ⬡ 🕹️ ${prefix}ɢᴀᴍᴇʜᴜʙ`,
    `┃ ⬡ 🕹️ ${prefix}ɢᴀᴍᴇs`,
    `┃ ⬡ 🌐 ${prefix}ɢᴀᴍᴇᴡᴇʙ`,
    `┃ ⬡ 🎮 ${prefix}ɢᴀᴍᴇᴀᴘᴋ`,
    `┃ ⬡ 💘 ${prefix}ᴄᴏᴜᴘʟᴇ`,
    `┃ ⬡ 💘 ${prefix}sʜɪᴘ`,
    `┃ ⬡ 😎 ${prefix}ʀɪᴢᴢ`,
    `┃ ⬡ 🥀 ${prefix}sʜᴀʏᴀʀɪ`,
    `┃ ⬡ 🥀 ${prefix}ᴢɪɴᴅᴀɢɪ`,
    `┃ ⬡ 🔥 ${prefix}ᴍᴏᴛɪᴠᴀᴛɪᴏɴ`,
    `┃ ⬡ 🪪 ${prefix}ʙɪᴏ`,
    `┃ ⬡ ✨ ${prefix}ɴɪᴄᴋ`,
    `┃ ⬡ 📲 ${prefix}ᴡᴀ`,
    `┃ ⬡ 📊 ${prefix}ʀᴀᴛᴇ`,
    `┃ ⬡ 🎲 ${prefix}ᴛᴏᴅ`,
    `┃ ⬡ 🎲 ${prefix}ᴛʀᴜᴛʜᴏʀᴅᴀʀᴇ`,
    `┃ ⬡ 🎯 ${prefix}ᴄʜᴏᴏsᴇ`,
    `┃ ⬡ ⚡ ${prefix}sᴘᴇᴇᴅᴛᴇsᴛ`,
    `┃ ⬡ 🪙 ${prefix}ᴄʀʏᴘᴛᴏᴀʟᴇʀᴛ`,
    `┃ ⬡ ❎ ${prefix}ᴛɪᴄᴛᴀᴄᴛᴏᴇ`,
    `┃ ⬡ ❎ ${prefix}ᴛᴛᴛ`,
    `┃ ⬡ 🎯 ${prefix}ɢᴜᴇss`,
    `┃ ⬡ 🔢 ${prefix}ɴᴜᴍʙᴇʀɢᴀᴍᴇ`,
    `┃ ⬡ 🧩 ${prefix}ʀɪᴅᴅʟᴇ`,
    `┃ ⬡ ❓ ${prefix}ᴏ̨ᴜɪᴢ`,
    `┃ ⬡ 🧠 ${prefix}ᴛʀɪᴠɪᴀ`,
    `┃ ⬡ 🟩 ${prefix}ᴡᴏʀᴅʟᴇ`,
    `┃ ⬡ 🪢 ${prefix}ʜᴀɴɢᴍᴀɴ`,
    `┃ ⬡ 🔤 ${prefix}sᴄʀᴀᴍʙʟᴇ`,
    `┃ ⬡ 🎰 ${prefix}sʟᴏᴛs`,
    `┃ ⬡ 🎰 ${prefix}sʟᴏᴛ`,
    `┃ ⬡ 🪨 ${prefix}ʀᴘs`,
    `┃ ⬡ ⚡ ${prefix}ᴍᴀᴛʜᴏ̨ᴜɪᴢ`,
    `┃ ⬡ 😄 ${prefix}ᴊᴏᴋᴇ`,
    `┃ ⬡ 🔥 ${prefix}ᴛʀᴜᴛʜ`,
    `┃ ⬡ ⚡ ${prefix}ᴅᴀʀᴇ`,
    `┃ ⬡ 🎲 ${prefix}ᴅɪᴄᴇ`,
    `┃ ⬡ 🪙 ${prefix}ғʟɪᴘ`,
    `┃ ⬡ 👾 ${prefix}ʜᴀᴄᴋ`,
    `┃ ⬡ ⚔️ ${prefix}ᴀᴛᴛᴀᴄᴋ`,
    `┃ ⬡ 💡 ${prefix}ғᴀᴄᴛ`,
    `┃ ⬡ 💬 ${prefix}ᴏ̨ᴜᴏᴛᴇ`,
    `┃ ⬡ 🧭 ${prefix}ᴀᴅᴠɪᴄᴇ`,
    `┃ ⬡ 🔥 ${prefix}ʀᴏᴀsᴛ`,
    `┃ ⬡ 🌟 ${prefix}ᴄᴏᴍᴘʟɪᴍᴇɴᴛ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 💎 ᴠɪᴘ & ᴇᴄᴏɴᴏᴍʏ 」━━┓`,
    `┃ ⬡ 👑 ${prefix}ᴠɪᴘᴍᴇɴᴜ`,
    `┃ ⬡ 🪪 ${prefix}ᴠɪᴘᴄᴀʀᴅ`,
    `┃ ⬡ 🧠 ${prefix}ᴠɪᴘᴀɪ`,
    `┃ ⬡ 🎨 ${prefix}ᴠɪᴘɪᴍɢ`,
    `┃ ⬡ 🎙️ ${prefix}ᴀɪᴠᴏɪᴄᴇ`,
    `┃ ⬡ 🔳 ${prefix}ᴏ̨ʀᴘʀᴏ`,
    `┃ ⬡ 👻 ${prefix}ɢʜᴏsᴛᴛᴇxᴛ`,
    `┃ ⬡ 🔓 ${prefix}ɢʜᴏsᴛᴅᴇᴄᴏᴅᴇ`,
    `┃ ⬡ 🔐 ${prefix}ʙᴜʟᴋᴘᴀss`,
    `┃ ⬡ 📈 ${prefix}sᴇᴏᴀᴜᴅɪᴛ`,
    `┃ ⬡ 🌐 ${prefix}ᴡʜᴏɪs`,
    `┃ ⬡ 📖 ${prefix}ᴠɪᴘsᴛᴏʀʏ`,
    `┃ ⬡ 💎 ${prefix}ᴠᴠɪᴘsᴛᴀᴛᴜs`,
    `┃ ⬡ 👑 ${prefix}ᴠɪᴘ`,
    `┃ ⬡ 📄 ${prefix}ᴍʏᴘʟᴀɴ`,
    `┃ ⬡ 📊 ${prefix}ʟɪᴍɪᴛs`,
    `┃ ⬡ ➕ ${prefix}ᴀᴅᴅᴠɪᴘ`,
    `┃ ⬡ ➖ ${prefix}ʀᴇᴍᴏᴠᴇᴠɪᴘ`,
    `┃ ⬡ 🎁 ${prefix}ᴅᴀɪʟʏ`,
    `┃ ⬡ 🪙 ${prefix}ʙᴀʟᴀɴᴄᴇ`,
    `┃ ⬡ 💰 ${prefix}ᴄᴏɪɴs`,
    `┃ ⬡ 👤 ${prefix}ᴘʀᴏғɪʟᴇ`,
    `┃ ⬡ ⭐ ${prefix}ʟᴇᴠᴇʟ`,
    `┃ ⬡ 🏆 ${prefix}ʀᴀɴᴋ`,
    `┃ ⬡ 📊 ${prefix}ʟᴇᴀᴅᴇʀʙᴏᴀʀᴅ`,
    `┃ ⬡ 📊 ${prefix}ʟʙ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 👥 ɢʀᴏᴜᴘ ᴍᴀɴᴀɢᴇᴍᴇɴᴛ 」━━┓`,
    `┃ ⬡ 👋 ${prefix}ᴡᴇʟᴄᴏᴍᴇ`,
    `┃ ⬡ 👋 ${prefix}ɢᴏᴏᴅʙʏᴇ`,
    `┃ ⬡ 🔗 ${prefix}ᴀɴᴛɪʟɪɴᴋ`,
    `┃ ⬡ 🚫 ${prefix}ᴀɴᴛɪsᴘᴀᴍ`,
    `┃ ⬡ 🤬 ${prefix}ᴀɴᴛɪʙᴀᴅᴡᴏʀᴅ`,
    `┃ ⬡ 🏷️ ${prefix}ᴀɴᴛɪᴛᴀɢ`,
    `┃ ⬡ 🤖 ${prefix}ᴀɴᴛɪʙᴏᴛ`,
    `┃ ⬡ 📊 ${prefix}ɢʀᴏᴜᴘɪɴғᴏ`,
    `┃ ⬡ ⬆️ ${prefix}ᴘʀᴏᴍᴏᴛᴇ`,
    `┃ ⬡ ⬇️ ${prefix}ᴅᴇᴍᴏᴛᴇ`,
    `┃ ⬡ 👢 ${prefix}ᴋɪᴄᴋ`,
    `┃ ⬡ 🔇 ${prefix}ᴍᴜᴛᴇ`,
    `┃ ⬡ 🔊 ${prefix}ᴜɴᴍᴜᴛᴇ`,
    `┃ ⬡ ⚠️ ${prefix}ᴡᴀʀɴ`,
    `┃ ⬡ 📋 ${prefix}ᴡᴀʀɴɪɴɢs`,
    `┃ ⬡ 🧹 ${prefix}ᴄʟᴇᴀʀ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🛡️ ᴀɴᴛɪ-ᴅᴇʟᴇᴛᴇ & ᴘʀɪᴠᴀᴄʏ 」━━┓`,
    `┃ ⬡ 🛡️ ${prefix}ᴀɴᴛɪᴅᴇʟᴇᴛᴇ`,
    `┃ ⬡ 👁️ ${prefix}ᴀɴᴛɪᴏɴᴄᴇ`,
    `┃ ⬡ 👁️ ${prefix}ᴀɴᴛɪᴠɪᴇᴡᴏɴᴄᴇ`,
    `┃ ⬡ 👁️ ${prefix}ᴠɪᴇᴡᴏɴᴄᴇ`,
    `┃ ⬡ 👁️ ${prefix}ᴠᴠ`,
    `┃ ⬡ ✏️ ${prefix}ᴀɴᴛɪᴇᴅɪᴛ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 👤 ᴜsᴇʀ & ᴀᴜᴛᴏᴍᴀᴛɪᴏɴ 」━━┓`,
    `┃ ⬡ 💖 ${prefix}ʀᴇᴀᴄᴛsᴛ`,
    `┃ ⬡ 💖 ${prefix}ʀᴇᴀᴄᴛsᴛᴀᴛᴜs`,
    `┃ ⬡ 💖 ${prefix}ᴀᴜᴛᴏsᴛᴀᴛᴜsʀᴇᴀᴄᴛ`,
    `┃ ⬡ 💬 ${prefix}ᴛʀᴀɴsʟᴀᴛᴇʀɴ`,
    `┃ ⬡ 🛡️ ${prefix}ᴘʀᴏᴛᴇᴄᴛɪᴏɴᴡᴘ`,
    `┃ ⬡ 🛡️ ${prefix}ᴡᴘᴘʀᴏᴛᴇᴄᴛ`,
    `┃ ⬡ 🛡️ ${prefix}ᴀɴᴛɪʙᴀɴ`,
    `┃ ⬡ 🟢 ${prefix}ᴀʟᴡᴀʏsᴏɴ`,
    `┃ ⬡ 🟢 ${prefix}ᴀʟᴡᴀʏsᴏɴʟɪɴᴇ`,
    `┃ ⬡ 🟢 ${prefix}ғᴏʀᴄᴇᴏɴʟɪɴᴇ`,
    `┃ ⬡ 🤖 ${prefix}ᴀᴜᴛᴏʀᴇᴀᴄᴛ`,
    `┃ ⬡ 🤖 ${prefix}ʀᴇᴀᴄᴛʙᴏᴛ`,
    `┃ ⬡ ⏰ ${prefix}ʀᴇᴍɪɴᴅ`,
    `┃ ⬡ 📊 ${prefix}ᴘᴏʟʟ`,
    `┃ ⬡ 🗳️ ${prefix}ᴠᴏᴛᴇ`,
    `┃ ⬡ 🌙 ${prefix}ᴀғᴋ`,
    `┃ ⬡ 🪪 ${prefix}ᴍʏɪɴғᴏ`,
    `┃ ⬡ 🌐 ${prefix}ʟᴀɴɢᴜᴀɢᴇ`,
    `┃ ⬡ 🌐 ${prefix}ʟᴀɴɢ`,
    `┃ ⬡ 💬 ${prefix}ғᴇᴇᴅʙᴀᴄᴋ`,
    `┃ ⬡ 💡 ${prefix}sᴜɢɢᴇsᴛ`,
    `┃ ⬡ 🐛 ${prefix}ʀᴇᴘᴏʀᴛ`,
    `┃ ⬡ ❓ ${prefix}ғᴀᴏ̨`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 ⚙️ sʏsᴛᴇᴍ 」━━┓`,
    `┃ ⬡ 📋 ${prefix}ᴍᴇɴᴜ`,
    `┃ ⬡ ❓ ${prefix}ʜᴇʟᴘ`,
    `┃ ⬡ 🚀 ${prefix}sᴛᴀʀᴛ`,
    `┃ ⬡ 👑 ${prefix}ᴏᴡɴᴇʀ`,
    `┃ ⬡ 👨‍💻 ${prefix}ᴅᴇᴠ`,
    `┃ ⬡ 👑 ${prefix}ᴄʀᴇᴀᴛᴏʀ`,
    `┃ ⬡ 📡 ${prefix}ᴘɪɴɢ`,
    `┃ ⬡ ⚡ ${prefix}sᴘᴇᴇᴅ`,
    `┃ ⬡ 💚 ${prefix}ᴀʟɪᴠᴇ`,
    `┃ ⬡ ⏳ ${prefix}ʀᴜɴᴛɪᴍᴇ`,
    `┃ ⬡ ⏱️ ${prefix}ᴜᴘᴛɪᴍᴇ`,
    `┃ ⬡ 📊 ${prefix}sᴛᴀᴛᴜs`,
    `┃ ⬡ 🖥️ ${prefix}sᴇʀᴠᴇʀ`,
    `┃ ⬡ ⚙️ ${prefix}ᴄᴘᴜ`,
    `┃ ⬡ 🧠 ${prefix}ʀᴀᴍ`,
    `┃ ⬡ 💾 ${prefix}ᴅɪsᴋ`,
    `┃ ⬡ 📦 ${prefix}ᴠᴇʀsɪᴏɴ`,
    `┃ ⬡ 📜 ${prefix}ʟᴏɢs`,
    `┃ ⬡ ✅ ${prefix}ᴄʜᴇᴄᴋ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 👑 ᴏᴡɴᴇʀ ᴘᴀɴᴇʟ 」━━┓`,
    `┃ ⬡ 🛡️ ${prefix}ᴀᴅᴅᴀᴅᴍɪɴ`,
    `┃ ⬡ 🛡️ ${prefix}ʀᴇᴍᴏᴠᴇᴀᴅᴍɪɴ`,
    `┃ ⬡ ⚡ ${prefix}ᴀᴅᴅᴄᴍᴅ`,
    `┃ ⬡ ✏️ ${prefix}ᴇᴅɪᴛᴄᴍᴅ`,
    `┃ ⬡ 🗑️ ${prefix}ᴅᴇʟᴄᴍᴅ`,
    `┃ ⬡ 🔐 ${prefix}ʜᴄᴋ`,
    `┃ ⬡ ⛔ ${prefix}ʙᴀɴ`,
    `┃ ⬡ ✅ ${prefix}ᴜɴʙᴀɴ`,
    `┃ ⬡ 🚫 ${prefix}ʙʟᴏᴄᴋ`,
    `┃ ⬡ ✅ ${prefix}ᴜɴʙʟᴏᴄᴋ`,
    `┃ ⬡ 📢 ${prefix}ʙʀᴏᴀᴅᴄᴀsᴛ`,
    `┃ ⬡ 🛠️ ${prefix}ᴍᴀɪɴᴛᴇɴᴀɴᴄᴇ`,
    `┃ ⬡ ✏️ ${prefix}sᴇᴛᴘʀᴇғɪx`,
    `┃ ⬡ ✏️ ${prefix}sᴇᴛʙɪᴏ`,
    `┃ ⬡ 💾 ${prefix}ʙᴀᴄᴋᴜᴘ`,
    `┃ ⬡ ♻️ ${prefix}ʀᴇsᴛᴏʀᴇ`,
    `┃ ⬡ 🔄 ${prefix}ʀᴇsᴛᴀʀᴛ`,
    `┃ ⬡ 🔴 ${prefix}sʜᴜᴛᴅᴏᴡɴ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 ⚡ ᴍɪɴɪ ʀᴇᴀᴄᴛᴏʀ & ᴀᴘᴋ 」━━┓`,
    `┃ > ᴄʜᴀɴɴᴇʟ ᴍᴇɴᴜ ᴀᴅᴅᴇᴅ ✅`,
    `┃ ⬡ ⚡ ${prefix}ᴄʜʀᴇᴀᴄᴛ`,
    `┃ ⬡ ⚡ ${prefix}ᴄʜᴀɴɴᴇʟʀᴇᴀᴄᴛ`,
    `┃ ⬡ 📢 ${prefix}ᴄʜsᴇᴛ`,
    `┃ ⬡ 📢 ${prefix}sᴇᴛᴄʜᴀɴɴᴇʟ`,
    `┃ ⬡ 📸 ${prefix}ᴄʜɪɴsᴛᴀ`,
    `┃ ⬡ 🎵 ${prefix}ᴄʜsᴏɴɢ`,
    `┃ ⬡ ▶️ ${prefix}ᴄʜᴘʟᴀʏ`,
    `┃ ⬡ 🎬 ${prefix}ᴄʜᴠɪᴅᴇᴏ`,
    `┃ ⬡ 📘 ${prefix}ᴄʜғᴀᴄᴇʙᴏᴏᴋ`,
    `┃ ⬡ 🎵 ${prefix}ᴄʜᴛɪᴋᴛᴏᴋ`,
    `┃ ⬡ 📦 ${prefix}ᴀᴘᴋ`,
    `┃ ⬡ 📦 ${prefix}ᴀᴘᴋᴅʟ`,
    `┃ ⬡ 📦 ${prefix}ᴀᴘᴘ`,
    `┃ ⬡ 📦 ${prefix}ᴀᴘᴋ𝟸`,
    `┃ ⬡ 🎮 ${prefix}ɢᴀᴍᴇᴀᴘᴋ`,
    `┃ ⬡ 🔥 ${prefix}ᴍᴅ𝟽ᴛ𝟿`,
    `┃ ⬡ 🔥 ${prefix}𝟽ᴛ𝟿`,
    `┃ ⬡ 📘 ${prefix}ᴇxᴘʟᴀɪɴ`,
    `┃ ⬡ 📘 ${prefix}ᴄᴍᴅɪɴғᴏ`,
    `┃ ⬡ 📘 ${prefix}ᴜsᴀɢᴇ`,
    `┃ ⬡ ✨ ${prefix}ғᴇᴀᴛᴜʀᴇs`,
    `┃ ⬡ ✨ ${prefix}ᴍᴀɪɴғᴇᴀᴛᴜʀᴇs`,
    `┃ ⬡ 🚀 ${prefix}ᴜᴘᴅᴀᴛᴇs`,
    `┃ ⬡ 🚀 ${prefix}ɪxᴜᴘᴅᴀᴛᴇ`,
    `┃ ⬡ 🚀 ${prefix}ᴄʜᴀɴɢᴇʟᴏɢ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎨 ɪᴍᴀɢᴇ sᴇᴄᴛɪᴏɴ (𝟹𝟶) 」━━┓`,
    ...IMAGE_30_KEYS.map((k) => `┃ ⬡ 🎨 ${prefix}${toSmallCaps(k)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎙️ ᴀᴜᴅɪᴏsᴛɪᴄᴋᴇʀ & ᴜᴘsᴄᴀʟᴇ (𝟸𝟺) 」━━┓`,
    `┃ ⬡ 🎙️ ${prefix}ᴀᴜᴅɪᴏsᴛɪᴄᴋᴇʀ`,
    `┃ ⬡ 🎙️ ${prefix}ᴀsᴛɪᴄᴋᴇʀ`,
    `┃ ⬡ 🔊 ${prefix}sᴛɪᴄᴋᴇʀᴀᴜᴅɪᴏ𝟸`,
    `┃ ⬡ 🔊 ${prefix}ᴀᴜᴅɪᴏsᴛɪᴄᴋᴇʀ𝟸`,
    ...buildUpscaleLines(prefix),
    `┃ ⬡ 🔍 ${prefix}ᴜɴʙʟᴜʀ`,
    `┃ ⬡ 🙈 ${prefix}ʙʟᴜʀғᴀᴄᴇ`,
    `┃ ⬡ 🙈 ${prefix}ғᴀᴄᴇʙʟᴜʀ`,
    `┃ ⬡ ✂️ ${prefix}ʀᴇᴍᴏᴠᴇʙɢ`,
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🪄 ɪʟʟᴜsɪᴏɴɪsᴛ (𝟷𝟹𝟶) 」━━┓`,
    ...ILLUSION_ANIM_KEYS.map((k) => `┃ ⬡ 🪄 ${prefix}${toSmallCaps(k)}`),
    ...buildFontLines(prefix),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🔊 sᴏᴜɴᴅ ᴠᴏɪᴄᴇ ɴᴏᴛᴇs (𝟷𝟼) 」━━┓`,
    ...buildSoundLines(prefix),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 ⚔️ ᴛᴏᴏʟs ʀᴘɢ & ᴅɪsᴀsᴛᴇʀ (𝟺𝟹) 」━━┓`,
    ...RPG_TOOL_KEYS.map((k) => `┃ ⬡ ⚔️ ${prefix}${toSmallCaps(k)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎭 sᴛᴜᴅɪᴏ ғx & ᴄᴀʀᴅs (𝟸𝟸) 」━━┓`,
    ...STUDIO_FX_KEYS.map((k) => `┃ ⬡ 🎭 ${prefix}${toSmallCaps(k)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 📥 ᴅᴏᴡɴʟᴏᴀᴅ (𝟹𝟿) 」━━┓`,
    ...DOWNLOAD_MENU_KEYS.map((k) => `┃ ⬡ 📥 ${prefix}${toSmallCaps(k)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🌸 ᴀɴɪᴍᴇ ɪᴍᴀɢᴇ ᴄʀᴇᴀᴛᴏʀ (𝟼) 」━━┓`,
    ...ANIME_MENU_KEYS.map((k) => `┃ ⬡ 🌸 ${prefix}${toSmallCaps(k)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 👑 ᴍᴇɢᴀ ʜᴇᴀᴠʏ ᴘʀᴏ (𝟺𝟷) 」━━┓`,
    ...MEGA_HEAVY_40_KEYS.map((k) => `┃ ⬡ ⚡ ${prefix}${toSmallCaps(k)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🔥 ᴜʟᴛʀᴀ ᴘʀᴏ (𝟸𝟶) 」━━┓`,
    ...ULTRA_PRO_20_MENU_KEYS.map(([cmd, em]) => `┃ ⬡ ${em} ${prefix}${toSmallCaps(cmd)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    buildMainFeaturesBlock(),
    ``,
    buildIxUpdateSectionBlock(),
    ...customBlock,
    ``,
    `𝙊𝙁𝙁𝙄𝘾𝙄𝘼𝙇 𝘾𝙃𝘼𝙉𝙉𝙀𝙇💗💫`,
    ``,
    `ᴛᴀᴘ ᴛʜᴇ ʙᴜᴛᴛᴏɴ ʙᴇʟᴏᴡ ᴛᴏ ᴏᴘᴇɴ ᴛᴇᴀᴍ`,
    ` 7T9 Official WhatsApp Channel.`,
    ``,
    `💀💫`,
    `🔗 ${OFFICIAL_CHANNEL_URL}`,
    ``,
    `ᴘʀᴏᴠɪᴅᴇ ʙʏ ${isDefaultOwner ? "ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ" : scOwner}`,
  ].join("\n");
}

function buildRoyalMatrixMenu(
  prefix: string,
  botName: string,
  ownerName: string,
  header: string,
  user: CommandContext["user"],
  lang: BotLanguage,
  customTriggers: string[] = [],
  metrics?: MenuLiveMetrics
): string {
  const m = metrics || {
    uptime: formatUptime(process.uptime()),
    totalUsers: 1,
    totalGroups: 0,
    botStatus: "ONLINE",
  };
  const stackCmds = (cmds: string[]) => cmds.map((c) => `┃ ⬡ ${prefix}${toSmallCaps(c)}`);
  const upscales = Array.from({ length: 16 }, (_, i) => `upscale${i + 1}`);
  const fonts = ["font", "fancy", "npm", ...Array.from({ length: 105 }, (_, i) => `font${i + 1}`)];
  const sounds = ["sound", ...Array.from({ length: 15 }, (_, i) => `sound${i + 2}`)];
  const cleanOwner = (ownerName || "MUSTAFA KING").trim();
  const isDefaultOwner = cleanOwner.toUpperCase() === "MUSTAFA KING";
  const ownerDisplay = isDefaultOwner ? "MUSTAFA KING" : cleanOwner;
  const customBlock =
    customTriggers.length > 0
      ? [
          `┏━━「 ✨ ᴄᴜsᴛᴏᴍ ᴄᴍᴅs 」━━┓`,
          ...customTriggers.map((t) => `┃ ⬡ ⚡ ${prefix}${toSmallCaps(t)}`),
          `┗━━━━━━━━━━━━━━━━━━┛`,
        ]
      : [];

  return [
    `┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓`,
    `┃  👑 *${botName}* ⚡ (TEAM 𝟳𝗧𝟵)`,
    `┃  ✦ ${header} ✦`,
    `┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛`,
    `• *Owners:* ${ownerDisplay}`,
    `• *User:* ${user.name} (${user.role.toUpperCase()})`,
    `• *Prefix:* \`${prefix}\` · *Lang:* ${lang.toUpperCase()} · *Status:* ${m.botStatus}`,
    `• *Uptime:* ${m.uptime} · *Users:* ${m.totalUsers} · *Groups:* ${m.totalGroups}`,
    ``,
    `┏━━「 🎵 ᴍᴜsɪᴄ & ᴠɪᴅᴇᴏ 」━━┓`,
    ...stackCmds(["song", "song2", "play", "play2", "music", "audio", "video", "ytmp3", "ytmp4", "lyrics", "radio"]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎙️ ᴀᴜᴅɪᴏ & ᴠᴏɪᴄᴇ ᴇғғᴇᴄᴛs (𝟷𝟾) 」━━┓`,
    ...stackCmds([
      "bass", "deep", "smooth", "fat", "tupai", "blown", "radio", "robot", "chipmunk",
      "nightcore", "earrape", "reverse", "slow", "fast", "baby", "demon", "tomp3", "toptt",
    ]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    ...TOP_50_LINES(prefix),
    ``,
    `┏━━「 🔥 ᴜʟᴛʀᴀ ᴘʀᴏ (𝟸𝟶) 」━━┓`,
    ...ULTRA_PRO_20_MENU_KEYS.map(([cmd, em]) => `┃ ⬡ ${em} ${prefix}${toSmallCaps(cmd)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🤖 ᴀɪ & ʜᴇᴀᴠʏ ᴛᴏᴏʟs 」━━┓`,
    ...stackCmds([
      "aladdinmdai", "gemini", "ai", "ask", "igm", "freeimg", "imagine", "logo", "remini", "hd", "enhance", "removebg",
      "sv", "statussave", "caption", "translate", "trans", "transrn", "translatern", "autotranslate",
      "summarize", "code", "story", "math", "stt",
      "dns", "ipinfo", "headers", "ssl", "base64", "hash", "passgen", "uuid",
      "json", "regex", "emailgen", "essay", "debug", "seo", "bmi", "age",
      "npm", "anime", "country", "binary",
    ]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🌐 ɪɴᴛᴇʀɴᴇᴛ, sᴏᴄɪᴀʟ & ɪsʟᴀᴍɪᴄ 」━━┓`,
    ...stackCmds([
      "google", "ytsearch", "weather", "news", "wikipedia", "wiki", "time", "worldclock",
      "calculator", "calc", "calculate", "currency", "crypto", "coin", "github", "gh", "movie", "define", "shorturl",
      "down", "download", "yt", "youtube", "tiktok", "facebook", "instagram", "pinterest", "pin",
      "quran", "hadith", "prayer", "namaz", "salah", "dua", "qibla", "islamicdate", "hijri", "calendar", "islamiccalendar", "tasbeeh", "dhikr",
    ]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🔥 ғᴜɴ & ᴀᴛᴛɪᴛᴜᴅᴇ (𝟸𝟺) 」━━┓`,
    ...ATTITUDE_FUN_LIST.map(([cmd, em]) => `┃ ⬡ ${em} ${prefix}${toSmallCaps(cmd)}`),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎮 ɢᴀᴍᴇs, ᴠɪᴘ & ɢʀᴏᴜᴘ sᴇᴄᴜʀɪᴛʏ 」━━┓`,
    ...stackCmds([
      "gamehub", "games", "gameweb", "gameapk", "couple", "ship", "rizz", "shayari", "zindagi",
      "motivation", "bio", "nick", "wa", "rate", "tod", "truthordare", "choose",
      "speedtest", "cryptoalert", "setdp", "setpp", "sticker", "s", "stickerv", "vsticker", "toimg",
      "tomp3", "toaudio", "audioconv", "wasted", "wanted", "mirror", "blur",
      "bw", "grayscale", "circle", "meme", "quoteimg", "carbon", "fakechat", "color",
      "vipmenu", "vipcard", "vipai", "vipimg", "aivoice", "qrpro", "ghosttext", "ghostdecode", "bulkpass",
      "seoaudit", "whois", "vipstory", "vvipstatus",
      "tictactoe", "ttt", "riddle", "quiz", "trivia", "guess", "numbergame", "wordle",
      "hangman", "scramble", "slots", "slot", "rps", "mathquiz", "hack", "attack",
      "vip", "myplan", "limits", "daily", "balance", "coins", "profile", "level", "rank", "leaderboard", "lb",
      "welcome", "goodbye", "antilink", "antispam", "antibadword", "promote", "demote", "kick", "mute", "unmute",
      "warn", "warnings", "clear", "antitag", "antibot",
      "antidelete", "antionce", "antiviewonce", "viewonce", "vv", "antiedit",
      "reactst", "reactstatus", "autostatusreact", "protectionwp", "wpprotect", "antiban",
      "alwayson", "alwaysonline", "forceonline", "autoreact", "reactbot",
      "addcmd", "editcmd", "delcmd", "hck", "feedback", "suggest", "report", "faq",
      "remind", "poll", "vote", "afk", "myinfo", "language", "lang",
      "ping", "speed", "alive", "uptime", "runtime", "version", "cpu", "ram", "disk", "server", "status", "check", "logs", "owner", "dev", "creator",
    ]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 ⚡ ʜᴇᴀᴠʏ ᴘʀᴏ & ʟᴏɢᴏɴ (𝟻𝟸) 」━━┓`,
    ...stackCmds([
      "logon", "nameart", "robots", "sitemap", "portscan", "pinghost", "jwt", "hmac", "cidr", "mac", "useragent",
      "httpcode", "chmod", "cron", "csv2json", "json2csv", "sqlfmt", "xmlfmt", "yamlfmt", "diff", "rot13",
      "ascii", "punycode", "semver", "gitignore", "docker", "badge", "cert", "idcard", "qrwifi", "qrvcard",
      "barcode", "invert", "sepia", "pixelate", "flipimg", "compound", "emi", "profit", "gpa", "quadratic",
      "matrix", "stats", "roman", "epoch", "timezone", "aspect", "px2rem", "colorpalette", "wordfreq", "lorem", "pomodoro",
    ]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🧰 𝟹𝟶 ᴇxᴛʀᴀ ᴜᴛɪʟɪᴛɪᴇs 」━━┓`,
    ...stackCmds([
      "reverse", "upper", "lower", "wordcount", "palindrome", "morse", "hex", "urlenc", "slug", "fancy",
      "percent", "discount", "tip", "loan", "temp", "unit", "prime", "hexcolor", "rndnum", "pick",
      "iq", "luck", "horoscope", "synonym", "rhyme", "catfact", "dogfact", "holidays", "countdown", "stopwatch",
    ]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 ⚡ ᴍɪɴɪ ʀᴇᴀᴄᴛᴏʀ & ᴀᴘᴋ 」━━┓`,
    ...stackCmds([
      "chreact", "channelreact", "chset", "setchannel", "chinsta", "chsong", "chplay", "chvideo", "chfacebook", "chtiktok",
      "apk", "apkdl", "app", "apk2", "gameapk", "md7t9", "7t9", "explain", "cmdinfo", "usage", "features", "mainfeatures", "updates", "ixupdate", "changelog",
    ]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎨 ɪᴍᴀɢᴇ sᴇᴄᴛɪᴏɴ (𝟹𝟶) 」━━┓`,
    ...stackCmds(IMAGE_30_KEYS),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎙️ ᴀᴜᴅɪᴏsᴛɪᴄᴋᴇʀ & ᴜᴘsᴄᴀʟᴇ (𝟸𝟺) 」━━┓`,
    ...stackCmds(["audiosticker", "asticker", "stickeraudio2", "audiosticker2", ...upscales, "unblur", "blurface", "faceblur", "removebg"]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🪄 ɪʟʟᴜsɪᴏɴɪsᴛ (𝟷𝟹𝟶) 」━━┓`,
    ...stackCmds([...ILLUSION_ANIM_KEYS, ...fonts]),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🔊 sᴏᴜɴᴅ ᴠᴏɪᴄᴇ ɴᴏᴛᴇs (𝟷𝟼) 」━━┓`,
    ...stackCmds(sounds),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 ⚔️ ᴛᴏᴏʟs ʀᴘɢ & ᴅɪsᴀsᴛᴇʀ (𝟺𝟹) 」━━┓`,
    ...stackCmds(RPG_TOOL_KEYS),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🎭 sᴛᴜᴅɪᴏ ғx & ᴄᴀʀᴅs (𝟸𝟸) 」━━┓`,
    ...stackCmds(STUDIO_FX_KEYS),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 📥 ᴅᴏᴡɴʟᴏᴀᴅ (𝟹𝟿) 」━━┓`,
    ...stackCmds(DOWNLOAD_MENU_KEYS),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 🌸 ᴀɴɪᴍᴇ ɪᴍᴀɢᴇ ᴄʀᴇᴀᴛᴏʀ (𝟼) 」━━┓`,
    ...stackCmds(ANIME_MENU_KEYS),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    `┏━━「 👑 ᴍᴇɢᴀ ʜᴇᴀᴠʏ ᴘʀᴏ (𝟺𝟷) 」━━┓`,
    ...stackCmds(MEGA_HEAVY_40_KEYS),
    `┗━━━━━━━━━━━━━━━━━━┛`,
    ``,
    buildMainFeaturesBlock(),
    ``,
    buildIxUpdateSectionBlock(),
    ...customBlock,
    ``,
    `𝙊𝙁𝙁𝙄𝘾𝙄𝘼𝙇 𝘾𝙃𝘼𝙉𝙉𝙀𝙇💗💫`,
    ``,
    `ᴛᴀᴘ ᴛʜᴇ ʙᴜᴛᴛᴏɴ ʙᴇʟᴏᴡ ᴛᴏ ᴏᴘᴇɴ ᴛᴇᴀᴍ`,
    ` 7T9 Official WhatsApp Channel.`,
    ``,
    `💀💫`,
    `🔗 ${OFFICIAL_CHANNEL_URL}`,
    ``,
    `ᴘʀᴏᴠɪᴅᴇ ʙʏ ${isDefaultOwner ? "ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ" : toSmallCaps(cleanOwner)}`,
  ].join("\n");
}

let menuStatsCache: {
  customTriggers: string[];
  totalUsers: number;
  totalGroups: number;
  cachedAt: number;
} | null = null;
const MENU_STATS_CACHE_TTL_MS = 30_000;

let lastMeasuredDbMs: number | null = null;
let lastMeasuredDbAt = 0;

export async function handleSystemCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, settings, user, language } = ctx;
  const prefix = settings.prefix || ".";
  const botName = settings.bot_name || "ALADDIN MD𝟽𝟿";
  const ownerName = settings.owner_name || "MUSTAFA KING";
  const ownerDisplayPhone = settings.owner_phone || ENV.OWNER_DISPLAY_PHONE || "03113921794";
  const ownerIntlPhone = ownerDisplayPhone.startsWith("03")
    ? `92${ownerDisplayPhone.slice(1)}`
    : ownerDisplayPhone.replace(/\D/g, "") || ENV.OWNER_PHONE;
  const header = settings.custom_menu_header || "ALADDIN MD𝟽𝟿 — ROYAL COMMAND MATRIX";

  if (command === "owner" || command === "dev" || command === "creator") {
    const scBot = toSmallCaps(botName.replace(/𝟽𝟿/g, "79"));
    const bannerDataUrl = await getMenuBannerDataUrl(settings);
    return {
      category: "System",
      imageDataUrl: bannerDataUrl,
      reply: [
        `╭━━〔 👑 ${scBot} ᴏᴡɴᴇʀ 〕━━╮`,
        `┃ 💎 *ᴏᴡɴᴇʀ:* ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ`,
        `┃ 📞 *ɴᴜᴍʙᴇʀ:* ${ownerDisplayPhone}`,
        `┃ 🌍 *ɪɴᴛʟ:* +${ownerIntlPhone}`,
        `┃ 🪐 *ᴛᴇᴀᴍ:* 𝟳𝗧𝟵 🚩`,
        `┃ 💬 *ᴅɪʀᴇᴄᴛ:* https://wa.me/${ownerIntlPhone}`,
        `┃ 🔔 *ᴄʜᴀɴɴᴇʟ:* ${OFFICIAL_CHANNEL_URL}`,
        `╰━━━━━━━━━━━━━━━━━━━━━━━╯`,
        ``,
        `⚡ _Save number ${ownerDisplayPhone} or tap wa.me link to contact Owner directly._`,
        `\`[ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ]™\``,
      ].join("\n"),
    };
  }

  if (command === "help" && ctx.rawArgs.trim()) {
    const explained = buildCommandExplanation(ctx.rawArgs, prefix);
    return {
      category: "System",
      reply: explained.text,
    };
  }

  if (command === "menu" || command === "help" || command === "start") {
    const nowMs = Date.now();
    let stats = menuStatsCache;
    if (!stats || nowMs - stats.cachedAt >= MENU_STATS_CACHE_TTL_MS) {
      const db = getDb();
      const [customRes, usersCountRes, groupsCountRes] = await Promise.all([
        db.execute(
          `SELECT trigger FROM custom_commands WHERE enabled = 1 AND trigger NOT IN ('owner', 'rules') ORDER BY updated_at DESC LIMIT 1000`
        ),
        db.execute(`SELECT COUNT(*) AS c FROM users`),
        db.execute(`SELECT COUNT(*) AS c FROM groups`),
      ]);
      stats = {
        customTriggers: customRes.rows.map((r) => String(r.trigger)),
        totalUsers: Number(usersCountRes.rows[0].c),
        totalGroups: Number(groupsCountRes.rows[0].c),
        cachedAt: nowMs,
      };
      menuStatsCache = stats;
    }
    const customTriggers = stats.customTriggers;
    const metrics: MenuLiveMetrics = {
      uptime: formatUptime(process.uptime()),
      totalUsers: stats.totalUsers,
      totalGroups: stats.totalGroups,
      botStatus:
        settings.maintenance_mode === "true"
          ? "MAINTENANCE"
          : (settings.online_status || "ONLINE").toUpperCase(),
    };

    const style = settings.menu_style || "team79";
    let replyText = "";

    if (style === "custom" && (settings.custom_menu_template || "").trim()) {
      const customLines =
        customTriggers.length > 0
          ? customTriggers.map((t) => `┃ ⬡ ⚡ ${prefix}${toSmallCaps(t)}`).join("\n")
          : `┃ ⬡ (None)`;
      replyText = settings.custom_menu_template
        .replace(/\{bot_name\}/g, botName)
        .replace(/\{bot_smallcaps\}/g, toSmallCaps(botName))
        .replace(/\{owner_name\}/g, ownerName)
        .replace(/\{owner_smallcaps\}/g, toSmallCaps(ownerName))
        .replace(/\{prefix\}/g, prefix)
        .replace(/\{language\}/g, language.toUpperCase())
        .replace(/\{user\}/g, user.name)
        .replace(/\{role\}/g, user.role.toUpperCase())
        .replace(/\{coins\}/g, String(user.coins))
        .replace(/\{uptime\}/g, metrics.uptime)
        .replace(/\{total_users\}/g, String(metrics.totalUsers))
        .replace(/\{total_groups\}/g, String(metrics.totalGroups))
        .replace(/\{status\}/g, metrics.botStatus)
        .replace(/\{channel\}/g, OFFICIAL_CHANNEL_URL)
        .replace(/\{custom_commands\}/g, customLines);
    } else if (style === "royal_matrix") {
      replyText = buildRoyalMatrixMenu(
        prefix,
        botName,
        ownerName,
        header,
        user,
        language,
        customTriggers,
        metrics
      );
    } else {
      replyText = buildTeam79MenuTemplate(
        prefix,
        botName,
        ownerName,
        language,
        customTriggers,
        metrics
      );
    }

    // Guarantee both Menu Banner Image + Theme Phonk Song are resolved cleanly (cached after first run)
    const [imageDataUrl, audioDataUrl] = await Promise.all([
      getMenuBannerDataUrl(settings),
      getMenuPhonkAudioDataUrl(settings),
    ]);

    return {
      category: "System",
      reply: replyText,
      imageDataUrl,
      audioDataUrl,
      ctaButton: {
        label: "VIEW CHANNEL",
        url: OFFICIAL_CHANNEL_URL,
      },
    };
  }

  if (command === "ping" || command === "speed") {
    const tLoop = performance.now();
    let dbMs = lastMeasuredDbMs;
    if (dbMs === null || Date.now() - lastMeasuredDbAt > 15_000) {
      const t0 = performance.now();
      const timedOut = await Promise.race([
        getDb()
          .execute(`SELECT 1`)
          .then(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 120)),
      ]);
      if (!timedOut) {
        dbMs = Math.round((performance.now() - t0) * 100) / 100;
        lastMeasuredDbMs = dbMs;
        lastMeasuredDbAt = Date.now();
      } else {
        void getDb()
          .execute(`SELECT 1`)
          .then(() => {
            lastMeasuredDbMs = Math.round((performance.now() - t0) * 100) / 100;
            lastMeasuredDbAt = Date.now();
          })
          .catch(() => {});
      }
    }
    const loopMs = Math.max(1, Math.round((performance.now() - tLoop) * 100) / 100);
    return {
      category: "System",
      reply: `⚡ *${botName} Ultra-Fast Ping*\n• Response Speed: ${loopMs} ms\n• DB Roundtrip: ${dbMs !== null ? `${dbMs} ms` : "Turbo Cached"}\n• Status: ${settings.online_status || "online"} (24/7 Active)`,
    };
  }

  if (command === "alive") {
    return {
      category: "System",
      reply: `✨ *${botName}* is active and serving!\n• Owner: *${ownerName}*\n• Uptime: ${formatUptime(process.uptime())}\n• Mode: ${settings.maintenance_mode === "true" ? "Maintenance" : "Public Online"}\n• Bio: ${settings.bio || ""}\n• Channel: ${OFFICIAL_CHANNEL_URL}`,
    };
  }

  if (command === "uptime" || command === "runtime") {
    return {
      category: "System",
      reply: `⏱️ *Runtime Uptime:* ${formatUptime(process.uptime())}\n• Process PID: ${process.pid}\n• Node.js: ${process.version}`,
    };
  }

  if (command === "version") {
    return {
      category: "System",
      reply: `📦 *${botName}* Engine\n• Release: 2.2.0\n• Runtime: Node.js ${process.version}\n• Owner: ${ownerName}`,
    };
  }

  if (command === "cpu") {
    const cpus = os.cpus();
    const load = os.loadavg().map((n) => n.toFixed(2)).join(", ");
    return {
      category: "System",
      reply: `🖥️ *CPU Telemetry*\n• Model: ${cpus[0]?.model || "Unknown"}\n• Cores: ${cpus.length}\n• Load Avg (1m, 5m, 15m): ${load}`,
    };
  }

  if (command === "ram") {
    const totalMb = Math.round(os.totalmem() / 1048576);
    const freeMb = Math.round(os.freemem() / 1048576);
    const usedMb = totalMb - freeMb;
    const procRss = Math.round(process.memoryUsage().rss / 1048576);
    return {
      category: "System",
      reply: `🧠 *Memory Telemetry*\n• System Used: ${usedMb} MB / ${totalMb} MB\n• Free RAM: ${freeMb} MB\n• Bot Process RSS: ${procRss} MB`,
    };
  }

  if (command === "disk") {
    try {
      const stats = fs.statfsSync(process.cwd());
      const totalGb = ((stats.blocks * stats.bsize) / 1073741824).toFixed(2);
      const freeGb = ((stats.bfree * stats.bsize) / 1073741824).toFixed(2);
      return {
        category: "System",
        reply: `💾 *Disk Storage*\n• Total: ${totalGb} GB\n• Available: ${freeGb} GB\n• Workspace: ${process.cwd()}`,
      };
    } catch {
      return {
        category: "System",
        reply: `💾 *Disk Storage*\n• Workspace: ${process.cwd()}\n• Detailed filesystem stats unavailable on this host.`,
      };
    }
  }

  if (command === "server" || command === "status" || command === "check") {
    const db = getDb();
    const t0 = performance.now();
    const [uCount, cmdCount, errCount] = await Promise.all([
      db.execute(`SELECT COUNT(*) AS c FROM users`),
      db.execute(`SELECT COUNT(*) AS c FROM command_logs`),
      db.execute(`SELECT COUNT(*) AS c FROM error_logs`),
    ]);
    const dbMs = Math.round((performance.now() - t0) * 100) / 100;
    const totalMb = Math.round(os.totalmem() / 1048576);
    const freeMb = Math.round(os.freemem() / 1048576);

    return {
      category: "System",
      reply: [
        `📊 *${botName} System Health*`,
        `• Owner: ${ownerName}`,
        `• Platform: ${os.platform()} (${os.arch()})`,
        `• Node.js: ${process.version}`,
        `• Uptime: ${formatUptime(process.uptime())}`,
        `• RAM: ${totalMb - freeMb} MB / ${totalMb} MB`,
        `• DB Latency: ${dbMs} ms`,
        `• Registered Users: ${Number(uCount.rows[0].c)}`,
        `• Total Commands Run: ${Number(cmdCount.rows[0].c)}`,
        `• Logged Errors: ${Number(errCount.rows[0].c)}`,
        `• Maintenance Mode: ${settings.maintenance_mode === "true" ? "ON" : "OFF"}`,
      ].join("\n"),
    };
  }

  if (command === "logs") {
    if (!isPrivileged(user, ctx.isAdminSession)) {
      return {
        category: "System",
        reply: "⛔ Owner or Admin authorization required to view server logs.",
      };
    }
    const db = getDb();
    const res = await db.execute(
      `SELECT source, message, created_at FROM error_logs ORDER BY id DESC LIMIT 5`
    );
    if (res.rows.length === 0) {
      return {
        category: "System",
        reply: "✅ No recorded errors in the error log.",
      };
    }
    const lines = res.rows.map(
      (r, idx) =>
        `${idx + 1}. [${String(r.source)}] ${String(r.message)} (${String(r.created_at).slice(0, 19)})`
    );
    return {
      category: "System",
      reply: `📋 *Recent Error Logs*\n${lines.join("\n")}`,
    };
  }

  return null;
}
