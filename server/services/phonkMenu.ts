import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { fetchWithTimeout } from "../config/env.ts";
import { isSafePublicUrl } from "../security/auth.ts";
import {
  buildWavFromPcmOrAudio,
  convertAudioToOggOpus,
} from "./mediaProcessor.ts";

const CUSTOM_ASSETS_DIR = path.resolve(process.cwd(), "data/custom_assets");
const HOSTED_MEDIA_DIR = path.resolve(process.cwd(), "data/hosted_media");

const DEFAULT_MENU_BANNER_REL =
  "public/assets/aistudio/file_00000000a4188211bb768ac389f266d5_0cd5a7b4.png";
const DEFAULT_BOT_AVATAR_REL =
  "public/assets/aistudio/file_00000000a4188211bb768ac389f266d5_0cd5a7b4.png";

// Default Menu Song: ATLXS - PASSO BEM SOLTO (Slowed) via legal Audius Open Streaming API
const DEFAULT_AUDIUS_TRACK_ID = "oRojRZ7";

let cachedBannerKey = "";
let cachedMenuImageDataUrl: string | null = null;
let cachedMenuImageBuffer: Buffer | null = null;
let cachedSongKey = "";
let cachedSongDataUrl: string | null = null;
let cachedSongBuffer: Buffer | null = null;
let cachedSongMime = "audio/mpeg";
let cachedSongFetchedAt = 0;
let songWarmPromise: Promise<string> | null = null;

export function invalidateMenuMediaCache() {
  cachedBannerKey = "";
  cachedMenuImageDataUrl = null;
  cachedMenuImageBuffer = null;
  cachedSongKey = "";
  cachedSongDataUrl = null;
  cachedSongBuffer = null;
  cachedSongMime = "audio/mpeg";
  cachedSongFetchedAt = 0;
}

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function resolveInsideDir(baseDir: string, relOrFile: string): string | null {
  const clean = path.basename(relOrFile);
  if (!clean) return null;
  const resolved = path.resolve(baseDir, clean);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

export async function saveCustomBotImage(buffer: Buffer): Promise<string> {
  ensureDir(CUSTOM_ASSETS_DIR);
  const outBuf = await sharp(buffer)
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
  const dest = path.resolve(CUSTOM_ASSETS_DIR, "bot_banner.jpg");
  fs.writeFileSync(dest, outBuf);
  invalidateMenuMediaCache();
  return "bot_banner.jpg";
}

export function saveCustomMenuSong(
  buffer: Buffer,
  ext: string
): { filename: string; mimeType: string } {
  ensureDir(CUSTOM_ASSETS_DIR);
  const safeExt = [".mp3", ".wav", ".ogg", ".m4a"].includes(ext.toLowerCase())
    ? ext.toLowerCase()
    : ".mp3";
  const filename = `menu_song${safeExt}`;
  const dest = path.resolve(CUSTOM_ASSETS_DIR, filename);
  fs.writeFileSync(dest, buffer);
  invalidateMenuMediaCache();
  const mimeMap: Record<string, string> = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
  };
  return { filename, mimeType: mimeMap[safeExt] || "audio/mpeg" };
}

function detectImageMimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "image/jpeg";
}

export function getPublicBotImageBuffer(
  settings: Record<string, string>,
  preferAvatarFallback = false
): { buffer: Buffer; mimeType: string } | null {
  if (settings.menu_image_mode === "custom_upload") {
    const customPath = path.resolve(CUSTOM_ASSETS_DIR, "bot_banner.jpg");
    if (fs.existsSync(customPath)) {
      return { buffer: fs.readFileSync(customPath), mimeType: "image/jpeg" };
    }
  }
  const rel = preferAvatarFallback ? DEFAULT_BOT_AVATAR_REL : DEFAULT_MENU_BANNER_REL;
  const abs = path.resolve(process.cwd(), rel);
  if (fs.existsSync(abs)) {
    return { buffer: fs.readFileSync(abs), mimeType: detectImageMimeFromPath(abs) };
  }
  return null;
}

