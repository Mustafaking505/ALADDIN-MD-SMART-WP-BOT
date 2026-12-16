import crypto from "node:crypto";
import sharp from "sharp";
import { generateFreeAiImage } from "../../services/freeImageGen.ts";
import { makeVideoStickerWithAudio } from "../../services/mediaProcessor.ts";
import { getMenuBannerDataUrl } from "../../services/phonkMenu.ts";
import type { CommandContext, CommandResult } from "../types.ts";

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
    if (!cur) cur = w.slice(0, maxChars);
    else if (cur.length + 1 + w.length <= maxChars) cur += ` ${w}`;
    else {
      lines.push(cur);
      cur = w.slice(0, maxChars);
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function hashSeed(str: string): Buffer {
  return crypto.createHash("sha256").update(str).digest();
}

interface ImageThemeSpec {
  title: string;
  bg1: string;
  bg2: string;
  accent: string;
  glow: string;
  text: string;
  motif: "rings" | "grid" | "shards" | "flames" | "waves" | "crown" | "shield" | "dragon" | "skull" | "holo" | "matrix" | "starburst";
  w?: number;
  h?: number;
}

const IMAGE_THEMES: Record<string, ImageThemeSpec> = {
  imgneon: { title: "NEON CYBER STUDIO", bg1: "#020b09", bg2: "#052e23", accent: "#20c997", glow: "#6ee7b7", text: "#ecfdf5", motif: "rings" },
  imgcyber: { title: "CYBERNETIC MATRIX", bg1: "#050714", bg2: "#0d1b3e", accent: "#00f5d4", glow: "#38bdf8", text: "#e0f2fe", motif: "grid" },
  imggold: { title: "ROYAL EMPEROR GOLD", bg1: "#120c02", bg2: "#2f2005", accent: "#fbbf24", glow: "#fde68a", text: "#fffbeb", motif: "crown" },
  imgmatrix: { title: "BINARY GHOST MATRIX", bg1: "#000a03", bg2: "#022c13", accent: "#22c55e", glow: "#86efac", text: "#dcfce7", motif: "matrix" },
  imgfire: { title: "INFERNO PHOENIX", bg1: "#170403", bg2: "#450a0a", accent: "#f97316", glow: "#facc15", text: "#fff7ed", motif: "flames" },
  imgice: { title: "GLACIER CRYO CORE", bg1: "#02101d", bg2: "#082f49", accent: "#38bdf8", glow: "#bae6fd", text: "#f0f9ff", motif: "shards" },
  imggalaxy: { title: "DEEP COSMOS NEBULA", bg1: "#070316", bg2: "#1e1b4b", accent: "#a855f7", glow: "#f472b6", text: "#faf5ff", motif: "starburst" },
  imgroyal: { title: "SOVEREIGN PALACE", bg1: "#0c0519", bg2: "#2e1065", accent: "#e879f9", glow: "#facc15", text: "#fdf4ff", motif: "crown" },
  imgglitch: { title: "SIGNAL OVERDRIVE", bg1: "#08080c", bg2: "#18181b", accent: "#ef4444", glow: "#22d3ee", text: "#fafafa", motif: "holo" },
  imgvapor: { title: "VAPORWAVE HORIZON", bg1: "#170527", bg2: "#3b0764", accent: "#f43f5e", glow: "#22d3ee", text: "#fdf2f8", motif: "waves" },
  imgpixel: { title: "RETRO ARCADE 8-BIT", bg1: "#090d16", bg2: "#1e293b", accent: "#10b981", glow: "#f59e0b", text: "#f8fafc", motif: "grid" },
  imgmanga: { title: "SHONEN IMPACT INK", bg1: "#09090b", bg2: "#27272a", accent: "#f8fafc", glow: "#ef4444", text: "#ffffff", motif: "starburst" },
  imgsmoke: { title: "SHADOW PHANTOM MIST", bg1: "#030706", bg2: "#0f241d", accent: "#34d399", glow: "#94a3b8", text: "#f1f5f9", motif: "waves" },
  imgholo: { title: "PRISM HOLOGRAPHIC", bg1: "#051218", bg2: "#164e63", accent: "#2dd4bf", glow: "#c084fc", text: "#f0fdfa", motif: "holo" },
  imgcrystal: { title: "DIAMOND PRISM", bg1: "#031413", bg2: "#0d3b38", accent: "#5eead4", glow: "#ffffff", text: "#f0fdfa", motif: "shards" },
  imgshadow: { title: "OBSIDIAN STEALTH", bg1: "#000000", bg2: "#0a1914", accent: "#10b981", glow: "#059669", text: "#d1fae5", motif: "shield" },
  imglightning: { title: "THUNDER VOLT STORM", bg1: "#04081a", bg2: "#172554", accent: "#60a5fa", glow: "#fde047", text: "#eff6ff", motif: "starburst" },
  imgaurora: { title: "NORTHERN AURORA", bg1: "#02120f", bg2: "#064e3b", accent: "#2dd4bf", glow: "#a7f3d0", text: "#ecfdf5", motif: "waves" },
  imgemerald: { title: "SEA EMERALD 7T9", bg1: "#010b08", bg2: "#064e3b", accent: "#20c997", glow: "#6ee7b7", text: "#ecfdf5", motif: "rings" },
  imgcrimson: { title: "BLOOD MOON TITAN", bg1: "#140205", bg2: "#4c0519", accent: "#fb7185", glow: "#f43f5e", text: "#fff1f2", motif: "flames" },
  img3d: { title: "ISOMETRIC 3D DEPTH", bg1: "#030b14", bg2: "#0f172a", accent: "#14b8a6", glow: "#38bdf8", text: "#f8fafc", motif: "shards" },
  imgposter: { title: "CINEMA PREMIERE", bg1: "#09070e", bg2: "#211536", accent: "#f59e0b", glow: "#20c997", text: "#ffffff", motif: "rings", w: 960, h: 1200 },
  imgbanner: { title: "CHANNEL WIDE BANNER", bg1: "#010b08", bg2: "#053326", accent: "#20c997", glow: "#a7f3d0", text: "#ecfdf5", motif: "waves", w: 1280, h: 720 },
  imgthumb: { title: "VIRAL THUMBNAIL HD", bg1: "#14040a", bg2: "#092a24", accent: "#f43f5e", glow: "#20c997", text: "#ffffff", motif: "starburst", w: 1280, h: 720 },
  imgavatar: { title: "PRO AVATAR CREST", bg1: "#02100d", bg2: "#064e3b", accent: "#34d399", glow: "#fbbf24", text: "#ffffff", motif: "rings" },
  imgshield: { title: "GUARDIAN AEGIS", bg1: "#030a08", bg2: "#092e22", accent: "#10b981", glow: "#6ee7b7", text: "#ecfdf5", motif: "shield" },
  imgcrown: { title: "DYNASTY CROWN", bg1: "#0e0902", bg2: "#2a1a05", accent: "#f59e0b", glow: "#fde68a", text: "#fffbeb", motif: "crown" },
  imgdragon: { title: "EMERALD WYVERN", bg1: "#030b09", bg2: "#0a2e23", accent: "#20c997", glow: "#fb923c", text: "#ecfdf5", motif: "dragon" },
  imgskull: { title: "REAPER PHANTOM", bg1: "#050507", bg2: "#18181b", accent: "#ef4444", glow: "#a855f7", text: "#f4f4f5", motif: "skull" },
  imgminimal: { title: "SWISS PURE MINIMAL", bg1: "#070b0a", bg2: "#0f1715", accent: "#20c997", glow: "#e2e8f0", text: "#f8fafc", motif: "rings" },
};

function renderMotifSvg(spec: ImageThemeSpec, w: number, h: number, seed: Buffer): string {
  const cx = Math.round(w / 2);
  const cy = Math.round(h / 2);
  const minDim = Math.min(w, h);
  const lines: string[] = [];

  // Dynamic orbital nodes & layered rays unique to every generation seed
  const rotOffset = (seed[0] / 255) * Math.PI * 2;
  for (let i = 0; i < 24; i++) {
    const px = Math.round(((seed[i % 32] * 3 + seed[(i + 5) % 32] * 7 + i * 41) % 1000) * (w / 1000));
    const py = Math.round(((seed[(i + 9) % 32] * 5 + seed[(i + 13) % 32] * 3 + i * 67) % 1000) * (h / 1000));
    const r = 2 + (seed[(i + 17) % 32] % 9);
    const op = (0.16 + (seed[(i + 19) % 32] % 35) / 100).toFixed(2);
    lines.push(`<circle cx="${px}" cy="${py}" r="${r}" fill="${i % 2 === 0 ? spec.glow : spec.accent}" opacity="${op}"/>`);
  }

  // Unique curved aurora ribbon per seed
  const ctrl1Y = Math.round(h * (0.2 + (seed[2] % 60) / 100));
  const ctrl2Y = Math.round(h * (0.2 + (seed[3] % 60) / 100));
  lines.push(
    `<path d="M 0 ${Math.round(h * (0.25 + (seed[4] % 45) / 100))} C ${Math.round(w * 0.33)} ${ctrl1Y}, ${Math.round(w * 0.66)} ${ctrl2Y}, ${w} ${Math.round(h * (0.25 + (seed[5] % 45) / 100))}" fill="none" stroke="${spec.glow}" stroke-width="5" opacity="0.22" transform="rotate(${Math.round((rotOffset * 180) / Math.PI) % 24 - 12} ${cx} ${cy})"/>`
  );

  switch (spec.motif) {
    case "grid":
      for (let x = 0; x <= w; x += 64) {
        lines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${h}" stroke="${spec.accent}" stroke-width="1" opacity="0.16"/>`);
      }
      for (let y = 0; y <= h; y += 64) {
        lines.push(`<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="${spec.accent}" stroke-width="1" opacity="0.16"/>`);
      }
      lines.push(`<rect x="${cx - 240}" y="${cy - 180}" width="480" height="360" rx="28" fill="none" stroke="${spec.glow}" stroke-width="3" opacity="0.65"/>`);
      break;
    case "matrix":
      for (let i = 0; i < 14; i++) {
        const x = Math.round((w / 15) * (i + 1));
        const colH = Math.round(h * (0.45 + (seed[i % 32] % 45) / 100));
        lines.push(`<rect x="${x - 2}" y="40" width="4" height="${colH}" rx="2" fill="${spec.accent}" opacity="0.28"/>`);
      }
      lines.push(`<circle cx="${cx}" cy="${cy}" r="${Math.round(minDim * 0.34)}" fill="none" stroke="${spec.glow}" stroke-width="2" stroke-dasharray="12 8" opacity="0.55"/>`);
      break;
    case "flames":
      lines.push(`<path d="M ${cx} ${cy - 310} C ${cx + 210} ${cy - 140}, ${cx + 250} ${cy + 140}, ${cx} ${cy + 300} C ${cx - 250} ${cy + 140}, ${cx - 210} ${cy - 140}, ${cx} ${cy - 310} Z" fill="${spec.accent}" opacity="0.22" stroke="${spec.glow}" stroke-width="3"/>`);
      lines.push(`<path d="M ${cx} ${cy - 220} C ${cx + 130} ${cy - 90}, ${cx + 140} ${cy + 100}, ${cx} ${cy + 210} C ${cx - 140} ${cy + 100}, ${cx - 130} ${cy - 90}, ${cx} ${cy - 220} Z" fill="${spec.glow}" opacity="0.15"/>`);
      break;
    case "shards":
      for (let i = 0; i < 8; i++) {
        const angle = (Math.PI * 2 * i) / 8;
        const x1 = cx + Math.round(Math.cos(angle) * 140);
        const y1 = cy + Math.round(Math.sin(angle) * 140);
        const x2 = cx + Math.round(Math.cos(angle + 0.28) * 370);
        const y2 = cy + Math.round(Math.sin(angle + 0.28) * 370);
        const x3 = cx + Math.round(Math.cos(angle - 0.28) * 370);
        const y3 = cy + Math.round(Math.sin(angle - 0.28) * 370);
        lines.push(`<polygon points="${x1},${y1} ${x2},${y2} ${x3},${y3}" fill="${spec.accent}" opacity="0.16" stroke="${spec.glow}" stroke-width="1.5"/>`);
      }
      break;
    case "waves":
      for (let i = 0; i < 6; i++) {
        const yBase = cy - 160 + i * 68;
        lines.push(`<path d="M 0 ${yBase} Q ${Math.round(w * 0.25)} ${yBase - 65}, ${cx} ${yBase} T ${w} ${yBase}" fill="none" stroke="${i % 2 === 0 ? spec.accent : spec.glow}" stroke-width="3" opacity="0.4"/>`);
      }
      break;
    case "crown":
      lines.push(`<polygon points="${cx - 210},${cy + 65} ${cx - 250},${cy - 125} ${cx - 105},${cy - 25} ${cx},${cy - 185} ${cx + 105},${cy - 25} ${cx + 250},${cy - 125} ${cx + 210},${cy + 65}" fill="${spec.accent}" opacity="0.22" stroke="${spec.glow}" stroke-width="4"/>`);
      lines.push(`<rect x="${cx - 210}" y="${cy + 75}" width="420" height="28" rx="14" fill="${spec.accent}" opacity="0.35"/>`);
      break;
    case "shield":
      lines.push(`<path d="M ${cx} ${cy - 270} L ${cx + 220} ${cy - 185} V ${cy + 15} C ${cx + 220} ${cy + 175}, ${cx + 115} ${cy + 250}, ${cx} ${cy + 300} C ${cx - 115} ${cy + 250}, ${cx - 220} ${cy + 175}, ${cx - 220} ${cy + 15} V ${cy - 185} Z" fill="${spec.accent}" opacity="0.16" stroke="${spec.glow}" stroke-width="4"/>`);
      break;
    case "dragon":
      lines.push(`<path d="M ${cx - 280} ${cy + 40} Q ${cx - 180} ${cy - 220}, ${cx} ${cy - 110} Q ${cx + 180} ${cy - 220}, ${cx + 280} ${cy + 40} Q ${cx + 140} ${cy - 20}, ${cx} ${cy + 165} Q ${cx - 140} ${cy - 20}, ${cx - 280} ${cy + 40} Z" fill="${spec.accent}" opacity="0.24" stroke="${spec.glow}" stroke-width="3.5"/>`);
      break;
    case "skull":
      lines.push(`<circle cx="${cx}" cy="${cy - 45}" r="185" fill="${spec.accent}" opacity="0.16" stroke="${spec.glow}" stroke-width="3.5"/>`);
      lines.push(`<circle cx="${cx - 68}" cy="${cy - 55}" r="36" fill="${spec.bg1}" stroke="${spec.glow}" stroke-width="3"/>`);
      lines.push(`<circle cx="${cx + 68}" cy="${cy - 55}" r="36" fill="${spec.bg1}" stroke="${spec.glow}" stroke-width="3"/>`);
      lines.push(`<rect x="${cx - 88}" y="${cy + 95}" width="176" height="65" rx="16" fill="${spec.accent}" opacity="0.22" stroke="${spec.glow}" stroke-width="3"/>`);
      break;
    case "holo":
      for (let i = 0; i < 10; i++) {
        const y = 110 + i * Math.round((h - 220) / 10);
        const shift = (seed[i % 32] % 70) - 35;
        lines.push(`<rect x="${120 + shift}" y="${y}" width="${w - 240}" height="10" rx="5" fill="${i % 2 === 0 ? spec.accent : spec.glow}" opacity="0.26"/>`);
      }
      break;
    case "starburst":
      for (let i = 0; i < 16; i++) {
        const a = (Math.PI * 2 * i) / 16;
        const r = i % 2 === 0 ? Math.round(minDim * 0.42) : Math.round(minDim * 0.25);
        lines.push(`<line x1="${cx}" y1="${cy}" x2="${cx + Math.round(Math.cos(a) * r)}" y2="${cy + Math.round(Math.sin(a) * r)}" stroke="${spec.glow}" stroke-width="2.5" opacity="0.35"/>`);
      }
      break;
    default:
      lines.push(`<circle cx="${cx}" cy="${cy}" r="${Math.round(minDim * 0.36)}" fill="none" stroke="${spec.accent}" stroke-width="4" opacity="0.5"/>`);
      lines.push(`<circle cx="${cx}" cy="${cy}" r="${Math.round(minDim * 0.28)}" fill="none" stroke="${spec.glow}" stroke-width="2" stroke-dasharray="14 10" opacity="0.7"/>`);
      break;
  }
  return lines.join("\n");
}

async function generateHeavyThemeArtwork(
  cmd: string,
  promptText: string
): Promise<{ dataUrl: string; engine: string }> {
  const spec = IMAGE_THEMES[cmd] || IMAGE_THEMES.imgneon;
  const w = spec.w || 1024;
  const h = spec.h || 1024;

  // Generate genuine, unique AI art styled with the selected studio theme
  try {
    const styledPrompt = `${promptText}, ${spec.title} visual style, ${spec.motif} atmosphere, ultra detailed vibrant digital artwork, dramatic studio lighting, unique composition`;
    const aiImg = await Promise.race([
      generateFreeAiImage(styledPrompt),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("studio_ai_timeout")), 26000)
      ),
    ]);
    const aiBuf = Buffer.from(aiImg.dataUrl.split(",")[1] || "", "base64");
    if (aiBuf.byteLength > 4096) {
      const fitted = await sharp(aiBuf)
        .resize(w, h, { fit: "cover", position: "center" })
        .toBuffer();
      const frameSvg = Buffer.from(
        `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
          <rect x="18" y="18" width="${w - 36}" height="${h - 36}" rx="28" fill="none" stroke="${spec.accent}" stroke-width="4" stroke-opacity="0.72"/>
          <rect x="${Math.round(w / 2) - 185}" y="${h - 68}" width="370" height="36" rx="18" fill="rgba(0,0,0,0.68)" stroke="${spec.glow}" stroke-width="1.5"/>
          <text x="${Math.round(w / 2)}" y="${h - 44}" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" font-weight="800" fill="${spec.glow}" text-anchor="middle" letter-spacing="3">${escapeXml(spec.title)} · 7T9</text>
        </svg>`
      );
      const composited = await sharp(fitted)
        .composite([{ input: frameSvg }])
        .jpeg({ quality: 92 })
        .toBuffer();
      return {
        dataUrl: `data:image/jpeg;base64,${composited.toString("base64")}`,
        engine: aiImg.provider,
      };
    }
  } catch {
    // Graceful fallback to non-repeating randomized generative SVG composition
  }

  const nonce = crypto.randomBytes(16).toString("hex");
  const seed = hashSeed(`${cmd}:${promptText}:${Date.now()}:${nonce}`);
  const lines = wrapLines(promptText, w > 1100 ? 22 : 16, 3);
  const startY = Math.round(h * 0.46) - ((lines.length - 1) * 44);
  const motif = renderMotifSvg(spec, w, h, seed);
  const haloCx = 30 + (seed[10] % 41);
  const haloCy = 30 + (seed[11] % 41);

  const svg = Buffer.from(
    `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="${(seed[6] % 100) / 100}" y1="${(seed[7] % 100) / 100}" x2="${(seed[8] % 100) / 100}" y2="1">
          <stop offset="0%" stop-color="${spec.bg1}"/>
          <stop offset="55%" stop-color="${spec.bg2}"/>
          <stop offset="100%" stop-color="#020304"/>
        </linearGradient>
        <radialGradient id="halo" cx="${haloCx}%" cy="${haloCy}%" r="60%">
          <stop offset="0%" stop-color="${spec.accent}" stop-opacity="0.42"/>
          <stop offset="100%" stop-color="${spec.bg1}" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="strokeGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${spec.glow}"/>
          <stop offset="100%" stop-color="${spec.accent}"/>
        </linearGradient>
      </defs>
      <rect width="${w}" height="${h}" fill="url(#bg)"/>
      <rect width="${w}" height="${h}" fill="url(#halo)"/>
      ${motif}
      <rect x="44" y="44" width="${w - 88}" height="${h - 88}" rx="36" fill="rgba(0,0,0,0.34)" stroke="url(#strokeGrad)" stroke-width="4"/>
      <rect x="64" y="64" width="${w - 128}" height="${h - 128}" rx="26" fill="none" stroke="${spec.accent}" stroke-width="1.5" stroke-opacity="0.45"/>
      <rect x="${Math.round(w / 2) - 210}" y="86" width="420" height="46" rx="23" fill="rgba(0,0,0,0.68)" stroke="${spec.accent}" stroke-width="2"/>
      <text x="${Math.round(w / 2)}" y="116" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="800" fill="${spec.glow}" text-anchor="middle" letter-spacing="4">${escapeXml(spec.title)}</text>
      ${lines
        .map(
          (ln, idx) =>
            `<text x="${Math.round(w / 2)}" y="${startY + idx * 88}" font-family="DejaVu Sans, Arial, sans-serif" font-size="${
              ln.length > 13 ? 62 : 76
            }" font-weight="900" fill="${spec.text}" stroke="#000000" stroke-width="4" text-anchor="middle" letter-spacing="3">${escapeXml(
              ln.toUpperCase()
            )}</text>`
        )
        .join("\n")}
      <line x1="${Math.round(w * 0.2)}" y1="${h - 165}" x2="${Math.round(w * 0.8)}" y2="${h - 165}" stroke="url(#strokeGrad)" stroke-width="3" opacity="0.7"/>
      <text x="${Math.round(w / 2)}" y="${h - 118}" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700" fill="${spec.glow}" text-anchor="middle" letter-spacing="5">ALADDIN MD 7T9 · IMAGE STUDIO</text>
      <text x="${Math.round(w / 2)}" y="${h - 84}" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="600" fill="#cbd5e1" text-anchor="middle" letter-spacing="3">STYLE: .${escapeXml(cmd.toUpperCase())}</text>
    </svg>`
  );

  const out = await sharp(svg).jpeg({ quality: 92 }).toBuffer();
  return {
    dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
    engine: "7T9 Generative Studio",
  };
}

