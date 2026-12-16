import { fetchWithTimeout } from "../../config/env.ts";
import { setSetting } from "../../db/client.ts";
import { isSafePublicUrl } from "../../security/auth.ts";
import {
  getMenuBannerDataUrl,
  getRandomPhonkVoiceNoteDataUrl,
} from "../../services/phonkMenu.ts";
import {
  publishToConfiguredChannel,
  verifyChannelAdminAccess,
} from "../../services/whatsappMd.ts";
import type { CommandContext, CommandResult } from "../types.ts";
import { isPrivileged } from "../users.ts";
import { handleMusicCommand } from "./music.ts";
import { resolveUniversalVideo } from "./social.ts";
import { OFFICIAL_CHANNEL_URL, toSmallCaps } from "../../config/constants.ts";

interface AptoideAppItem {
  name?: string;
  package?: string;
  uname?: string;
  icon?: string;
  graphic?: string;
  size?: number;
  downloads?: number;
  file?: {
    vername?: string;
    vercode?: number;
    filesize?: number;
    path?: string;
    path_alt?: string;
    md5sum?: string;
  };
  store?: { name?: string };
  stats?: { rating?: { avg?: number } };
}

interface CommandDoc {
  syntax: string;
  category: string;
  summary: string;
  romanUrdu: string;
  example: string;
}