export async function getMenuBannerDataUrl(
  settings?: Record<string, string>
): Promise<string | undefined> {
  const mode = settings?.menu_image_mode || "default";
  const imageUrl = settings?.menu_image_url || "";
  const version = settings?.bot_image_version || "1";
  const cacheKey = `${mode}:${imageUrl}:${version}`;

  if (cachedMenuImageDataUrl && cachedBannerKey === cacheKey) {
    return cachedMenuImageDataUrl;
  }

  try {
    if (mode === "custom_upload") {
      const customPath = path.resolve(CUSTOM_ASSETS_DIR, "bot_banner.jpg");
      if (fs.existsSync(customPath)) {
        const buf = fs.readFileSync(customPath);
        cachedMenuImageBuffer = buf;
        cachedMenuImageDataUrl = `data:image/jpeg;base64,${buf.toString("base64")}`;
        cachedBannerKey = cacheKey;
        return cachedMenuImageDataUrl;
      }
    }

    if (mode === "url" && imageUrl && isSafePublicUrl(imageUrl)) {
      const res = await fetchWithTimeout(imageUrl, { timeoutMs: 4000 });
      if (res.ok) {
        const ct = (res.headers.get("content-type") || "image/jpeg").split(";")[0];
        if (ct.startsWith("image/")) {
          const arr = await res.arrayBuffer();
          if (arr.byteLength > 0 && arr.byteLength <= 6 * 1024 * 1024) {
            const buf = Buffer.from(arr);
            cachedMenuImageBuffer = buf;
            cachedMenuImageDataUrl = `data:${ct};base64,${buf.toString("base64")}`;
            cachedBannerKey = cacheKey;
            return cachedMenuImageDataUrl;
          }
        }
      }
    }

    const abs = path.resolve(process.cwd(), DEFAULT_MENU_BANNER_REL);
    if (fs.existsSync(abs)) {
      const buf = fs.readFileSync(abs);
      const mime = detectImageMimeFromPath(abs);
      cachedMenuImageBuffer = buf;
      cachedMenuImageDataUrl = `data:${mime};base64,${buf.toString("base64")}`;
      cachedBannerKey = cacheKey;
      return cachedMenuImageDataUrl;
    }
  } catch {
    // Fallback below
  }

  const abs = path.resolve(process.cwd(), DEFAULT_MENU_BANNER_REL);
  if (fs.existsSync(abs)) {
    const buf = fs.readFileSync(abs);
    const mime = detectImageMimeFromPath(abs);
    cachedMenuImageBuffer = buf;
    return `data:${mime};base64,${buf.toString("base64")}`;
  }
  return undefined;
}

export function getCachedMenuImageBuffer(): Buffer | null {
  return cachedMenuImageBuffer;
}

export function getCachedMenuAudioBuffer(): { buffer: Buffer; mime: string } | null {
  if (!cachedSongBuffer || cachedSongBuffer.byteLength === 0) return null;
  return { buffer: cachedSongBuffer, mime: cachedSongMime || "audio/mpeg" };
}

export async function warmMenuMediaCache(settings?: Record<string, string>): Promise<void> {
  await Promise.allSettled([
    getMenuBannerDataUrl(settings),
    getMenuPhonkAudioDataUrl(settings),
  ]);
}

/**
 * Synthesizes a 10-second 118 BPM Slowed Dark Phonk 808 + Cowbell loop WAV in pure Node.js
 * as an instant zero-dependency fallback if live Audius stream is unreachable.
 */
function synthesizeDarkPhonkWavDataUrl(): { dataUrl: string; buffer: Buffer; mime: string } {
  const sampleRate = 24000;
  const durationSec = 10;
  const totalSamples = sampleRate * durationSec;
  const pcm = Buffer.alloc(totalSamples * 2);

  const bpm = 118;
  const stepDur = 60 / bpm / 2;
  const melody = [293.66, 293.66, 349.23, 293.66, 440.0, 392.0, 349.23, 293.66];

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const stepIdx = Math.floor(t / stepDur);
    const stepTime = t - stepIdx * stepDur;
    const beatInBar = stepIdx % 8;

    let sub = 0;
    if (beatInBar === 0 || beatInBar === 3 || beatInBar === 4 || beatInBar === 6) {
      const freq = 42 + 84 * Math.exp(-stepTime * 20);
      const env = Math.exp(-stepTime * 4.2);
      sub = Math.tanh(Math.sin(2 * Math.PI * freq * stepTime) * 2.4) * env * 0.58;
    }

    const noteFreq = melody[beatInBar];
    const cowEnv = Math.exp(-stepTime * 9.5);
    const osc1 = Math.sin(2 * Math.PI * noteFreq * stepTime);
    const osc2 = Math.sin(2 * Math.PI * (noteFreq * 1.498) * stepTime);
    const cowbell = Math.tanh((osc1 + osc2) * 1.4) * cowEnv * 0.27;

    const hatEnv = Math.exp(-stepTime * 35);
    const noise = (Math.random() * 2 - 1) * hatEnv * 0.12;

    const mixed = Math.max(-0.98, Math.min(0.98, sub + cowbell + noise));
    pcm.writeInt16LE(Math.round(mixed * 32767), i * 2);
  }

  const out = buildWavFromPcmOrAudio(pcm, sampleRate, 1);
  const b64 = out.dataUrl.split(",")[1] || "";
  return { dataUrl: out.dataUrl, buffer: Buffer.from(b64, "base64"), mime: "audio/wav" };
}

