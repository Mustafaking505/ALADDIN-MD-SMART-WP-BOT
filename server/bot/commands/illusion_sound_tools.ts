import { wrapWords } from "../../services/wrapText.ts";
import crypto from "node:crypto";
import sharp from "sharp";
import { fetchWithTimeout } from "../../config/env.ts";
import {
  buildWavFromPcmOrAudio,
  convertAudioToOggOpus,
} from "../../services/mediaProcessor.ts";
import type { CommandContext, CommandResult } from "../types.ts";

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// =========================================================================
// 1. ILLUSIONIST — 105 Distinct Unicode Font & Ornament Generators (.font1..105 + .font)
// =========================================================================
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const LOWER = "abcdefghijklmnopqrstuvwxyz";
const DIGITS = "0123456789";

interface UnicodeAlphabet {
  upper: string[];
  lower: string[];
  digits?: string[];
}

function cpRange(startUpper: number, startLower: number, startDigit?: number): UnicodeAlphabet {
  return {
    upper: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(startUpper + i)),
    lower: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(startLower + i)),
    digits: startDigit
      ? Array.from({ length: 10 }, (_, i) => String.fromCodePoint(startDigit + i))
      : undefined,
  };
}

function applyAlphabet(text: string, alpha: UnicodeAlphabet): string {
  let out = "";
  for (const ch of text) {
    const uIdx = UPPER.indexOf(ch);
    if (uIdx !== -1) {
      out += alpha.upper[uIdx] || ch;
      continue;
    }
    const lIdx = LOWER.indexOf(ch);
    if (lIdx !== -1) {
      out += alpha.lower[lIdx] || ch;
      continue;
    }
    if (alpha.digits) {
      const dIdx = DIGITS.indexOf(ch);
      if (dIdx !== -1) {
        out += alpha.digits[dIdx] || ch;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

const SMALL_CAPS_MAP: Record<string, string> = {
  a: "ᴀ", b: "ʙ", c: "ᴄ", d: "ᴅ", e: "ᴇ", f: "ғ", g: "ɢ", h: "ʜ", i: "ɪ",
  j: "ᴊ", k: "ᴋ", l: "ʟ", m: "ᴍ", n: "ɴ", o: "ᴏ", p: "ᴘ", q: "ǫ", r: "ʀ",
  s: "s", t: "ᴛ", u: "ᴜ", v: "ᴠ", w: "ᴡ", x: "x", y: "ʏ", z: "ᴢ",
  "0": "𝟶", "1": "𝟷", "2": "𝟸", "3": "𝟹", "4": "𝟺", "5": "𝟻", "6": "𝟼",
  "7": "𝟽", "8": "𝟾", "9": "𝟿",
};

const SUPERSCRIPT_ALPHA: UnicodeAlphabet = {
  upper: [..."ᴬᴮᶜᴰᴱᶠᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᵠᴿˢᵀᵁⱽᵂˣʸᶻ"],
  lower: [..."ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖqʳˢᵗᵘᵛʷˣʸᶻ"],
  digits: [..."⁰¹²³⁴⁵⁶⁷⁸⁹"],
};

const CIRCLED_ALPHA = cpRange(0x24b6, 0x24d0);
const FULLWIDTH_ALPHA = cpRange(0xff21, 0xff41, 0xff10);
const BOLD_ALPHA = cpRange(0x1d400, 0x1d41a, 0x1d7ce);
const ITALIC_ALPHA: UnicodeAlphabet = {
  upper: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1d434 + i)),
  lower: Array.from({ length: 26 }, (_, i) => (i === 7 ? "ℎ" : String.fromCodePoint(0x1d44e + i))),
};
const BOLD_ITALIC_ALPHA = cpRange(0x1d468, 0x1d482);
const SCRIPT_ALPHA: UnicodeAlphabet = {
  upper: [..."𝒜ℬ𝒞𝒟ℰℱ𝒢ℋℐ𝒥𝒦ℒℳ𝒩𝒪𝒫𝒬ℛ𝒮𝒯𝒰𝒱𝒲𝒳𝒴𝒵"],
  lower: [..."𝒶𝒷𝒸𝒹ℯ𝒻ℊ𝒽𝒾𝒿𝓀𝓁𝓂𝓃ℴ𝓅𝓆𝓇𝓈𝓉𝓊𝓋𝓌𝓍𝓎𝓏"],
};
const BOLD_SCRIPT_ALPHA = cpRange(0x1d4d0, 0x1d4ea);
const FRAKTUR_ALPHA: UnicodeAlphabet = {
  upper: [..."𝔄𝔅ℭ𝔇𝔈𝔉𝔊ℌℑ𝔍𝔎𝔏𝔐𝔑𝔒𝔓𝔔ℜ𝔖𝔗𝔘𝔙𝔚𝔛𝔜ℨ"],
  lower: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1d51e + i)),
};
const BOLD_FRAKTUR_ALPHA = cpRange(0x1d56c, 0x1d586);
const DOUBLE_STRUCK_ALPHA: UnicodeAlphabet = {
  upper: [..."𝔸𝔹ℂ𝔻𝔼𝔽𝔾ℍ𝕀𝕁𝕂𝕃𝕄ℕ𝕆ℙℚℝ𝕊𝕋𝕌𝕍𝕎𝕏𝕐ℤ"],
  lower: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1d552 + i)),
  digits: Array.from({ length: 10 }, (_, i) => String.fromCodePoint(0x1d7d8 + i)),
};
const SANS_ALPHA = cpRange(0x1d5a0, 0x1d5ba, 0x1d7e2);
const SANS_BOLD_ALPHA = cpRange(0x1d5d4, 0x1d5ee, 0x1d7ec);
const SANS_ITALIC_ALPHA = cpRange(0x1d608, 0x1d622);
const SANS_BOLD_ITALIC_ALPHA = cpRange(0x1d63c, 0x1d656);
const MONO_ALPHA = cpRange(0x1d670, 0x1d68a, 0x1d7f6);
const SQUARED_ALPHA: UnicodeAlphabet = {
  upper: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1f130 + i)),
  lower: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1f130 + i)),
};
const NEG_CIRCLED_ALPHA: UnicodeAlphabet = {
  upper: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1f150 + i)),
  lower: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1f150 + i)),
};
const NEG_SQUARED_ALPHA: UnicodeAlphabet = {
  upper: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1f170 + i)),
  lower: Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1f170 + i)),
};
const CURSIVE_FLIP_MAP: Record<string, string> = {
  a: "ɐ", b: "q", c: "ɔ", d: "p", e: "ǝ", f: "ɟ", g: "ƃ", h: "ɥ", i: "ᴉ",
  j: "ɾ", k: "ʞ", l: "l", m: "ɯ", n: "u", o: "o", p: "d", q: "b", r: "ɹ",
  s: "s", t: "ʇ", u: "n", v: "ʌ", w: "ʍ", x: "x", y: "ʎ", z: "z",
};

