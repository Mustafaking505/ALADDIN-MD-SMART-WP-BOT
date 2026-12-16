import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Jimp, JimpMime, intToRGBA, rgbaToInt } from "jimp";
import { PDFDocument } from "pdf-lib";
import QRCode from "qrcode";
import sharp from "sharp";
import { ENV, fetchWithTimeout } from "../config/env.ts";

const execFileAsync = promisify(execFile);

export async function generateQrCode(text: string): Promise<{
  dataUrl: string;
  ascii: string;
}> {
  const dataUrl = await QRCode.toDataURL(text, {
    width: 512,
    margin: 2,
    color: { dark: "#0b0f19", light: "#ffffff" },
  });
  const ascii = await QRCode.toString(text, { type: "utf8" });
  return { dataUrl, ascii };
}

export async function makeSticker(inputBuffer: Buffer): Promise<{
  dataUrl: string;
  webpBase64: string;
  sizeBytes: number;
}> {
  const pngOut = await sharp(inputBuffer)
    .resize(512, 512, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();

  const webpOut = await sharp(pngOut)
    .webp({ quality: 85 })
    .toBuffer();

  return {
    dataUrl: `data:image/png;base64,${pngOut.toString("base64")}`,
    webpBase64: webpOut.toString("base64"),
    sizeBytes: webpOut.byteLength,
  };
}

export async function resizeImage(
  inputBuffer: Buffer,
  width: number,
  height: number
): Promise<{ dataUrl: string; width: number; height: number; sizeBytes: number }> {
  const safeW = Math.min(Math.max(16, Math.round(width)), 4096);
  const safeH = Math.min(Math.max(16, Math.round(height)), 4096);
  const img = await Jimp.read(inputBuffer);
  img.resize({ w: safeW, h: safeH });
  const out = await img.getBuffer(JimpMime.png);
  return {
    dataUrl: `data:image/png;base64,${out.toString("base64")}`,
    width: img.width,
    height: img.height,
    sizeBytes: out.byteLength,
  };
}

export async function removeBackground(
  inputBuffer: Buffer,
  tolerance = 42
): Promise<{ dataUrl: string; method: string; sizeBytes: number }> {
  if (ENV.REMOVEBG_API_KEY) {
    try {
      const form = new FormData();
      form.append(
        "image_file",
        new Blob([new Uint8Array(inputBuffer)]),
        "upload.png"
      );
      form.append("size", "auto");
      const res = await fetchWithTimeout("https://api.remove.bg/v1.0/removebg", {
        method: "POST",
        headers: { "X-Api-Key": ENV.REMOVEBG_API_KEY },
        body: form,
        timeoutMs: 15000,
      });
      if (res.ok) {
        const arrBuf = await res.arrayBuffer();
        const buf = Buffer.from(arrBuf);
        return {
          dataUrl: `data:image/png;base64,${buf.toString("base64")}`,
          method: "remove.bg API",
          sizeBytes: buf.byteLength,
        };
      }
    } catch {
      // Fallback to edge-flood keying below
    }
  }

  const img = await Jimp.read(inputBuffer);
  const w = img.width;
  const h = img.height;

  // Sample 4 corners to estimate dominant backdrop color
  const corners = [
    intToRGBA(img.getPixelColor(0, 0)),
    intToRGBA(img.getPixelColor(w - 1, 0)),
    intToRGBA(img.getPixelColor(0, h - 1)),
    intToRGBA(img.getPixelColor(w - 1, h - 1)),
  ];
  const bg = {
    r: Math.round(corners.reduce((s, c) => s + c.r, 0) / 4),
    g: Math.round(corners.reduce((s, c) => s + c.g, 0) / 4),
    b: Math.round(corners.reduce((s, c) => s + c.b, 0) / 4),
  };

  // BFS flood-fill from edges so foreground pixels with similar tones inside subject stay intact
  const visited = new Uint8Array(w * h);
  const queue: number[] = [];
  const pushIfBg = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const idx = y * w + x;
    if (visited[idx]) return;
    const c = intToRGBA(img.getPixelColor(x, y));
    const dist = Math.sqrt(
      (c.r - bg.r) ** 2 + (c.g - bg.g) ** 2 + (c.b - bg.b) ** 2
    );
    if (dist <= tolerance) {
      visited[idx] = 1;
      queue.push(idx);
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    pushIfBg(0, y);
    pushIfBg(w - 1, y);
  }

  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    const x = idx % w;
    const y = Math.floor(idx / w);
    const c = intToRGBA(img.getPixelColor(x, y));
    img.setPixelColor(rgbaToInt(c.r, c.g, c.b, 0), x, y);
    pushIfBg(x + 1, y);
    pushIfBg(x - 1, y);
    pushIfBg(x, y + 1);
    pushIfBg(x, y - 1);
  }

  const out = await img.getBuffer(JimpMime.png);
  return {
    dataUrl: `data:image/png;base64,${out.toString("base64")}`,
    method: "Edge-Flood Chroma Alpha Keying",
    sizeBytes: out.byteLength,
  };
}

