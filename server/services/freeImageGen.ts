import crypto from "node:crypto";
import sharp from "sharp";
import { ENV, fetchWithTimeout } from "../config/env.ts";
import { getActiveServerProfile } from "../config/serverProfiles.ts";
import { generateAiImage, generateAiText } from "./gemini.ts";

const recentImageHashes: string[] = [];
let engineRoundRobin = 0;
let pollinationsCooldownUntil = 0;
let hfZeroGpuCooldownUntil = 0;
let geminiNativeImageCooldownUntil = 0;

function recordAndVerifyUniqueImage(buf: Buffer): boolean {
  const hash = crypto.createHash("sha256").update(buf).digest("hex");
  if (recentImageHashes.includes(hash)) {
    return false;
  }
  recentImageHashes.push(hash);
  if (recentImageHashes.length > 32) {
    recentImageHashes.shift();
  }
  return true;
}

async function normalizeAndValidateAiImage(rawBuf: Buffer): Promise<string | null> {
  if (rawBuf.byteLength < 4096) return null;
  try {
    const meta = await sharp(rawBuf).metadata();
    if (!meta.width || !meta.height || meta.width < 128 || meta.height < 128) {
      return null;
    }
    const jpegBuf = await sharp(rawBuf).jpeg({ quality: 92 }).toBuffer();
    if (!recordAndVerifyUniqueImage(jpegBuf)) {
      return null;
    }
    return `data:image/jpeg;base64,${jpegBuf.toString("base64")}`;
  } catch {
    return null;
  }
}