const BASE_FONT_TRANSFORMS: Array<(t: string) => string> = [
  (t) => applyAlphabet(t, BOLD_ALPHA),
  (t) => applyAlphabet(t, ITALIC_ALPHA),
  (t) => applyAlphabet(t, BOLD_ITALIC_ALPHA),
  (t) => applyAlphabet(t, SCRIPT_ALPHA),
  (t) => applyAlphabet(t, BOLD_SCRIPT_ALPHA),
  (t) => applyAlphabet(t, FRAKTUR_ALPHA),
  (t) => applyAlphabet(t, BOLD_FRAKTUR_ALPHA),
  (t) => applyAlphabet(t, DOUBLE_STRUCK_ALPHA),
  (t) => applyAlphabet(t, SANS_ALPHA),
  (t) => applyAlphabet(t, SANS_BOLD_ALPHA),
  (t) => applyAlphabet(t, SANS_ITALIC_ALPHA),
  (t) => applyAlphabet(t, SANS_BOLD_ITALIC_ALPHA),
  (t) => applyAlphabet(t, MONO_ALPHA),
  (t) => applyAlphabet(t, CIRCLED_ALPHA),
  (t) => applyAlphabet(t, FULLWIDTH_ALPHA),
  (t) => applyAlphabet(t, SQUARED_ALPHA),
  (t) => applyAlphabet(t, NEG_CIRCLED_ALPHA),
  (t) => applyAlphabet(t, NEG_SQUARED_ALPHA),
  (t) => applyAlphabet(t, SUPERSCRIPT_ALPHA),
  (t) => t.toLowerCase().split("").map((c) => SMALL_CAPS_MAP[c] ?? c).join(""),
  (t) => t.toLowerCase().split("").reverse().map((c) => CURSIVE_FLIP_MAP[c] ?? c).join(""),
];

const FONT_WRAPPERS: Array<[string, string]> = [
  ["", ""],
  ["👑 ", " 👑"],
  ["⚡ ", " ⚡"],
  ["꧁༒ ", " ༒꧂"],
  ["『 ", " 』"],
  ["【 ", " 】"],
  ["★彡 ", " 彡★"],
  ["༺ ", " ༻"],
  ["❖ ", " ❖"],
  ["✦ ", " ✦"],
  ["🔥 ", " 🔥"],
  ["💎 ", " 💎"],
];

function renderFontStyle(styleIndex: number, text: string): string {
  const zero = Math.max(0, styleIndex - 1);
  const baseFn = BASE_FONT_TRANSFORMS[zero % BASE_FONT_TRANSFORMS.length];
  const wrapIdx = Math.floor(zero / BASE_FONT_TRANSFORMS.length) % FONT_WRAPPERS.length;
  const spaced = zero >= 63 ? baseFn(text).split("").join("·") : baseFn(text);
  const [pre, post] = FONT_WRAPPERS[wrapIdx];
  return `${pre}${spaced}${post}`;
}

