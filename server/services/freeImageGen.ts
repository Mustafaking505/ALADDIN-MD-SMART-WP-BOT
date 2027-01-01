import sharp from "sharp";
import { ENV, fetchWithTimeout } from "../config/env.ts";
import { formatGeminiError, generateAiImage } from "./gemini.ts";

async function tryFluxSchnellFree(prompt: string): Promise<string | null> {
  const seed = Math.floor(Math.random() * 2147483647);
  const submitRes = await fetchWithTimeout(
    "https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/call/infer",
    {
      method: "POST",
      timeoutMs: 6500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        data: [prompt, seed, true, 1024, 1024, 4],
      }),
    }
  );
  if (!submitRes.ok) return null;
  const submitted = (await submitRes.json()) as { event_id?: string };
  if (!submitted.event_id) return null;

  const streamRes = await fetchWithTimeout(
    `https://black-forest-labs-flux-1-schnell.hf.space/gradio_api/call/infer/${encodeURIComponent(
      submitted.event_id
    )}`,
    { timeoutMs: 18000 }
  );
  if (!streamRes.ok) return null;
  const sseText = await streamRes.text();

  const completeMatch = sseText.match(/event:\s*complete\s*\r?\ndata:\s*(.+)/);
  if (!completeMatch) return null;

  const payload = JSON.parse(completeMatch[1]) as Array<{ url?: string; path?: string }>;
  const imageUrl = payload?.[0]?.url;
  if (!imageUrl || !imageUrl.startsWith("https://")) return null;

  const imgRes = await fetchWithTimeout(imageUrl, { timeoutMs: 9000 });
  if (!imgRes.ok) return null;
  const rawBuf = Buffer.from(await imgRes.arrayBuffer());
  if (rawBuf.byteLength < 1024) return null;

  const jpegBuf = await sharp(rawBuf).jpeg({ quality: 92 }).toBuffer();
  return `data:image/jpeg;base64,${jpegBuf.toString("base64")}`;
}

async function tryPollinationsFree(prompt: string): Promise<string | null> {
  const seed = Math.floor(Math.random() * 999999);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(
    prompt
  )}?width=768&height=768&nologo=true&seed=${seed}`;
  try {
    const res = await fetchWithTimeout(url, {
      timeoutMs: 12000,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "image/*,*/*;q=0.8",
      },
    });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!ct.startsWith("image/")) return null;

    const rawBuf = Buffer.from(await res.arrayBuffer());
    if (rawBuf.byteLength < 1024) return null;

    const jpegBuf = await sharp(rawBuf).jpeg({ quality: 92 }).toBuffer();
    return `data:image/jpeg;base64,${jpegBuf.toString("base64")}`;
  } catch {
    return null;
  }
}

export async function generateFreeAiImage(prompt: string): Promise<{
  dataUrl: string;
  provider: string;
}> {
  const cleanPrompt = prompt.trim().slice(0, 800);

  try {
    const pollDataUrl = await tryPollinationsFree(cleanPrompt);
    if (pollDataUrl) {
      return { dataUrl: pollDataUrl, provider: "Pollinations AI (Free)" };
    }
  } catch {
    // Fall through
  }

  try {
    const fluxDataUrl = await tryFluxSchnellFree(cleanPrompt);
    if (fluxDataUrl) {
      return { dataUrl: fluxDataUrl, provider: "FLUX.1 Schnell (Free)" };
    }
  } catch {
    // Fall through
  }

  if (ENV.GEMINI_API_KEY) {
    try {
      const gem = await generateAiImage(cleanPrompt, "1:1");
      return { dataUrl: gem.dataUrl, provider: "Gemini Image Engine" };
    } catch (err) {
      throw new Error(formatGeminiError(err));
    }
  }

  throw new Error(
    "Free AI image server allows 1 image every 45 seconds. Please try again in a minute."
  );
}