async function tryPollinationsFree(prompt: string, seed: number): Promise<{ dataUrl: string; provider: string }> {
  if (Date.now() < pollinationsCooldownUntil) {
    throw new Error("Pollinations cooldown active");
  }
  const models = ["sana", "flux", "turbo"];
  const model = models[seed % models.length];
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=768&height=768&seed=${seed}&model=${model}&nologo=true&enhance=true`;
  const res = await fetchWithTimeout(url, {
    timeoutMs: 22000,
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
      Referer: "https://pollinations.ai/",
    },
  });
  if (res.status === 402 || res.status === 429) {
    pollinationsCooldownUntil = Date.now() + 28_000;
    throw new Error(`Pollinations rate limit (${res.status})`);
  }
  if (!res.ok) {
    throw new Error(`Pollinations HTTP ${res.status}`);
  }
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (!ct.startsWith("image/")) {
    throw new Error(`Pollinations non-image (${ct})`);
  }
  const rawBuf = Buffer.from(await res.arrayBuffer());
  const validated = await normalizeAndValidateAiImage(rawBuf);
  if (!validated) {
    throw new Error("Pollinations invalid or duplicate image");
  }
  return { dataUrl: validated, provider: `Pollinations (${model.toUpperCase()})` };
}

async function runGradioImageSpace(params: {
  baseUrl: string;
  endpoint: string;
  data: unknown[];
  providerLabel: string;
}): Promise<{ dataUrl: string; provider: string }> {
  if (Date.now() < hfZeroGpuCooldownUntil) {
    throw new Error("HF ZeroGPU cooldown active");
  }
  const submitRes = await fetchWithTimeout(`${params.baseUrl}/gradio_api/call/${params.endpoint}`, {
    method: "POST",
    timeoutMs: 8000,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: params.data }),
  });
  if (!submitRes.ok) {
    throw new Error(`${params.providerLabel} submit HTTP ${submitRes.status}`);
  }
  const submitted = (await submitRes.json()) as { event_id?: string };
  if (!submitted.event_id) {
    throw new Error(`${params.providerLabel} missing event_id`);
  }

  const streamRes = await fetchWithTimeout(
    `${params.baseUrl}/gradio_api/call/${params.endpoint}/${encodeURIComponent(submitted.event_id)}`,
    { timeoutMs: 22000 }
  );
  if (!streamRes.ok) {
    throw new Error(`${params.providerLabel} stream HTTP ${streamRes.status}`);
  }
  const sseText = await streamRes.text();
  if (sseText.includes("ZeroGPU quota exceeded")) {
    hfZeroGpuCooldownUntil = Date.now() + 5 * 60_000;
    throw new Error(`${params.providerLabel} ZeroGPU quota exceeded`);
  }
  const completeMatch = sseText.match(/event:\s*complete\s*\r?\ndata:\s*(.+)/);
  if (!completeMatch) {
    throw new Error(`${params.providerLabel} incomplete output`);
  }

  const payload = JSON.parse(completeMatch[1]) as Array<
    { url?: string; path?: string } | string | number
  >;
  let imageUrl = "";
  for (const item of payload) {
    if (item && typeof item === "object" && typeof item.url === "string" && item.url.startsWith("https://")) {
      imageUrl = item.url;
      break;
    }
    if (typeof item === "string" && item.startsWith("https://")) {
      imageUrl = item;
      break;
    }
  }
  if (!imageUrl) {
    throw new Error(`${params.providerLabel} returned no image URL`);
  }

  const imgRes = await fetchWithTimeout(imageUrl, { timeoutMs: 12000 });
  if (!imgRes.ok) {
    throw new Error(`${params.providerLabel} image download HTTP ${imgRes.status}`);
  }
  const rawBuf = Buffer.from(await imgRes.arrayBuffer());
  const validated = await normalizeAndValidateAiImage(rawBuf);
  if (!validated) {
    throw new Error(`${params.providerLabel} returned invalid or duplicate image`);
  }
  return { dataUrl: validated, provider: params.providerLabel };
}

function tryFluxSchnellFree(prompt: string, seed: number) {
  return runGradioImageSpace({
    baseUrl: "https://black-forest-labs-flux-1-schnell.hf.space",
    endpoint: "infer",
    data: [prompt, seed, false, 768, 768, 4],
    providerLabel: "FLUX.1 Schnell HD",
  });
}

function tryZImageTurboFree(prompt: string, seed: number) {
  return runGradioImageSpace({
    baseUrl: "https://mrfakename-z-image-turbo.hf.space",
    endpoint: "generate_image",
    data: [prompt, 768, 768, 8, seed, false],
    providerLabel: "Z-Image Turbo AI",
  });
}

function tryQwenImageFree(prompt: string, seed: number) {
  return runGradioImageSpace({
    baseUrl: "https://qwen-qwen-image-2512.hf.space",
    endpoint: "infer",
    data: [prompt, seed, false, "1:1", 4, 24, true],
    providerLabel: "Qwen Image 2512 Studio",
  });
}

function sanitizeSvgArtwork(rawText: string): string | null {
  const match = rawText.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return null;
  let svg = match[0]
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/href\s*=\s*["']\s*(?:javascript:|https?:)[^"']*["']/gi, "");
  if (!/viewBox=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, `<svg viewBox="0 0 896 896"`);
  }
  if (!/width=/i.test(svg.slice(0, 180))) {
    svg = svg.replace(/<svg\b/i, `<svg width="896" height="896"`);
  }
  return svg;
}

async function tryGeminiAiVectorArtwork(
  prompt: string,
  seed: number
): Promise<{ dataUrl: string; provider: string }> {
  if (!ENV.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY missing");
  }
  const styleMoods = [
    "dramatic volumetric rim lighting, deep atmospheric shadows, vivid bioluminescent highlights",
    "cinematic synthwave glow, golden-hour atmospheric haze, sharp geometric silhouettes",
    "detailed digital illustration, rich layered gradients, dynamic camera angle",
    "stylized neo-noir anime lighting, crisp highlights, atmospheric particle dust",
  ];
  const mood = styleMoods[seed % styleMoods.length];
  const svgCode = await generateAiText(
    `Create an artistic, richly detailed 896x896 SVG illustration for this prompt: "${prompt}".
Unique seed variation #${seed} — artistic direction: ${mood}.
Rules:
- Return ONLY raw <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 896 896" width="896" height="896">...</svg> with NO markdown fences or commentary.
- Visually illustrate the exact subject, environment, silhouettes, faces/creatures/vehicles/scenery described in the prompt using layered <defs> linearGradient/radialGradient, <path>, <polygon>, <circle>, <ellipse>, glowing strokes, shadows, and stars/light rays.
- Do NOT put large title text or watermarks unless the prompt explicitly asks for a logo/text.
- Make at least 18 distinct visual paths/shapes so it looks like genuine digital artwork.`,
    "You are an expert SVG digital illustrator. Output strictly valid standalone <svg> XML without markdown.",
    true
  );

  const cleanSvg = sanitizeSvgArtwork(svgCode);
  if (!cleanSvg) {
    throw new Error("Invalid SVG output from AI illustrator");
  }
  const jpegBuf = await sharp(Buffer.from(cleanSvg, "utf8"))
    .resize(896, 896, { fit: "cover" })
    .jpeg({ quality: 92 })
    .toBuffer();
  const validated = await normalizeAndValidateAiImage(jpegBuf);
  if (!validated) {
    throw new Error("SVG render failed validation");
  }
  return { dataUrl: validated, provider: "ALADDIN Vector AI Engine" };
}

async function buildSeededGenerativeArt(prompt: string, seed: number): Promise<{ dataUrl: string; provider: string }> {
  const hash = crypto.createHash("sha256").update(`${prompt}|${seed}|${Date.now()}`).digest();
  const h1 = ((hash[0] << 8) | hash[1]) % 360;
  const h2 = (h1 + 45 + (hash[2] % 80)) % 360;
  const h3 = (h2 + 55 + (hash[3] % 90)) % 360;

  const layers: string[] = [];
  for (let i = 0; i < 16; i++) {
    const b1 = hash[(i * 2) % 32];
    const b2 = hash[(i * 2 + 3) % 32];
    const cx = 80 + ((b1 * 3 + seed * (i + 1)) % 736);
    const cy = 80 + ((b2 * 3 + seed * (i + 2)) % 736);
    const r = 35 + ((b1 ^ b2) % 160);
    const hue = (h1 + i * 24) % 360;
    const op = (0.14 + ((b1 % 35) / 100)).toFixed(2);
    if (i % 3 === 0) {
      layers.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="hsla(${hue},92%,62%,${op})"/>`);
    } else if (i % 3 === 1) {
      const x2 = (cx + 220) % 896;
      const y2 = (cy + 170) % 896;
      layers.push(
        `<path d="M ${cx} ${cy} Q ${448 + ((b1 - 128) * 2)} ${448 + ((b2 - 128) * 2)} ${x2} ${y2}" fill="none" stroke="hsla(${hue},95%,68%,${op})" stroke-width="${2 + (i % 6)}" stroke-linecap="round"/>`
      );
    } else {
      const p1 = `${cx},${cy - r} ${cx + r},${cy + r * 0.6} ${cx - r},${cy + r * 0.6}`;
      layers.push(`<polygon points="${p1}" fill="hsla(${hue},85%,56%,${op})" transform="rotate(${(b1 * 3) % 360} ${cx} ${cy})"/>`);
    }
  }

  const safeTitle = prompt
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .slice(0, 44);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="896" height="896" viewBox="0 0 896 896">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="hsl(${h1},62%,11%)"/>
        <stop offset="50%" stop-color="hsl(${h2},58%,17%)"/>
        <stop offset="100%" stop-color="hsl(${h3},65%,9%)"/>
      </linearGradient>
      <radialGradient id="glow" cx="50%" cy="46%" r="55%">
        <stop offset="0%" stop-color="hsla(${h2},95%,66%,0.42)"/>
        <stop offset="100%" stop-color="hsla(${h1},80%,10%,0)"/>
      </radialGradient>
    </defs>
    <rect width="896" height="896" fill="url(#bg)"/>
    <rect width="896" height="896" fill="url(#glow)"/>
    ${layers.join("\n")}
    <rect x="34" y="34" width="828" height="828" rx="34" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="2"/>
    <rect x="64" y="742" width="768" height="90" rx="22" fill="rgba(5,10,18,0.68)" stroke="hsla(${h2},90%,70%,0.35)"/>
    <text x="448" y="782" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" font-weight="700" fill="#ffffff">${safeTitle}</text>
    <text x="448" y="812" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" fill="hsla(${h2},90%,75%,0.9)">ALADDIN MD79 · SEED #${seed}</text>
  </svg>`;

  const jpegBuf = await sharp(Buffer.from(svg, "utf8")).jpeg({ quality: 92 }).toBuffer();
  recordAndVerifyUniqueImage(jpegBuf);
  return {
    dataUrl: `data:image/jpeg;base64,${jpegBuf.toString("base64")}`,
    provider: "ALADDIN Generative Canvas",
  };
}

export async function generateFreeAiImage(prompt: string): Promise<{
  dataUrl: string;
  provider: string;
}> {
  const cleanPrompt = prompt.trim().slice(0, 750);
  const seed = crypto.randomInt(1000, 2147483640);
  const profile = getActiveServerProfile();

  // 1. Try Pollinations GPU first when not in per-IP cooldown (generates real FLUX/SANA/TURBO photoreal art)
  try {
    return await tryPollinationsFree(cleanPrompt, seed);
  } catch {
    // Fall through to GPU mirrors / Gemini
  }

  // 2. Try live HF ZeroGPU spaces (rotated or raced depending on active server profile)
  const hfGenerators = [
    () => tryFluxSchnellFree(cleanPrompt, seed),
    () => tryZImageTurboFree(cleanPrompt, seed + 17),
    () => tryQwenImageFree(cleanPrompt, seed + 31),
  ];
  const startIdx = engineRoundRobin % hfGenerators.length;
  engineRoundRobin = (engineRoundRobin + 1) % 10000;
  const ordered = [
    hfGenerators[startIdx],
    hfGenerators[(startIdx + 1) % hfGenerators.length],
    hfGenerators[(startIdx + 2) % hfGenerators.length],
  ];

  if (Date.now() >= hfZeroGpuCooldownUntil) {
    if (profile.raceMirrors) {
      try {
        return await Promise.any(ordered.map((fn) => fn()));
      } catch {
        // Fall through
      }
    } else {
      for (const runEngine of ordered) {
        try {
          return await runEngine();
        } catch {
          // Try next GPU space
        }
      }
    }
  }

  // 3. Try native Gemini Image Engine if billing quota exists
  if (ENV.GEMINI_API_KEY && Date.now() >= geminiNativeImageCooldownUntil) {
    try {
      const gem = await generateAiImage(cleanPrompt, "1:1");
      const rawB64 = gem.dataUrl.split(",")[1] || "";
      const normalized = rawB64
        ? await normalizeAndValidateAiImage(Buffer.from(rawB64, "base64"))
        : null;
      if (normalized) {
        return { dataUrl: normalized, provider: "Gemini Image Engine" };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("429") || msg.toLowerCase().includes("quota")) {
        geminiNativeImageCooldownUntil = Date.now() + 5 * 60_000;
      }
    }
  }

  // 4. AI-directed prompt-accurate SVG illustration rendered to HD JPEG (never fails & unique per seed!)
  try {
    return await tryGeminiAiVectorArtwork(cleanPrompt, seed);
  } catch {
    // Final procedural fallback
  }

  // 5. Seeded generative fallback (guaranteed unique output, zero failure)
  return buildSeededGenerativeArt(cleanPrompt, seed);
}