// =========================================================================
// 2. SOUND PACK — 16 Distinct DSP Sound Effects -> OGG Opus Voice Notes (PTT)
// =========================================================================
const SOUND_PRESETS: Array<{ title: string; gen: (t: number) => number; dur: number }> = [
  { title: "1. Cyber Laser Cannon", dur: 2.2, gen: (t) => Math.sin(2 * Math.PI * (1400 * Math.exp(-t * 2.8) + 120) * t) * Math.exp(-t * 1.4) * 0.75 },
  { title: "2. 7T9 Phonk Bass Drop", dur: 3.0, gen: (t) => Math.tanh(Math.sin(2 * Math.PI * (46 + 90 * Math.exp(-t * 7)) * t) * 3.0) * Math.exp(-t * 0.8) * 0.8 },
  { title: "3. Tactical Police Siren", dur: 3.0, gen: (t) => Math.sin(2 * Math.PI * (760 + 260 * Math.sin(2 * Math.PI * 2.2 * t)) * t) * 0.55 },
  { title: "4. Retro Arcade Level-Up", dur: 2.0, gen: (t) => {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    const f = notes[Math.min(notes.length - 1, Math.floor(t / 0.25))];
    return (Math.sin(2 * Math.PI * f * t) > 0 ? 0.5 : -0.5) * Math.exp(-(t % 0.25) * 4);
  } },
  { title: "5. Memphis Phonk Cowbell Hit", dur: 2.8, gen: (t) => {
    const step = t % 0.45;
    const f = [392, 440, 349.23, 523.25][Math.floor(t / 0.45) % 4];
    return Math.tanh((Math.sin(2 * Math.PI * f * step) + Math.sin(2 * Math.PI * f * 1.498 * step)) * 1.6) * Math.exp(-step * 9) * 0.65;
  } },
  { title: "6. Thunder Storm Boom", dur: 3.2, gen: (t) => ((Math.random() * 2 - 1) * 0.5 + Math.sin(2 * Math.PI * 52 * t) * 0.5) * Math.exp(-t * 1.1) * 0.85 },
  { title: "7. Quantum Glitch Zap", dur: 2.2, gen: (t) => Math.sin(2 * Math.PI * (220 + (Math.floor(t * 18) % 5) * 310) * t) * (1 - t / 2.2) * 0.6 },
  { title: "8. UFO Alien Warp Beam", dur: 3.0, gen: (t) => Math.sin(2 * Math.PI * (420 + 220 * Math.sin(2 * Math.PI * 6 * t)) * t) * Math.sin(Math.PI * t / 3.0) * 0.65 },
  { title: "9. Royal Victory Fanfare", dur: 2.8, gen: (t) => {
    const chord = t < 0.7 ? [440, 554.37, 659.25] : [523.25, 659.25, 783.99, 1046.5];
    return (chord.reduce((s, f) => s + Math.sin(2 * Math.PI * f * t), 0) / chord.length) * Math.exp(-Math.max(0, t - 0.8) * 1.4) * 0.75;
  } },
  { title: "10. Dragon Roar Sub", dur: 2.8, gen: (t) => Math.tanh((Math.sin(2 * Math.PI * 65 * t) + (Math.random() * 2 - 1) * 0.45) * 2.5) * Math.sin(Math.PI * t / 2.8) * 0.8 },
  { title: "11. Submarine Sonar Ping", dur: 2.6, gen: (t) => {
    const p = t % 1.25;
    return Math.sin(2 * Math.PI * 1120 * p) * Math.exp(-p * 3.8) * 0.75;
  } },
  { title: "12. Emerald Crystal Chime", dur: 2.6, gen: (t) => {
    const freqs = [1046.5, 1318.5, 1567.98, 2093.0];
    return freqs.reduce((s, f, i) => s + Math.sin(2 * Math.PI * f * Math.max(0, t - i * 0.18)) * Math.exp(-Math.max(0, t - i * 0.18) * 3.2) * (t >= i * 0.18 ? 1 : 0), 0) * 0.25;
  } },
  { title: "13. Spartan War Horn", dur: 3.0, gen: (t) => Math.tanh((Math.sin(2 * Math.PI * 110 * t) + 0.5 * Math.sin(2 * Math.PI * 220 * t)) * 1.8) * Math.sin(Math.PI * t / 3.0) * 0.75 },
  { title: "14. Ninja Katana Slash", dur: 1.8, gen: (t) => ((Math.random() * 2 - 1) * Math.exp(-t * 6) * 0.6 + Math.sin(2 * Math.PI * (2400 - 1600 * t) * t) * Math.exp(-t * 4) * 0.4) },
  { title: "15. Cosmic Hyper Portal", dur: 3.0, gen: (t) => Math.sin(2 * Math.PI * (180 + t * 340) * t) * Math.cos(2 * Math.PI * 4 * t) * 0.6 },
  { title: "16. King 7T9 War Drum", dur: 2.8, gen: (t) => {
    const beat = t % 0.55;
    return Math.tanh(Math.sin(2 * Math.PI * (54 + 110 * Math.exp(-beat * 22)) * beat) * 2.6) * Math.exp(-beat * 5.5) * 0.82;
  } },
];