const EXACT_COMMAND_DOCS: Record<string, CommandDoc> = {
  menu: {
    syntax: ".menu",
    category: "System",
    summary: "Displays the full Team 7T9 command directory with the bot banner image, theme phonk song, and official channel button.",
    romanUrdu: "Bot ka mukammal menu image aur theme song ke sath dikhata hai.",
    example: ".menu",
  },
  vv: {
    syntax: ".vv (reply to any View-Once photo/video/audio)",
    category: "Anti-Delete & Privacy",
    summary: "Recovers any quoted View-Once (1-time) photo, video, or voice note and forwards it directly to your own WhatsApp DM immediately—even if .antionce is OFF.",
    romanUrdu: "Kisi bhi View-Once photo, video ya voice note par reply karke .vv likhein to woh seedha aapke apne WhatsApp number par save ho kar send ho jati hai.",
    example: ".vv",
  },
  antionce: {
    syntax: ".antionce <on|off|status>",
    category: "Anti-Delete & Privacy",
    summary: "Turns automatic View-Once capture ON or OFF for incoming 1-time media messages.",
    romanUrdu: "On karne par aane wali View-Once media khud-ba-khud aapke DM mein save ho jati hai.",
    example: ".antionce on",
  },
  antidelete: {
    syntax: ".antidelete <on|off|status>",
    category: "Anti-Delete & Privacy",
    summary: "Captures deleted messages & media and forwards them to your private WhatsApp DM.",
    romanUrdu: "Delete kiye gaye messages aur photos recover karke aapke personal number par bhejta hai.",
    example: ".antidelete on",
  },
  antiedit: {
    syntax: ".antiedit <on|off|status>",
    category: "Anti-Delete & Privacy",
    summary: "Logs original text before a sender edits their message so you see both versions.",
    romanUrdu: "Edit kiye gaye messages ka purana aur naya text dono save karke dikhata hai.",
    example: ".antiedit on",
  },
  sv: {
    syntax: ".sv (reply to any WhatsApp Status)",
    category: "Media",
    summary: "Saves any WhatsApp Status photo, video, or caption directly to your own WhatsApp number.",
    romanUrdu: "Kisi ke status par reply mein .sv likhein to uski video/photo aapke number par send ho jati hai.",
    example: ".sv",
  },
  setdp: {
    syntax: ".setdp (reply/attach an image)",
    category: "Media",
    summary: "Crops to HD 640x640 and updates your linked WhatsApp account's profile picture.",
    romanUrdu: "Jis photo par .setdp likhein ge woh auto aapki WhatsApp DP lag jayegi.",
    example: ".setdp",
  },
  sticker: {
    syntax: ".sticker (reply/attach photo or video)",
    category: "Media",
    summary: "Creates a 512x512 WebP sticker from photos, or an animated video sticker with original sound + Mute/Unmute toggle from videos.",
    romanUrdu: "Photo ya video ka WhatsApp sticker banata hai; video ho to awaz aur mute/unmute button bhi aata hai.",
    example: ".sticker",
  },
  stickerv: {
    syntax: ".stickerv (reply/attach video)",
    category: "Media",
    summary: "Converts an attached video into an animated WebP sticker accompanied by its original audio with Mute/Unmute controls.",
    romanUrdu: "Video ka animated sticker uski original awaz aur mute/unmute option ke sath banata hai.",
    example: ".stickerv",
  },
  audiosticker: {
    syntax: ".audiosticker (reply/attach video or audio)",
    category: "AudioSticker",
    summary: "Builds a 512x512 WebP visual sticker paired with an OGG Opus voice note track.",
    romanUrdu: "Video ya audio se sticker aur voice note combo create karta hai.",
    example: ".audiosticker",
  },
  stickeraudio2: {
    syntax: ".stickeraudio2 (reply/attach video)",
    category: "AudioSticker",
    summary: "Unified single-sticker mode: sends the animated 512x512 WebP sticker with an in-sticker Mute/Unmute audio toggle and zero extra text clutter.",
    romanUrdu: "Video ko direct sound wale sticker mein badalta hai aur andar hi Mute/Unmute button deta hai — koi extra text nahi.",
    example: ".stickeraudio2",
  },
  md7t9: {
    syntax: ".md7t9",
    category: "System",
    summary: "Sends the ALADDIN MD79 bot banner DP paired with a different randomized Phonk Voice Note (PTT) on every call.",
    romanUrdu: "Bot ki DP aur har bar alag Phonk track Voice Note (audio nahi voice) ki shakal mein send karta hai.",
    example: ".md7t9",
  },
  apk: {
    syntax: ".apk <app name>",
    category: "Tools",
    summary: "Searches Android APK catalog and sends app metadata plus the downloadable .apk file directly when <= 25 MB.",
    romanUrdu: "Kisi bhi Android app ka naam likhein (maslan .apk WhatsApp) to uski APK file auto send hoti hai.",
    example: ".apk WhatsApp",
  },
  apk2: {
    syntax: ".apk2 <app name>",
    category: "Tools",
    summary: "Fast APK Pro downloader that searches Android apps and sends installable .apk files directly into chat up to 100 MB (with direct button fallback for larger apps).",
    romanUrdu: "Kisi bhi app ka naam likhein (.apk2 WhatsApp) to 100 MB tak direct .apk file chat mein send hoti hai.",
    example: ".apk2 WhatsApp",
  },
  gameapk: {
    syntax: ".gameapk <game name>",
    category: "Tools",
    summary: "Searches Android game APKs strictly under 500 MB (size < 500 MB), sending the .apk document directly when <= 100 MB or a verified fast download card.",
    romanUrdu: "500 MB se kam size wali Android games dhoond kar APK document ya fast download card send karta hai.",
    example: ".gameapk Subway Surfers",
  },
  chreact: {
    syntax: ".chreact <channel link | on | off | status>",
    category: "MiNi REACTOR",
    summary: "Strictly reacts ONLY on posts inside your configured WhatsApp Channel invite link, and ONLY when your connected WhatsApp session is OWNER or ADMIN of that channel.",
    romanUrdu: "Sirf aapke diye gaye channel link par auto emoji react karta hai aur sirf tab jab aap us channel ke Owner ya Admin hon.",
    example: `.chreact ${OFFICIAL_CHANNEL_URL}`,
  },
  chset: {
    syntax: ".chset <channel invite link or @newsletter JID | clear>",
    category: "MiNi REACTOR",
    summary: "Verifies OWNER/ADMIN status and configures your target WhatsApp Channel for .chreact and .ch* commands.",
    romanUrdu: "Apne WhatsApp channel ka link verify aur set karne ke liye use karein (sirf Owner/Admin channels allow hain).",
    example: `.chset ${OFFICIAL_CHANNEL_URL}`,
  },
  chinsta: {
    syntax: ".chinsta <instagram reel/video link>",
    category: "MiNi REACTOR",
    summary: "Extracts an Instagram video/reel and prepares/publishes a formatted Team 7T9 Channel post.",
    romanUrdu: "Instagram reel ya video download karke channel post format mein ready/send karta hai.",
    example: ".chinsta https://www.instagram.com/reel/example",
  },
  chsong: {
    syntax: ".chsong <song name>",
    category: "MiNi REACTOR",
    summary: "Finds a full audio track and prepares/publishes a Channel music drop.",
    romanUrdu: "Song search karke channel post ke liye audio card aur track ready karta hai.",
    example: ".chsong Passo Bem Solto",
  },
  chplay: {
    syntax: ".chplay <track name>",
    category: "MiNi REACTOR",
    summary: "Fetches playable music stream + channel post card ready for instant channel sharing.",
    romanUrdu: "Gaana play aur channel par share karne ke liye fast music card banata hai.",
    example: ".chplay Tere Vaaste",
  },
  chvideo: {
    syntax: ".chvideo <video URL or YouTube link>",
    category: "MiNi REACTOR",
    summary: "Resolves any supported video URL into a Channel-ready MP4 drop.",
    romanUrdu: "Video link se MP4 nikal kar channel post format mein send karta hai.",
    example: ".chvideo https://youtu.be/dQw4w9WgXcQ",
  },
  chfacebook: {
    syntax: ".chfacebook <facebook video link>",
    category: "MiNi REACTOR",
    summary: "Downloads a public Facebook reel/video in HD/SD for WhatsApp Channel publishing.",
    romanUrdu: "Facebook video link se HD/SD video channel post ke liye extract karta hai.",
    example: ".chfacebook https://www.facebook.com/watch/?v=123456",
  },
  chtiktok: {
    syntax: ".chtiktok <tiktok video link>",
    category: "MiNi REACTOR",
    summary: "Fetches a no-watermark TikTok video and packages it for your WhatsApp Channel.",
    romanUrdu: "Bina watermark TikTok video download karke channel post ke liye ready karta hai.",
    example: ".chtiktok https://www.tiktok.com/@scout2015/video/6718335390845095173",
  },
  gamehub: {
    syntax: ".gamehub",
    category: "Games & Fun",
    summary: "Sends the ALADDIN MD 7T9 Game Hub showcase with play instructions and interactive URL buttons.",
    romanUrdu: "Team 7T9 Game Hub website aur khelne ka tarika buttons ke sath send karta hai.",
    example: ".gamehub",
  },
  reactst: {
    syntax: ".reactst <on|off|status>",
    category: "Automation",
    summary: "Automatically views and reacts with randomized emojis to your contacts' WhatsApp Status updates.",
    romanUrdu: "On karne par aapke contacts ke har aane wale status ko auto view aur emoji react karta hai.",
    example: ".reactst on",
  },
  alwayson: {
    syntax: ".alwayson <on|off|status>",
    category: "Automation",
    summary: "Keeps your linked WhatsApp presence shown as Available/Online even when your phone screen is off.",
    romanUrdu: "WhatsApp off hone par bhi online presence show rakhne ke liye use hota hai.",
    example: ".alwayson on",
  },
  protectionwp: {
    syntax: ".protectionwp <on|off|status>",
    category: "Automation",
    summary: "Enables anti-ban pacing, typing presence simulation, and rate throttling on your connected session.",
    romanUrdu: "WhatsApp account ko ban hone se bachane ke liye smart delay aur rate shield lagata hai.",
    example: ".protectionwp on",
  },
  public: {
    syntax: ".public <on|off|status>",
    category: "Privacy & Security",
    summary: "Controls per-user bot access. ON allows others to use bot commands on your number; OFF locks your bot strictly to you.",
    romanUrdu: "ON ho to doosre users bhi aapke bot ke commands use kar sakte hain; OFF ho to sirf aap khud use kar sakte hain.",
    example: ".public off",
  },
  autoreaction: {
    syntax: ".autoreaction <on|off|status>",
    category: "Automation",
    summary: "Automatically reacts with rotating emojis to every incoming chat message and bot reply when ON.",
    romanUrdu: "ON karne par chats mein jisse baat ho rahi hai uske har message aur bot replies par emoji react hota hai.",
    example: ".autoreaction on",
  },
  autoreact: {
    syntax: ".autoreact <on|off|status>",
    category: "Automation",
    summary: "Alias for .autoreaction — toggles automatic emoji reactions on incoming chat messages and bot replies.",
    romanUrdu: "Chat ke har message aur bot replies par emoji reaction ON/OFF karta hai.",
    example: ".autoreact on",
  },
  down: {
    syntax: ".down <TikTok/IG/YT/FB/X video URL>",
    category: "Social",
    summary: "Universal video downloader supporting TikTok (no-watermark), Instagram, YouTube, Facebook, X/Twitter, and direct MP4 links.",
    romanUrdu: "Kisi bhi platform ka video link dein to video download karke send karta hai.",
    example: ".down https://www.tiktok.com/@scout2015/video/6718335390845095173",
  },
  igm: {
    syntax: ".igm <image description>",
    category: "AI",
    summary: "Free AI image generator that turns your prompt into a generated artwork image.",
    romanUrdu: "Jo likhein ge uski free AI image bana kar bhejta hai.",
    example: ".igm emerald cyber palace at night",
  },
  aladdinmdai: {
    syntax: ".aladdinmdai <on|off|status>",
    category: "AI",
    summary: "Master switch for ALADDIN MD AI chat. When ON, AI only responds to .ai commands and direct replies to AI messages (never interrupting normal chats).",
    romanUrdu: "Is se AI mode ON ya OFF hota hai. ON hone par AI sirf .ai likhne par ya AI message par reply karne par jawab deta hai.",
    example: ".aladdinmdai on",
  },
  ai: {
    syntax: ".ai <question>",
    category: "AI",
    summary: "Ask Gemini AI anything (requires .aladdinmdai on first). Supports replying to AI messages to continue the conversation.",
    romanUrdu: "Pehle .aladdinmdai on karein, phir .ai ke sath apna sawal likhein.",
    example: ".ai Explain WhatsApp Multi-Device",
  },
  logon: {
    syntax: ".logon <name>",
    category: "Image Section",
    summary: "Generates heavy luxury stylized name artwork/logo image for any name you provide.",
    romanUrdu: "Aapke likhe hue naam ki heavy golden/emerald style logo image banata hai.",
    example: ".logon Zohaib",
  },
  unblur: {
    syntax: ".unblur (reply/attach blurry photo)",
    category: "AudioSticker",
    summary: "Applies multi-pass deconvolution sharpening and contrast normalization to clarify soft photos.",
    romanUrdu: "Dhundli (blur) photo ko saaf aur sharp banata hai.",
    example: ".unblur",
  },
  blurface: {
    syntax: ".blurface [strength 6-40] (reply/attach photo)",
    category: "AudioSticker",
    summary: "Applies a smooth feathered Gaussian privacy blur over the upper-center portrait face area while keeping the frame sharp.",
    romanUrdu: "Photo ke chehre wale hissay par smooth privacy blur lagata hai.",
    example: ".blurface 18",
  },
  removebg: {
    syntax: ".removebg (reply/attach image)",
    category: "AudioSticker",
    summary: "Removes solid/backdrop backgrounds cleanly and returns a transparent PNG cutout.",
    romanUrdu: "Photo ka background hata kar transparent PNG banata hai.",
    example: ".removebg",
  },
  explain: {
    syntax: ".explain <command name>",
    category: "System",
    summary: "Explains how any bot command works, what arguments or attachments it expects, and shows a real example.",
    romanUrdu: "Kisi bhi command ki mukammal tafseel aur istemal ka tarika batata hai.",
    example: ".explain vv",
  },
  features: {
    syntax: ".features",
    category: "System",
    summary: "Displays the full ALADDIN MD79 Main Features & Capabilities card.",
    romanUrdu: "Bot ke tamaam main features aur updates ki list dikhata hai.",
    example: ".features",
  },
  updates: {
    syntax: ".updates",
    category: "System",
    summary: "Shows the iX UPDATE SECTION changelog and latest engine capabilities.",
    romanUrdu: "Bot ke naye updates aur sections ki maloomat dikhata hai.",
    example: ".updates",
  },
  font: {
    syntax: ".font <text>",
    category: "Illusionist",
    summary: "Previews multiple stylish Unicode fonts at once for your text (or use .font1 through .font105 individually).",
    romanUrdu: "Aapke naam ya text ko mukhtalif fancy Unicode fonts mein tabdeel karta hai.",
    example: ".font Aladdin",
  },
  wthr: {
    syntax: ".wthr <city>",
    category: "Illusionist",
    summary: "Animated weather scan illusion that fetches live weather stats for your city.",
    romanUrdu: "Animated effect ke sath kisi bhi shehar ka live mausam batata hai.",
    example: ".wthr Lahore",
  },
  hck: {
    syntax: ".hck <passcode>",
    category: "Owner",
    summary: "Owner-only group anti-delete relay configuration command (923352971076 or valid passcode required).",
    romanUrdu: "Owner ke liye group anti-delete relay enable karne ki lock command hai.",
    example: ".hck <passcode>",
  },
  trans: {
    syntax: ".trans <Roman English text> (or reply to a message)",
    category: "AI",
    summary: "Converts Roman English / Roman Urdu sentences into clean, natural English.",
    romanUrdu: "Roman English ya Roman Urdu likhe hue text ko saaf aur natural English mein convert karta hai.",
    example: ".trans mujhe kal office jana hai",
  },
  translatern: {
    syntax: ".translatern on | off | status",
    category: "Automation",
    summary: "Automatically translates every incoming English message into Roman English and sends it privately to your own WhatsApp DM.",
    romanUrdu: "On karne par har aane wala English message khud ba khud Roman English mein badal kar aapke apne DM mein send ho jata hai.",
    example: ".translatern on",
  },
  song3: {
    syntax: ".song3 <any English song / remix / indie / artist>",
    category: "Music",
    summary: "All-English Music Engine covering famous Billboard hits plus rare, indie, nightcore & underground tracks with cover artwork & WhatsApp MP3 audio.",
    romanUrdu: "Mashhoor ya ghair-mashhoor koi bhi English gaana cover photo aur MP3 audio ke sath seedha WhatsApp pe bhejta hai.",
    example: ".song3 Linkin Park In The End",
  },
};