export function getCachedMenuPhonkAudioDataUrl(
  settings?: Record<string, string>
): string | undefined {
  const mode = settings?.menu_song_mode || "audius";
  const audiusId = settings?.menu_song_audius_id || DEFAULT_AUDIUS_TRACK_ID;
  const songUrl = settings?.menu_song_url || "";
  const songPath = settings?.menu_song_path || "";
  const cacheKey = `${mode}:${audiusId}:${songUrl}:${songPath}`;
  if (cachedSongDataUrl && cachedSongKey === cacheKey) {
    return cachedSongDataUrl;
  }
  if (!songWarmPromise) {
    void getMenuPhonkAudioDataUrl(settings);
  }
  return undefined;
}

async function fetchAudiusTrackBuffer(trackId: string): Promise<Buffer | null> {
  try {
    const res = await fetchWithTimeout(
      `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(trackId)}/stream`,
      {
        timeoutMs: 20000,
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; ALADDIN-MD79/2.2)",
          Accept: "audio/*,*/*;q=0.9",
        },
      }
    );
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    if (arr.byteLength > 10000 && arr.byteLength <= 15 * 1024 * 1024) {
      return Buffer.from(arr);
    }
  } catch {
    // Try search fallback below
  }
  return null;
}

export async function getMenuPhonkAudioDataUrl(
  settings?: Record<string, string>
): Promise<string> {
  const mode = settings?.menu_song_mode || "audius";
  const audiusId = settings?.menu_song_audius_id || DEFAULT_AUDIUS_TRACK_ID;
  const songUrl = settings?.menu_song_url || "";
  const songPath = settings?.menu_song_path || "";
  const cacheKey = `${mode}:${audiusId}:${songUrl}:${songPath}`;
  const now = Date.now();

  if (cachedSongDataUrl && cachedSongKey === cacheKey && now - cachedSongFetchedAt < 3600000) {
    return cachedSongDataUrl;
  }

  if (songWarmPromise) {
    return songWarmPromise;
  }

  songWarmPromise = (async () => {
    try {
      if (mode === "custom_upload" && songPath) {
        const resolved = resolveInsideDir(CUSTOM_ASSETS_DIR, songPath);
        if (resolved && fs.existsSync(resolved)) {
          const ext = path.extname(resolved).toLowerCase();
          const mime =
            ext === ".wav"
              ? "audio/wav"
              : ext === ".ogg"
              ? "audio/ogg"
              : ext === ".m4a"
              ? "audio/mp4"
              : "audio/mpeg";
          const buf = fs.readFileSync(resolved);
          cachedSongBuffer = buf;
          cachedSongMime = mime;
          cachedSongDataUrl = `data:${mime};base64,${buf.toString("base64")}`;
          cachedSongKey = cacheKey;
          cachedSongFetchedAt = now;
          return cachedSongDataUrl;
        }
      }

      if (mode === "url" && songUrl && isSafePublicUrl(songUrl)) {
        const res = await fetchWithTimeout(songUrl, { timeoutMs: 18000, redirect: "follow" });
        if (res.ok) {
          const arr = await res.arrayBuffer();
          if (arr.byteLength > 2000 && arr.byteLength <= 15 * 1024 * 1024) {
            const ct = (res.headers.get("content-type") || "audio/mpeg").split(";")[0];
            const mime = ct.startsWith("audio/") ? ct : "audio/mpeg";
            const buf = Buffer.from(arr);
            cachedSongBuffer = buf;
            cachedSongMime = mime;
            cachedSongDataUrl = `data:${mime};base64,${buf.toString("base64")}`;
            cachedSongKey = cacheKey;
            cachedSongFetchedAt = now;
            return cachedSongDataUrl;
          }
        }
      }

      // Default / Audius legal full-track stream (default: ATLXS - PASSO BEM SOLTO (Slowed))
      const targetId = audiusId || DEFAULT_AUDIUS_TRACK_ID;
      let mp3Buf = await fetchAudiusTrackBuffer(targetId);

      // Search fallback if primary Audius track ID is unavailable
      if (!mp3Buf) {
        try {
          const searchRes = await fetchWithTimeout(
            "https://discoveryprovider.audius.co/v1/tracks/search?query=passo%20bem%20solto%20slowed",
            { timeoutMs: 8000 }
          );
          if (searchRes.ok) {
            const searchJson = (await searchRes.json()) as {
              data?: Array<{ id?: string; duration?: number }>;
            };
            const altTrack = searchJson.data?.find(
              (t) => t.id && t.id !== targetId && (t.duration || 0) <= 320
            );
            if (altTrack?.id) {
              mp3Buf = await fetchAudiusTrackBuffer(altTrack.id);
            }
          }
        } catch {
          // Ignore search error
        }
      }

      if (mp3Buf) {
        cachedSongBuffer = mp3Buf;
        cachedSongMime = "audio/mpeg";
        cachedSongDataUrl = `data:audio/mpeg;base64,${mp3Buf.toString("base64")}`;
        cachedSongKey = cacheKey;
        cachedSongFetchedAt = now;
        return cachedSongDataUrl;
      }
    } catch {
      // Fallback to synthesized WAV below
    }

    const wav = synthesizeDarkPhonkWavDataUrl();
    cachedSongBuffer = wav.buffer;
    cachedSongMime = wav.mime;
    cachedSongDataUrl = wav.dataUrl;
    cachedSongKey = cacheKey;
    cachedSongFetchedAt = now;
    return cachedSongDataUrl;
  })();

  try {
    return await songWarmPromise;
  } finally {
    songWarmPromise = null;
  }
}

