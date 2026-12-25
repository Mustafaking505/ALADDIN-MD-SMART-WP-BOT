import crypto from "node:crypto";
import dns from "node:dns/promises";
import sharp from "sharp";
import { fetchWithTimeout } from "../../config/env.ts";
import { isSafePublicUrl } from "../../security/auth.ts";
import { formatGeminiError, generateAiText } from "../../services/gemini.ts";
import type { CommandContext, CommandResult } from "../types.ts";

export const ULTRA_PRO_20_KEYS = [
  "bannerpro",
  "logo3d",
  "matrixcard",
  "lovecard",
  "vs",
  "profilecard",
  "invoice",
  "countdown2",
  "colorgrade",
  "text3d",
  "crypto2",
  "ip2",
  "dnspro",
  "ytinfo",
  "ttinfo",
  "github2",
  "hadith2",
  "quran2",
  "aiwrite",
  "codefix",
] as const;

const ULTRA_PRO_SET = new Set<string>(ULTRA_PRO_20_KEYS);

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function svgToJpg(svg: string): Promise<string> {
  const buf = await sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer();
  return `data:image/jpeg;base64,${buf.toString("base64")}`;
}

async function fetchPublicImageJpg(url: string): Promise<string | null> {
  if (!isSafePublicUrl(url)) return null;
  try {
    const r = await fetchWithTimeout(url, {
      timeoutMs: 8000,
      headers: { "User-Agent": "ALADDIN-MD79/2.4" },
    });
    if (!r.ok) return null;
    const arr = await r.arrayBuffer();
    if (arr.byteLength < 256 || arr.byteLength > 8 * 1024 * 1024) return null;
    const out = await sharp(Buffer.from(arr)).jpeg({ quality: 90 }).toBuffer();
    return `data:image/jpeg;base64,${out.toString("base64")}`;
  } catch {
    return null;
  }
}