export function buildCommandExplanation(rawQuery: string, prefix = "."): {
  found: boolean;
  command: string;
  text: string;
} {
  const clean = rawQuery
    .trim()
    .replace(/^[./!]+/, "")
    .split(/\s+/)[0]
    .toLowerCase();

  if (!clean) {
    return {
      found: false,
      command: "",
      text: [
        `📖 *Command Explainer (${prefix}explain)*`,
        `• Usage: \`${prefix}explain <command>\``,
        `• Examples: \`${prefix}explain vv\`, \`${prefix}explain apk\`, \`${prefix}explain imgneon\`, \`${prefix}explain upscale5\`, \`${prefix}explain sound3\`, \`${prefix}explain dragonfire\`, \`${prefix}explain font25\``,
      ].join("\n"),
    };
  }

  const exact = EXACT_COMMAND_DOCS[clean];
  if (exact) {
    return {
      found: true,
      command: clean,
      text: [
        `📘 *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *${exact.category}*`,
        `• Syntax: \`${exact.syntax.replace(/^\./, prefix)}\``,
        `• Purpose: ${exact.summary}`,
        `• Roman Urdu: ${exact.romanUrdu}`,
        `• Example: \`${exact.example.replace(/^\./, prefix)}\``,
      ].join("\n"),
    };
  }

  // Pattern-matched dynamic families so EVERY command has a crystal-clear explanation
  if (/^img[a-z0-9]+$/.test(clean) && clean !== "imginfo" && clean !== "img2pdf") {
    const theme = clean.replace(/^img/, "").toUpperCase();
    return {
      found: true,
      command: clean,
      text: [
        `🎨 *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *IMAGE SECTION (30 Generators)*`,
        `• Syntax: \`${prefix}${clean} <prompt or name>\``,
        `• Purpose: Generates a bespoke high-resolution *${theme}* visual artwork PNG with multi-layered procedural geometry and lighting.`,
        `• Roman Urdu: Aapke likhe gaye naam ya prompt par *${theme}* theme ki heavy HD image banata hai.`,
        `• Example: \`${prefix}${clean} Zohaib 7T9\``,
      ].join("\n"),
    };
  }

  if (/^upscale([1-9]|1[0-6])$/.test(clean)) {
    const num = clean.replace("upscale", "");
    return {
      found: true,
      command: clean,
      text: [
        `✨ *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *AUDIOSTICKER & Enhancers*`,
        `• Syntax: Reply/attach an image + \`${prefix}${clean}\``,
        `• Purpose: Applies HD Upscale Preset #${num} (Lanczos3 resampling + tuned sharpening, contrast & color grading) and delivers both preview & HD file.`,
        `• Roman Urdu: Photo ko Preset #${num} ke mutabiq HD upscale aur crisp banata hai.`,
        `• Example: \`${prefix}${clean}\` (with image attached)`,
      ].join("\n"),
    };
  }

  if (/^font([1-9]|[1-9]\d|10[0-5])$/.test(clean)) {
    const num = clean.replace("font", "");
    return {
      found: true,
      command: clean,
      text: [
        `🔤 *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *ILLUSIONIST Fonts (105 Styles)*`,
        `• Syntax: \`${prefix}${clean} <your text>\``,
        `• Purpose: Transforms your input text using Unicode Typography Style #${num} with decorative styling ready to copy-paste.`,
        `• Roman Urdu: Text ko Style #${num} ke fancy font aur design mein convert karta hai.`,
        `• Example: \`${prefix}${clean} Aladdin MD79\``,
      ].join("\n"),
    };
  }

  if (/^sound([2-9]|1[0-6])?$/.test(clean)) {
    const num = clean === "sound" ? "1" : clean.replace("sound", "");
    return {
      found: true,
      command: clean,
      text: [
        `🔊 *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *SOUND Voice Note Pack (16)*`,
        `• Syntax: \`${prefix}${clean}\``,
        `• Purpose: Generates Sound FX Preset #${num} encoded as a real WhatsApp OGG Opus Voice Note (PTT).`,
        `• Roman Urdu: Sound effect #${num} ko WhatsApp Voice Note ki shakal mein send karta hai.`,
        `• Example: \`${prefix}${clean}\``,
      ].join("\n"),
    };
  }

  const audioVoices = new Set([
    "bass", "deep", "smooth", "fat", "tupai", "blown", "radio", "robot",
    "chipmunk", "nightcore", "earrape", "reverse", "slow", "fast", "baby",
    "demon", "tomp3", "toptt",
  ]);
  if (audioVoices.has(clean)) {
    return {
      found: true,
      command: clean,
      text: [
        `🎙️ *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *Audio & Voice Effects*`,
        `• Syntax: Reply to any voice note, audio, or video with \`${prefix}${clean}\``,
        `• Purpose: Applies the *${clean.toUpperCase()}* DSP filter and sends the result as a ${clean === "tomp3" ? "standard MP3 audio file" : "playable WhatsApp Voice Note (PTT)"}.`,
        `• Roman Urdu: Kisi voice/audio par reply karke \`${prefix}${clean}\` likhein to awaz change ho kar Voice Note send ho jati hai.`,
        `• Example: \`${prefix}${clean}\` (reply to voice note)`,
      ].join("\n"),
    };
  }

  const illusionAnim = new Set([
    "diviner", "seer", "prophet", "astral", "medium", "telepath", "chumi", "loading",
    "cd", "type", "spinner", "rocket", "clock", "fing", "happy", "heart", "angry",
    "sad", "shy", "moon", "confused", "nikal",
  ]);
  if (illusionAnim.has(clean)) {
    return {
      found: true,
      command: clean,
      text: [
        `🪄 *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *ILLUSIONIST*`,
        `• Syntax: \`${prefix}${clean} [name or text]\``,
        `• Purpose: Runs an interactive multi-frame WhatsApp visual animation / reaction sequence for *${clean.toUpperCase()}*.`,
        `• Roman Urdu: Chat mein live multi-step animation aur *${clean}* effect chalata hai.`,
        `• Example: \`${prefix}${clean} Team 7T9\``,
      ].join("\n"),
    };
  }

  const rpgTools = new Set([
    "earthquake", "tsunami", "volcano", "tornado", "hurricane", "alieninvasion", "zombie",
    "vampire", "werewolf", "wizardmagic", "fairy", "mermaid", "dragonfire", "phoenix",
    "pegasus", "centaur", "griffin", "cyborg", "ninja", "samurai", "viking", "pirate",
    "knight", "gladiator", "spartan", "pharaoh", "mayan", "atlantis", "olympus", "valhalla",
    "shaman", "witchspell", "necromancer", "alchemist", "monk", "yogi", "guru", "sage",
    "mystic", "oracle", "sorcerer", "enchanter", "conjurer",
  ]);
  if (rpgTools.has(clean)) {
    return {
      found: true,
      command: clean,
      text: [
        `⚔️ *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *TOOLS — Fantasy & Disaster Cards*`,
        `• Syntax: \`${prefix}${clean} [hero or target name]\``,
        `• Purpose: Forges a collectible *${clean.toUpperCase()}* visual emblem card PNG with RPG combat stats and lore.`,
        `• Roman Urdu: *${clean.toUpperCase()}* theme ka visual RPG card aur power stats bana kar bhejta hai.`,
        `• Example: \`${prefix}${clean} Mustafa King\``,
      ].join("\n"),
    };
  }

  const studioFx = new Set([
    "duotone", "vignette", "emboss", "sharpenpro", "asciiart", "pixelart", "watermark",
    "collagegrid", "polaroid", "glitchimg", "thermal", "nightvision", "sketch", "oilpaint",
    "comicbook", "neonframe", "shipcard", "rankcard", "levelup", "welcomeimg", "byeimg", "pollcard",
  ]);
  if (studioFx.has(clean)) {
    return {
      found: true,
      command: clean,
      text: [
        `🎭 *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *Studio FX & Cards*`,
        `• Syntax: \`${prefix}${clean} [text / attach image if photo filter]\``,
        `• Purpose: Applies the *${clean.toUpperCase()}* Studio FX filter or renders a custom graphic card PNG.`,
        `• Roman Urdu: Photo par *${clean}* filter lagata hai ya stylish graphic card design karta hai.`,
        `• Example: \`${prefix}${clean} Team 7T9\``,
      ].join("\n"),
    };
  }

  const attitudeFunSet = new Set([
    "aura", "swag", "sigma", "savage", "flex", "kingmode", "queenmode", "boss",
    "respect", "ego", "attitude", "hatercheck", "loyalty", "vibe", "drip", "legend",
    "beastmode", "chill", "alpha", "slay", "toxic", "villain", "mainchar", "nomercy",
  ]);
  if (attitudeFunSet.has(clean)) {
    return {
      found: true,
      command: clean,
      text: [
        `🔥 *Command Guide: \`${prefix}${clean}\`*`,
        `• Category: *Fun & Attitude (24 Commands)*`,
        `• Syntax: \`${prefix}${clean} [target name]\``,
        `• Purpose: Generates a punchy *${clean.toUpperCase()}* meter, royal status card, or savage attitude drop for any target.`,
        `• Roman Urdu: Kisi dost ya apne liye heavy *${clean.toUpperCase()}* meter aur attitude card banata hai.`,
        `• Example: \`${prefix}${clean} Mustafa\``,
      ].join("\n"),
    };
  }

  // Fallback smart generic help
  return {
    found: true,
    command: clean,
    text: [
      `🔎 *Command Info: \`${prefix}${clean}\`*`,
      `• Usage: Send \`${prefix}${clean}\` alone or followed by your text/URL, or attach media if it's a photo/video/audio tool.`,
      `• Tip: Most commands instantly reply with exact usage hints if you send \`${prefix}${clean}\` without arguments.`,
      `• Full List: Send \`${prefix}menu\` or inspect all commands in the Web Command Catalog.`,
    ].join("\n"),
  };
}