const UPSCALE_PRESETS: Record<
  number,
  { name: string; width: number; sigma: number; m1: number; m2: number; sat: number; bri: number; median?: number; normalize?: boolean; tint?: { r: number; g: number; b: number } }
> = {
  1: { name: "Crisp 2K Standard", width: 1600, sigma: 1.2, m1: 1.0, m2: 2.0, sat: 1.08, bri: 1.02 },
  2: { name: "Crystal Clear 2K", width: 1800, sigma: 1.4, m1: 1.1, m2: 2.2, sat: 1.12, bri: 1.03, normalize: true },
  3: { name: "Portrait Skin Smooth", width: 1600, sigma: 1.1, m1: 0.8, m2: 1.8, sat: 1.06, bri: 1.04, median: 3 },
  4: { name: "Ultra HD 4K Detail", width: 2200, sigma: 1.7, m1: 1.3, m2: 2.5, sat: 1.14, bri: 1.02 },
  5: { name: "Cinema Emerald Grade", width: 1920, sigma: 1.5, m1: 1.2, m2: 2.1, sat: 1.18, bri: 1.01, tint: { r: 240, g: 255, b: 248 } },
  6: { name: "Anime Clean Line", width: 2048, sigma: 1.9, m1: 1.5, m2: 2.8, sat: 1.22, bri: 1.03, median: 3 },
  7: { name: "HDR Vivid Boost", width: 1920, sigma: 1.6, m1: 1.2, m2: 2.4, sat: 1.28, bri: 1.04, normalize: true },
  8: { name: "Low-Light Rescue", width: 1600, sigma: 1.3, m1: 1.0, m2: 2.0, sat: 1.1, bri: 1.18, normalize: true },
  9: { name: "Editorial Magazine", width: 2000, sigma: 1.5, m1: 1.2, m2: 2.3, sat: 1.04, bri: 1.02, normalize: true },
  10: { name: "Golden Hour Warmth", width: 1800, sigma: 1.4, m1: 1.1, m2: 2.0, sat: 1.16, bri: 1.05, tint: { r: 255, g: 244, b: 224 } },
  11: { name: "Cool Cyber Crisp", width: 1920, sigma: 1.6, m1: 1.3, m2: 2.4, sat: 1.12, bri: 1.02, tint: { r: 230, g: 248, b: 255 } },
  12: { name: "Fine Texture Pro", width: 2100, sigma: 1.8, m1: 1.4, m2: 2.6, sat: 1.1, bri: 1.01 },
  13: { name: "Soft Glow Dream", width: 1600, sigma: 1.0, m1: 0.9, m2: 1.6, sat: 1.15, bri: 1.06, median: 3 },
  14: { name: "Monochrome Silver HD", width: 2000, sigma: 1.7, m1: 1.3, m2: 2.5, sat: 0.08, bri: 1.03, normalize: true },
  15: { name: "Extreme 2.5K Master", width: 2560, sigma: 2.0, m1: 1.5, m2: 3.0, sat: 1.14, bri: 1.03, normalize: true },
  16: { name: "7T9 Royal Remaster", width: 2400, sigma: 1.85, m1: 1.4, m2: 2.8, sat: 1.2, bri: 1.04, normalize: true },
};