async function generateSoundVoiceNote(presetIdx: number): Promise<{ audioDataUrl: string; title: string }> {
  const preset = SOUND_PRESETS[presetIdx % SOUND_PRESETS.length];
  const sampleRate = 24000;
  const total = Math.round(sampleRate * preset.dur);
  const pcm = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i++) {
    const sample = Math.max(-0.98, Math.min(0.98, preset.gen(i / sampleRate)));
    pcm.writeInt16LE(Math.round(sample * 32767), i * 2);
  }
  const wav = buildWavFromPcmOrAudio(pcm, sampleRate, 1);
  const wavBuf = Buffer.from(wav.dataUrl.split(",")[1] || "", "base64");
  const oggBuf = await convertAudioToOggOpus(wavBuf);
  return {
    audioDataUrl: `data:audio/ogg;base64,${oggBuf.toString("base64")}`,
    title: preset.title,
  };
}

// =========================================================================
// 3. ILLUSIONIST ANIMATED STORIES & EMOTIONS (23 commands)
// =========================================================================
const ILLUSION_ANIMATIONS: Record<string, { title: string; frames: string[]; finalNote: string }> = {
  diviner: { title: "CRYSTAL DIVINER", frames: ["🔮 *Gazing into the astral orb...*", "✨ *Reading 7T9 destiny threads...*", "👁️ *FATE REVEALED:* Massive victory and hidden treasure await you today!"], finalNote: "🔮 Diviner Prophecy Sealed" },
  seer: { title: "MYSTIC SEER", frames: ["🕯️ *Opening Third Eye vision...*", "🌌 *Scanning timeline echoes...*", "👁️ *VISION:* Your next big move succeeds within 48 hours!"], finalNote: "👁️ Seer Vision Complete" },
  prophet: { title: "ORACLE PROPHET", frames: ["📜 *Unrolling ancient emerald scroll...*", "⚡ *Decoding cosmic glyphs...*", "👑 *PROPHECY:* Great respect, loyal allies & unstoppable momentum are locked in!"], finalNote: "📜 Oracle Decree" },
  astral: { title: "ASTRAL PROJECTION", frames: ["🌀 *Detaching consciousness...*", "🌠 *Drifting past Orion Nebula...*", "✨ *ASTRAL LINK:* Mind synchronized at 7T9 Hyper-Frequency!"], finalNote: "🌠 Astral Sync Complete" },
  medium: { title: "SPIRIT MEDIUM", frames: ["🕯️ *Lighting spiritual beacon...*", "🌫️ *Whispers forming in the mist...*", "🔮 *MESSAGE:* Trust your intuition—your hidden rival is already defeated!"], finalNote: "🕯️ Medium Channel Closed" },
  telepath: { title: "TELEPATHIC SCAN", frames: ["🧠 *Locking brainwave frequency...*", "📡 *Decrypting surface thoughts...*", "⚡ *RESULT:* Target is thinking about pizza, memes, and ALADDIN MD79!"], finalNote: "🧠 Telepath Readout" },
  chumi: { title: "VIRTUAL CHUMI", frames: ["😘 *Charging love energy...*", "💋 *Sending flying kiss...*", "💋💖 *MWAHHH!* Super affectionate 7T9 Chumi delivered!"], finalNote: "💋 Chumi Sent" },
  loading: { title: "HYPER LOADING", frames: ["⏳ [██░░░░░░░░] 20%", "⏳ [██████░░░░] 60%", "⚡ [██████████] 100% — ALADDIN MD79 OVERDRIVE LOADED!"], finalNote: "✅ Loaded 100%" },
  cd: { title: "TACTICAL COUNTDOWN", frames: ["💣 *Countdown:* 3️⃣...", "🔥 *Countdown:* 2️⃣...", "💥 *1️⃣ — BOOM! 7T9 SHOCKWAVE DETONATED!*"], finalNote: "💥 Detonation Complete" },
  type: { title: "GHOST TYPEWRITER", frames: ["⌨️ _A... L... A..._", "⌨️ _ALADDIN MD..._", "⚡ *ALADDIN MD𝟽𝟿 — TEAM 7T9 DOMINATES THE MATRIX!*"], finalNote: "⌨️ Transmission Typed" },
  spinner: { title: "QUANTUM SPINNER", frames: ["⠋ *Spinning reactor core...*", "⠴ *Accelerating RPM: 9,400...*", "💫 *TURBO LOCK!* Maximum spin achieved!"], finalNote: "🌀 Spin Complete" },
  rocket: { title: "ORBITAL LAUNCH", frames: ["🚀 *Ignition sequence start... 3.. 2.. 1..*", "🔥 *Liftoff! Clearing stratosphere...*", "🌕 *ORBIT REACHED!* Team 7T9 Flag planted on the Moon!"], finalNote: "🚀 Mission Success" },
  clock: { title: "CHRONO CLOCK", frames: ["🕛 *Tick... Tock...*", "🕒 *Rewinding time dilation...*", `⌚ *CURRENT TIME:* ${new Date().toUTCString()}`], finalNote: "🕒 Chrono Synced" },
  fing: { title: "PHANTOM FINGER", frames: ["✊ *Charging attitude level...*", "😏 *Selecting savage gesture...*", "🖕😎 *100% UNFILTERED ATTITUDE MODE!*"], finalNote: "😎 Savage Mode" },
  happy: { title: "PURE JOY", frames: ["😊 *Smiles detected...*", "🎉 *Boosting dopamine +500%...*", "🥳😄 *SUPER HAPPY VIBES ONLY!* Keep shining!"], finalNote: "🥳 Happy Boost" },
  heart: { title: "HEARTBEAT WAVE", frames: ["🤍 *Warming up...*", "💚💖 *Lub-dub... Lub-dub...*", "❤️‍🔥💘 *OVERFLOWING EMERALD & ROYAL LOVE!*"], finalNote: "❤️‍🔥 Love Sent" },
  angry: { title: "RAGE OVERDRIVE", frames: ["😠 *Pressure rising...*", "😡🔥 *Steam pouring out...*", "🤬💢 *MAXIMUM BEAST RAGE ACTIVATED!* Step back!"], finalNote: "💢 Rage Meter 100%" },
  sad: { title: "RAINY MOOD", frames: ["😔 *Clouds gathering...*", "🌧️ *Rain falling softly...*", "😢💔 *Sending warm comfort & strength—better days are coming!*"], finalNote: "🤍 Stay Strong" },
  shy: { title: "SHY BLUSH", frames: ["🫣 *Hiding behind hands...*", "😳💗 *Blushing uncontrollably...*", "👉👈🥺 *U-um... okay fine, thank you!*"], finalNote: "😳 Shy Mode" },
  moon: { title: "LUNAR PHASES", frames: ["🌑 🌒 🌓", "🌔 🌕 🌖", "🌗 🌘 🌕 *FULL EMERALD BLOOD MOON RISING!*"], finalNote: "🌕 Lunar Cycle" },
  confused: { title: "CONFUSION MATRIX", frames: ["🤨 *Wait a second...*", "😵‍💫 *Brain.exe calculating...*", "🤔❓ *ERROR 404: Makes zero sense yet hilarious!*"], finalNote: "🤔 Confused" },
  nikal: { title: "NIKAL EXPRESS", frames: ["🚪 *Opening VIP exit gate...*", "🧹 *Clearing the runway...*", "🚀 *NIKAL LAUDE! Pehli fursat mein nikal!* 😂"], finalNote: "🚪 Exit Cleared" },
};