export function buildMainFeaturesBlock(): string {
  return [
    `*✨ MAIN FEATURES:*`,
    `• 👁️ *View Once* Photos & Videos Save ✅ (\`.vv\`)`,
    `• 🛡️ *Anti-Delete* Messages & Media ✅ (\`.antidelete on\`)`,
    `• 😍 WhatsApp *Premium Stickers* FREE ✅ (\`.sticker\`)`,
    `• 🎙️ *Audio Sticker* Maker ✅ (\`.audiosticker\` / \`.stickerv\`)`,
    `• ⚡ *Buttons & Poll Vote* Support ✅ (\`.poll\`)`,
    `• 🎬 *Movie & Video* Download ✅ (\`.down\` / \`.movie\`)`,
    `• 🖼️ *Full Size* Profile Picture Upload ✅ (\`.setdp\`)`,
    `• 📦 *Auto APK* Downloader ✅ (\`.apk <app name>\`)`,
    `• 🚀 *Fast & Easy* to Use ✅`,
  ].join("\n");
}

export function buildIxUpdateSectionBlock(): string {
  return [
    `╭━━〔 🚀 *iX UPDATE SECTION* 〕━━╮`,
    `┃ 🎬 Movie & Entertainment Tools`,
    `┃ 📥 Social Media Downloaders`,
    `┃ 🎵 Music & Media Downloads`,
    `┃ 🔄 Media Converters & 16x Upscalers`,
    `┃ 🎨 30 Heavy Free AI/Studio Image Generators`,
    `┃ 🎮 Games & Fun Commands (\`.gamehub\`)`,
    `┃ 🤖 Smart Auto Reply System`,
    `┃ ▶️ Automated Channel Commands (MiNi REACTOR)`,
    `┃ 👁️ View-Once Tools (\`.vv\` & \`.antionce\`)`,
    `┃ 🗑️ Deleted Message Recovery (\`.antidelete\`)`,
    `┃ ✏️ Edited Message Recovery (\`.antiedit\`)`,
    `┃ 🪄 130+ Illusionist Fonts & Live Animations`,
    `┃ 🔊 16 Sound Voice Notes & 43 RPG Tools`,
    `┃ ⚙️ Advanced WhatsApp Utilities & Explanations`,
    `┃ 🔥 And many more powerful features...`,
    `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
  ].join("\n");
}

export async function handleChannelAndApkCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, args, settings, user } = ctx;
  const prefix = settings.prefix || ".";

  // =========================================================================
  // 1. .MD7T9 — Bot DP + Different Randomized Phonk Voice Note (PTT) every time
  // =========================================================================
  if (command === "md7t9" || command === "7t9") {
    const [bannerDataUrl, phonk] = await Promise.all([
      getMenuBannerDataUrl(settings),
      getRandomPhonkVoiceNoteDataUrl(),
    ]);
    const botTitle = toSmallCaps(settings.bot_name || "ALADDIN MD 79");
    return {
      category: "System",
      skipEnvelope: true,
      imageDataUrl: bannerDataUrl,
      audioDataUrl: phonk.audioDataUrl,
      isVoiceNote: true,
      reply: [
        `╭━━〔 👑 *${botTitle} · 7T9 DROP* 〕━━╮`,
        `┃ 🎧 *Phonk Voice Note:* ${phonk.trackTitle}`,
        `┃ 🎙️ *Format:* OGG Opus PTT (Har bar naya Phonk!)`,
        `┃ 🪐 *Team:* TEAM 7T9 🚩`,
        `┃ 💎 *Owners:* LAIBA QUEEN & MUSTAFA KING`,
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
      ].join("\n"),
      ctaButton: {
        label: "JOIN OFFICIAL CHANNEL 🔔",
        url: OFFICIAL_CHANNEL_URL,
      },
    };
  }

  // =========================================================================
  // 2. .FEATURES / .UPDATES / .EXPLAIN
  // =========================================================================
  if (command === "features" || command === "mainfeatures") {
    const bannerDataUrl = await getMenuBannerDataUrl(settings);
    return {
      category: "System",
      skipEnvelope: true,
      imageDataUrl: bannerDataUrl,
      reply: `${buildMainFeaturesBlock()}\n\n${buildIxUpdateSectionBlock()}`,
      ctaButton: {
        label: "JOIN OFFICIAL CHANNEL 🔔",
        url: OFFICIAL_CHANNEL_URL,
      },
    };
  }

  if (command === "updates" || command === "ixupdate" || command === "changelog") {
    return {
      category: "System",
      reply: buildIxUpdateSectionBlock(),
      ctaButton: {
        label: "VIEW OFFICIAL CHANNEL 🔔",
        url: OFFICIAL_CHANNEL_URL,
      },
    };
  }

  if (command === "explain" || command === "cmdinfo" || command === "usage") {
    const info = buildCommandExplanation(rawArgs, prefix);
    return {
      category: "System",
      status: info.found ? "complete" : "error",
      reply: info.text,
    };
  }

  // =========================================================================
  // 3. .APK — Real Android APK Search + Auto Document Delivery
  // =========================================================================
  if (command === "apk" || command === "apkdl" || command === "app") {
    const query = rawArgs.trim();
    if (!query) {
      return {
        category: "Tools",
        status: "error",
        reply: [
          `📦 *Auto APK Downloader*`,
          `• Usage: \`${prefix}apk <app name>\``,
          `• Example: \`${prefix}apk WhatsApp Messenger\``,
          `• Note: Apps <= 25 MB are sent directly as an installable \`.apk\` file; larger APKs include a verified fast download link.`,
        ].join("\n"),
      };
    }

    try {
      const apiUrl = `https://ws75.aptoide.com/api/7/apps/search/query=${encodeURIComponent(
        query
      )}/limit=5`;
      const res = await fetchWithTimeout(apiUrl, { timeoutMs: 12000 });
      if (!res.ok) {
        throw new Error(`APK catalog returned HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        datalist?: { list?: AptoideAppItem[] };
      };
      const items = (json.datalist?.list || []).filter(
        (item) => item.file?.path || item.file?.path_alt
      );
      if (items.length === 0) {
        return {
          category: "Tools",
          status: "error",
          reply: `⚠️ No verified APK found for "*${query}*". Try a different app name (e.g. \`${prefix}apk Telegram\`).`,
        };
      }

      const app = items[0];
      const apkUrl = app.file?.path || app.file?.path_alt || "";
      if (!apkUrl || !isSafePublicUrl(apkUrl)) {
        return {
          category: "Tools",
          status: "error",
          reply: `⚠️ APK download link could not be validated safely for "*${query}*".`,
        };
      }

      const sizeBytes = Number(app.file?.filesize || app.size || 0);
      const sizeMb = sizeBytes > 0 ? (sizeBytes / (1024 * 1024)).toFixed(2) : "Unknown";
      const canAttachDirect = sizeBytes > 0 && sizeBytes <= 25 * 1024 * 1024;
      const appTitle = app.name || query;
      const pkg = app.package || "app.android.apk";
      const ver = app.file?.vername || "Latest";
      const rating = app.stats?.rating?.avg ? app.stats.rating.avg.toFixed(1) : "N/A";
      const safeSlug = appTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 40) || "app";

      let iconDataUrl: string | undefined;
      if (app.icon && isSafePublicUrl(app.icon)) {
        try {
          const iconRes = await fetchWithTimeout(app.icon, { timeoutMs: 5000 });
          if (iconRes.ok) {
            const arr = await iconRes.arrayBuffer();
            if (arr.byteLength > 0 && arr.byteLength <= 2 * 1024 * 1024) {
              const ct = (iconRes.headers.get("content-type") || "image/png").split(";")[0];
              iconDataUrl = `data:${ct};base64,${Buffer.from(arr).toString("base64")}`;
            }
          }
        } catch {
          // Optional icon
        }
      }

      return {
        category: "Tools",
        imageDataUrl: iconDataUrl,
        fileDataUrl: canAttachDirect ? apkUrl : undefined,
        fileName: canAttachDirect ? `${safeSlug}-${ver}.apk` : undefined,
        ctaButton: {
          label: `DOWNLOAD ${appTitle.slice(0, 18).toUpperCase()} APK`,
          url: apkUrl,
        },
        reply: [
          `📦 *APK Package Found — ${appTitle}*`,
          `• Package: \`${pkg}\``,
          `• Version: *${ver}*`,
          `• Size: *${sizeMb} MB*`,
          `• Rating: ⭐ ${rating}`,
          canAttachDirect
            ? `• Delivery: ✅ Sending actual \`.apk\` file automatically below!`
            : `• Delivery: ⚠️ File exceeds 25 MB inline cap — tap the Download button below for direct APK download.`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Tools",
        status: "error",
        reply: `⚠️ APK lookup failed: ${err instanceof Error ? err.message : "Catalog error"}`,
      };
    }
  }

  // =========================================================================
  // 3B. .APK2 & .GAMEAPK — Direct APK Delivery (<=100MB) & Under-500MB Game Finder
  // =========================================================================
  if (command === "apk2" || command === "gameapk") {
    const isGameMode = command === "gameapk";
    const query = rawArgs.trim();
    if (!query) {
      return {
        category: "Tools",
        status: "error",
        reply: isGameMode
          ? [
              `🎮 *Game APK Finder (< 500 MB Only)*`,
              `• Usage: \`${prefix}gameapk <game name>\``,
              `• Example: \`${prefix}gameapk Subway Surfers\``,
              `• Rule: Only games strictly under *500 MB* are matched (<= 100 MB auto-send directly as \`.apk\` file!).`,
            ].join("\n")
          : [
              `📦 *APK Pro Downloader (.apk2)*`,
              `• Usage: \`${prefix}apk2 <app name>\``,
              `• Example: \`${prefix}apk2 WhatsApp\``,
              `• Delivery: Sends installable \`.apk\` directly in chat up to *100 MB* (or instant button for larger apps).`,
            ].join("\n"),
      };
    }

    try {
      const limit = isGameMode ? 18 : 8;
      const apiUrl = `https://ws75.aptoide.com/api/7/apps/search/query=${encodeURIComponent(
        query
      )}/limit=${limit}`;
      const res = await fetchWithTimeout(apiUrl, { timeoutMs: 12000 });
      if (!res.ok) {
        throw new Error(`APK catalog returned HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        datalist?: { list?: AptoideAppItem[] };
      };
      const allValid = (json.datalist?.list || []).filter(
        (item) =>
          (item.file?.path || item.file?.path_alt) &&
          isSafePublicUrl(item.file?.path || item.file?.path_alt || "")
      );

      if (allValid.length === 0) {
        return {
          category: "Tools",
          status: "error",
          reply: `⚠️ No verified ${isGameMode ? "Game" : "APK"} found for "*${query}*". Try another title.`,
        };
      }

      const FIVE_HUNDRED_MB = 500 * 1024 * 1024;
      const ONE_HUNDRED_MB = 100 * 1024 * 1024;

      let chosen: AptoideAppItem | undefined;
      if (isGameMode) {
        const under500 = allValid.filter((item) => {
          const sz = Number(item.file?.filesize || item.size || 0);
          return sz > 0 && sz < FIVE_HUNDRED_MB;
        });
        if (under500.length === 0) {
          return {
            category: "Tools",
            status: "error",
            reply: `⚠️ All matching builds for "*${query}*" exceed the *500 MB* limit (or size unavailable). Try a lighter game under 500 MB!`,
          };
        }
        chosen =
          under500.find((i) =>
            /(game|play|craft|racing|run|surf|clash|ludo|chess|pubg|free|arena)/i.test(
              `${i.name || ""} ${i.store?.name || ""} ${i.package || ""}`
            )
          ) || under500[0];
      } else {
        chosen = allValid[0];
      }

      const apkUrl = chosen.file?.path || chosen.file?.path_alt || "";
      const sizeBytes = Number(chosen.file?.filesize || chosen.size || 0);
      const sizeMb = sizeBytes > 0 ? (sizeBytes / (1024 * 1024)).toFixed(2) : "Unknown";
      const canAttachDirect = sizeBytes > 0 && sizeBytes <= ONE_HUNDRED_MB;
      const appTitle = chosen.name || query;
      const pkg = chosen.package || "app.android.apk";
      const ver = chosen.file?.vername || "Latest";
      const rating = chosen.stats?.rating?.avg ? chosen.stats.rating.avg.toFixed(1) : "N/A";
      const safeSlug =
        appTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 40) || "app";

      let iconDataUrl: string | undefined;
      if (chosen.icon && isSafePublicUrl(chosen.icon)) {
        try {
          const iconRes = await fetchWithTimeout(chosen.icon, { timeoutMs: 5000 });
          if (iconRes.ok) {
            const arr = await iconRes.arrayBuffer();
            if (arr.byteLength > 0 && arr.byteLength <= 2 * 1024 * 1024) {
              const ct = (iconRes.headers.get("content-type") || "image/png").split(";")[0];
              iconDataUrl = `data:${ct};base64,${Buffer.from(arr).toString("base64")}`;
            }
          }
        } catch {
          // Optional icon
        }
      }

      return {
        category: "Tools",
        imageDataUrl: iconDataUrl,
        fileDataUrl: canAttachDirect ? apkUrl : undefined,
        fileName: canAttachDirect ? `${safeSlug}-${ver}.apk` : undefined,
        ctaButton: {
          label: `DOWNLOAD ${appTitle.slice(0, 16).toUpperCase()} APK`,
          url: apkUrl,
        },
        reply: [
          isGameMode
            ? `🎮 *Game APK (< 500 MB Verified) — ${appTitle}*`
            : `📦 *APK2 Pro Match — ${appTitle}*`,
          `• Package: \`${pkg}\``,
          `• Version: *${ver}*`,
          `• Size: *${sizeMb} MB*${isGameMode ? " ✅ (< 500 MB)" : ""}`,
          `• Rating: ⭐ ${rating}`,
          canAttachDirect
            ? `• Delivery: ✅ Sending installable \`.apk\` file directly in chat!`
            : `• Delivery: 📲 File is ${sizeMb} MB (> 100 MB WhatsApp doc cap) — tap Download button below for instant APK!`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Tools",
        status: "error",
        reply: `⚠️ ${isGameMode ? "Game" : "APK2"} lookup failed: ${err instanceof Error ? err.message : "Catalog error"}`,
      };
    }
  }

  // =========================================================================
  // 4. MiNi REACTOR (.chreact, .chset, .chinsta, .chsong, .chplay, .chvideo, .chfacebook, .chtiktok)
  // =========================================================================
  if (command === "chreact" || command === "channelreact") {
    const canControl =
      Boolean(ctx.isSessionHost) ||
      ctx.channel === "simulator" ||
      isPrivileged(user, ctx.isAdminSession);
    if (!canControl) {
      return {
        category: "MiNi REACTOR",
        status: "error",
        reply: "⛔ Only the linked WhatsApp host or Owner/Admin can toggle `.chreact`.",
      };
    }

    const arg0 = (args[0] || "status").trim();
    const argLower = arg0.toLowerCase();
    const linkMatch = rawArgs.match(/https?:\/\/(?:chat\.)?whatsapp\.com\/channel\/[A-Za-z0-9_-]+|[0-9]+@newsletter/i);
    const providedLink = linkMatch ? linkMatch[0] : "";

    if (argLower === "off" || argLower === "disable") {
      await setSetting("chreact_enabled", "false");
      return {
        category: "MiNi REACTOR",
        reply: `🛑 *MiNi REACTOR — Channel Auto React: OFF*`,
      };
    }

    // If user passed a channel invite link directly (e.g. `.chreact https://whatsapp.com/channel/...` or `.chreact on https://...`)
    if (providedLink || argLower === "on" || argLower === "enable") {
      const targetChannel = providedLink || (settings.chreact_target_channel || "").trim();
      if (!targetChannel) {
        await setSetting("chreact_enabled", "false");
        return {
          category: "MiNi REACTOR",
          status: "error",
          reply: [
            `⚠️ *Target Channel Link Required!*`,
            `• \`.chreact\` ab sirf *aapke diye gaye Channel Link* par chalta hai jahan aap *OWNER ya ADMIN* hon.`,
            `• Pehle apna channel link set karein:`,
            `\`${prefix}chreact https://whatsapp.com/channel/YOUR_CHANNEL_CODE\``,
          ].join("\n"),
        };
      }

      const check = await verifyChannelAdminAccess(targetChannel);
      if (!check.ok || !check.channelJid) {
        await setSetting("chreact_enabled", "false");
        return {
          category: "MiNi REACTOR",
          status: "error",
          reply: [
            `⛔ *Channel Verification Failed*`,
            `• ${check.error || "Connected WhatsApp account must be OWNER or ADMIN of this exact channel."}`,
            `• Security Lock: \`.chreact\` will NOT react on channels where you are only a subscriber/follower.`,
          ].join("\n"),
        };
      }

      await setSetting("chreact_target_channel", targetChannel);
      await setSetting("chreact_target_jid", check.channelJid);
      await setSetting("chreact_enabled", "true");
      return {
        category: "MiNi REACTOR",
        reply: [
          `⚡ *MiNi REACTOR — Verified Admin Auto React: ON ✅*`,
          `• Channel: *${check.channelName || targetChannel}*`,
          `• Channel JID: \`${check.channelJid}\``,
          `• Verified Role: *${check.role || "ADMIN"}* (${check.adminSessionsCount || 1} admin session(s))`,
          `• Security: Strictly locked to THIS channel only — kisi aur channel par react nahi hoga!`,
        ].join("\n"),
      };
    }

    const currentOn = settings.chreact_enabled === "true";
    return {
      category: "MiNi REACTOR",
      reply: [
        `⚡ *MiNi REACTOR Status*`,
        `• Auto Channel Reactions: *${currentOn ? "ON ✅" : "OFF"}*`,
        `• Locked Channel Link: ${settings.chreact_target_channel || "_Not configured_"}`,
        `• Locked Channel JID: ${settings.chreact_target_jid || "_None_"}`,
        `• Enable with Verification: \`${prefix}chreact <your channel link>\``,
        `• Turn Off: \`${prefix}chreact off\``,
        `• Rule: Strictly reacts ONLY inside the configured channel where your connected WhatsApp is OWNER/ADMIN.`,
      ].join("\n"),
    };
  }

  if (command === "chset" || command === "setchannel") {
    const canControl =
      Boolean(ctx.isSessionHost) ||
      ctx.channel === "simulator" ||
      isPrivileged(user, ctx.isAdminSession);
    if (!canControl) {
      return {
        category: "MiNi REACTOR",
        status: "error",
        reply: "⛔ Only the linked WhatsApp host or Owner/Admin can configure `.chset`.",
      };
    }
    const val = rawArgs.trim();
    if (!val) {
      return {
        category: "MiNi REACTOR",
        reply: [
          `📢 *Channel Auto-Post & Reactor Configuration*`,
          `• Current Link: ${settings.chreact_target_channel || "None"}`,
          `• Current JID: ${settings.chreact_target_jid || "None"}`,
          `• Set & Verify Channel: \`${prefix}chset ${OFFICIAL_CHANNEL_URL}\``,
          `• Clear Target: \`${prefix}chset clear\``,
        ].join("\n"),
      };
    }
    if (val.toLowerCase() === "clear" || val.toLowerCase() === "off") {
      await setSetting("chreact_target_channel", "");
      await setSetting("chreact_target_jid", "");
      await setSetting("chreact_enabled", "false");
      return {
        category: "MiNi REACTOR",
        reply: "🧹 Target WhatsApp Channel cleared & `.chreact` turned OFF.",
      };
    }

    const check = await verifyChannelAdminAccess(val);
    if (!check.ok || !check.channelJid) {
      return {
        category: "MiNi REACTOR",
        status: "error",
        reply: `⛔ *Channel Admin Check Failed:* ${
          check.error || "You must be OWNER or ADMIN of the channel to bind it."
        }`,
      };
    }

    await setSetting("chreact_target_channel", val);
    await setSetting("chreact_target_jid", check.channelJid);
    return {
      category: "MiNi REACTOR",
      reply: `✅ Target Channel Verified & Locked:\n• Channel: *${check.channelName || val}*\n• JID: \`${check.channelJid}\`\n• Role: *${check.role}*\n\nAb \`${prefix}chreact on\` aur \`.ch*\` commands sirf isi verified channel par kaam karein ge!`,
    };
  }

  if (command === "chsong" || command === "chplay") {
    if (!rawArgs.trim()) {
      return {
        category: "MiNi REACTOR",
        status: "error",
        reply: `🎵 *Channel Music Dispatcher*\n• Usage: \`${prefix}${command} <song name>\`\n• Example: \`${prefix}${command} Passo Bem Solto\``,
      };
    }
    const mapped = await handleMusicCommand({
      ...ctx,
      command: command === "chsong" ? "song" : "play",
    });
    if (!mapped) return null;

    const channelPostText = [
      `╭━━〔 ⚡ *MiNi REACTOR · CHANNEL AUDIO* 〕━━╮`,
      mapped.reply,
      `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
      `🔔 *Official Channel:* ${OFFICIAL_CHANNEL_URL}`,
    ].join("\n");

    let publishedNote = "";
    if (settings.chreact_target_channel && ctx.channel !== "simulator") {
      const pub = await publishToConfiguredChannel({
        text: channelPostText,
        audioDataUrl: mapped.audioDataUrl,
        imageDataUrl: mapped.imageDataUrl,
      });
      publishedNote = pub.ok
        ? `\n\n✅ *Published to Channel:* \`${pub.channelJid}\``
        : `\n\nℹ️ *Channel Auto-Post Skipped:* ${pub.error}`;
    }

    return {
      ...mapped,
      category: "MiNi REACTOR",
      skipEnvelope: true,
      reply: `${channelPostText}${publishedNote}`,
      ctaButton: {
        label: "JOIN OFFICIAL CHANNEL 🔔",
        url: OFFICIAL_CHANNEL_URL,
      },
    };
  }

  if (
    command === "chinsta" ||
    command === "chvideo" ||
    command === "chfacebook" ||
    command === "chtiktok"
  ) {
    const platformMap: Record<string, string> = {
      chinsta: "Instagram",
      chvideo: "Universal Video",
      chfacebook: "Facebook",
      chtiktok: "TikTok",
    };
    const label = platformMap[command];
    const urlMatch = rawArgs.trim().match(/https?:\/\/\S+/i);
    const targetUrl = urlMatch ? urlMatch[0] : "";

    if (!targetUrl || !isSafePublicUrl(targetUrl)) {
      return {
        category: "MiNi REACTOR",
        status: "error",
        reply: [
          `▶️ *MiNi REACTOR — ${label} Channel Post*`,
          `• Usage: \`${prefix}${command} <public ${label} URL>\``,
          `• Example: \`${prefix}${command} https://www.tiktok.com/@scout2015/video/6718335390845095173\``,
        ].join("\n"),
      };
    }

    const media = await resolveUniversalVideo(targetUrl);
    if (!media) {
      return {
        category: "MiNi REACTOR",
        status: "error",
        reply: `⚠️ Could not extract public ${label} video from that URL. Ensure the post is public.`,
      };
    }

    const postText = [
      `╭━━〔 ⚡ *MiNi REACTOR · ${media.platform.toUpperCase()} DROP* 〕━━╮`,
      `┃ 🎬 *Title:* ${media.title}`,
      media.author ? `┃ 👤 *Creator:* ${media.author}` : "",
      media.quality ? `┃ ✨ *Quality:* ${media.quality}` : "",
      `┃ 🔔 *Channel:* ${OFFICIAL_CHANNEL_URL}`,
      `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯`,
      `🔥 *Super Advance Updated Now ✅*`,
    ]
      .filter(Boolean)
      .join("\n");

    let publishedNote = "";
    if (settings.chreact_target_channel && ctx.channel !== "simulator") {
      const pub = await publishToConfiguredChannel({
        text: postText,
        videoDataUrl: media.videoUrl,
      });
      publishedNote = pub.ok
        ? `\n\n✅ *Published to Channel:* \`${pub.channelJid}\``
        : `\n\nℹ️ *Channel Auto-Post Skipped:* ${pub.error}`;
    }

    return {
      category: "MiNi REACTOR",
      skipEnvelope: true,
      videoDataUrl: media.videoUrl,
      reply: `${postText}${publishedNote}`,
      ctaButton: {
        label: "JOIN OFFICIAL CHANNEL 🔔",
        url: OFFICIAL_CHANNEL_URL,
      },
    };
  }

  return null;
}
