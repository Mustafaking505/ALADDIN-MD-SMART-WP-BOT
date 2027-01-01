import { wrapWords } from "../../services/wrapText.ts";
import crypto from "node:crypto";
import sharp from "sharp";
import type { CommandContext, CommandResult } from "../types.ts";

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function deterministicScore(seedText: string, min = 45, max = 100): number {
  const hash = crypto.createHash("sha256").update(seedText).digest();
  const span = Math.max(1, max - min + 1);
  return min + (hash.readUInt16BE(0) % span);
}

function makeMeterBar(pct: number): string {
  const filled = Math.max(0, Math.min(10, Math.round(pct / 10)));
  return "🟩".repeat(filled) + "⬛".repeat(10 - filled);
}

interface AttitudeCardConfig {
  badge: string;
  headline: string;
  subline: string;
  accent: string;
  bg2: string;
}

async function renderAttitudeCardPng(cfg: AttitudeCardConfig): Promise<string> {
  const svg = Buffer.from(
    `<svg width="1024" height="540" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="abg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#020806"/>
          <stop offset="55%" stop-color="${cfg.bg2}"/>
          <stop offset="100%" stop-color="#000000"/>
        </linearGradient>
      </defs>
      <rect width="1024" height="540" fill="url(#abg)"/>
      <rect x="28" y="28" width="968" height="484" rx="30" fill="rgba(0,0,0,0.46)" stroke="${cfg.accent}" stroke-width="4"/>
      <rect x="332" y="64" width="360" height="46" rx="23" fill="rgba(0,0,0,0.72)" stroke="${cfg.accent}" stroke-width="2"/>
      <text x="512" y="94" font-family="DejaVu Sans, Arial, sans-serif" font-size="19" font-weight="800" fill="${cfg.accent}" text-anchor="middle" letter-spacing="4">${escapeXml(cfg.badge)}</text>
      <text x="512" y="252" font-family="DejaVu Sans, Arial, sans-serif" font-size="${cfg.headline.length > 18 ? 48 : 62}" font-weight="900" fill="#ffffff" text-anchor="middle">${escapeXml(cfg.headline)}</text>
      ${wrapWords(cfg.subline, 58, 2)
        .map((line, i) => `<text x="512" y="${320 + i * 36}" font-family="DejaVu Sans, Arial, sans-serif" font-size="25" font-weight="700" fill="${cfg.accent}" text-anchor="middle">${escapeXml(line)}</text>`)
        .join("")}
      <line x1="140" y1="408" x2="884" y2="408" stroke="${cfg.accent}" stroke-opacity="0.45" stroke-width="2"/>
      <text x="512" y="456" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="700" fill="#cbd5e1" text-anchor="middle" letter-spacing="4">ALADDIN MD 7T9 · ATTITUDE &amp; FUN PACK</text>
    </svg>`
  );
  const out = await sharp(svg).png().toBuffer();
  return `data:image/png;base64,${out.toString("base64")}`;
}

interface AttitudeDef {
  title: string;
  emoji: string;
  quote: string;
  tag: string;
  minScore?: number;
  maxScore?: number;
  card?: { bg2: string; accent: string };
}