export function saveHostedMediaFile(
  buffer: Buffer,
  mimeType: string
): { id: string; filename: string; sizeBytes: number } {
  ensureDir(HOSTED_MEDIA_DIR);
  const extMap: Record<string, string> = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "application/pdf": ".pdf",
    "audio/mpeg": ".mp3",
    "audio/wav": ".wav",
    "audio/ogg": ".ogg",
  };
  const ext = extMap[mimeType] || ".bin";
  const id = crypto.randomBytes(8).toString("hex");
  const filename = `${id}${ext}`;
  const dest = path.resolve(HOSTED_MEDIA_DIR, filename);
  fs.writeFileSync(dest, buffer);
  return { id: filename, filename, sizeBytes: buffer.byteLength };
}

export function getHostedMediaFile(
  id: string
): { buffer: Buffer; mimeType: string } | null {
  if (!/^[a-f0-9]{16}\.[a-z0-9]{2,5}$/.test(id)) return null;
  const resolved = resolveInsideDir(HOSTED_MEDIA_DIR, id);
  if (!resolved || !fs.existsSync(resolved)) return null;
  const ext = path.extname(resolved).toLowerCase();
  const mimeMap: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".pdf": "application/pdf",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
  };
  return {
    buffer: fs.readFileSync(resolved),
    mimeType: mimeMap[ext] || "application/octet-stream",
  };
}

const PHONK_PRESETS = [
  {
    title: "7T9 Drift Phonk (124 BPM · Memphis Cowbell)",
    bpm: 124,
    notes: [293.66, 293.66, 349.23, 293.66, 440.0, 392.0, 349.23, 329.63],
    subBase: 44,
    drive: 2.8,
  },
  {
    title: "7T9 Sahara Shadow Phonk (114 BPM · Deep 808)",
    bpm: 114,
    notes: [261.63, 311.13, 261.63, 392.0, 349.23, 311.13, 293.66, 261.63],
    subBase: 38,
    drive: 3.1,
  },
  {
    title: "7T9 Rave Murder Phonk (132 BPM · Hyper Aggressive)",
    bpm: 132,
    notes: [329.63, 329.63, 392.0, 493.88, 440.0, 392.0, 349.23, 329.63],
    subBase: 48,
    drive: 3.4,
  },
  {
    title: "7T9 Emerald King Phonk (108 BPM · Slowed + Reverb)",
    bpm: 108,
    notes: [246.94, 293.66, 246.94, 369.99, 329.63, 293.66, 277.18, 246.94],
    subBase: 36,
    drive: 2.5,
  },
  {
    title: "7T9 Night Rider Phonk (128 BPM · Brazilian Bass)",
    bpm: 128,
    notes: [349.23, 349.23, 415.3, 349.23, 523.25, 466.16, 415.3, 392.0],
    subBase: 46,
    drive: 3.0,
  },
  {
    title: "7T9 Ghost Matrix Phonk (120 BPM · Dark Kordhell)",
    bpm: 120,
    notes: [277.18, 329.63, 277.18, 415.3, 369.99, 329.63, 311.13, 277.18],
    subBase: 41,
    drive: 2.9,
  },
];

let lastPhonkPresetIdx = -1;
let cachedAudiusPhonkList: Array<{ id: string; title: string }> = [];
let cachedAudiusPhonkAt = 0;