async function applyStudioFx(
  cmd: string,
  buf: Buffer,
  rawArgs: string,
  userName: string
): Promise<{ dataUrl: string; summary: string; mime: string } | null> {
  const meta = await sharp(buf).metadata();
  const w = Math.min(1080, Math.max(480, meta.width || 720));
  const h = Math.min(1080, Math.max(480, meta.height || 720));

  switch (cmd) {
    case "duotone": {
      const out = await sharp(buf)
        .resize(w, h, { fit: "inside" })
        .grayscale()
        .tint({ r: 28, g: 212, b: 158 })
        .modulate({ brightness: 1.08 })
        .jpeg({ quality: 92 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Emerald Duotone Filter", mime: "image/jpeg" };
    }
    case "vignette": {
      const base = await sharp(buf).resize(w, h, { fit: "inside" }).toBuffer();
      const bMeta = await sharp(base).metadata();
      const bw = bMeta.width || w;
      const bh = bMeta.height || h;
      const vigSvg = Buffer.from(
        `<svg width="${bw}" height="${bh}" xmlns="http://www.w3.org/2000/svg">
          <defs><radialGradient id="v" cx="50%" cy="50%" r="70%"><stop offset="45%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#000" stop-opacity="0.82"/></radialGradient></defs>
          <rect width="${bw}" height="${bh}" fill="url(#v)"/>
        </svg>`
      );
      const out = await sharp(base).composite([{ input: vigSvg }]).jpeg({ quality: 92 }).toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Cinema Shadow Vignette", mime: "image/jpeg" };
    }
    case "emboss": {
      const out = await sharp(buf)
        .resize(w, h, { fit: "inside" })
        .convolve({ width: 3, height: 3, kernel: [-2, -1, 0, -1, 1, 1, 0, 1, 2] })
        .jpeg({ quality: 92 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "3D Relief Emboss", mime: "image/jpeg" };
    }
    case "sharpenpro": {
      const out = await sharp(buf)
        .resize(Math.min(2048, w * 2), undefined, { kernel: "lanczos3" })
        .sharpen({ sigma: 2.3, m1: 1.6, m2: 3.2 })
        .normalize()
        .jpeg({ quality: 94 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Sharpen Pro Master", mime: "image/jpeg" };
    }
    case "asciiart": {
      const small = await sharp(buf).resize(52, 26, { fit: "fill" }).grayscale().raw().toBuffer();
      const ramp = " .:-=+*#%@";
      const rows: string[] = [];
      for (let y = 0; y < 26; y++) {
        let line = "";
        for (let x = 0; x < 52; x++) {
          const val = small[y * 52 + x] || 0;
          line += ramp[Math.min(ramp.length - 1, Math.floor((val / 255) * ramp.length))];
        }
        rows.push(line);
      }
      const svg = Buffer.from(
        `<svg width="860" height="580" xmlns="http://www.w3.org/2000/svg">
          <rect width="860" height="580" fill="#030706"/>
          <rect x="16" y="16" width="828" height="548" rx="18" fill="none" stroke="#20c997" stroke-width="2"/>
          ${rows
            .map(
              (r, i) =>
                `<text x="34" y="${54 + i * 19}" font-family="DejaVu Sans Mono, monospace" font-size="14" fill="#6ee7b7">${escapeXml(
                  r
                )}</text>`
            )
            .join("")}
        </svg>`
      );
      const out = await sharp(svg).png().toBuffer();
      return { dataUrl: `data:image/png;base64,${out.toString("base64")}`, summary: "ASCII Matrix Art", mime: "image/png" };
    }
    case "pixelart": {
      const down = await sharp(buf).resize(64, 64, { fit: "inside" }).png().toBuffer();
      const out = await sharp(down).resize(720, 720, { fit: "inside", kernel: "nearest" }).png().toBuffer();
      return { dataUrl: `data:image/png;base64,${out.toString("base64")}`, summary: "Retro 8-Bit Pixel Art", mime: "image/png" };
    }
    case "watermark": {
      const base = await sharp(buf).resize(800, 800, { fit: "inside" }).toBuffer();
      const m = await sharp(base).metadata();
      const bw = m.width || 800;
      const bh = m.height || 800;
      const label = escapeXml((rawArgs.trim() || `${userName} · TEAM 7T9`).slice(0, 32));
      const wmSvg = Buffer.from(
        `<svg width="${bw}" height="${bh}" xmlns="http://www.w3.org/2000/svg">
          <text x="${Math.round(bw / 2)}" y="${Math.round(bh / 2)}" transform="rotate(-24 ${Math.round(bw / 2)} ${Math.round(bh / 2)})" font-family="DejaVu Sans, Arial, sans-serif" font-size="42" font-weight="900" fill="#ffffff" fill-opacity="0.28" stroke="#000" stroke-opacity="0.2" text-anchor="middle">${label}</text>
          <rect x="20" y="${bh - 52}" width="${bw - 40}" height="34" rx="10" fill="rgba(0,0,0,0.6)"/>
          <text x="${bw - 34}" y="${bh - 29}" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="700" fill="#6ee7b7" text-anchor="end">${label}</text>
        </svg>`
      );
      const out = await sharp(base).composite([{ input: wmSvg }]).jpeg({ quality: 92 }).toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Stamped Custom Watermark", mime: "image/jpeg" };
    }
    case "collagegrid": {
      const tile = await sharp(buf).resize(340, 340, { fit: "cover" }).png().toBuffer();
      const tileInv = await sharp(tile).modulate({ hue: 90, saturation: 1.3 }).png().toBuffer();
      const tileCool = await sharp(tile).grayscale().tint({ r: 40, g: 220, b: 170 }).png().toBuffer();
      const tileWarm = await sharp(tile).modulate({ brightness: 1.1, saturation: 1.4 }).png().toBuffer();
      const out = await sharp({
        create: { width: 720, height: 720, channels: 4, background: { r: 4, g: 12, b: 9, alpha: 1 } },
      })
        .composite([
          { input: tile, left: 14, top: 14 },
          { input: tileInv, left: 366, top: 14 },
          { input: tileCool, left: 14, top: 366 },
          { input: tileWarm, left: 366, top: 366 },
        ])
        .jpeg({ quality: 92 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "2x2 Quad Color Collage", mime: "image/jpeg" };
    }
    case "polaroid": {
      const photo = await sharp(buf).resize(640, 640, { fit: "cover" }).jpeg({ quality: 90 }).toBuffer();
      const cap = escapeXml((rawArgs.trim() || `${userName} • 7T9 MEMORIES`).slice(0, 34));
      const frame = Buffer.from(
        `<svg width="720" height="860" xmlns="http://www.w3.org/2000/svg">
          <rect width="720" height="860" fill="#07130f"/>
          <rect x="24" y="24" width="672" height="812" rx="18" fill="#f8fafc"/>
          <text x="360" y="758" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="800" fill="#0f172a" text-anchor="middle">${cap}</text>
          <text x="360" y="798" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="600" fill="#059669" text-anchor="middle" letter-spacing="4">ALADDIN MD 7T9 POLAROID</text>
        </svg>`
      );
      const out = await sharp(frame)
        .composite([{ input: photo, left: 40, top: 48 }])
        .jpeg({ quality: 92 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Polaroid Instant Frame", mime: "image/jpeg" };
    }
    case "glitchimg": {
      const base = await sharp(buf).resize(720, 720, { fit: "inside" }).toBuffer();
      const m = await sharp(base).metadata();
      const bw = m.width || 720;
      const bh = m.height || 720;
      const scanSvg = Buffer.from(
        `<svg width="${bw}" height="${bh}" xmlns="http://www.w3.org/2000/svg">
          <rect x="0" y="${Math.round(bh * 0.22)}" width="${bw}" height="14" fill="#ef4444" fill-opacity="0.32"/>
          <rect x="0" y="${Math.round(bh * 0.56)}" width="${bw}" height="18" fill="#22d3ee" fill-opacity="0.35"/>
          <rect x="0" y="${Math.round(bh * 0.78)}" width="${bw}" height="10" fill="#20c997" fill-opacity="0.4"/>
        </svg>`
      );
      const out = await sharp(base)
        .modulate({ saturation: 1.5, hue: 25 })
        .composite([{ input: scanSvg }])
        .jpeg({ quality: 90 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Cyber Glitch Scanlines", mime: "image/jpeg" };
    }
    case "thermal": {
      const out = await sharp(buf)
        .resize(w, h, { fit: "inside" })
        .grayscale()
        .tint({ r: 255, g: 92, b: 28 })
        .modulate({ brightness: 1.15 })
        .normalize()
        .jpeg({ quality: 92 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Infrared Thermal Vision", mime: "image/jpeg" };
    }
    case "nightvision": {
      const out = await sharp(buf)
        .resize(w, h, { fit: "inside" })
        .grayscale()
        .tint({ r: 34, g: 240, b: 110 })
        .normalize()
        .jpeg({ quality: 92 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Tactical Night Vision NVG", mime: "image/jpeg" };
    }
    case "sketch": {
      const out = await sharp(buf)
        .resize(w, h, { fit: "inside" })
        .grayscale()
        .convolve({ width: 3, height: 3, kernel: [-1, -1, -1, -1, 8, -1, -1, -1, -1] })
        .negate()
        .normalize()
        .jpeg({ quality: 92 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Charcoal Pencil Sketch", mime: "image/jpeg" };
    }
    case "oilpaint": {
      const out = await sharp(buf)
        .resize(w, h, { fit: "inside" })
        .median(7)
        .modulate({ saturation: 1.38, brightness: 1.04 })
        .sharpen({ sigma: 1.1 })
        .jpeg({ quality: 92 })
        .toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Impasto Oil Painting", mime: "image/jpeg" };
    }
    case "comicbook": {
      const base = await sharp(buf)
        .resize(760, 760, { fit: "inside" })
        .median(5)
        .modulate({ saturation: 1.65 })
        .sharpen({ sigma: 2.0 })
        .toBuffer();
      const m = await sharp(base).metadata();
      const bw = m.width || 760;
      const bh = m.height || 760;
      const border = Buffer.from(
        `<svg width="${bw}" height="${bh}" xmlns="http://www.w3.org/2000/svg">
          <rect x="6" y="6" width="${bw - 12}" height="${bh - 12}" fill="none" stroke="#000000" stroke-width="12"/>
          <rect x="20" y="20" width="170" height="36" rx="8" fill="#facc15" stroke="#000" stroke-width="3"/>
          <text x="105" y="44" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="900" fill="#000" text-anchor="middle">POW! 7T9</text>
        </svg>`
      );
      const out = await sharp(base).composite([{ input: border }]).jpeg({ quality: 92 }).toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Comic Book Halftone Pop", mime: "image/jpeg" };
    }
    case "neonframe": {
      const photo = await sharp(buf).resize(680, 680, { fit: "cover" }).png().toBuffer();
      const frame = Buffer.from(
        `<svg width="780" height="780" xmlns="http://www.w3.org/2000/svg">
          <rect width="780" height="780" fill="#020806"/>
          <rect x="24" y="24" width="732" height="732" rx="34" fill="none" stroke="#20c997" stroke-width="8"/>
          <rect x="38" y="38" width="704" height="704" rx="26" fill="none" stroke="#6ee7b7" stroke-width="2"/>
          <text x="390" y="766" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="800" fill="#6ee7b7" text-anchor="middle" letter-spacing="4">ALADDIN MD 7T9 NEON FRAME</text>
        </svg>`
      );
      const out = await sharp(frame).composite([{ input: photo, left: 50, top: 50 }]).jpeg({ quality: 92 }).toBuffer();
      return { dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`, summary: "Sea-Green Neon Frame", mime: "image/jpeg" };
    }
    default:
      return null;
  }
}

async function renderStudioCard(
  cmd: string,
  rawArgs: string,
  user: CommandContext["user"]
): Promise<string> {
  const parts = rawArgs.split("|").map((s) => s.trim()).filter(Boolean);
  let heading = "";
  let sub = "";
  let badge = "TEAM 7T9";

  if (cmd === "shipcard") {
    const a = escapeXml(parts[0] || user.name);
    const b = escapeXml(parts[1] || "Laiba Queen");
    const pct = 60 + (hashSeed(`${a}:${b}`).readUInt8(0) % 41);
    heading = `${a} ❤️ ${b}`;
    sub = `COMPATIBILITY SCORE: ${pct}% — DESTINED MATCH`;
    badge = "ROYAL SHIP METER";
  } else if (cmd === "rankcard") {
    const name = escapeXml(parts[0] || user.name);
    heading = `${name}`;
    sub = `LEVEL ${user.level} · ${user.xp} XP · ${user.coins} COINS · ${user.role.toUpperCase()}`;
    badge = "ALADDIN RANK CARD";
  } else if (cmd === "levelup") {
    const name = escapeXml(parts[0] || user.name);
    heading = `LEVEL UP! ${name}`;
    sub = `PROMOTED TO LEVEL ${user.level + 1} · +250 BONUS COINS`;
    badge = "PROGRESSION MILESTONE";
  } else if (cmd === "welcomeimg") {
    const name = escapeXml(parts[0] || user.name);
    const grp = escapeXml(parts[1] || "ALADDIN MD 7T9 COMMUNITY");
    heading = `WELCOME ${name}!`;
    sub = `JOINED ${grp}`;
    badge = "OFFICIAL WELCOME";
  } else if (cmd === "byeimg") {
    const name = escapeXml(parts[0] || user.name);
    const grp = escapeXml(parts[1] || "ALADDIN MD 7T9 COMMUNITY");
    heading = `GOODBYE ${name}`;
    sub = `DEPARTED FROM ${grp} — WISH YOU THE BEST`;
    badge = "FAREWELL CARD";
  } else {
    heading = escapeXml((parts[0] || "WHICH TEAM 7T9 POWER IS BEST?").slice(0, 34));
    sub = escapeXml((parts.slice(1).join("  •  ") || "A) AI Studio   •   B) Phonk Mode   •   C) Channel Reactor").slice(0, 62));
    badge = "LIVE COMMUNITY POLL";
  }

  const svg = Buffer.from(
    `<svg width="1080" height="540" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="cbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#02120e"/>
          <stop offset="50%" stop-color="#063d2d"/>
          <stop offset="100%" stop-color="#010403"/>
        </linearGradient>
      </defs>
      <rect width="1080" height="540" fill="url(#cbg)"/>
      <rect x="28" y="28" width="1024" height="484" rx="30" fill="rgba(0,0,0,0.45)" stroke="#20c997" stroke-width="3.5"/>
      <rect x="64" y="62" width="320" height="44" rx="22" fill="#059669" fill-opacity="0.35" stroke="#6ee7b7" stroke-width="1.5"/>
      <text x="224" y="90" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="800" fill="#a7f3d0" text-anchor="middle" letter-spacing="3">${badge}</text>
      <text x="540" y="255" font-family="DejaVu Sans, Arial, sans-serif" font-size="${heading.length > 20 ? 46 : 58}" font-weight="900" fill="#ffffff" stroke="#000" stroke-width="3" text-anchor="middle">${heading}</text>
      <text x="540" y="330" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="700" fill="#6ee7b7" text-anchor="middle">${sub}</text>
      <line x1="120" y1="410" x2="960" y2="410" stroke="#20c997" stroke-opacity="0.4" stroke-width="2"/>
      <text x="540" y="458" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="700" fill="#cbd5e1" text-anchor="middle" letter-spacing="4">ALADDIN MD 7T9 · LAIBA QUEEN &amp; MUSTAFA KING</text>
    </svg>`
  );
  const out = await sharp(svg).png().toBuffer();
  return `data:image/png;base64,${out.toString("base64")}`;
}

export async function handleImageStudio30Command(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, attachment, user } = ctx;
  const prefix = settings.prefix || ".";

  // 1.5 .logo <style> <text>
  if (command === "logo") {
    const parts = rawArgs.trim().split(/\s+/);
    const LOGO_PRESETS: Record<string, { title: string; bg1: string; bg2: string; accent: string; glow: string; text: string }> = {
      cyberpunk: { title: "CYBERPUNK LOGO", bg1: "#0a0118", bg2: "#2e0854", accent: "#f43f5e", glow: "#22d3ee", text: "#ffffff" },
      neon: { title: "NEON GLOW LOGO", bg1: "#010f0b", bg2: "#064e3b", accent: "#20c997", glow: "#6ee7b7", text: "#ecfdf5" },
      luxury: { title: "ROYAL LUXURY LOGO", bg1: "#120c02", bg2: "#2f2005", accent: "#fbbf24", glow: "#fde68a", text: "#fffbeb" },
      fire: { title: "INFERNO FIRE LOGO", bg1: "#1a0402", bg2: "#450a0a", accent: "#f97316", glow: "#facc15", text: "#fff7ed" },
      royal: { title: "SOVEREIGN CROWN LOGO", bg1: "#0c0519", bg2: "#2e1065", accent: "#e879f9", glow: "#facc15", text: "#fdf4ff" },
      gold: { title: "EMPEROR GOLD LOGO", bg1: "#0f0b01", bg2: "#3d2b02", accent: "#eab308", glow: "#fef08a", text: "#fefce8" },
      glass: { title: "FROSTED GLASS LOGO", bg1: "#041115", bg2: "#0f3642", accent: "#38bdf8", glow: "#7dd3fc", text: "#f0f9ff" },
      matrix: { title: "MATRIX GHOST LOGO", bg1: "#000a03", bg2: "#022c13", accent: "#22c55e", glow: "#86efac", text: "#dcfce7" },
      cyber: { title: "CYBERNETIC AI LOGO", bg1: "#020817", bg2: "#0f172a", accent: "#06b6d4", glow: "#38bdf8", text: "#f8fafc" },
      galaxy: { title: "COSMIC GALAXY LOGO", bg1: "#070316", bg2: "#1e1b4b", accent: "#a855f7", glow: "#f472b6", text: "#faf5ff" },
    };
    const styleKey = (parts[0] || "neon").toLowerCase();
    const preset = LOGO_PRESETS[styleKey] || LOGO_PRESETS.neon;
    const logoText = (parts.length > 1 ? parts.slice(1).join(" ") : rawArgs || user.name || "TEAM 7T9").slice(0, 32);

    const svg = Buffer.from(
      `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="lbg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${preset.bg1}"/>
            <stop offset="100%" stop-color="${preset.bg2}"/>
          </linearGradient>
          <radialGradient id="lglow" cx="50%" cy="50%" r="60%">
            <stop offset="0%" stop-color="${preset.accent}" stop-opacity="0.5"/>
            <stop offset="100%" stop-color="${preset.bg1}" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1024" height="1024" fill="url(#lbg)"/>
        <rect width="1024" height="1024" fill="url(#lglow)"/>
        <circle cx="512" cy="512" r="380" fill="none" stroke="${preset.accent}" stroke-width="6" opacity="0.45"/>
        <circle cx="512" cy="512" r="340" fill="none" stroke="${preset.glow}" stroke-width="2" stroke-dasharray="16 10" opacity="0.6"/>
        <polygon points="512,120 780,280 780,740 512,904 244,740 244,280" fill="rgba(0,0,0,0.55)" stroke="${preset.glow}" stroke-width="4"/>
        <rect x="272" y="442" width="480" height="140" rx="20" fill="rgba(0,0,0,0.75)" stroke="${preset.accent}" stroke-width="3"/>
        <text x="512" y="528" font-family="DejaVu Sans, Arial, sans-serif" font-size="${logoText.length > 12 ? 44 : 60}" font-weight="900" fill="${preset.text}" text-anchor="middle" letter-spacing="3">${escapeXml(logoText.toUpperCase())}</text>
        <text x="512" y="570" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="700" fill="${preset.glow}" text-anchor="middle" letter-spacing="5">${escapeXml(preset.title)}</text>
        <text x="512" y="960" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" font-weight="800" fill="#94a3b8" text-anchor="middle" letter-spacing="4">ALADDIN MD 7T9 · TEAM 7T9</text>
      </svg>`
    );
    const out = await sharp(svg).jpeg({ quality: 92 }).toBuffer();
    const dataUrl = `data:image/jpeg;base64,${out.toString("base64")}`;
    return {
      category: "Image Studio",
      imageDataUrl: dataUrl,
      fileDataUrl: dataUrl,
      fileName: `logo-${styleKey}-${Date.now()}.jpg`,
      reply: `✨ *Logo Generated (${preset.title})*\n• Style: \`${styleKey}\`\n• Text: *${logoText}*\n• Available styles: cyberpunk, neon, luxury, fire, royal, gold, glass, matrix, cyber, galaxy`,
    };
  }

  // 1. 30 Heavy Image Section Generators
  if (command in IMAGE_THEMES) {
    const prompt = rawArgs.trim() || user.name || "ALADDIN 7T9";
    const generated = await generateHeavyThemeArtwork(command, prompt);
    const spec = IMAGE_THEMES[command];
    return {
      category: "Image Studio",
      imageDataUrl: generated.dataUrl,
      fileName: `${command}-${Date.now()}.jpg`,
      reply: `🎨 *${spec.title} Generated*\n• Command: \`${prefix}${command}\`\n• Prompt: *${prompt}*\n• Engine: ${generated.engine}`,
    };
  }

  // 2. .audiosticker
  if (command === "audiosticker" || command === "asticker") {
    if (!attachment) {
      return {
        category: "AudioSticker",
        status: "error",
        reply: `🎙️ Kisi bhi *Video* (ya Image) par reply karke \`${prefix}audiosticker\` likhein to uska 512×512 Sticker + Audio Voice track ban kar send hoga!`,
      };
    }
    const isVideo =
      attachment.mimeType.startsWith("video/") ||
      (attachment.type === "file" && /\.(mp4|mov|mkv|webm|gif)$/i.test(attachment.filename || ""));
    if (isVideo) {
      const vidBuf = Buffer.from(attachment.base64, "base64");
      const out = await makeVideoStickerWithAudio(vidBuf);
      return {
        category: "AudioSticker",
        reply: out.hasAudio
          ? `🎙️ *Audio Sticker Ready (${Math.round(out.stickerBytes / 1024)} KB)*\n• Original sound extracted with Mute/Unmute toggle!`
          : `🎞️ *Animated Sticker Ready (${Math.round(out.stickerBytes / 1024)} KB)*`,
        stickerWebpBase64: out.webpBase64,
        audioDataUrl: out.audioDataUrl,
        stickerHasAudioToggle: out.hasAudio,
      };
    }

    const srcBuf =
      attachment.type === "image"
        ? Buffer.from(attachment.base64, "base64")
        : Buffer.from(
            (await getMenuBannerDataUrl(settings))?.split(",")[1] || "",
            "base64"
          );
    const webpBuf = await sharp(srcBuf)
      .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 88 })
      .toBuffer();
    const audioDataUrl =
      attachment.type === "audio" || attachment.mimeType.startsWith("audio/")
        ? `data:${attachment.mimeType};base64,${attachment.base64}`
        : undefined;
    return {
      category: "AudioSticker",
      reply: `🎙️ *Audio Sticker Created* (512×512 WebP)`,
      stickerWebpBase64: webpBuf.toString("base64"),
      audioDataUrl,
      stickerHasAudioToggle: Boolean(audioDataUrl),
    };
  }

  // 2B. .stickeraudio2 / .audiosticker2 — Single unified Sticker with in-sticker sound & Mute/Unmute (zero extra text)
  if (command === "stickeraudio2" || command === "audiosticker2") {
    if (!attachment) {
      return {
        category: "AudioSticker",
        status: "error",
        reply: `🎙️ Kisi bhi *Video* (ya Image) par reply karke \`${prefix}stickeraudio2\` likhein — ek single sticker usi video ke sound + Mute/Unmute toggle ke sath ban jayega!`,
      };
    }
    const isVideo =
      attachment.mimeType.startsWith("video/") ||
      (attachment.type === "file" && /\.(mp4|mov|mkv|webm|gif)$/i.test(attachment.filename || ""));

    if (isVideo) {
      const vidBuf = Buffer.from(attachment.base64, "base64");
      const out = await makeVideoStickerWithAudio(vidBuf);
      return {
        category: "AudioSticker",
        skipEnvelope: true,
        reply: "",
        stickerWebpBase64: out.webpBase64,
        audioDataUrl: out.audioDataUrl,
        stickerHasAudioToggle: out.hasAudio,
        singleStickerAudioMode: true,
      };
    }

    const srcBuf =
      attachment.type === "image"
        ? Buffer.from(attachment.base64, "base64")
        : Buffer.from(
            (await getMenuBannerDataUrl(settings))?.split(",")[1] || "",
            "base64"
          );
    const webpBuf = await sharp(srcBuf)
      .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 88 })
      .toBuffer();
    const audioDataUrl =
      attachment.type === "audio" || attachment.mimeType.startsWith("audio/")
        ? `data:${attachment.mimeType};base64,${attachment.base64}`
        : undefined;
    return {
      category: "AudioSticker",
      skipEnvelope: true,
      reply: "",
      stickerWebpBase64: webpBuf.toString("base64"),
      audioDataUrl,
      stickerHasAudioToggle: Boolean(audioDataUrl),
      singleStickerAudioMode: true,
    };
  }

  // 3. .upscale1 .. .upscale16
  const upMatch = command.match(/^upscale([1-9]|1[0-6])$/);
  if (upMatch) {
    const num = Number(upMatch[1]);
    const preset = UPSCALE_PRESETS[num];
    if (!attachment || attachment.type !== "image") {
      return {
        category: "AudioSticker",
        status: "error",
        reply: `✨ Kisi bhi *Photo* ko attach/reply karke \`${prefix}${command}\` likhein.\n• Preset #${num}: *${preset.name}* (${preset.width}px HD)`,
      };
    }
    const rawBuf = Buffer.from(attachment.base64, "base64");
    const meta = await sharp(rawBuf).metadata();
    const targetW = Math.max(meta.width || 800, preset.width);
    let pipe = sharp(rawBuf).resize({ width: Math.min(2800, targetW), kernel: "lanczos3", withoutEnlargement: false });
    if (preset.median) pipe = pipe.median(preset.median);
    if (preset.normalize) pipe = pipe.normalize();
    if (preset.tint) pipe = pipe.tint(preset.tint);
    pipe = pipe
      .sharpen({ sigma: preset.sigma, m1: preset.m1, m2: preset.m2 })
      .modulate({ saturation: preset.sat, brightness: preset.bri });

    const out = await pipe.jpeg({ quality: 94 }).toBuffer();
    const dataUrl = `data:image/jpeg;base64,${out.toString("base64")}`;
    return {
      category: "AudioSticker",
      imageDataUrl: dataUrl,
      fileDataUrl: dataUrl,
      fileName: `aladdin-${command}.jpg`,
      reply: `✨ *${command.toUpperCase()} — ${preset.name}*\n• Output: ${Math.min(2800, targetW)}px HD · ${Math.round(out.byteLength / 1024)} KB`,
    };
  }

  // 4. .unblur
  if (command === "unblur") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "AudioSticker",
        status: "error",
        reply: `🔍 Kisi bhi dhundli (blur) photo par reply karke \`${prefix}unblur\` likhein.`,
      };
    }
    const rawBuf = Buffer.from(attachment.base64, "base64");
    const meta = await sharp(rawBuf).metadata();
    const out = await sharp(rawBuf)
      .resize({ width: Math.min(2200, Math.round((meta.width || 800) * 1.6)), kernel: "lanczos3" })
      .sharpen({ sigma: 2.2, m1: 1.5, m2: 3.0 })
      .normalize()
      .modulate({ saturation: 1.08 })
      .jpeg({ quality: 94 })
      .toBuffer();
    const dataUrl = `data:image/jpeg;base64,${out.toString("base64")}`;
    return {
      category: "AudioSticker",
      imageDataUrl: dataUrl,
      fileDataUrl: dataUrl,
      fileName: "aladdin-unblur.jpg",
      reply: `🔍 *Unblur Restoration Complete* (${Math.round(out.byteLength / 1024)} KB)`,
    };
  }

  // 5. .blurface
  if (command === "blurface" || command === "faceblur") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "AudioSticker",
        status: "error",
        reply: `🙈 Kisi bhi portrait photo par reply karke \`${prefix}blurface [strength 6-40]\` likhein.`,
      };
    }
    const sigma = Math.min(40, Math.max(6, Number(rawArgs) || 18));
    const rawBuf = Buffer.from(attachment.base64, "base64");
    const normalized = await sharp(rawBuf).rotate().png().toBuffer();
    const meta = await sharp(normalized).metadata();
    const w = meta.width || 640;
    const h = meta.height || 640;
    const cx = Math.round(w * 0.5);
    const cy = Math.round(h * 0.36);
    const rx = Math.round(w * 0.24);
    const ry = Math.round(h * 0.24);

    // Feathered elliptical alpha mask over upper-center face zone
    const maskSvg = Buffer.from(
      `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="fm" cx="50%" cy="50%" r="50%">
            <stop offset="55%" stop-color="white" stop-opacity="1"/>
            <stop offset="100%" stop-color="white" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="${w}" height="${h}" fill="black"/>
        <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#fm)"/>
      </svg>`
    );

    const blurredFull = await sharp(normalized).blur(sigma).png().toBuffer();
    const maskAlpha = await sharp(maskSvg).extractChannel("red").toBuffer();
    const maskedBlur = await sharp(blurredFull).joinChannel(maskAlpha).png().toBuffer();
    const out = await sharp(normalized)
      .composite([{ input: maskedBlur, blend: "over" }])
      .jpeg({ quality: 92 })
      .toBuffer();

    const dataUrl = `data:image/jpeg;base64,${out.toString("base64")}`;
    return {
      category: "AudioSticker",
      imageDataUrl: dataUrl,
      fileDataUrl: dataUrl,
      fileName: "aladdin-blurface.jpg",
      reply: `🙈 *Portrait Face Privacy Blur Applied* (Strength: ${sigma} · Feathered Mask)`,
    };
  }

  // 6. 22 Bonus Studio FX & Graphic Cards
  const studioFilterCommands = new Set([
    "duotone", "vignette", "emboss", "sharpenpro", "asciiart", "pixelart", "watermark",
    "collagegrid", "polaroid", "glitchimg", "thermal", "nightvision", "sketch", "oilpaint",
    "comicbook", "neonframe",
  ]);
  if (studioFilterCommands.has(command)) {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Studio FX",
        status: "error",
        reply: `🎭 Photo par reply karke \`${prefix}${command}\` likhein (maslan \`${prefix}${command}\`).`,
      };
    }
    const buf = Buffer.from(attachment.base64, "base64");
    const fx = await applyStudioFx(command, buf, rawArgs, user.name);
    if (!fx) return null;
    return {
      category: "Studio FX",
      imageDataUrl: fx.dataUrl,
      fileDataUrl: fx.dataUrl,
      fileName: `aladdin-${command}.${fx.mime === "image/png" ? "png" : "jpg"}`,
      reply: `🎭 *${fx.summary} Applied!*`,
    };
  }

  const cardCommands = new Set([
    "shipcard", "rankcard", "levelup", "welcomeimg", "byeimg", "pollcard",
  ]);
  if (cardCommands.has(command)) {
    const imageDataUrl = await renderStudioCard(command, rawArgs, user);
    return {
      category: "Studio FX",
      imageDataUrl,
      fileDataUrl: imageDataUrl,
      fileName: `${command}-7t9.png`,
      reply: `🪪 *${command.toUpperCase()} Card Ready!*`,
    };
  }

  return null;
}