const ATTITUDE_DEFS: Record<string, AttitudeDef> = {
  aura: {
    title: "AURA LEVEL SCANNER",
    emoji: "✨",
    quote: "Unmatched presence — jab room mein aaye to silence khud bolti hai!",
    tag: "UNSTOPPABLE AURA",
    minScore: 72,
    card: { bg2: "#053326", accent: "#20c997" },
  },
  swag: {
    title: "SWAG OVERDRIVE METER",
    emoji: "😎",
    quote: "Style copied nahi hota, create kiya jata hai. 100% pure class!",
    tag: "ROYAL DRIP & SWAG",
    minScore: 68,
  },
  sigma: {
    title: "SIGMA PROTOCOL",
    emoji: "🐺",
    quote: "Silent grind, zero drama, results speak louder than noise.",
    tag: "LONE WOLF MINDSET",
    minScore: 75,
  },
  savage: {
    title: "SAVAGE COMEBACK MODE",
    emoji: "🔥",
    quote: "Mere standard tak pahunchne ke liye pehle apni aukat upgrade karo.",
    tag: "ZERO FILTER SAVAGE",
    minScore: 70,
  },
  flex: {
    title: "ROYAL FLEX CHECK",
    emoji: "💎",
    quote: "Effortless dominance — na shor, na show-off, sirf pure level.",
    tag: "DIAMOND FLEX",
    minScore: 65,
  },
  kingmode: {
    title: "KING MODE ACTIVATED",
    emoji: "👑",
    quote: "Crown sirf sar par nahi, soch mein hota hai. Rule the board!",
    tag: "SOVEREIGN CROWN",
    minScore: 88,
    card: { bg2: "#2c1c04", accent: "#fbbf24" },
  },
  queenmode: {
    title: "QUEEN MODE ACTIVATED",
    emoji: "👑",
    quote: "Grace in eyes, fire in heart — nobody matches this royalty!",
    tag: "EMPRESS ENERGY",
    minScore: 89,
    card: { bg2: "#2a0924", accent: "#f472b6" },
  },
  boss: {
    title: "BOSS ENERGY AUDIT",
    emoji: "🕴️",
    quote: "Others follow trends; you set the rules and sign the checks.",
    tag: "EXECUTIVE BOSS",
    minScore: 74,
  },
  respect: {
    title: "RESPECT RATING",
    emoji: "🫡",
    quote: "Earned through loyalty, courage, and standing tall in storms.",
    tag: "HIGH HONOR",
    minScore: 70,
  },
  ego: {
    title: "EGO & CONFIDENCE SCAN",
    emoji: "🦁",
    quote: "It's not ego if you can actually back up every single word!",
    tag: "LION CONFIDENCE",
    minScore: 55,
  },
  attitude: {
    title: "ATTITUDE STATUS CARD",
    emoji: "⚡",
    quote: "Mera attitude meri pehchan hai — pasand aaye to salam, warna rasta naap!",
    tag: "PURE 7T9 ATTITUDE",
    minScore: 80,
  },
  hatercheck: {
    title: "HATER DETECTOR RADAR",
    emoji: "🧿",
    quote: "Jitne log peeche baat karein, samajh lo aap unse bohat aage ho.",
    tag: "ZERO HATER SHIELD",
    minScore: 60,
  },
  loyalty: {
    title: "LOYALTY CHECKER",
    emoji: "🤝",
    quote: "Real ones never switch sides when things get tough.",
    tag: "100% SOLID GOLD",
    minScore: 75,
  },
  vibe: {
    title: "VIBE FREQUENCY CHECK",
    emoji: "🌊",
    quote: "Immaculate chill frequency — fake energy instantly blocked.",
    tag: "ELITE VIBE",
    minScore: 70,
  },
  drip: {
    title: "DRIP & FIT INDEX",
    emoji: "🧥",
    quote: "Sharp fit, clean kicks, lethal confidence — certified drip!",
    tag: "CERTIFIED DRIP",
    minScore: 68,
  },
  legend: {
    title: "HALL OF LEGENDS",
    emoji: "🏆",
    quote: "Names fade, trends die — legends stay carved forever.",
    tag: "IMMORTAL LEGEND",
    minScore: 84,
    card: { bg2: "#052e2b", accent: "#34d399" },
  },
  beastmode: {
    title: "BEAST MODE ENGAGED",
    emoji: "🦍",
    quote: "No excuses, no breaks — lock in and dominate every goal.",
    tag: "UNLEASHED BEAST",
    minScore: 78,
  },
  chill: {
    title: "ICE-COLD CHILL METER",
    emoji: "🧊",
    quote: "Zero stress, zero panic — pressure makes diamonds anyway.",
    tag: "SUB-ZERO CHILL",
    minScore: 65,
  },
  alpha: {
    title: "ALPHA LEADERSHIP SCORE",
    emoji: "🦅",
    quote: "Leads the pack from the front, never hides behind shadows.",
    tag: "APEX ALPHA",
    minScore: 76,
  },
  slay: {
    title: "SLAY FACTOR SCAN",
    emoji: "💅",
    quote: "Effortlessly steals the spotlight every single time.",
    tag: "MAXIMUM SLAY",
    minScore: 72,
  },
  toxic: {
    title: "SPICY TOXICITY CHECK",
    emoji: "☠️",
    quote: "Sweet as honey until someone tests patience — handle with caution!",
    tag: "HANDLE WITH CARE",
    minScore: 30,
    maxScore: 95,
  },
  villain: {
    title: "VILLAIN ARC GENERATOR",
    emoji: "🖤",
    quote: "Played the hero too long — now watch the mastermind rewrite the script.",
    tag: "MASTERMIND ARC",
    minScore: 82,
    card: { bg2: "#1f0610", accent: "#fb7185" },
  },
  mainchar: {
    title: "MAIN CHARACTER ENERGY",
    emoji: "🎬",
    quote: "Everyone else is background NPCs; this is YOUR movie.",
    tag: "PROTAGONIST LOCKED",
    minScore: 80,
  },
  nomercy: {
    title: "NO MERCY PROTOCOL",
    emoji: "⚔️",
    quote: "Polite by choice, ruthless when provoked. Game over!",
    tag: "NO MERCY 7T9",
    minScore: 79,
  },
};

export const ATTITUDE_FUN_COMMANDS = Object.keys(ATTITUDE_DEFS);

export async function handleAttitudeFunCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, user } = ctx;
  const def = ATTITUDE_DEFS[command];
  if (!def) return null;

  const target = rawArgs.trim() || user.name || "Legend";
  const pct = deterministicScore(
    `${command}:${target.toLowerCase()}`,
    def.minScore ?? 55,
    def.maxScore ?? 100
  );
  const bar = makeMeterBar(pct);

  let imageDataUrl: string | undefined;
  if (def.card) {
    imageDataUrl = await renderAttitudeCardPng({
      badge: def.tag,
      headline: `${def.emoji} ${target.toUpperCase()}`,
      subline: `${def.title}: ${pct}% · ${def.quote}`,
      accent: def.card.accent,
      bg2: def.card.bg2,
    });
  }

  return {
    category: "Fun & Attitude",
    imageDataUrl,
    reply: [
      `${def.emoji} *${def.title}*`,
      `• Target: *${target}*`,
      `• Level: *${pct}%*  ${bar}`,
      `• Rank: *${def.tag}*`,
      `• Line: _"${def.quote}"_`,
    ].join("\n"),
  };
}