export async function getImageInfo(inputBuffer: Buffer) {
  const img = await Jimp.read(inputBuffer);
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(img.width, img.height);
  return {
    width: img.width,
    height: img.height,
    aspectRatio: `${img.width / d}:${img.height / d}`,
    sizeBytes: inputBuffer.byteLength,
    sizeKb: Math.round((inputBuffer.byteLength / 1024) * 100) / 100,
    hasAlpha: img.hasAlpha(),
  };
}

export async function compressImage(
  inputBuffer: Buffer,
  quality = 65
): Promise<{
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  savedPercent: number;
}> {
  const q = Math.min(Math.max(10, Math.round(quality)), 95);
  const img = await Jimp.read(inputBuffer);
  const out = await img.getBuffer(JimpMime.jpeg, { quality: q });
  const savedPercent =
    inputBuffer.byteLength > 0
      ? Math.round(
          ((inputBuffer.byteLength - out.byteLength) / inputBuffer.byteLength) *
            100
        )
      : 0;
  return {
    dataUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
    originalBytes: inputBuffer.byteLength,
    compressedBytes: out.byteLength,
    savedPercent,
  };
}

export async function imagesToPdf(buffers: Buffer[]): Promise<{
  dataUrl: string;
  pageCount: number;
  sizeBytes: number;
}> {
  const pdf = await PDFDocument.create();
  for (const buf of buffers) {
    // Normalize any image format via Jimp to PNG so pdf-lib embeds reliably
    const jimpImg = await Jimp.read(buf);
    const pngBuf = await jimpImg.getBuffer(JimpMime.png);
    const embedded = await pdf.embedPng(pngBuf);
    const page = pdf.addPage([embedded.width, embedded.height]);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: embedded.width,
      height: embedded.height,
    });
  }
  const bytes = await pdf.save();
  const outBuf = Buffer.from(bytes);
  return {
    dataUrl: `data:application/pdf;base64,${outBuf.toString("base64")}`,
    pageCount: pdf.getPageCount(),
    sizeBytes: outBuf.byteLength,
  };
}

export async function mergePdfs(buffers: Buffer[]): Promise<{
  dataUrl: string;
  pageCount: number;
  sizeBytes: number;
}> {
  const merged = await PDFDocument.create();
  for (const buf of buffers) {
    const src = await PDFDocument.load(buf);
    const indices = src.getPageIndices();
    const copied = await merged.copyPages(src, indices);
    for (const p of copied) merged.addPage(p);
  }
  const bytes = await merged.save();
  const outBuf = Buffer.from(bytes);
  return {
    dataUrl: `data:application/pdf;base64,${outBuf.toString("base64")}`,
    pageCount: merged.getPageCount(),
    sizeBytes: outBuf.byteLength,
  };
}

