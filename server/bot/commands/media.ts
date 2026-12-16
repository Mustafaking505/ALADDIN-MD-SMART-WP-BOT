import sharp from "sharp";
import { ENV } from "../../config/env.ts";
import {
  applyVoiceEffect,
  compressImage,
  extractAudioFromVideo,
  generateQrCode,
  getImageInfo,
  imagesToPdf,
  inspectPdf,
  makeSticker,
  makeVideoStickerWithAudio,
  prepareProfilePicture,
  removeBackground,
  resizeImage,
  splitPdf,
  type AudioEffectName,
} from "../../services/mediaProcessor.ts";
import { saveHostedMediaFile } from "../../services/phonkMenu.ts";
import type { CommandContext, CommandResult } from "../types.ts";
import { isPrivileged } from "../users.ts";

const AUDIO_VOICE_EFFECTS = new Set<AudioEffectName>([
  "bass",
  "deep",
  "smooth",
  "fat",
  "tupai",
  "blown",
  "radio",
  "robot",
  "chipmunk",
  "nightcore",
  "earrape",
  "reverse",
  "slow",
  "fast",
  "baby",
  "demon",
  "toptt",
]);

export async function handleMediaCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, attachment } = ctx;
  const prefix = settings.prefix || ".";

  if (attachment && Buffer.byteLength(attachment.base64, "base64") > 12 * 1024 * 1024) {
    return {
      category: "Media",
      status: "error",
      reply: "⚠️ File exceeds the 12 MB safe processing limit. Please compress or send a smaller file.",
    };
  }

  // Audio Section: 18 Voice Changers & Converters (Voice Note PTT output for all except .tomp3)
  if (AUDIO_VOICE_EFFECTS.has(command as AudioEffectName)) {
    const isAudioOrVideo =
      attachment &&
      (attachment.type === "audio" ||
        attachment.mimeType.startsWith("audio/") ||
        attachment.mimeType.startsWith("video/") ||
        (attachment.type === "file" && /\.(mp3|ogg|opus|wav|m4a|aac|webm|mp4|mov|mkv)$/i.test(attachment.filename || "")));

    // Preserve .radio [genre] (Music) and .reverse <text> (Extra) when no audio/video is attached
    if (!isAudioOrVideo && (command === "radio" || command === "reverse")) {
      return null;
    }

    if (!attachment || !isAudioOrVideo) {
      return {
        category: "Audio",
        status: "error",
        reply: `🎙️ Kisi bhi *Voice Note, Audio, ya Video* par reply karke \`${prefix}${command}\` likhein.\n• Awaz *${command.toUpperCase()}* effect mein change ho kar *Voice Note* ban kar send ho jayegi!`,
      };
    }

    try {
      const buf = Buffer.from(attachment.base64, "base64");
      const out = await applyVoiceEffect(buf, command as AudioEffectName);
      return {
        category: "Audio",
        reply: `🎙️ *${command.toUpperCase()} Voice Effect Ready* (${Math.round(out.sizeBytes / 1024)} KB · Voice Note)`,
        audioDataUrl: out.audioDataUrl,
        isVoiceNote: out.isVoiceNote,
      };
    } catch (err) {
      return {
        category: "Audio",
        status: "error",
        reply: `⚠️ Audio effect failed: ${err instanceof Error ? err.message : "Unsupported audio format."}`,
      };
    }
  }

  if (command === "qr") {
    if (!rawArgs) {
      return {
        category: "Media",
        reply: `Usage: ${prefix}qr <text or URL>\nExample: ${prefix}qr https://whatsapp.com`,
      };
    }
    const qr = await generateQrCode(rawArgs.trim());
    return {
      category: "Media",
      reply: `📱 *QR Code Generated*\n• Content: ${rawArgs.trim()}`,
      imageDataUrl: qr.dataUrl,
    };
  }

  if (command === "sticker" || command === "s") {
    if (!attachment) {
      return {
        category: "Media",
        reply: `🖼️ Image ya Video send/reply karke \`${prefix}sticker\` likhein (Video ka animated sticker apni awaz aur Mute/Unmute button ke sath banega!).`,
      };
    }
    const isVideo =
      attachment.mimeType.startsWith("video/") ||
      (attachment.type === "file" && /\.(mp4|mov|mkv|webm|gif)$/i.test(attachment.filename || ""));
    if (isVideo) {
      const vidBuf = Buffer.from(attachment.base64, "base64");
      const out = await makeVideoStickerWithAudio(vidBuf);
      return {
        category: "Media",
        reply: out.hasAudio
          ? `🎞️ *Animated Video Sticker + Original Audio* (${Math.round(out.stickerBytes / 1024)} KB)`
          : `🎞️ *Animated Video Sticker Ready* (${Math.round(out.stickerBytes / 1024)} KB)`,
        stickerWebpBase64: out.webpBase64,
        audioDataUrl: out.audioDataUrl,
        stickerHasAudioToggle: out.hasAudio,
      };
    }
    if (attachment.type !== "image") {
      return {
        category: "Media",
        reply: `🖼️ Attach or reply to an image or video with \`${prefix}sticker\`.`,
      };
    }
    const buf = Buffer.from(attachment.base64, "base64");
    const out = await makeSticker(buf);
    return {
      category: "Media",
      reply: `✨ *Sticker Created* (512×512 WebP · ${Math.round(out.sizeBytes / 1024)} KB)`,
      imageDataUrl: out.dataUrl,
      stickerWebpBase64: out.webpBase64,
      fileDataUrl: out.dataUrl,
      fileName: "aladdin-sticker.png",
    };
  }

  if (command === "stickerv" || command === "vsticker") {
    const isVideo =
      attachment &&
      (attachment.mimeType.startsWith("video/") ||
        (attachment.type === "file" && /\.(mp4|mov|mkv|webm|gif)$/i.test(attachment.filename || "")));
    if (!attachment || !isVideo) {
      return {
        category: "Media",
        status: "error",
        reply: `🎞️ Kisi bhi *Video* ko send ya reply karke \`${prefix}stickerv\` ya \`${prefix}sticker\` likhein.\n• Bot us video ka **512×512 Animated Sticker** banayega aur video ki **original awaz** + Mute/Unmute button bhi dega!`,
      };
    }
    const vidBuf = Buffer.from(attachment.base64, "base64");
    const out = await makeVideoStickerWithAudio(vidBuf);
    return {
      category: "Media",
      reply: out.hasAudio
        ? `🎞️ *Animated Video Sticker + Original Audio Ready* (${Math.round(out.stickerBytes / 1024)} KB)`
        : `🎞️ *Animated Video Sticker Ready* (${Math.round(out.stickerBytes / 1024)} KB)\n• Note: Is video mein koi audio track mojood nahi tha.`,
      stickerWebpBase64: out.webpBase64,
      audioDataUrl: out.audioDataUrl,
      stickerHasAudioToggle: out.hasAudio,
    };
  }

  if (command === "tomp3" || command === "toaudio") {
    const isMediaWithAudio =
      attachment &&
      (attachment.type === "audio" ||
        attachment.mimeType.startsWith("audio/") ||
        attachment.mimeType.startsWith("video/") ||
        (attachment.type === "file" && /\.(mp4|mov|mkv|webm|ogg|opus|wav|m4a)$/i.test(attachment.filename || "")));
    if (!attachment || !isMediaWithAudio) {
      return {
        category: "Audio",
        status: "error",
        reply: `🎵 Kisi bhi *Video ya Voice Note* ko reply karke \`${prefix}tomp3\` likhein taake woh MP3 audio ban kar send ho jai.`,
      };
    }
    const vidBuf = Buffer.from(attachment.base64, "base64");
    const out = await extractAudioFromVideo(vidBuf);
    return {
      category: "Audio",
      reply: `🎵 *MP3 Audio Ready (${Math.round(out.sizeBytes / 1024)} KB)*`,
      audioDataUrl: out.audioDataUrl,
      isVoiceNote: false,
    };
  }

  if (command === "setdp" || command === "setpp") {
    const isOwnAccount =
      Boolean(ctx.isSessionHost) ||
      ctx.channel === "simulator" ||
      isPrivileged(ctx.user, ctx.isAdminSession);
    if (!isOwnAccount) {
      return {
        category: "Media",
        status: "error",
        reply: "⛔ Only the connected WhatsApp account holder can change their own WhatsApp DP using `.setdp`.",
      };
    }
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        status: "error",
        reply: `🖼️ Kisi bhi *Image / Photo* ko send ya reply karke \`${prefix}setdp\` likhein.\n• Woh photo automatically aapki WhatsApp Profile Picture (DP) par lag jayegi!`,
      };
    }
    const rawBuf = Buffer.from(attachment.base64, "base64");
    const dp = await prepareProfilePicture(rawBuf);
    return {
      category: "Media",
      reply:
        ctx.channel === "simulator"
          ? `🖼️ *WhatsApp DP Preview Prepared* (${Math.round(dp.sizeBytes / 1024)} KB · 640×640)\n• Apne connected WhatsApp par image reply karke \`${prefix}setdp\` bhejne par aapki live WhatsApp DP update ho jayegi!`
          : `✅ *WhatsApp Profile Picture (DP) Updated!* (${Math.round(dp.sizeBytes / 1024)} KB · 640×640 HD)`,
      setProfilePictureBase64: ctx.channel === "simulator" ? undefined : dp.base64,
      imageDataUrl: ctx.channel === "simulator" ? dp.dataUrl : undefined,
    };
  }

  if (command === "toimg") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        reply: `🖼️ Reply to a sticker or attach an image with \`${prefix}toimg\` to convert it to crisp PNG.`,
      };
    }
    const buf = Buffer.from(attachment.base64, "base64");
    const png = await sharp(buf).png().toBuffer();
    const dataUrl = `data:image/png;base64,${png.toString("base64")}`;
    return {
      category: "Media",
      reply: `🖼️ *Converted to PNG* (${Math.round(png.byteLength / 1024)} KB)`,
      imageDataUrl: dataUrl,
      fileDataUrl: dataUrl,
      fileName: "aladdin-converted.png",
    };
  }

  if (command === "remini" || command === "hd" || command === "enhance") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        status: "error",
        reply: `✨ Reply to or attach an image with \`${prefix}${command}\` to upscale, denoise, and enhance clarity.`,
      };
    }
    const buf = Buffer.from(attachment.base64, "base64");
    const meta = await sharp(buf).metadata();
    const scale = command === "enhance" ? 2 : 1.5;
    const targetW = Math.min(2400, Math.round((meta.width || 800) * scale));
    let pipeline = sharp(buf)
      .resize({ width: targetW, withoutEnlargement: false, kernel: "lanczos3" });
    if (command === "enhance") {
      pipeline = pipeline.median(3);
    }
    const enhanced = await pipeline
      .sharpen({ sigma: command === "enhance" ? 1.5 : 1.3, m1: 1.0, m2: 2.0 })
      .modulate({ saturation: 1.12, brightness: 1.03 })
      .jpeg({ quality: 93 })
      .toBuffer();
    const dataUrl = `data:image/jpeg;base64,${enhanced.toString("base64")}`;
    return {
      category: "Media",
      reply: `✨ *HD Image Enhanced (${targetW}px wide · ${Math.round(
        enhanced.byteLength / 1024
      )} KB)*`,
      imageDataUrl: dataUrl,
      fileDataUrl: dataUrl,
      fileName: `aladdin-${command}-hd.jpg`,
    };
  }

  if (command === "tourl") {
    if (!attachment) {
      return {
        category: "Media",
        reply: `🔗 Attach or reply to an image, audio, or PDF with \`${prefix}tourl\` to generate a hosted link.`,
      };
    }
    const buf = Buffer.from(attachment.base64, "base64");
    const saved = saveHostedMediaFile(buf, attachment.mimeType || "application/octet-stream");
    const baseUrl = (ENV.APP_URL || "http://localhost:3000").replace(/\/$/, "");
    const url = `${baseUrl}/api/media/hosted/${saved.id}`;
    return {
      category: "Media",
      reply: `🔗 *Hosted Media URL Ready*\n• Size: ${Math.round(saved.sizeBytes / 1024)} KB\n• Link: ${url}`,
    };
  }

  if (command === "resize") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        reply: `🖼️ Attach an image and specify dimensions: \`${prefix}resize 800x600\``,
      };
    }
    const match = rawArgs.match(/(\d+)\s*[xX*]\s*(\d+)/);
    const w = match ? Number(match[1]) : 800;
    const h = match ? Number(match[2]) : 800;
    const buf = Buffer.from(attachment.base64, "base64");
    const out = await resizeImage(buf, w, h);
    return {
      category: "Media",
      reply: `📐 *Image Resized* to ${out.width}×${out.height} (${Math.round(out.sizeBytes / 1024)} KB)`,
      imageDataUrl: out.dataUrl,
      fileDataUrl: out.dataUrl,
      fileName: `resized-${out.width}x${out.height}.png`,
    };
  }

  if (command === "removebg") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        reply: `✂️ Attach an image and run \`${prefix}removebg\` (or use Media Studio for batch background removal).`,
      };
    }
    const buf = Buffer.from(attachment.base64, "base64");
    const out = await removeBackground(buf);
    return {
      category: "Media",
      reply: `✂️ *Background Removed*\n• Engine: ${out.method}\n• Output Size: ${Math.round(out.sizeBytes / 1024)} KB`,
      imageDataUrl: out.dataUrl,
      fileDataUrl: out.dataUrl,
      fileName: "aladdin-nobg.png",
    };
  }

  if (command === "imginfo") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        reply: `ℹ️ Attach an image and run \`${prefix}imginfo\` to inspect dimensions and color metadata.`,
      };
    }
    const buf = Buffer.from(attachment.base64, "base64");
    const info = await getImageInfo(buf);
    return {
      category: "Media",
      reply: [
        `ℹ️ *Image Information*`,
        `• Dimensions: ${info.width} × ${info.height} px`,
        `• Aspect Ratio: ${info.aspectRatio}`,
        `• Size: ${info.sizeKb} KB (${info.sizeBytes} bytes)`,
        `• Alpha Channel: ${info.hasAlpha ? "Yes" : "No"}`,
      ].join("\n"),
    };
  }

  if (command === "compress") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        reply: `🗜️ Attach an image and run \`${prefix}compress [quality 10-95]\`.`,
      };
    }
    const q = Number(rawArgs) || 65;
    const buf = Buffer.from(attachment.base64, "base64");
    const out = await compressImage(buf, q);
    return {
      category: "Media",
      reply: `🗜️ *Image Compressed*\n• Original: ${Math.round(out.originalBytes / 1024)} KB\n• Compressed: ${Math.round(out.compressedBytes / 1024)} KB\n• Saved: ${out.savedPercent}%`,
      imageDataUrl: out.dataUrl,
      fileDataUrl: out.dataUrl,
      fileName: "compressed.jpg",
    };
  }

  if (command === "img2pdf" || command === "topdf") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Media",
        reply: `📄 Attach an image and run \`${prefix}${command}\`, or open the *Media Studio* tab in the Web Dashboard to combine multiple images into one PDF.`,
      };
    }
    const buf = Buffer.from(attachment.base64, "base64");
    const pdf = await imagesToPdf([buf]);
    return {
      category: "Media",
      reply: `📄 *Image Converted to PDF* (${pdf.pageCount} page · ${Math.round(pdf.sizeBytes / 1024)} KB)`,
      fileDataUrl: pdf.dataUrl,
      fileName: "aladdin-image.pdf",
    };
  }

  if (command === "pdfsplit") {
    if (!attachment || attachment.type !== "pdf") {
      return {
        category: "Media",
        reply: `📑 Attach a PDF and specify page range \`${prefix}pdfsplit 1-2\`, or use *Media Studio* in the Web Dashboard.`,
      };
    }
    const [sStr, eStr] = (rawArgs || "1-1").split("-");
    const s = Number(sStr) || 1;
    const e = Number(eStr) || s;
    const buf = Buffer.from(attachment.base64, "base64");
    const out = await splitPdf(buf, s, e);
    return {
      category: "Media",
      reply: `📑 *PDF Split Complete*\n• Extracted ${out.extractedPages} of ${out.totalSourcePages} page(s)`,
      fileDataUrl: out.dataUrl,
      fileName: `split-${s}-${e}.pdf`,
    };
  }

  if (command === "pdf2img" || command === "pdfmerge" || command === "audioconv") {
    if (command === "pdf2img" && attachment?.type === "pdf") {
      const info = await inspectPdf(Buffer.from(attachment.base64, "base64"));
      return {
        category: "Media",
        reply: `🖼️ *PDF Inspected (${info.pageCount} pages)*\nOpen the *Media Studio* tab in the Web Dashboard to render and download high-DPI PNG images for every page.`,
      };
    }
    return {
      category: "Media",
      reply: `🧰 Open the *Media Studio* tab in the ALADDIN MD𝟽𝟿 Web Dashboard for interactive multi-file ${command.toUpperCase()} processing (PDF Merge, PDF-to-Image rasterizer, and Audio WAV converter).`,
    };
  }

  if (command === "sv" || command === "save" || command === "statussave") {
    if (attachment && attachment.type === "image") {
      const dataUrl = `data:${attachment.mimeType || "image/jpeg"};base64,${attachment.base64}`;
      return {
        category: "Media",
        reply: `📥 *Media Saved*\n• WhatsApp Status par *${prefix}sv* reply karne par status video/photo seedha aapke apne number par send ho jati hai.`,
        imageDataUrl: dataUrl,
      };
    }
    return {
      category: "Media",
      reply: `📥 *Auto Status Saver (${prefix}sv)*\n• Kisi ke bhi WhatsApp Status ko open karke reply mein \`${prefix}sv\` likhein.\n• Us status ki video, photo, ya text automatically download ho kar *aapke khud ke WhatsApp number* par send ho jayegi!`,
    };
  }

  return null;
}