function synthesizeCustomPhonkWavBuffer(presetIdx: number): Buffer {
  const preset = PHONK_PRESETS[presetIdx % PHONK_PRESETS.length];
  const sampleRate = 24000;
  const durationSec = 10;
  const totalSamples = sampleRate * durationSec;
  const pcm = Buffer.alloc(totalSamples * 2);
  const stepDur = 60 / preset.bpm / 2;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const stepIdx = Math.floor(t / stepDur);
    const stepTime = t - stepIdx * stepDur;
    const beatInBar = stepIdx % preset.notes.length;

    let sub = 0;
    if (beatInBar === 0 || beatInBar === 3 || beatInBar === 4 || beatInBar === 6) {
      const freq = preset.subBase + 86 * Math.exp(-stepTime * 21);
      const env = Math.exp(-stepTime * 4.0);
      sub = Math.tanh(Math.sin(2 * Math.PI * freq * stepTime) * preset.drive) * env * 0.6;
    }

    const noteFreq = preset.notes[beatInBar];
    const cowEnv = Math.exp(-stepTime * 8.8);
    const osc1 = Math.sin(2 * Math.PI * noteFreq * stepTime);
    const osc2 = Math.sin(2 * Math.PI * (noteFreq * 1.498) * stepTime);
    const cowbell = Math.tanh((osc1 + osc2) * 1.55) * cowEnv * 0.28;

    const hatEnv = Math.exp(-stepTime * 34);
    const noise = (Math.random() * 2 - 1) * hatEnv * 0.13;

    const mixed = Math.max(-0.98, Math.min(0.98, sub + cowbell + noise));
    pcm.writeInt16LE(Math.round(mixed * 32767), i * 2);
  }

  const wav = buildWavFromPcmOrAudio(pcm, sampleRate, 1);
  return Buffer.from(wav.dataUrl.split(",")[1] || "", "base64");
}

export async function getRandomPhonkVoiceNoteDataUrl(): Promise<{
  audioDataUrl: string;
  trackTitle: string;
}> {
  // Choose a different preset index on every invocation
  let nextIdx = Math.floor(Math.random() * PHONK_PRESETS.length);
  if (nextIdx === lastPhonkPresetIdx) {
    nextIdx = (lastPhonkPresetIdx + 1) % PHONK_PRESETS.length;
  }
  lastPhonkPresetIdx = nextIdx;

  // Attempt live Audius Phonk randomization first (15-second voice-note slice)
  try {
    const now = Date.now();
    if (cachedAudiusPhonkList.length === 0 || now - cachedAudiusPhonkAt > 30 * 60 * 1000) {
      const queries = ["brazilian phonk", "drift phonk", "aggressive phonk"];
      const q = queries[nextIdx % queries.length];
      const searchRes = await fetchWithTimeout(
        `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}`,
        { timeoutMs: 5500 }
      );
      if (searchRes.ok) {
        const json = (await searchRes.json()) as {
          data?: Array<{ id?: string; title?: string; duration?: number }>;
        };
        const items = (json.data || [])
          .filter((t) => t.id && (t.duration || 0) >= 35 && (t.duration || 0) <= 260)
          .slice(0, 12)
          .map((t) => ({ id: String(t.id), title: String(t.title || "Phonk Track") }));
        if (items.length > 0) {
          cachedAudiusPhonkList = items;
          cachedAudiusPhonkAt = now;
        }
      }
    }

    if (cachedAudiusPhonkList.length > 0) {
      const picked =
        cachedAudiusPhonkList[
          (nextIdx + Math.floor(Math.random() * cachedAudiusPhonkList.length)) %
            cachedAudiusPhonkList.length
        ];
      const mp3Buf = await fetchAudiusTrackBuffer(picked.id);
      if (mp3Buf && mp3Buf.byteLength > 10000) {
        const oggBuf = await convertAudioToOggOpus(mp3Buf);
        if (oggBuf.byteLength > 512) {
          return {
            audioDataUrl: `data:audio/ogg;base64,${oggBuf.toString("base64")}`,
            trackTitle: picked.title,
          };
        }
      }
    }
  } catch {
    // Fall back to synthesized multi-pattern Phonk WAV -> OGG Opus
  }

  const preset = PHONK_PRESETS[nextIdx];
  const wavBuf = synthesizeCustomPhonkWavBuffer(nextIdx);
  const oggBuf = await convertAudioToOggOpus(wavBuf);
  return {
    audioDataUrl: `data:audio/ogg;base64,${oggBuf.toString("base64")}`,
    trackTitle: preset.title,
  };
}