export async function splitPdf(
  inputBuffer: Buffer,
  startPage: number,
  endPage: number
): Promise<{
  dataUrl: string;
  totalSourcePages: number;
  extractedPages: number;
  sizeBytes: number;
}> {
  const src = await PDFDocument.load(inputBuffer);
  const total = src.getPageCount();
  const s = Math.max(1, Math.min(startPage, total));
  const e = Math.max(s, Math.min(endPage, total));
  const outDoc = await PDFDocument.create();
  const indices: number[] = [];
  for (let i = s - 1; i <= e - 1; i++) indices.push(i);
  const pages = await outDoc.copyPages(src, indices);
  for (const p of pages) outDoc.addPage(p);
  const bytes = await outDoc.save();
  const outBuf = Buffer.from(bytes);
  return {
    dataUrl: `data:application/pdf;base64,${outBuf.toString("base64")}`,
    totalSourcePages: total,
    extractedPages: outDoc.getPageCount(),
    sizeBytes: outBuf.byteLength,
  };
}

export async function inspectPdf(inputBuffer: Buffer): Promise<{
  pageCount: number;
  title?: string;
  pages: Array<{ page: number; width: number; height: number }>;
}> {
  const doc = await PDFDocument.load(inputBuffer);
  const pages = doc.getPages().map((p, idx) => {
    const { width, height } = p.getSize();
    return { page: idx + 1, width: Math.round(width), height: Math.round(height) };
  });
  return {
    pageCount: doc.getPageCount(),
    title: doc.getTitle(),
    pages,
  };
}

export function buildWavFromPcmOrAudio(
  inputBuffer: Buffer,
  sampleRate = 24000,
  channels = 1
): { dataUrl: string; sizeBytes: number; isWavHeaderAdded: boolean } {
  // Check if already RIFF/WAVE
  const isRiff =
    inputBuffer.length >= 12 &&
    inputBuffer.toString("ascii", 0, 4) === "RIFF" &&
    inputBuffer.toString("ascii", 8, 12) === "WAVE";

  if (isRiff) {
    return {
      dataUrl: `data:audio/wav;base64,${inputBuffer.toString("base64")}`,
      sizeBytes: inputBuffer.byteLength,
      isWavHeaderAdded: false,
    };
  }

  const bitsPerSample = 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + inputBuffer.byteLength, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(inputBuffer.byteLength, 40);

  const wav = Buffer.concat([header, inputBuffer]);
  return {
    dataUrl: `data:audio/wav;base64,${wav.toString("base64")}`,
    sizeBytes: wav.byteLength,
    isWavHeaderAdded: true,
  };
}

export async function prepareProfilePicture(inputBuffer: Buffer): Promise<{
  base64: string;
  dataUrl: string;
  sizeBytes: number;
}> {
  const jpegBuf = await sharp(inputBuffer)
    .rotate()
    .resize(640, 640, { fit: "cover", position: "center" })
    .jpeg({ quality: 92 })
    .toBuffer();
  return {
    base64: jpegBuf.toString("base64"),
    dataUrl: `data:image/jpeg;base64,${jpegBuf.toString("base64")}`,
    sizeBytes: jpegBuf.byteLength,
  };
}