// =========================================================================
// 4. TOOLS — 43 Fantasy / Disaster RPG Cards
// =========================================================================
const RPG_TOOLS: Record<string, { cat: string; color1: string; color2: string; accent: string; lore: string }> = {
  earthquake: { cat: "DISASTER", color1: "#1c1208", color2: "#422006", accent: "#f59e0b", lore: "9.4 Magnitude Tectonic Rupture — shatters enemy shields across the arena." },
  tsunami: { cat: "DISASTER", color1: "#021124", color2: "#0c4a6e", accent: "#38bdf8", lore: "300ft Abyssal Tidal Wave — sweeps entire squadrons off the map." },
  volcano: { cat: "DISASTER", color1: "#1f0404", color2: "#7f1d1d", accent: "#f97316", lore: "Molten Obsidian Eruption — rains blazing magma from the summit." },
  tornado: { cat: "DISASTER", color1: "#0a0f18", color2: "#334155", accent: "#94a3b8", lore: "EF-5 Hyper Vortex — uproots fortresses at 310 mph." },
  hurricane: { cat: "DISASTER", color1: "#04161e", color2: "#164e63", accent: "#22d3ee", lore: "Category-5 Super Cyclone — endless tempest eye of devastation." },
  alieninvasion: { cat: "COSMIC", color1: "#021308", color2: "#064e3b", accent: "#4ade80", lore: "Mothership Orbital Fleet — abducts defenses with emerald plasma beams." },
  zombie: { cat: "UNDEAD", color1: "#0c120a", color2: "#1a2e05", accent: "#a3e635", lore: "Midnight Plague Horde — relentless swarm immune to fear." },
  vampire: { cat: "NIGHT", color1: "#17020a", color2: "#4c0519", accent: "#fb7185", lore: "Crimson Blood Sovereign — drains vitality beneath the eclipse." },
  werewolf: { cat: "BEAST", color1: "#111014", color2: "#2e1065", accent: "#c084fc", lore: "Full Moon Alpha Lycan — ferocious claw strikes at sonic speed." },
  wizardmagic: { cat: "ARCANE", color1: "#0b0724", color2: "#312e81", accent: "#818cf8", lore: "Grand Arcane Incantation — bends reality with stardust runes." },
  fairy: { cat: "FAE", color1: "#160721", color2: "#701a75", accent: "#f472b6", lore: "Luminous Glade Enchantress — heals allies with shimmering pixie light." },
  mermaid: { cat: "OCEAN", color1: "#02171b", color2: "#115e59", accent: "#2dd4bf", lore: "Siren of the Deep — commands leviathans with hypnotic song." },
  dragonfire: { cat: "MYTHIC", color1: "#1a0403", color2: "#7c2d12", accent: "#fb923c", lore: "Inferno Wyrm Breath — incinerates armor in liquid gold fire." },
  phoenix: { cat: "MYTHIC", color1: "#1c0502", color2: "#9a3412", accent: "#facc15", lore: "Immortal Ash Rebirth — rises stronger after every defeat." },
  pegasus: { cat: "CELESTIAL", color1: "#081426", color2: "#1e3a8a", accent: "#93c5fd", lore: "Skybound Winged Steed — outruns lightning across the heavens." },
  centaur: { cat: "MYTHIC", color1: "#131607", color2: "#365314", accent: "#bef264", lore: "Wildwood Star Archer — unerring arrows launched at full gallop." },
  griffin: { cat: "MYTHIC", color1: "#171104", color2: "#713f12", accent: "#fde047", lore: "Royal Sky Sentinel — lion strength paired with eagle speed." },
  cyborg: { cat: "CYBER", color1: "#020e12", color2: "#0f172a", accent: "#20c997", lore: "Quantum Exo-Core Unit — 99.9% precision targeting and titanium plating." },
  ninja: { cat: "SHADOW", color1: "#050509", color2: "#18181b", accent: "#ef4444", lore: "Silent Mist Shinobi — strikes unseen before the shadow fades." },
  samurai: { cat: "BLADE", color1: "#120709", color2: "#450a0a", accent: "#fca5a5", lore: "Honor Katana Master — one clean flash decides the duel." },
  viking: { cat: "WARRIOR", color1: "#081018", color2: "#1e293b", accent: "#60a5fa", lore: "Frost-Fjord Berserker — twin battleaxes cleave shield walls." },
  pirate: { cat: "SEA", color1: "#140e06", color2: "#451a03", accent: "#fbbf24", lore: "Dread Sovereign Captain — rules every storm on the seven seas." },
  knight: { cat: "CHIVALRY", color1: "#0b111a", color2: "#1e293b", accent: "#e2e8f0", lore: "Silver Bastion Paladin — unbreakable oath and gleaming broadsword." },
  gladiator: { cat: "ARENA", color1: "#1a0d06", color2: "#7c2d12", accent: "#fdba74", lore: "Colosseum Undefeated Champion — feeds on the roar of 50,000 fans." },
  spartan: { cat: "WARRIOR", color1: "#1a0404", color2: "#7f1d1d", accent: "#fde047", lore: "300 Phalanx Commander — zero retreat, iron discipline." },
  pharaoh: { cat: "ANCIENT", color1: "#171102", color2: "#78350f", accent: "#fcd34d", lore: "Sun Pyramid Sovereign — summons golden scarabs and desert storms." },
  mayan: { cat: "ANCIENT", color1: "#04170e", color2: "#14532d", accent: "#4ade80", lore: "Jade Calendar High Priest — harnesses solar eclipse energy." },
  atlantis: { cat: "SUNKEN", color1: "#02141c", color2: "#0f766e", accent: "#5eead4", lore: "Trident of the Sunken Throne — awakens ancient crystal engines." },
  olympus: { cat: "DIVINE", color1: "#11101d", color2: "#3730a3", accent: "#fde047", lore: "Thunder Peak Citadel — channels lightning bolts from above." },
  valhalla: { cat: "DIVINE", color1: "#090d16", color2: "#312e81", accent: "#38bdf8", lore: "Golden Hall of Champions — eternal feast and fearless glory." },
  shaman: { cat: "SPIRIT", color1: "#04140f", color2: "#065f46", accent: "#34d399", lore: "Totem Spirit Caller — commands wind, earth, and ancestral wolves." },
  witchspell: { cat: "HEX", color1: "#13051f", color2: "#581c87", accent: "#d8b4fe", lore: "Midnight Cauldron Hex — brews emerald elixirs and lunar curses." },
  necromancer: { cat: "DARK", color1: "#05070c", color2: "#1e1b4b", accent: "#22d3ee", lore: "Soul Harvester — raises spectral legions from ancient ruins." },
  alchemist: { cat: "CRAFT", color1: "#0a120a", color2: "#064e3b", accent: "#fbbf24", lore: "Philosopher's Transmuter — turns base metal into pure 24k power." },
  monk: { cat: "ZEN", color1: "#141008", color2: "#451a03", accent: "#fbbf24", lore: "Iron Palm Grandmaster — serene focus delivering thunderous chi." },
  yogi: { cat: "ZEN", color1: "#041411", color2: "#0f766e", accent: "#5eead4", lore: "Himalayan Chakra Sage — limitless stamina and crystal clarity." },
  guru: { cat: "WISDOM", color1: "#170c04", color2: "#78350f", accent: "#fde68a", lore: "Enlightened Mentor — unlocks hidden mastery in a single verse." },
  sage: { cat: "WISDOM", color1: "#031214", color2: "#164e63", accent: "#67e8f9", lore: "Six-Paths Elder — balances all elements in harmony." },
  mystic: { cat: "ARCANE", color1: "#0d061c", color2: "#4c1d95", accent: "#c4b5fd", lore: "Veil Walker — phases past traps through shimmering dimensions." },
  oracle: { cat: "DIVINE", color1: "#021312", color2: "#065f46", accent: "#6ee7b7", lore: "Chronicle Seer — predicts every enemy strike before it begins." },
  sorcerer: { cat: "ARCANE", color1: "#1a0414", color2: "#831843", accent: "#f472b6", lore: "Chaos Rift Caster — unleashes twin meteor storms." },
  enchanter: { cat: "CHARM", color1: "#0a0e24", color2: "#1d4ed8", accent: "#93c5fd", lore: "Rune-Blade Forger — infuses weapons with everlasting glow." },
  conjurer: { cat: "SUMMON", color1: "#05120e", color2: "#047857", accent: "#a7f3d0", lore: "Dimensional Summoner — calls emerald titans onto the field." },
};