export async function handleUltraPro20Command(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, user } = ctx;
  if (!ULTRA_PRO_SET.has(command)) return null;
  const prefix = settings.prefix || ".";

  // 1. .bannerpro <title | subtitle>
  if (command === "bannerpro") {
    const [t1, t2] = (rawArgs.trim() || `${settings.bot_name || "ALADDIN MD79"} | TEAM 7T9 ROYAL EDITION`)
      .split("|")
      .map((s) => s.trim());
    const title = (t1 || "ALADDIN MD79").slice(0, 28);
    const sub = (t2 || "TEAM 7T9 OFFICIAL").slice(0, 42);
    const svg = `<svg width="1200" height="440" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#010504"/><stop offset="55%" stop-color="#052e23"/><stop offset="100%" stop-color="#020b08"/>
        </linearGradient>
        <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#059669"/><stop offset="50%" stop-color="#20c997"/><stop offset="100%" stop-color="#6ee7b7"/>
        </linearGradient>
      </defs>
      <rect width="1200" height="440" fill="url(#bg)"/>
      <circle cx="1020" cy="80" r="240" fill="#10b981" opacity="0.14"/>
      <circle cx="180" cy="390" r="200" fill="#20c997" opacity="0.1"/>
      <rect x="28" y="28" width="1144" height="384" rx="28" fill="none" stroke="url(#accent)" stroke-width="3" opacity="0.8"/>
      <text x="600" y="130" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="22" font-weight="700" letter-spacing="8">TEAM 7T9 STUDIO BANNER</text>
      <text x="600" y="238" text-anchor="middle" fill="#000000" font-family="sans-serif" font-size="68" font-weight="900" opacity="0.7" dx="4" dy="6">${escXml(title.toUpperCase())}</text>
      <text x="600" y="238" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="68" font-weight="900">${escXml(title.toUpperCase())}</text>
      <rect x="340" y="268" width="520" height="4" rx="2" fill="url(#accent)"/>
      <text x="600" y="328" text-anchor="middle" fill="#a7f3d0" font-family="sans-serif" font-size="28" font-weight="600" letter-spacing="3">${escXml(sub)}</text>
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `🎨 *3D Hero Banner Ready:* _${title}_`,
    };
  }

  // 2. .logo3d <name | tagline>
  if (command === "logo3d") {
    const [t1, t2] = (rawArgs.trim() || "ALADDIN 7T9 | ROYAL BOT")
      .split("|")
      .map((s) => s.trim());
    const name = (t1 || "ALADDIN").slice(0, 18);
    const tag = (t2 || "TEAM 7T9 EDITION").slice(0, 32);
    const mono = escXml(name.slice(0, 2).toUpperCase());
    const svg = `<svg width="960" height="960" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="g" cx="50%" cy="42%" r="60%">
          <stop offset="0%" stop-color="#0a3b2e"/><stop offset="70%" stop-color="#03120e"/><stop offset="100%" stop-color="#010403"/>
        </radialGradient>
        <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#6ee7b7"/><stop offset="50%" stop-color="#10b981"/><stop offset="100%" stop-color="#047857"/>
        </linearGradient>
      </defs>
      <rect width="960" height="960" fill="url(#g)"/>
      <polygon points="480,120 740,270 740,570 480,720 220,570 220,270" fill="#021913" stroke="url(#ring)" stroke-width="10"/>
      <polygon points="480,152 708,284 708,556 480,688 252,556 252,284" fill="none" stroke="#34d399" stroke-width="2" opacity="0.45"/>
      <text x="480" y="478" text-anchor="middle" fill="#000000" font-family="sans-serif" font-size="188" font-weight="900" dx="8" dy="10">${mono}</text>
      <text x="480" y="478" text-anchor="middle" fill="url(#ring)" font-family="sans-serif" font-size="188" font-weight="900">${mono}</text>
      <text x="480" y="805" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="56" font-weight="900" letter-spacing="4">${escXml(name.toUpperCase())}</text>
      <text x="480" y="862" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="24" letter-spacing="5">${escXml(tag.toUpperCase())}</text>
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `👑 *3D Emblem Logo Generated:* *${name}*`,
    };
  }

  // 3. .matrixcard <name | rank>
  if (command === "matrixcard") {
    const [n1, r1] = (rawArgs.trim() || `${user.name} | CYBER ARCHITECT`)
      .split("|")
      .map((s) => s.trim());
    const name = (n1 || user.name).slice(0, 24);
    const rank = (r1 || user.role.toUpperCase()).slice(0, 26);
    const code = crypto.createHash("sha256").update(name).digest("hex").slice(0, 12).toUpperCase();
    const svg = `<svg width="1020" height="620" xmlns="http://www.w3.org/2000/svg">
      <rect width="1020" height="620" fill="#010604"/>
      <rect x="24" y="24" width="972" height="572" rx="24" fill="#03130e" stroke="#10b981" stroke-width="3"/>
      <line x1="24" y1="110" x2="996" y2="110" stroke="#10b981" stroke-width="2" opacity="0.5"/>
      <text x="64" y="78" fill="#34d399" font-family="monospace" font-size="28" font-weight="700">TEAM 7T9 // MATRIX ACCESS KEY</text>
      <text x="956" y="78" text-anchor="end" fill="#6ee7b7" font-family="monospace" font-size="22">ID #${code}</text>
      <text x="64" y="220" fill="#a7f3d0" font-family="monospace" font-size="22">OPERATIVE</text>
      <text x="64" y="285" fill="#ffffff" font-family="sans-serif" font-size="58" font-weight="900">${escXml(name.toUpperCase())}</text>
      <text x="64" y="365" fill="#a7f3d0" font-family="monospace" font-size="22">CLEARANCE RANK</text>
      <text x="64" y="420" fill="#20c997" font-family="sans-serif" font-size="38" font-weight="800">${escXml(rank.toUpperCase())}</text>
      <text x="64" y="535" fill="#6ee7b7" font-family="monospace" font-size="20">LVL ${user.level} · COINS ${user.coins} · VERIFIED ALADDIN MD79 NODE</text>
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `🟩 *Matrix Access Card:* *${name}* (#${code})`,
    };
  }

  // 4. .lovecard <name1 & name2>
  if (command === "lovecard") {
    const parts = (rawArgs.trim() || `${user.name} & Aladdin`)
      .split(/&|\||\band\b/i)
      .map((s) => s.trim())
      .filter(Boolean);
    const p1 = (parts[0] || user.name).slice(0, 20);
    const p2 = (parts[1] || "Destiny").slice(0, 20);
    const seed = crypto
      .createHash("md5")
      .update(`${p1.toLowerCase()}+${p2.toLowerCase()}`)
      .digest()[0];
    const pct = 52 + (seed % 48);
    const msg =
      pct >= 90 ? "Soulmate Sync · Unbreakable Bond!" : pct >= 75 ? "Pure Emerald Chemistry!" : "Cute Spark & Growing Trust!";
    const svg = `<svg width="1000" height="600" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="lv" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#050b09"/><stop offset="100%" stop-color="#064e3b"/></linearGradient></defs>
      <rect width="1000" height="600" fill="url(#lv)"/>
      <rect x="30" y="30" width="940" height="540" rx="36" fill="none" stroke="#34d399" stroke-width="4"/>
      <text x="500" y="110" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="26" font-weight="800" letter-spacing="5">HEART COMPATIBILITY CARD</text>
      <text x="240" y="275" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="44" font-weight="900">${escXml(p1)}</text>
      <text x="500" y="280" text-anchor="middle" fill="#34d399" font-family="sans-serif" font-size="68">💚</text>
      <text x="760" y="275" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="44" font-weight="900">${escXml(p2)}</text>
      <text x="500" y="405" text-anchor="middle" fill="#34d399" font-family="sans-serif" font-size="94" font-weight="900">${pct}%</text>
      <text x="500" y="485" text-anchor="middle" fill="#ecfdf5" font-family="sans-serif" font-size="28" font-weight="600">${escXml(msg)}</text>
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `💘 *Love Card:* *${p1}* ❤️ *${p2}* — *${pct}%* (${msg})`,
    };
  }

  // 5. .vs <fighter1 vs fighter2>
  if (command === "vs") {
    const parts = (rawArgs.trim() || `${user.name} vs Shadow`)
      .split(/\bvs\b|\|/i)
      .map((s) => s.trim())
      .filter(Boolean);
    const f1 = (parts[0] || user.name).slice(0, 18);
    const f2 = (parts[1] || "Boss 7T9").slice(0, 18);
    const p1 = 60 + Math.floor(Math.random() * 40);
    const p2 = 60 + Math.floor(Math.random() * 40);
    const winner = p1 >= p2 ? f1 : f2;
    const svg = `<svg width="1080" height="620" xmlns="http://www.w3.org/2000/svg">
      <rect width="1080" height="620" fill="#020504"/>
      <polygon points="0,0 560,0 480,620 0,620" fill="#052e23"/>
      <polygon points="560,0 1080,0 1080,620 480,620" fill="#090d0c"/>
      <text x="260" y="240" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="48" font-weight="900">${escXml(f1.toUpperCase())}</text>
      <text x="260" y="315" text-anchor="middle" fill="#6ee7b7" font-family="monospace" font-size="34" font-weight="800">PWR ${p1}</text>
      <circle cx="535" cy="270" r="68" fill="#10b981" stroke="#ffffff" stroke-width="5"/>
      <text x="535" y="290" text-anchor="middle" fill="#010403" font-family="sans-serif" font-size="48" font-weight="900">VS</text>
      <text x="810" y="240" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="48" font-weight="900">${escXml(f2.toUpperCase())}</text>
      <text x="810" y="315" text-anchor="middle" fill="#34d399" font-family="monospace" font-size="34" font-weight="800">PWR ${p2}</text>
      <text x="540" y="510" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="34" font-weight="900">🏆 WINNER: ${escXml(winner.toUpperCase())}</text>
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `⚔️ *VS Clash:* *${f1}* (${p1}) vs *${f2}* (${p2})\n🏆 Winner: *${winner}*!`,
    };
  }

  // 6. .profilecard <name | bio>
  if (command === "profilecard") {
    const [n1, b1] = (rawArgs.trim() || `${user.name} | ALADDIN MD79 Member`)
      .split("|")
      .map((s) => s.trim());
    const name = (n1 || user.name).slice(0, 22);
    const bio = (b1 || `Role: ${user.role.toUpperCase()} · Team 7T9`).slice(0, 44);
    const svg = `<svg width="1020" height="580" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="pc" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#020806"/><stop offset="100%" stop-color="#064e3b"/></linearGradient></defs>
      <rect width="1020" height="580" fill="url(#pc)"/>
      <rect x="28" y="28" width="964" height="524" rx="32" fill="none" stroke="#20c997" stroke-width="3"/>
      <circle cx="170" cy="210" r="88" fill="#022c22" stroke="#6ee7b7" stroke-width="5"/>
      <text x="170" y="238" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="76" font-weight="900">${escXml(name[0]?.toUpperCase() || "A")}</text>
      <text x="300" y="185" fill="#ffffff" font-family="sans-serif" font-size="52" font-weight="900">${escXml(name)}</text>
      <text x="300" y="242" fill="#a7f3d0" font-family="sans-serif" font-size="26">${escXml(bio)}</text>
      <rect x="64" y="360" width="275" height="130" rx="20" fill="#01120e" stroke="#10b981" stroke-width="2"/>
      <text x="201" y="410" text-anchor="middle" fill="#6ee7b7" font-family="monospace" font-size="20">LEVEL</text>
      <text x="201" y="462" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="44" font-weight="900">${user.level}</text>
      <rect x="372" y="360" width="275" height="130" rx="20" fill="#01120e" stroke="#10b981" stroke-width="2"/>
      <text x="509" y="410" text-anchor="middle" fill="#6ee7b7" font-family="monospace" font-size="20">COINS</text>
      <text x="509" y="462" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="44" font-weight="900">${user.coins}</text>
      <rect x="680" y="360" width="275" height="130" rx="20" fill="#01120e" stroke="#10b981" stroke-width="2"/>
      <text x="817" y="410" text-anchor="middle" fill="#6ee7b7" font-family="monospace" font-size="20">TIER</text>
      <text x="817" y="462" text-anchor="middle" fill="#34d399" font-family="sans-serif" font-size="38" font-weight="900">${escXml(user.role.toUpperCase())}</text>
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `🪪 *Profile Card Generated:* *${name}*`,
    };
  }

  // 7. .invoice <item | amount>
  if (command === "invoice") {
    const [itemRaw, amtRaw] = (rawArgs.trim() || "ALADDIN VIP Plan | PKR 1,500")
      .split("|")
      .map((s) => s.trim());
    const item = (itemRaw || "VIP Service").slice(0, 34);
    const amount = (amtRaw || "PKR 1,500").slice(0, 20);
    const invId = `INV-${Date.now().toString().slice(-6)}`;
    const dateStr = new Date().toISOString().slice(0, 10);
    const svg = `<svg width="960" height="720" xmlns="http://www.w3.org/2000/svg">
      <rect width="960" height="720" fill="#020806"/>
      <rect x="40" y="40" width="880" height="640" rx="26" fill="#041510" stroke="#20c997" stroke-width="3"/>
      <text x="80" y="120" fill="#6ee7b7" font-family="sans-serif" font-size="36" font-weight="900">DIGITAL RECEIPT</text>
      <text x="880" y="120" text-anchor="end" fill="#a7f3d0" font-family="monospace" font-size="24">${invId}</text>
      <line x1="80" y1="155" x2="880" y2="155" stroke="#10b981" stroke-width="2" opacity="0.45"/>
      <text x="80" y="230" fill="#94a3b8" font-family="sans-serif" font-size="22">ISSUED TO</text>
      <text x="80" y="275" fill="#ffffff" font-family="sans-serif" font-size="34" font-weight="800">${escXml(user.name)}</text>
      <text x="880" y="230" text-anchor="end" fill="#94a3b8" font-family="sans-serif" font-size="22">DATE</text>
      <text x="880" y="275" text-anchor="end" fill="#ffffff" font-family="monospace" font-size="30">${dateStr}</text>
      <rect x="80" y="340" width="800" height="120" rx="16" fill="#010c09" stroke="#10b981" stroke-width="1.5"/>
      <text x="110" y="390" fill="#a7f3d0" font-family="sans-serif" font-size="22">DESCRIPTION</text>
      <text x="110" y="432" fill="#ffffff" font-family="sans-serif" font-size="30" font-weight="700">${escXml(item)}</text>
      <text x="850" y="432" text-anchor="end" fill="#34d399" font-family="monospace" font-size="34" font-weight="900">${escXml(amount)}</text>
      <text x="480" y="565" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="28" font-weight="800">STATUS: PAID &amp; VERIFIED ✅</text>
      <text x="480" y="630" text-anchor="middle" fill="#64748b" font-family="monospace" font-size="20">ALADDIN MD79 · TEAM 7T9</text>
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `🧾 *Invoice ${invId}:* ${item} — *${amount}*`,
    };
  }

  // 8. .countdown2 <YYYY-MM-DD | Event>
  if (command === "countdown2") {
    const [dRaw, evRaw] = (rawArgs.trim() || `${new Date().getFullYear() + 1}-01-01 | New Year`)
      .split("|")
      .map((s) => s.trim());
    const target = new Date(dRaw);
    if (Number.isNaN(target.getTime())) {
      return {
        category: "Ultra Pro",
        status: "error",
        reply: `⏳ Usage: \`${prefix}countdown2 2027-01-01 | New Year\``,
      };
    }
    const diff = target.getTime() - Date.now();
    const absDays = Math.floor(Math.abs(diff) / 86400000);
    const hrs = Math.floor((Math.abs(diff) % 86400000) / 3600000);
    const label = (evRaw || dRaw).slice(0, 30);
    const statusText = diff >= 0 ? `${absDays} DAYS · ${hrs} HRS LEFT` : `${absDays} DAYS AGO`;
    const svg = `<svg width="1000" height="540" xmlns="http://www.w3.org/2000/svg">
      <rect width="1000" height="540" fill="#020a07"/>
      <rect x="30" y="30" width="940" height="480" rx="28" fill="#041913" stroke="#20c997" stroke-width="3"/>
      <text x="500" y="135" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="26" font-weight="800" letter-spacing="4">EVENT COUNTDOWN</text>
      <text x="500" y="230" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="50" font-weight="900">${escXml(label)}</text>
      <text x="500" y="345" text-anchor="middle" fill="#34d399" font-family="monospace" font-size="64" font-weight="900">${escXml(statusText)}</text>
      <text x="500" y="435" text-anchor="middle" fill="#94a3b8" font-family="monospace" font-size="24">TARGET: ${escXml(target.toISOString().slice(0, 10))}</text>
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `⏳ *Countdown (${label}):* *${statusText}*`,
    };
  }

  // 9. .colorgrade <hex1 hex2>
  if (command === "colorgrade") {
    const hexes = (rawArgs.match(/#[0-9a-f]{6}/gi) || ["#047857", "#20c997", "#020605"]).slice(0, 4);
    while (hexes.length < 3) hexes.push("#10b981");
    const svg = `<svg width="1020" height="540" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="cg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${hexes[0]}"/><stop offset="50%" stop-color="${hexes[1]}"/><stop offset="100%" stop-color="${hexes[2]}"/></linearGradient></defs>
      <rect width="1020" height="540" fill="#030706"/>
      <rect x="40" y="40" width="940" height="290" rx="24" fill="url(#cg)" stroke="#ffffff" stroke-opacity="0.25" stroke-width="2"/>
      ${hexes
        .map(
          (h, i) => `<rect x="${40 + i * 320}" y="360" width="300" height="135" rx="18" fill="${h}" stroke="#ffffff" stroke-opacity="0.25"/>
          <text x="${190 + i * 320}" y="440" text-anchor="middle" fill="#ffffff" font-family="monospace" font-size="28" font-weight="900" style="text-shadow:0 2px 6px #000">${h.toUpperCase()}</text>`
        )
        .join("")}
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `🎨 *Color Grade Card:* ${hexes.map((h) => h.toUpperCase()).join(" → ")}`,
    };
  }

  // 10. .text3d <text>
  if (command === "text3d") {
    const txt = (rawArgs.trim() || "TEAM 7T9").slice(0, 22).toUpperCase();
    const layers = [14, 12, 10, 8, 6, 4, 2]
      .map(
        (d) =>
          `<text x="540" y="340" dx="${d}" dy="${d}" text-anchor="middle" fill="#022c22" font-family="sans-serif" font-size="96" font-weight="900">${escXml(
            txt
          )}</text>`
      )
      .join("");
    const svg = `<svg width="1080" height="600" xmlns="http://www.w3.org/2000/svg">
      <rect width="1080" height="600" fill="#010504"/>
      <circle cx="540" cy="300" r="280" fill="#10b981" opacity="0.14"/>
      ${layers}
      <text x="540" y="340" text-anchor="middle" fill="#6ee7b7" stroke="#ffffff" stroke-width="2" font-family="sans-serif" font-size="96" font-weight="900">${escXml(txt)}</text>
      <text x="540" y="455" text-anchor="middle" fill="#34d399" font-family="monospace" font-size="24" letter-spacing="6">3D DEPTH RENDER · ALADDIN MD79</text>
    </svg>`;
    return {
      category: "Ultra Pro",
      imageDataUrl: await svgToJpg(svg),
      reply: `🧊 *3D Text Render:* *${txt}*`,
    };
  }

  // 11. .crypto2 <symbol>
  if (command === "crypto2") {
    const sym = (rawArgs.trim() || "BTC").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) || "BTC";
    const idMap: Record<string, string> = {
      BTC: "bitcoin",
      ETH: "ethereum",
      SOL: "solana",
      BNB: "binancecoin",
      DOGE: "dogecoin",
      TON: "the-open-network",
      XRP: "ripple",
      ADA: "cardano",
      TRX: "tron",
    };
    const coinId = idMap[sym] || sym.toLowerCase();
    try {
      const r = await fetchWithTimeout(
        `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${encodeURIComponent(coinId)}&price_change_percentage=24h`,
        { timeoutMs: 8000 }
      );
      if (r.ok) {
        const list = (await r.json()) as Array<{
          name?: string;
          symbol?: string;
          current_price?: number;
          price_change_percentage_24h?: number;
          high_24h?: number;
          low_24h?: number;
          market_cap?: number;
        }>;
        const c = list[0];
        if (c && typeof c.current_price === "number") {
          return {
            category: "Ultra Pro",
            reply: [
              `🪙 *Live Crypto Market: ${c.name} (${(c.symbol || sym).toUpperCase()})*`,
              `• Price: *$${c.current_price.toLocaleString()}* USD`,
              `• 24h Change: *${(c.price_change_percentage_24h || 0).toFixed(2)}%*`,
              `• 24h High / Low: $${c.high_24h?.toLocaleString() || "—"} / $${c.low_24h?.toLocaleString() || "—"}`,
              `• Market Cap: $${(c.market_cap || 0).toLocaleString()}`,
            ].join("\n"),
          };
        }
      }
      // Fallback Binance ticker
      const b = await fetchWithTimeout(
        `https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(sym)}USDT`,
        { timeoutMs: 7000 }
      );
      if (b.ok) {
        const bj = (await b.json()) as {
          lastPrice?: string;
          priceChangePercent?: string;
          highPrice?: string;
          lowPrice?: string;
        };
        if (bj.lastPrice) {
          return {
            category: "Ultra Pro",
            reply: [
              `🪙 *Live Market (${sym}/USDT)*`,
              `• Last Price: *$${Number(bj.lastPrice).toLocaleString()}*`,
              `• 24h Change: *${Number(bj.priceChangePercent || 0).toFixed(2)}%*`,
              `• 24h High / Low: $${Number(bj.highPrice || 0).toLocaleString()} / $${Number(bj.lowPrice || 0).toLocaleString()}`,
            ].join("\n"),
          };
        }
      }
      return {
        category: "Ultra Pro",
        status: "error",
        reply: `🪙 Could not find coin "${sym}". Try BTC, ETH, SOL, BNB, TON, DOGE, XRP.`,
      };
    } catch {
      return { category: "Ultra Pro", status: "error", reply: "⚠️ Crypto market API temporarily unreachable." };
    }
  }

  // 12. .ip2 <ip or domain>
  if (command === "ip2") {
    const q = (rawArgs.trim() || "8.8.8.8").replace(/^https?:\/\//i, "").split("/")[0];
    try {
      const r = await fetchWithTimeout(`https://ipwho.is/${encodeURIComponent(q)}`, { timeoutMs: 7000 });
      const d = (await r.json()) as {
        success?: boolean;
        ip?: string;
        country?: string;
        region?: string;
        city?: string;
        connection?: { isp?: string; org?: string; asn?: number };
        timezone?: { id?: string; utc?: string };
      };
      if (!d.success) {
        return { category: "Ultra Pro", status: "error", reply: `🌐 IP/Host "${q}" lookup failed.` };
      }
      return {
        category: "Ultra Pro",
        reply: [
          `📡 *IP & ISP Intelligence: ${d.ip || q}*`,
          `• Location: ${d.city || "—"}, ${d.region || "—"}, *${d.country || "—"}*`,
          `• ISP / Org: ${d.connection?.isp || d.connection?.org || "—"}`,
          `• ASN: ${d.connection?.asn ? `AS${d.connection.asn}` : "—"}`,
          `• Timezone: ${d.timezone?.id || "—"} (${d.timezone?.utc || ""})`,
        ].join("\n"),
      };
    } catch {
      return { category: "Ultra Pro", status: "error", reply: "⚠️ IP intelligence service unreachable." };
    }
  }

  // 13. .dnspro <domain>
  if (command === "dnspro") {
    const domain = (rawArgs.trim() || "whatsapp.com").replace(/^https?:\/\//i, "").split("/")[0];
    try {
      const [a, aaaa, mx, ns, txt] = await Promise.all([
        dns.resolve4(domain).catch(() => [] as string[]),
        dns.resolve6(domain).catch(() => [] as string[]),
        dns.resolveMx(domain).catch(() => [] as Array<{ exchange: string; priority: number }>),
        dns.resolveNs(domain).catch(() => [] as string[]),
        dns.resolveTxt(domain).catch(() => [] as string[][]),
      ]);
      return {
        category: "Ultra Pro",
        reply: [
          `🌐 *Multi-Record DNS Audit: ${domain}*`,
          `• *A:* ${a.slice(0, 4).join(", ") || "None"}`,
          `• *AAAA:* ${aaaa.slice(0, 2).join(", ") || "None"}`,
          `• *MX:* ${mx.slice(0, 3).map((m) => `${m.exchange}(${m.priority})`).join(", ") || "None"}`,
          `• *NS:* ${ns.slice(0, 3).join(", ") || "None"}`,
          `• *TXT:* ${txt.slice(0, 2).map((t) => t.join("")).join(" | ").slice(0, 140) || "None"}`,
        ].join("\n"),
      };
    } catch {
      return { category: "Ultra Pro", status: "error", reply: `⚠️ DNS lookup failed for "${domain}".` };
    }
  }

  // 14. .ytinfo <youtube url>
  if (command === "ytinfo") {
    const target = rawArgs.trim();
    if (!target || !/youtu/i.test(target) || !isSafePublicUrl(target)) {
      return {
        category: "Ultra Pro",
        status: "error",
        reply: `📺 Usage: \`${prefix}ytinfo <YouTube video link>\``,
      };
    }
    try {
      const r = await fetchWithTimeout(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(target)}&format=json`,
        { timeoutMs: 8000 }
      );
      if (!r.ok) {
        return { category: "Ultra Pro", status: "error", reply: "⚠️ Could not fetch YouTube video metadata." };
      }
      const d = (await r.json()) as { title?: string; author_name?: string; author_url?: string; thumbnail_url?: string };
      const thumb = d.thumbnail_url ? await fetchPublicImageJpg(d.thumbnail_url) : null;
      return {
        category: "Ultra Pro",
        imageDataUrl: thumb || undefined,
        reply: [
          `📺 *YouTube Metadata Inspector*`,
          `• *Title:* ${d.title || "YouTube Video"}`,
          `• *Channel:* ${d.author_name || "Unknown"}`,
          `• *Link:* ${target}`,
          `💡 Use \`${prefix}ytmp3 ${target}\` or \`${prefix}ytmp4 ${target}\` to download.`,
        ].join("\n"),
      };
    } catch {
      return { category: "Ultra Pro", status: "error", reply: "⚠️ YouTube oEmbed lookup failed." };
    }
  }

  // 15. .ttinfo <tiktok url or @username>
  if (command === "ttinfo") {
    const target = rawArgs.trim();
    if (!target) {
      return {
        category: "Ultra Pro",
        status: "error",
        reply: `🎵 Usage: \`${prefix}ttinfo <TikTok video URL or @username>\`\nExample: \`${prefix}ttinfo khaby.lame\``,
      };
    }

    const isUrl = /^https?:\/\//i.test(target) || /tiktok\.com/i.test(target);
    if (isUrl) {
      const normalizedUrl = /^https?:\/\//i.test(target) ? target : `https://${target}`;
      if (!isSafePublicUrl(normalizedUrl)) {
        return {
          category: "Ultra Pro",
          status: "error",
          reply: `🎵 Usage: \`${prefix}ttinfo <TikTok video URL or @username>\``,
        };
      }
      try {
        const oRes = await fetchWithTimeout(
          `https://www.tiktok.com/oembed?url=${encodeURIComponent(normalizedUrl)}`,
          { timeoutMs: 6000 }
        );
        if (oRes.ok) {
          const o = (await oRes.json()) as {
            title?: string;
            author_name?: string;
            author_unique_id?: string;
            thumbnail_url?: string;
          };
          const thumb = o.thumbnail_url ? await fetchPublicImageJpg(o.thumbnail_url) : null;
          return {
            category: "Ultra Pro",
            imageDataUrl: thumb || undefined,
            reply: [
              `🎵 *TikTok Video Info*`,
              `• *Creator:* ${o.author_name || "Creator"}${o.author_unique_id ? ` (@${o.author_unique_id})` : ""}`,
              `• *Caption:* ${(o.title || "—").slice(0, 180)}`,
              `• *URL:* ${normalizedUrl}`,
            ].join("\n"),
          };
        }
      } catch {
        // Fallback error below
      }
      return { category: "Ultra Pro", status: "error", reply: "⚠️ Could not retrieve TikTok video info." };
    }

    // Creator @username lookup directly via TikTok official profile hydration JSON
    const handle = target.replace(/^@/, "").split(/\s+/)[0];
    try {
      const pRes = await fetchWithTimeout(
        `https://www.tiktok.com/@${encodeURIComponent(handle)}`,
        {
          timeoutMs: 6500,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9",
          },
        }
      );
      if (pRes.ok) {
        const html = await pRes.text();
        const match = html.match(/id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
        if (match) {
          const parsed = JSON.parse(match[1]) as {
            __DEFAULT_SCOPE__?: {
              "webapp.user-detail"?: {
                userInfo?: {
                  user?: {
                    uniqueId?: string;
                    nickname?: string;
                    signature?: string;
                    avatarLarger?: string;
                    avatarMedium?: string;
                    verified?: boolean;
                  };
                  stats?: {
                    followerCount?: number;
                    followingCount?: number;
                    heartCount?: number;
                    videoCount?: number;
                  };
                };
              };
            };
          };
          const info = parsed.__DEFAULT_SCOPE__?.["webapp.user-detail"]?.userInfo;
          const u = info?.user;
          const st = info?.stats;
          if (u) {
            const avatarUrl = u.avatarLarger || u.avatarMedium;
            const avatar = avatarUrl ? await fetchPublicImageJpg(avatarUrl) : null;
            return {
              category: "Ultra Pro",
              imageDataUrl: avatar || undefined,
              reply: [
                `🎵 *TikTok Creator Profile*`,
                `• *Name:* ${u.nickname || handle} ${u.verified ? "✅" : ""}`,
                `• *Username:* @${u.uniqueId || handle}`,
                u.signature ? `• *Bio:* ${u.signature.slice(0, 140)}` : "",
                `• *Followers:* ${(st?.followerCount || 0).toLocaleString()} · *Following:* ${(st?.followingCount || 0).toLocaleString()}`,
                `• *Total Likes:* ${(st?.heartCount || 0).toLocaleString()} · *Videos:* ${(st?.videoCount || 0).toLocaleString()}`,
                `• *Profile:* https://www.tiktok.com/@${u.uniqueId || handle}`,
              ]
                .filter(Boolean)
                .join("\n"),
            };
          }
        }
      }
      return { category: "Ultra Pro", status: "error", reply: `🎵 TikTok user @${handle} not found.` };
    } catch {
      return { category: "Ultra Pro", status: "error", reply: "⚠️ TikTok profile inspector temporarily unavailable." };
    }
  }

  // 16. .github2 <username or owner/repo>
  if (command === "github2") {
    const q = (rawArgs.trim() || "torvalds").replace(/^@/, "");
    try {
      const endpoint = q.includes("/")
        ? `https://api.github.com/repos/${q}`
        : `https://api.github.com/users/${encodeURIComponent(q)}`;
      const r = await fetchWithTimeout(endpoint, {
        timeoutMs: 8000,
        headers: { "User-Agent": "ALADDIN-MD79" },
      });
      if (!r.ok) {
        return { category: "Ultra Pro", status: "error", reply: `🐙 GitHub target "${q}" not found.` };
      }
      const d = (await r.json()) as Record<string, any>;
      if (q.includes("/")) {
        const avatar = d.owner?.avatar_url ? await fetchPublicImageJpg(d.owner.avatar_url) : null;
        return {
          category: "Ultra Pro",
          imageDataUrl: avatar || undefined,
          reply: [
            `🐙 *GitHub Repo: ${d.full_name}*`,
            `• *Description:* ${d.description || "No description"}`,
            `• *Stars:* ${(d.stargazers_count || 0).toLocaleString()} · *Forks:* ${(d.forks_count || 0).toLocaleString()}`,
            `• *Language:* ${d.language || "Mixed"} · *Open Issues:* ${d.open_issues_count || 0}`,
            `• *URL:* ${d.html_url}`,
          ].join("\n"),
        };
      }
      const avatar = d.avatar_url ? await fetchPublicImageJpg(d.avatar_url) : null;
      return {
        category: "Ultra Pro",
        imageDataUrl: avatar || undefined,
        reply: [
          `🐙 *GitHub Profile: ${d.name || d.login}* (@${d.login})`,
          `• *Bio:* ${d.bio || "Developer"}`,
          `• *Public Repos:* ${d.public_repos ?? 0} · *Followers:* ${(d.followers ?? 0).toLocaleString()}`,
          `• *Location:* ${d.location || "Global"}`,
          `• *URL:* ${d.html_url}`,
        ].join("\n"),
      };
    } catch {
      return { category: "Ultra Pro", status: "error", reply: "⚠️ GitHub API request failed." };
    }
  }

  // 17. .hadith2 <topic>
  if (command === "hadith2") {
    const topic = rawArgs.trim() || "kindness and good character";
    try {
      const text = await generateAiText(
        `Provide 1 authentic, well-known Sahih Hadith on the topic: "${topic}". Include: (1) English translation, (2) Short Roman Urdu summary, (3) Authentic Book & Narrator reference (Bukhari/Muslim/Tirmidhi). Do not fabricate chains.`,
        "You are an Islamic knowledge assistant. Share authentic, well-known Hadith clearly with Book reference and Roman Urdu explanation.",
        true
      );
      return {
        category: "Islamic",
        reply: `📜 *Hadith Insight (${topic})*\n\n${text}`,
      };
    } catch (err) {
      return { category: "Islamic", status: "error", reply: `⚠️ ${formatGeminiError(err)}` };
    }
  }

  // 18. .quran2 <surah:ayah>
  if (command === "quran2") {
    const ref = (rawArgs.trim() || "2:255").replace(/\s+/g, "");
    try {
      const [arRes, enRes] = await Promise.all([
        fetchWithTimeout(`https://api.alquran.cloud/v1/ayah/${encodeURIComponent(ref)}/ar.alafasy`, { timeoutMs: 8000 }),
        fetchWithTimeout(`https://api.alquran.cloud/v1/ayah/${encodeURIComponent(ref)}/en.asad`, { timeoutMs: 8000 }),
      ]);
      if (!arRes.ok) {
        return { category: "Islamic", status: "error", reply: `📖 Usage: \`${prefix}quran2 2:255\` (Surah:Ayah)` };
      }
      const ar = (await arRes.json()) as { data?: { text?: string; surah?: { englishName?: string; number?: number }; numberInSurah?: number } };
      const en = enRes.ok ? ((await enRes.json()) as { data?: { text?: string } }) : null;
      return {
        category: "Islamic",
        reply: [
          `📖 *Surah ${ar.data?.surah?.englishName || ""} (${ar.data?.surah?.number}:${ar.data?.numberInSurah})*`,
          ``,
          `${ar.data?.text || ""}`,
          en?.data?.text ? `\n*Translation:* ${en.data.text}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch {
      return { category: "Islamic", status: "error", reply: "⚠️ Quran API unavailable right now." };
    }
  }

  // 19. .aiwrite <topic>
  if (command === "aiwrite") {
    if (!rawArgs.trim()) {
      return { category: "AI", status: "error", reply: `✍️ Usage: \`${prefix}aiwrite <topic or post idea>\`` };
    }
    try {
      const out = await generateAiText(
        `Write a crisp, high-impact piece about: "${rawArgs.trim()}". Include a punchy hook, clean structured body, and 1 Roman Urdu caption line.`,
        "You are an expert bilingual copywriter and content strategist.",
        false
      );
      return { category: "AI", reply: `✍️ *AI Writer Pro*\n\n${out}` };
    } catch (err) {
      return { category: "AI", status: "error", reply: `⚠️ ${formatGeminiError(err)}` };
    }
  }

  // 20. .codefix <code or problem>
  if (command === "codefix") {
    if (!rawArgs.trim()) {
      return { category: "Heavy", status: "error", reply: `🛠️ Usage: \`${prefix}codefix <paste broken code or error>\`` };
    }
    try {
      const out = await generateAiText(
        `Debug, fix, and cleanly optimize this code or error:\n\n${rawArgs.trim()}`,
        "You are a senior software engineer. Identify the exact bug in 1-2 lines and output the clean corrected code.",
        false
      );
      return { category: "Heavy", reply: `🛠️ *CodeFix Pro*\n\n${out}` };
    } catch (err) {
      return { category: "Heavy", status: "error", reply: `⚠️ ${formatGeminiError(err)}` };
    }
  }

  return null;
}