export async function makeVideoStickerWithAudio(videoBuffer: Buffer): Promise<{
  webpBase64: string;
  audioDataUrl?: string;
  hasAudio: boolean;
  stickerBytes: number;
}> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `aladdin-sv-${crypto.randomBytes(4).toString("hex")}-`));
  const inPath = path.join(workDir, "input.mp4");
  const outWebp = path.join(workDir, "sticker.webp");
  const outAudio = path.join(workDir, "audio.mp3");

  try {
    fs.writeFileSync(inPath, videoBuffer);

    // 1. Convert video (up to 6s) into 512x512 animated WebP sticker
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-i",
        inPath,
        "-t",
        "6",
        "-vf",
        "fps=12,scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
        "-vcodec",
        "libwebp",
        "-lossless",
        "0",
        "-compression_level",
        "4",
        "-q:v",
        "65",
        "-loop",
        "0",
        "-preset",
        "default",
        "-an",
        "-vsync",
        "0",
        outWebp,
      ],
      { timeout: 30000 }
    );

    let webpBuf = fs.readFileSync(outWebp);
    // Keep sticker size under 900 KB for smooth WhatsApp delivery
    if (webpBuf.byteLength > 900 * 1024) {
      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-i",
          inPath,
          "-t",
          "4.5",
          "-vf",
          "fps=9,scale=384:384:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000",
          "-vcodec",
          "libwebp",
          "-lossless",
          "0",
          "-compression_level",
          "6",
          "-q:v",
          "45",
          "-loop",
          "0",
          "-an",
          "-vsync",
          "0",
          outWebp,
        ],
        { timeout: 30000 }
      );
      webpBuf = fs.readFileSync(outWebp);
    }

    // 2. Extract original audio stream if present
    let audioDataUrl: string | undefined;
    let hasAudio = false;
    try {
      await execFileAsync(
        "ffmpeg",
        ["-y", "-i", inPath, "-vn", "-t", "20", "-acodec", "libmp3lame", "-b:a", "128k", outAudio],
        { timeout: 20000 }
      );
      if (fs.existsSync(outAudio)) {
        const audioBuf = fs.readFileSync(outAudio);
        if (audioBuf.byteLength > 256) {
          audioDataUrl = `data:audio/mpeg;base64,${audioBuf.toString("base64")}`;
          hasAudio = true;
        }
      }
    } catch {
      // Video has no audio track
      hasAudio = false;
    }

    return {
      webpBase64: webpBuf.toString("base64"),
      audioDataUrl,
      hasAudio,
      stickerBytes: webpBuf.byteLength,
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export async function extractAudioFromVideo(videoBuffer: Buffer): Promise<{
  audioDataUrl: string;
  sizeBytes: number;
}> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `aladdin-mp3-${crypto.randomBytes(4).toString("hex")}-`));
  const inPath = path.join(workDir, "input.mp4");
  const outAudio = path.join(workDir, "output.mp3");
  try {
    fs.writeFileSync(inPath, videoBuffer);
    await execFileAsync(
      "ffmpeg",
      ["-y", "-i", inPath, "-vn", "-t", "120", "-acodec", "libmp3lame", "-b:a", "160k", outAudio],
      { timeout: 30000 }
    );
    const buf = fs.readFileSync(outAudio);
    if (buf.byteLength < 256) {
      throw new Error("No audio stream found in that video.");
    }
    return {
      audioDataUrl: `data:audio/mpeg;base64,${buf.toString("base64")}`,
      sizeBytes: buf.byteLength,
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export type AudioEffectName =
  | "bass"
  | "deep"
  | "smooth"
  | "fat"
  | "tupai"
  | "blown"
  | "radio"
  | "robot"
  | "chipmunk"
  | "nightcore"
  | "earrape"
  | "reverse"
  | "slow"
  | "fast"
  | "baby"
  | "demon"
  | "tomp3"
  | "toptt";

const VOICE_EFFECT_FILTERS: Record<Exclude<AudioEffectName, "tomp3" | "toptt">, string> = {
  bass: "equalizer=f=85:width_type=h:width=90:g=16,acompressor=threshold=-14dB:ratio=3:makeup=2dB",
  deep: "asetrate=44100*0.76,aresample=44100,atempo=1.18",
  smooth: "highpass=f=80,lowpass=f=4200,acompressor=threshold=-18dB:ratio=2.5,aecho=0.8:0.85:35:0.18",
  fat: "asetrate=44100*0.84,aresample=44100,atempo=1.12,equalizer=f=110:width_type=h:width=100:g=10",
  tupai: "asetrate=44100*1.46,aresample=44100,atempo=0.84",
  blown: "acrusher=level_in=1.5:level_out=1:bits=6:mode=log:aa=1,volume=2.2",
  radio: "highpass=f=380,lowpass=f=2700,acrusher=level_in=1.1:level_out=1:bits=10:mode=lin",
  robot: "aecho=0.8:0.88:12:0.72,vibrato=f=32:d=0.55,highpass=f=160,lowpass=f=3600",
  chipmunk: "asetrate=44100*1.65,aresample=44100,atempo=0.86",
  nightcore: "asetrate=44100*1.26,aresample=44100",
  earrape: "acrusher=level_in=2:level_out=1.2:bits=4:mode=log,equalizer=f=95:width_type=h:width=100:g=18,volume=5dB",
  reverse: "areverse",
  slow: "asetrate=44100*0.84,aresample=44100",
  fast: "atempo=1.55",
  baby: "asetrate=44100*1.52,aresample=44100,atempo=0.72,equalizer=f=2400:width_type=h:width=800:g=4",
  demon: "asetrate=44100*0.64,aresample=44100,atempo=1.28,aecho=0.8:0.88:55:0.42,equalizer=f=100:width_type=h:width=100:g=9",
};

export async function convertAudioToOggOpus(inputBuffer: Buffer): Promise<Buffer> {
  const workDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `aladdin-ptt-${crypto.randomBytes(4).toString("hex")}-`)
  );
  const inPath = path.join(workDir, "input.bin");
  const outPath = path.join(workDir, "voice.ogg");
  try {
    fs.writeFileSync(inPath, inputBuffer);
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-i",
        inPath,
        "-vn",
        "-t",
        "120",
        "-ac",
        "1",
        "-ar",
        "48000",
        "-c:a",
        "libopus",
        "-b:a",
        "64k",
        "-vbr",
        "on",
        outPath,
      ],
      { timeout: 30000 }
    );
    return fs.readFileSync(outPath);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export async function applyVoiceEffect(
  mediaBuffer: Buffer,
  effect: AudioEffectName
): Promise<{
  audioDataUrl: string;
  mimeType: string;
  isVoiceNote: boolean;
  sizeBytes: number;
}> {
  const workDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `aladdin-fx-${crypto.randomBytes(4).toString("hex")}-`)
  );
  const inPath = path.join(workDir, "input.media");
  const isMp3 = effect === "tomp3";
  const outPath = path.join(workDir, isMp3 ? "output.mp3" : "output.ogg");

  try {
    fs.writeFileSync(inPath, mediaBuffer);

    const args: string[] = ["-y", "-i", inPath, "-vn", "-t", "90"];
    if (effect !== "tomp3" && effect !== "toptt") {
      args.push("-af", VOICE_EFFECT_FILTERS[effect]);
    }

    if (isMp3) {
      args.push("-acodec", "libmp3lame", "-b:a", "160k", outPath);
    } else {
      args.push("-ac", "1", "-ar", "48000", "-c:a", "libopus", "-b:a", "64k", "-vbr", "on", outPath);
    }

    await execFileAsync("ffmpeg", args, { timeout: 35000 });
    const outBuf = fs.readFileSync(outPath);
    if (outBuf.byteLength < 128) {
      throw new Error("Could not extract or transform audio from that media.");
    }
    const mimeType = isMp3 ? "audio/mpeg" : "audio/ogg; codecs=opus";
    const dataPrefix = isMp3 ? "data:audio/mpeg;base64," : "data:audio/ogg;base64,";
    return {
      audioDataUrl: `${dataPrefix}${outBuf.toString("base64")}`,
      mimeType,
      isVoiceNote: !isMp3,
      sizeBytes: outBuf.byteLength,
    };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