async function renderRpgToolCard(cmd: string, target: string, photo?: Buffer): Promise<{ imageDataUrl: string; power: number; rank: string }> {
  const spec = RPG_TOOLS[cmd];
  const digest = crypto.createHash("sha256").update(`${cmd}:${target}`).digest();
  const power = 7200 + (digest.readUInt16BE(0) % 2800);
  const atk = 75 + (digest[2] % 25);
  const def = 70 + (digest[3] % 30);
  const spd = 72 + (digest[4] % 28);
  const rank = power >= 9400 ? "SSR+ MYTHIC" : power >= 8500 ? "SSR LEGEND" : "SR ELITE";

  const svg = Buffer.from(
    `<svg width="960" height="580" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="rbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${spec.color1}"/>
          <stop offset="55%" stop-color="${spec.color2}"/>
          <stop offset="100%" stop-color="#020304"/>
        </linearGradient>
      </defs>
      <rect width="960" height="580" fill="url(#rbg)"/>
      <rect x="28" y="28" width="904" height="524" rx="28" fill="rgba(0,0,0,0.46)" stroke="${spec.accent}" stroke-width="3.5"/>
      <circle cx="770" cy="240" r="145" fill="${spec.accent}" fill-opacity="0.14" stroke="${spec.accent}" stroke-width="2.5"/>
      <circle cx="770" cy="240" r="105" fill="none" stroke="#ffffff" stroke-opacity="0.3" stroke-width="1.5" stroke-dasharray="10 6"/>
      <text x="770" y="${photo ? 428 : 252}" font-family="DejaVu Sans, Arial, sans-serif" font-size="38" font-weight="900" fill="${spec.accent}" text-anchor="middle">${rank.split(" ")[0]}</text>
      <rect x="64" y="64" width="250" height="38" rx="19" fill="${spec.accent}" fill-opacity="0.25" stroke="${spec.accent}" stroke-width="1.5"/>
      <text x="189" y="89" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="800" fill="${spec.accent}" text-anchor="middle" letter-spacing="3">${escapeXml(spec.cat)} CLASS</text>
      <text x="64" y="168" font-family="DejaVu Sans, Arial, sans-serif" font-size="56" font-weight="900" fill="#ffffff" letter-spacing="2">${escapeXml(cmd.toUpperCase())}</text>
      <text x="64" y="214" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="700" fill="${spec.accent}">WIELDER: ${escapeXml(target.slice(0, 26).toUpperCase())}</text>
      ${wrapWords(spec.lore, 50, 3)
        .map((line, i) => `<text x="64" y="${270 + i * 28}" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" fill="#e2e8f0">${escapeXml(line)}</text>`)
        .join("")}
      <rect x="64" y="355" width="520" height="92" rx="18" fill="rgba(0,0,0,0.62)" stroke="${spec.accent}" stroke-opacity="0.5" stroke-width="1.5"/>
      <text x="92" y="395" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="800" fill="#ffffff">PWR ${power}  |  ATK ${atk}  |  DEF ${def}  |  SPD ${spd}</text>
      <text x="92" y="428" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="700" fill="${spec.accent}">TIER: ${rank} · ALADDIN MD 7T9</text>
      <text x="480" y="514" font-family="DejaVu Sans, Arial, sans-serif" font-size="17" font-weight="700" fill="#94a3b8" text-anchor="middle" letter-spacing="4">TEAM 7T9 RPG TOOLS EDITION</text>
    </svg>`
  );
  let card = sharp(svg);
  if (photo) {
    // The attached photo becomes the character portrait inside the emblem ring.
    const mask = Buffer.from(`<svg width="280" height="280"><circle cx="140" cy="140" r="140"/></svg>`);
    const portrait = await sharp(photo)
      .rotate()
      .resize(280, 280, { fit: "cover", position: "attention" })
      .composite([{ input: mask, blend: "dest-in" }])
      .png()
      .toBuffer();
    card = card.composite([{ input: portrait, left: 630, top: 100 }]);
  }
  const out = await card.png().toBuffer();
  return { imageDataUrl: `data:image/png;base64,${out.toString("base64")}`, power, rank };
}

export async function handleIllusionSoundToolsCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, user } = ctx;
  const prefix = settings.prefix || ".";

  // 1. SOUND PACK (16 OGG Opus Voice Notes)
  const soundMatch = command.match(/^sound([2-9]|1[0-6])?$/);
  if (soundMatch) {
    const idx = soundMatch[1] ? Number(soundMatch[1]) - 1 : 0;
    const out = await generateSoundVoiceNote(idx);
    return {
      category: "Sound FX",
      audioDataUrl: out.audioDataUrl,
      isVoiceNote: true,
      reply: `🔊 *Sound Voice Note Ready — ${out.title}*\n• Sent as playable OGG Opus Voice Note (PTT).`,
    };
  }

  // 2. ILLUSIONIST FONTS (.font & .font1..font105)
  if (command === "font") {
    const sampleText = rawArgs.trim() || user.name || "Aladdin 7T9";
    const lines = [1, 4, 6, 8, 10, 14, 15, 20, 25, 42, 68, 89, 105].map(
      (n) => `• \`${prefix}font${n}\`: ${renderFontStyle(n, sampleText)}`
    );
    return {
      category: "Illusionist",
      reply: [
        `🔤 *105 Unicode Font Styles Ready!*`,
        `• Preview for *${sampleText}*:\n`,
        ...lines,
        ``,
        `💡 Use \`${prefix}font1\` through \`${prefix}font105 <your text>\` for any exact font style!`,
      ].join("\n"),
    };
  }

  const fontMatch = command.match(/^font([1-9]|[1-9]\d|10[0-5])$/);
  if (fontMatch) {
    const styleIdx = Number(fontMatch[1]);
    const text = rawArgs.trim() || user.name || "Aladdin MD79";
    const styled = renderFontStyle(styleIdx, text);
    return {
      category: "Illusionist",
      reply: `✨ *Font Style #${styleIdx}:*\n\n${styled}`,
    };
  }

  // 3. ILLUSIONIST .wthr (Live weather + illusion animation)
  if (command === "wthr") {
    const city = rawArgs.trim() || "Karachi";
    if (ctx.sendStep) {
      await ctx.sendStep(`🌦️ *Scanning atmospheric satellites for ${city}...*`);
      await sleep(Math.min(350, ctx.stepDelayMs ?? 300));
    }
    try {
      const res = await fetchWithTimeout(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`,
        { timeoutMs: 5000 }
      );
      if (res.ok) {
        const geo = (await res.json()) as {
          results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
        };
        const loc = geo.results?.[0];
        if (loc) {
          const wRes = await fetchWithTimeout(
            `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m`,
            { timeoutMs: 5000 }
          );
          if (wRes.ok) {
            const wJson = (await wRes.json()) as {
              current?: { temperature_2m?: number; relative_humidity_2m?: number; wind_speed_10m?: number };
            };
            const cur = wJson.current;
            return {
              category: "Illusionist",
              reply: [
                `🌦️ *Illusionist Live Weather — ${loc.name}${loc.country ? `, ${loc.country}` : ""}*`,
                `• 🌡️ Temperature: *${cur?.temperature_2m ?? "N/A"}°C*`,
                `• 💧 Humidity: *${cur?.relative_humidity_2m ?? "N/A"}%*`,
                `• 💨 Wind: *${cur?.wind_speed_10m ?? "N/A"} km/h*`,
              ].join("\n"),
            };
          }
        }
      }
    } catch {
      // Fallback text below
    }
    return {
      category: "Illusionist",
      reply: `🌦️ *Illusionist Weather Scan (${city})*\n• Tip: Try a major city name like \`${prefix}wthr Lahore\` or \`${prefix}wthr Dubai\`.`,
    };
  }

  // 4. ILLUSIONIST 22 Story / Emoji Animations
  if (command in ILLUSION_ANIMATIONS) {
    const anim = ILLUSION_ANIMATIONS[command];
    const delay = Math.min(400, ctx.stepDelayMs ?? 320);
    if (ctx.sendStep) {
      for (let i = 0; i < anim.frames.length - 1; i++) {
        await ctx.sendStep(anim.frames[i]);
        await sleep(delay);
      }
    }
    const targetNote = rawArgs.trim() ? `\n• Target: *${rawArgs.trim()}*` : "";
    return {
      category: "Illusionist",
      reply: `${anim.frames.join("\n")}${targetNote}\n\n✨ _${anim.finalNote}_`,
    };
  }

  // 5. TOOLS — 43 Fantasy / Disaster RPG Cards
  if (command in RPG_TOOLS) {
    const target = rawArgs.trim() || user.name || "Champion";
    const photo =
      ctx.attachment?.type === "image" ? Buffer.from(ctx.attachment.base64, "base64") : undefined;
    const card = await renderRpgToolCard(command, target, photo);
    const spec = RPG_TOOLS[command];
    return {
      category: "RPG Tools",
      imageDataUrl: card.imageDataUrl,
      fileDataUrl: card.imageDataUrl,
      fileName: `${command}-7t9.png`,
      reply: [
        `⚔️ *${command.toUpperCase()} Summoned!*`,
        `• Wielder: *${target}*`,
        `• Rank: *${card.rank}* | Power: *${card.power}*`,
        `• Lore: ${spec.lore}`,
      ].join("\n"),
    };
  }

  return null;
}
