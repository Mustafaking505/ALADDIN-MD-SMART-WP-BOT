import { downloadTopVideo } from "../../services/ytdlp.ts";
import sharp from "sharp";
import { ENV, fetchWithTimeout } from "../../config/env.ts";
import { isSafePublicUrl } from "../../security/auth.ts";
import { generateFreeAiImage } from "../../services/freeImageGen.ts";
import {
  extractAudioFromVideo,
  makeSticker,
  makeVideoStickerWithAudio,
} from "../../services/mediaProcessor.ts";
import type { CommandContext, CommandResult } from "../types.ts";
import { resolveUniversalVideo } from "./social.ts";

const SURAH_NAME_MAP: Record<string, number> = {
  fatiha: 1, alfatiha: 1, fatihah: 1,
  baqarah: 2, baqara: 2, albaqarah: 2,
  imran: 3, alimran: 3,
  nisa: 4, maidah: 5, anam: 6, araf: 7, anfal: 8, tawbah: 9, yunus: 10,
  hud: 11, yusuf: 12, rad: 13, ibrahim: 14, hijr: 15, nahl: 16, isra: 17,
  kahf: 18, alkahf: 18, maryam: 19, taha: 20, anbiya: 21, hajj: 22,
  muminun: 23, nur: 24, furqan: 25, shuara: 26, naml: 27, qasas: 28,
  ankabut: 29, rum: 30, luqman: 31, sajdah: 32, ahzab: 33, saba: 34,
  fatir: 35, yasin: 36, yaseen: 36, saffat: 37, sad: 38, zumar: 39,
  ghafir: 40, fussilat: 41, shura: 42, zukhruf: 43, dukhan: 44, jathiyah: 45,
  ahqaf: 46, muhammad: 47, fath: 48, hujurat: 49, qaf: 50, dhariyat: 51,
  tur: 52, najm: 53, qamar: 54, rahman: 55, arrahman: 55, waqiah: 56,
  hadid: 57, mujadila: 58, hashr: 59, mumtahanah: 60, saff: 61, jumuah: 62,
  munafiqun: 63, taghabun: 64, talaq: 65, tahrim: 66, mulk: 67, almulk: 67,
  qalam: 68, haqqah: 69, maarij: 70, nuh: 71, jinn: 72, muzzammil: 73,
  muddaththir: 74, qiyamah: 75, insan: 76, mursalat: 77, naba: 78,
  naziat: 79, abasa: 80, takwir: 81, infitar: 82, mutaffifin: 83,
  inshiqaq: 84, buruj: 85, tariq: 86, ala: 87, ghashiyah: 88, fajr: 89,
  balad: 90, shams: 91, layl: 92, duha: 93, sharh: 94, tin: 95, alaq: 96,
  qadr: 97, bayyinah: 98, zalzalah: 99, adiyat: 100, qariah: 101,
  takathur: 102, asr: 103, humazah: 104, fil: 105, quraysh: 106,
  maun: 107, kawthar: 108, kafirun: 109, nasr: 110, masad: 111,
  ikhlas: 112, falaq: 113, nas: 114,
};

interface TikwmFeedItem {
  video_id?: string;
  title?: string;
  play?: string;
  music?: string;
  music_info?: { title?: string; author?: string; play?: string };
  author?: { nickname?: string; unique_id?: string };
  digg_count?: number;
  play_count?: number;
  duration?: number;
}

async function fetchTikwmInfo(url: string): Promise<{
  videoUrl?: string;
  hdVideoUrl?: string;
  audioUrl?: string;
  title?: string;
  author?: string;
  musicTitle?: string;
  duration?: number;
} | null> {
  try {
    const res = await fetchWithTimeout("https://www.tikwm.com/api/", {
      method: "POST",
      timeoutMs: 11000,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `url=${encodeURIComponent(url)}&hd=1`,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        play?: string;
        hdplay?: string;
        music?: string;
        music_info?: { title?: string; play?: string };
        title?: string;
        duration?: number;
        author?: { nickname?: string; unique_id?: string };
      };
    };
    const d = json.data;
    if (!d) return null;
    return {
      videoUrl: d.hdplay || d.play,
      hdVideoUrl: d.hdplay,
      audioUrl: d.music || d.music_info?.play,
      title: d.title,
      author: d.author?.nickname || d.author?.unique_id,
      musicTitle: d.music_info?.title,
      duration: d.duration,
    };
  } catch {
    return null;
  }
}

async function searchYoutubeVideosPublic(
  query: string,
  limit = 6
): Promise<Array<{ title: string; url: string; channel: string; duration: string }>> {
  if (ENV.YOUTUBE_API_KEY) {
    try {
      const res = await fetchWithTimeout(
        `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=${limit}&q=${encodeURIComponent(
          query
        )}&key=${encodeURIComponent(ENV.YOUTUBE_API_KEY)}`,
        { timeoutMs: 8000 }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          items?: Array<{
            id: { videoId: string };
            snippet: { title: string; channelTitle: string };
          }>;
        };
        const items = data.items || [];
        if (items.length > 0) {
          return items.map((v) => ({
            title: v.snippet.title,
            url: `https://youtu.be/${v.id.videoId}`,
            channel: v.snippet.channelTitle,
            duration: "YouTube",
          }));
        }
      }
    } catch {
      // Fall through to HTML JSON scraper
    }
  }

  // Public YouTube search results page initial JSON extraction
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
      {
        timeoutMs: 9000,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
        },
      }
    );
    if (res.ok) {
      const html = await res.text();
      const marker = "var ytInitialData = ";
      const idx = html.indexOf(marker);
      if (idx !== -1) {
        const start = idx + marker.length;
        const end = html.indexOf(";</script>", start);
        if (end !== -1) {
          const parsed = JSON.parse(html.slice(start, end)) as Record<string, unknown>;
          const results: Array<{
            title: string;
            url: string;
            channel: string;
            duration: string;
          }> = [];
          const seen = new Set<string>();
          const walk = (node: unknown) => {
            if (results.length >= limit || !node || typeof node !== "object") return;
            const obj = node as Record<string, unknown>;
            if (obj.videoRenderer && typeof obj.videoRenderer === "object") {
              const vr = obj.videoRenderer as {
                videoId?: string;
                title?: { runs?: Array<{ text?: string }> };
                ownerText?: { runs?: Array<{ text?: string }> };
                lengthText?: { simpleText?: string };
              };
              const id = vr.videoId;
              const title = vr.title?.runs?.map((r) => r.text || "").join("") || "";
              if (id && title && !seen.has(id)) {
                seen.add(id);
                results.push({
                  title,
                  url: `https://youtu.be/${id}`,
                  channel: vr.ownerText?.runs?.[0]?.text || "YouTube",
                  duration: vr.lengthText?.simpleText || "Video",
                });
              }
              return;
            }
            if (Array.isArray(node)) {
              for (const child of node) walk(child);
            } else {
              for (const val of Object.values(obj)) walk(val);
            }
          };
          walk(parsed);
          if (results.length > 0) return results;
        }
      }
    }
  } catch {
    // Ignore scrape error
  }
  return [];
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "Unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function fetchImageDataUrl(url: string): Promise<string | null> {
  if (!isSafePublicUrl(url)) return null;
  try {
    const res = await fetchWithTimeout(url, {
      timeoutMs: 12000,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ALADDIN-MD79/2.2)",
        Accept: "image/*,*/*;q=0.8",
      },
    });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    if (arr.byteLength < 512 || arr.byteLength > 10 * 1024 * 1024) return null;
    const jpeg = await sharp(Buffer.from(arr)).jpeg({ quality: 90 }).toBuffer();
    return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  } catch {
    return null;
  }
}

const ANIME_ENDPOINTS: Record<
  string,
  { nekosLife: string; waifuPics: string; label: string; promptTheme: string }
> = {
  garl: {
    nekosLife: "waifu",
    waifuPics: "waifu",
    label: "Anime Girl Studio",
    promptTheme: "stunning anime girl portrait, emerald glowing eyes, sleek cyber kimono, studio lighting",
  },
  waifu: {
    nekosLife: "waifu",
    waifuPics: "waifu",
    label: "Anime Waifu",
    promptTheme: "elegant anime waifu character portrait, luminous silver hair, emerald aura, cinema anime art",
  },
  neko: {
    nekosLife: "neko",
    waifuPics: "neko",
    label: "Anime Neko",
    promptTheme: "cute stylish anime neko catgirl character, glowing emerald eyes, neon Tokyo backdrop",
  },
  megumin: {
    nekosLife: "avatar",
    waifuPics: "megumin",
    label: "Anime Mage (Megumin)",
    promptTheme: "anime crimson explosion mage witch with wizard hat and magic sparks",
  },
  maid: {
    nekosLife: "kemonomimi",
    waifuPics: "waifu",
    label: "Anime Maid",
    promptTheme: "classic aesthetic anime maid character, ornate black and emerald outfit",
  },
  awoo: {
    nekosLife: "fox_girl",
    waifuPics: "awoo",
    label: "Anime Wolf / Kitsune (Awoo)",
    promptTheme: "mystical anime wolf girl under glowing full moon, emerald forest mist",
  },
};

export async function handleDownloadAndAnimeCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, attachment } = ctx;
  const prefix = settings.prefix || ".";

  // =========================================================================
  // 1. ANIME IMAGE SECTION (.garl .waifu .neko .megumin .maid .awoo)
  // =========================================================================
  if (command in ANIME_ENDPOINTS) {
    const spec = ANIME_ENDPOINTS[command];
    const customPrompt = rawArgs.trim();

    if (customPrompt) {
      try {
        const generated = await generateFreeAiImage(
          `${spec.promptTheme}, ${customPrompt}, high-resolution anime artwork, clean composition`
        );
        return {
          category: "Anime",
          reply: [
            `🌸 *${spec.label} — Custom Creation*`,
            `• Style: \`.${command}\``,
            `• Prompt: _${customPrompt}_`,
            `• Engine: ${generated.provider}`,
          ].join("\n"),
          imageDataUrl: generated.dataUrl,
        };
      } catch {
        // Fall through to fast anime artwork endpoints
      }
    }

    // 1. Primary: Nekos.life SFW endpoint (fast & reliable)
    try {
      const nlRes = await fetchWithTimeout(
        `https://nekos.life/api/v2/img/${spec.nekosLife}`,
        { timeoutMs: 4500, headers: { "User-Agent": "ALADDIN-MD79/2.3" } }
      );
      if (nlRes.ok) {
        const nlJson = (await nlRes.json()) as { url?: string };
        if (nlJson.url) {
          const img = await fetchImageDataUrl(nlJson.url);
          if (img) {
            return {
              category: "Anime",
              reply: [
                `🌸 *${spec.label}*`,
                `• Command: \`${prefix}${command}\``,
                `• Tip: Add custom prompt like \`${prefix}${command} emerald neon\` for custom AI styling!`,
              ].join("\n"),
              imageDataUrl: img,
            };
          }
        }
      }
    } catch {
      // Try pic.re fallback
    }

    // 2. Fallback: pic.re anime gallery API
    try {
      const prRes = await fetchWithTimeout(`https://pic.re/image.json`, {
        timeoutMs: 4500,
        headers: { "User-Agent": "ALADDIN-MD79/2.3" },
      });
      if (prRes.ok) {
        const prJson = (await prRes.json()) as { file_url?: string; tags?: string[] };
        if (prJson.file_url) {
          const fullUrl = prJson.file_url.startsWith("http")
            ? prJson.file_url
            : `https://${prJson.file_url}`;
          const img = await fetchImageDataUrl(fullUrl);
          if (img) {
            return {
              category: "Anime",
              reply: [
                `🌸 *${spec.label}*`,
                prJson.tags?.length ? `• Tags: ${prJson.tags.slice(0, 4).join(", ")}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
              imageDataUrl: img,
            };
          }
        }
      }
    } catch {
      // Try waifu.pics backup
    }

    // 3. Backup: waifu.pics
    try {
      const wpRes = await fetchWithTimeout(
        `https://api.waifu.pics/sfw/${spec.waifuPics}`,
        { timeoutMs: 4000 }
      );
      if (wpRes.ok) {
        const wpJson = (await wpRes.json()) as { url?: string };
        if (wpJson.url) {
          const img = await fetchImageDataUrl(wpJson.url);
          if (img) {
            return {
              category: "Anime",
              reply: `🌸 *${spec.label}*`,
              imageDataUrl: img,
            };
          }
        }
      }
    } catch {
      // Final Studio Card SVG fallback below
    }

    // 4. Instant Studio Card Fallback (guarantees zero hangs/429 leaks)
    const fallbackTitle = customPrompt || spec.label;
    const svg = `<svg width="960" height="960" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="an" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#040d10"/><stop offset="100%" stop-color="#064e3b"/></linearGradient></defs>
      <rect width="960" height="960" fill="url(#an)"/>
      <circle cx="480" cy="400" r="220" fill="#022c22" stroke="#20c997" stroke-width="6"/>
      <text x="480" y="435" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="112">🌸</text>
      <text x="480" y="710" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="48" font-weight="900">${fallbackTitle
        .toUpperCase()
        .slice(0, 22)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")}</text>
      <text x="480" y="775" text-anchor="middle" fill="#34d399" font-family="sans-serif" font-size="26" letter-spacing="4">ANIME STUDIO · TEAM 7T9</text>
    </svg>`;
    const jpegBuf = await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
    return {
      category: "Anime",
      reply: `🌸 *${spec.label}*`,
      imageDataUrl: `data:image/jpeg;base64,${jpegBuf.toString("base64")}`,
    };
  }

  // =========================================================================
  // 2. DOWNLOAD SECTION — SOCIAL DOWNLOADERS (.ig .tiktok .fb .pindl .megadl .dl2)
  // =========================================================================
  if (command === "ig" || command === "insta" || command === "instagram" || command === "igdl") {
    const target = rawArgs.trim();
    if (!target) {
      return {
        category: "Download",
        status: "error",
        reply: `📸 *Instagram Downloader*\nUsage: \`${prefix}${command} <Instagram reel/post URL or @username>\``,
      };
    }
    const urlMatch = target.match(/https?:\/\/\S+/i);
    if (urlMatch && isSafePublicUrl(urlMatch[0])) {
      const media = await resolveUniversalVideo(urlMatch[0]);
      if (media) {
        return {
          category: "Download",
          videoDataUrl: media.videoUrl,
          reply: [
            `📸 *Instagram Downloaded*`,
            `• Title: *${media.title}*`,
            media.quality ? `• Quality: ${media.quality}` : "",
            `• Source: ${urlMatch[0]}`,
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ Could not download that Instagram post/reel. Make sure the account is *public* and not private.\n• Link: ${urlMatch[0]}`,
      };
    }
    const handle = target.replace(/^@/, "");
    return {
      category: "Download",
      reply: `📸 *Instagram Profile*\n• Handle: *@${handle}*\n• Profile Link: https://www.instagram.com/${encodeURIComponent(handle)}/`,
    };
  }

  if (command === "igmp3") {
    const urlMatch = rawArgs.trim().match(/https?:\/\/\S+/i);
    if (!urlMatch || !isSafePublicUrl(urlMatch[0])) {
      return {
        category: "Download",
        status: "error",
        reply: `🎧 *Instagram Audio Extractor*\nUsage: \`${prefix}igmp3 <Instagram Reel/Video URL>\``,
      };
    }
    const media = await resolveUniversalVideo(urlMatch[0]);
    if (!media) {
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ Could not fetch Instagram reel audio from ${urlMatch[0]}. Ensure it is public.`,
      };
    }
    try {
      const vidRes = await fetchWithTimeout(media.videoUrl, { timeoutMs: 25000 });
      if (vidRes.ok) {
        const vidBuf = Buffer.from(await vidRes.arrayBuffer());
        if (vidBuf.byteLength > 0 && vidBuf.byteLength <= 24 * 1024 * 1024) {
          const aud = await extractAudioFromVideo(vidBuf);
          return {
            category: "Download",
            audioDataUrl: aud.audioDataUrl,
            reply: `🎧 *Instagram Reel Audio (MP3)*\n• Source: ${urlMatch[0]}`,
          };
        }
      }
    } catch {
      // Fallback to sending the video if audio transcode exceeds size/time
    }
    return {
      category: "Download",
      videoDataUrl: media.videoUrl,
      reply: `🎧 *Instagram Media Downloaded*\n• Source: ${urlMatch[0]}`,
    };
  }

  if (command === "tiktok" || command === "tt" || command === "ttdl") {
    const target = rawArgs.trim();
    if (!target) {
      return {
        category: "Download",
        status: "error",
        reply: `🎵 *TikTok No-Watermark Downloader*\nUsage: \`${prefix}${command} <TikTok video URL or search keywords>\``,
      };
    }
    const urlMatch = target.match(/https?:\/\/\S+/i);
    if (urlMatch && isSafePublicUrl(urlMatch[0])) {
      const tik = await fetchTikwmInfo(urlMatch[0]);
      if (tik?.videoUrl && isSafePublicUrl(tik.videoUrl)) {
        return {
          category: "Download",
          videoDataUrl: tik.videoUrl,
          reply: [
            `🎵 *TikTok Downloaded (No-Watermark)*`,
            `• Title: *${tik.title || "TikTok Video"}*`,
            tik.author ? `• Creator: ${tik.author}` : "",
            tik.hdVideoUrl ? `• Quality: *HD No-Watermark*` : "",
            `• Source: ${urlMatch[0]}`,
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }
      const media = await resolveUniversalVideo(urlMatch[0]);
      if (media) {
        return {
          category: "Download",
          videoDataUrl: media.videoUrl,
          reply: `🎵 *TikTok Downloaded*\n• Title: *${media.title}*\n• Source: ${urlMatch[0]}`,
        };
      }
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ Could not download TikTok video from ${urlMatch[0]}. Ensure the video is public.`,
      };
    }

    // If non-URL keywords passed, perform a live TikTok search and return top clip
    try {
      const res = await fetchWithTimeout("https://www.tikwm.com/api/feed/search", {
        method: "POST",
        timeoutMs: 10000,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `keywords=${encodeURIComponent(target)}&count=5&cursor=0&HD=1`,
      });
      if (res.ok) {
        const json = (await res.json()) as { data?: { videos?: TikwmFeedItem[] } };
        const top = (json.data?.videos || []).find((v) => v.play && isSafePublicUrl(v.play));
        if (top && top.play) {
          return {
            category: "Download",
            videoDataUrl: top.play,
            reply: [
              `🎵 *TikTok Match for "${target}"*`,
              `• Title: *${top.title || "TikTok Clip"}*`,
              top.author?.nickname ? `• Creator: ${top.author.nickname}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }
      }
    } catch {
      // Fallback error
    }
    return {
      category: "Download",
      status: "error",
      reply: `Usage: \`${prefix}${command} <public TikTok URL>\` or use \`${prefix}tiktoksearch <keywords>\`.`,
    };
  }

  if (command === "ttmp3") {
    const urlMatch = rawArgs.trim().match(/https?:\/\/\S+/i);
    if (!urlMatch || !isSafePublicUrl(urlMatch[0])) {
      return {
        category: "Download",
        status: "error",
        reply: `🎧 *TikTok MP3 Audio Downloader*\nUsage: \`${prefix}ttmp3 <TikTok video URL>\``,
      };
    }
    const tik = await fetchTikwmInfo(urlMatch[0]);
    if (tik?.audioUrl && isSafePublicUrl(tik.audioUrl)) {
      return {
        category: "Download",
        audioDataUrl: tik.audioUrl,
        reply: [
          `🎧 *TikTok Sound Downloaded (MP3)*`,
          `• Track: *${tik.musicTitle || tik.title || "TikTok Sound"}*`,
          tik.author ? `• Creator: ${tik.author}` : "",
          `• Source: ${urlMatch[0]}`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    }
    if (tik?.videoUrl && isSafePublicUrl(tik.videoUrl)) {
      try {
        const vidRes = await fetchWithTimeout(tik.videoUrl, { timeoutMs: 20000 });
        if (vidRes.ok) {
          const vidBuf = Buffer.from(await vidRes.arrayBuffer());
          const aud = await extractAudioFromVideo(vidBuf);
          return {
            category: "Download",
            audioDataUrl: aud.audioDataUrl,
            reply: `🎧 *TikTok Sound Extracted (MP3)*\n• Source: ${urlMatch[0]}`,
          };
        }
      } catch {
        // Fallback below
      }
    }
    return {
      category: "Download",
      status: "error",
      reply: `⚠️ Could not extract audio from that TikTok link.`,
    };
  }

  if (command === "tiktoksearch") {
    if (!rawArgs.trim()) {
      return {
        category: "Download",
        status: "error",
        reply: `🔍 *TikTok Search*\nUsage: \`${prefix}tiktoksearch <search keywords>\`\nExample: \`${prefix}tiktoksearch supra mk4 night edit\``,
      };
    }
    try {
      const res = await fetchWithTimeout("https://www.tikwm.com/api/feed/search", {
        method: "POST",
        timeoutMs: 11000,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `keywords=${encodeURIComponent(rawArgs.trim())}&count=5&cursor=0&HD=1`,
      });
      // The search provider often answers with a bot-check HTML page
      if (!res.ok || !res.headers.get("content-type")?.includes("json")) {
        return {
          category: "Download",
          reply: `🔍 *TikTok Search: ${rawArgs.trim()}*\n\nhttps://www.tiktok.com/search?q=${encodeURIComponent(rawArgs.trim())}\n\n_Video download: ${prefix}tiktok <video link>_`,
        };
      }
      const json = (await res.json()) as { data?: { videos?: TikwmFeedItem[] } };
      const videos = json.data?.videos || [];
      if (videos.length === 0) {
        return {
          category: "Download",
          reply: `🎵 No TikTok videos found for "${rawArgs.trim()}".`,
        };
      }
      const playable = videos.find((v) => v.play && isSafePublicUrl(v.play));
      const list = videos
        .slice(0, 5)
        .map(
          (v, i) =>
            `${i + 1}. *${(v.title || "TikTok Video").slice(0, 60)}*\n   👤 ${
              v.author?.nickname || v.author?.unique_id || "Creator"
            } · ❤️ ${(v.digg_count || 0).toLocaleString()}`
        )
        .join("\n");
      return {
        category: "Download",
        videoDataUrl: playable?.play,
        reply: `🔍 *TikTok Search: ${rawArgs.trim()}*\n\n${list}`,
      };
    } catch (err) {
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ TikTok search error: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "facebook" || command === "fb" || command === "fbdl" || command === "fbmp3") {
    const target = rawArgs.trim();
    const urlMatch = target.match(/https?:\/\/\S+/i);
    if (!target) {
      return {
        category: "Download",
        status: "error",
        reply: `📘 *Facebook Downloader*\nUsage: \`${prefix}${command} <Facebook video or reel URL>\``,
      };
    }
    if (urlMatch && isSafePublicUrl(urlMatch[0])) {
      const media = await resolveUniversalVideo(urlMatch[0]);
      if (media) {
        if (command === "fbmp3") {
          try {
            const vidRes = await fetchWithTimeout(media.videoUrl, { timeoutMs: 25000 });
            if (vidRes.ok) {
              const vidBuf = Buffer.from(await vidRes.arrayBuffer());
              if (vidBuf.byteLength > 0 && vidBuf.byteLength <= 24 * 1024 * 1024) {
                const aud = await extractAudioFromVideo(vidBuf);
                return {
                  category: "Download",
                  audioDataUrl: aud.audioDataUrl,
                  reply: `🎧 *Facebook Audio Downloaded (MP3)*\n• Title: *${media.title}*`,
                };
              }
            }
          } catch {
            // Fall through to video delivery
          }
        }
        return {
          category: "Download",
          videoDataUrl: media.videoUrl,
          reply: [
            `📘 *Facebook Video Downloaded*`,
            `• Title: *${media.title}*`,
            media.quality ? `• Quality: *${media.quality}*` : "",
            `• Source: ${urlMatch[0]}`,
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ Could not download that Facebook link. Ensure the video/reel is *public*.\n• Link: ${urlMatch[0]}`,
      };
    }
    return {
      category: "Download",
      reply: `📘 *Facebook Page*\n• Link: https://www.facebook.com/${encodeURIComponent(
        target.replace(/^@/, "")
      )}\n• Tip: Paste a public Facebook Reel or Watch URL to download the video directly.`,
    };
  }

  if (command === "pindl") {
    const urlMatch = rawArgs.trim().match(/https?:\/\/\S+/i);
    if (!urlMatch || !isSafePublicUrl(urlMatch[0])) {
      return {
        category: "Download",
        status: "error",
        reply: `📌 *Pinterest Downloader*\nUsage: \`${prefix}pindl <Pinterest Pin URL>\``,
      };
    }
    const pinUrl = urlMatch[0];
    // Try video pin first
    const videoMedia = await resolveUniversalVideo(pinUrl);
    if (videoMedia) {
      return {
        category: "Download",
        videoDataUrl: videoMedia.videoUrl,
        reply: `📌 *Pinterest Video Downloaded*\n• Title: *${videoMedia.title}*\n• Source: ${pinUrl}`,
      };
    }
    // Try image scrape + oEmbed
    try {
      const pageRes = await fetchWithTimeout(pinUrl, {
        timeoutMs: 9000,
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
        },
      });
      if (pageRes.ok) {
        const html = (await pageRes.text()).slice(0, 300_000);
        const ogImg =
          html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
          html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1];
        const title =
          html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
          "Pinterest Pin";
        if (ogImg && isSafePublicUrl(ogImg)) {
          const imgData = await fetchImageDataUrl(ogImg);
          if (imgData) {
            return {
              category: "Download",
              imageDataUrl: imgData,
              reply: `📌 *Pinterest Image Downloaded*\n• Title: *${title.slice(0, 90)}*\n• Source: ${pinUrl}`,
            };
          }
        }
      }
    } catch {
      // Fallback to oEmbed
    }
    try {
      const oe = await fetchWithTimeout(
        `https://www.pinterest.com/oembed.json?url=${encodeURIComponent(pinUrl)}`,
        { timeoutMs: 8000 }
      );
      if (oe.ok) {
        const d = (await oe.json()) as { title?: string; thumbnail_url?: string };
        const img = d.thumbnail_url ? await fetchImageDataUrl(d.thumbnail_url) : null;
        if (img) {
          return {
            category: "Download",
            imageDataUrl: img,
            reply: `📌 *Pinterest Pin Downloaded*\n• Title: *${d.title || "Pinterest"}*\n• Source: ${pinUrl}`,
          };
        }
      }
    } catch {
      // Ignore
    }
    return {
      category: "Download",
      status: "error",
      reply: `⚠️ Could not download media from that Pinterest URL. Ensure the pin link is valid and public.`,
    };
  }

  if (command === "megadl") {
    const urlMatch = rawArgs.trim().match(/https?:\/\/\S+/i);
    if (!urlMatch || !isSafePublicUrl(urlMatch[0], ["mega.nz", "mega.co.nz"])) {
      return {
        category: "Download",
        status: "error",
        reply: `☁️ *MEGA.nz File Inspector*\nUsage: \`${prefix}megadl <https://mega.nz/file/...>\``,
      };
    }
    const megaUrl = urlMatch[0];
    const idMatch = megaUrl.match(/mega\.(?:nz|co\.nz)\/(?:file\/|#!?)([A-Za-z0-9_-]{6,12})/i);
    const fileId = idMatch?.[1];
    if (!fileId) {
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ Invalid MEGA file URL format. Expected \`https://mega.nz/file/<id>#<key>\`.`,
      };
    }
    try {
      const res = await fetchWithTimeout("https://g.api.mega.co.nz/cs", {
        method: "POST",
        timeoutMs: 9000,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify([{ a: "g", g: 1, p: fileId }]),
      });
      if (res.ok) {
        const payload = (await res.json()) as Array<{ s?: number; g?: string; e?: number } | number>;
        const first = payload?.[0];
        if (typeof first === "object" && first && typeof first.s === "number") {
          return {
            category: "Download",
            reply: [
              `☁️ *MEGA.nz Public File Verified*`,
              `• File ID: \`${fileId}\``,
              `• File Size: *${formatBytes(first.s)}*`,
              `• Status: Online & Available ✅`,
              `• Download Link: ${megaUrl}`,
              `• Note: MEGA uses client-side end-to-end AES decryption via the URL \`#key\`. Tap the link above to decrypt & save directly.`,
            ].join("\n"),
            ctaButton: { label: "OPEN MEGA FILE", url: megaUrl },
          };
        }
      }
    } catch {
      // Fallback notice
    }
    return {
      category: "Download",
      reply: `☁️ *MEGA.nz Link Ready*\n• File ID: \`${fileId}\`\n• Direct Link: ${megaUrl}`,
      ctaButton: { label: "OPEN MEGA LINK", url: megaUrl },
    };
  }

  if (command === "dl2") {
    const urlMatch = rawArgs.trim().match(/https?:\/\/\S+/i);
    if (!urlMatch || !isSafePublicUrl(urlMatch[0])) {
      return {
        category: "Download",
        status: "error",
        reply: `📥 *Universal Downloader v2*\nUsage: \`${prefix}dl2 <any public video, audio, image, or PDF URL>\``,
      };
    }
    const targetUrl = urlMatch[0];
    const video = await resolveUniversalVideo(targetUrl);
    if (video) {
      return {
        category: "Download",
        videoDataUrl: video.videoUrl,
        reply: `📥 *DL2 Media Downloaded (${video.platform})*\n• Title: *${video.title}*\n• Source: ${targetUrl}`,
      };
    }
    try {
      const headRes = await fetchWithTimeout(targetUrl, {
        timeoutMs: 12000,
        redirect: "follow",
        headers: { "User-Agent": "ALADDIN-MD79/2.2" },
      });
      if (headRes.ok) {
        const ct = (headRes.headers.get("content-type") || "").toLowerCase();
        if (ct.startsWith("image/")) {
          const buf = Buffer.from(await headRes.arrayBuffer());
          const jpeg = await sharp(buf).jpeg({ quality: 90 }).toBuffer();
          return {
            category: "Download",
            imageDataUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
            reply: `🖼️ *Direct Image Downloaded*\n• Source: ${targetUrl}`,
          };
        }
        if (ct.startsWith("audio/")) {
          return {
            category: "Download",
            audioDataUrl: headRes.url || targetUrl,
            reply: `🎧 *Direct Audio Downloaded*\n• Source: ${targetUrl}`,
          };
        }
        if (ct.includes("application/pdf") || ct.includes("application/zip")) {
          const buf = Buffer.from(await headRes.arrayBuffer());
          if (buf.byteLength > 0 && buf.byteLength <= 15 * 1024 * 1024) {
            const ext = ct.includes("pdf") ? "pdf" : "zip";
            return {
              category: "Download",
              fileDataUrl: `data:${ct.split(";")[0]};base64,${buf.toString("base64")}`,
              fileName: `aladdin-dl2.${ext}`,
              reply: `📦 *Direct File Downloaded (${formatBytes(buf.byteLength)})*`,
            };
          }
        }
      }
    } catch {
      // Ignore direct fetch failure
    }
    return {
      category: "Download",
      status: "error",
      reply: `⚠️ Could not download directly from ${targetUrl}. Make sure it is a direct public media or supported platform URL.`,
    };
  }

  if (command === "dlnpm") {
    const pkg = rawArgs.trim().replace(/^npm\s+i(?:nstall)?\s+/i, "");
    if (!pkg) {
      return {
        category: "Download",
        status: "error",
        reply: `📦 *NPM Package Tarball Downloader*\nUsage: \`${prefix}dlnpm <package-name>\`\nExample: \`${prefix}dlnpm axios\``,
      };
    }
    try {
      const res = await fetchWithTimeout(
        `https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`,
        { timeoutMs: 8000 }
      );
      if (!res.ok) {
        return {
          category: "Download",
          status: "error",
          reply: `📦 NPM package \`${pkg}\` not found (HTTP ${res.status}).`,
        };
      }
      const data = (await res.json()) as {
        name?: string;
        version?: string;
        description?: string;
        license?: string;
        dist?: { tarball?: string; unpackedSize?: number };
      };
      const tarball = data.dist?.tarball;
      let fileDataUrl: string | undefined;
      let fileName: string | undefined;
      if (tarball && isSafePublicUrl(tarball) && (data.dist?.unpackedSize || 0) < 8 * 1024 * 1024) {
        try {
          const tbRes = await fetchWithTimeout(tarball, { timeoutMs: 12000 });
          if (tbRes.ok) {
            const buf = Buffer.from(await tbRes.arrayBuffer());
            if (buf.byteLength <= 6 * 1024 * 1024) {
              fileDataUrl = `data:application/gzip;base64,${buf.toString("base64")}`;
              fileName = `${(data.name || pkg).replace(/\//g, "-")}-${data.version || "latest"}.tgz`;
            }
          }
        } catch {
          // Link still provided below
        }
      }
      return {
        category: "Download",
        fileDataUrl,
        fileName,
        reply: [
          `📦 *NPM Package: ${data.name}@${data.version}*`,
          data.description ? `• Info: ${data.description}` : "",
          `• License: ${data.license || "N/A"}`,
          `• Size: ${formatBytes(data.dist?.unpackedSize || 0)}`,
          tarball ? `• Tarball: ${tarball}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ NPM registry lookup error: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "save") {
    return {
      category: "Download",
      reply: [
        `📥 *WhatsApp Status Saver (${prefix}save / ${prefix}sv)*`,
        `• Kisi bhi contact ke WhatsApp Status (photo/video/text) par **reply** mein \`${prefix}save\` ya \`${prefix}sv\` likhein.`,
        `• Bot woh status download karke seedha aapke **apne WhatsApp DM** mein save bhej dega!`,
      ].join("\n"),
    };
  }

  if (command === "tsticker") {
    if (attachment) {
      const isVideo =
        attachment.mimeType.startsWith("video/") ||
        (attachment.type === "file" && /\.(mp4|mov|mkv|webm|gif)$/i.test(attachment.filename || ""));
      if (isVideo) {
        const out = await makeVideoStickerWithAudio(Buffer.from(attachment.base64, "base64"));
        return {
          category: "Download",
          reply: `🎞️ *TSticker Video Sticker Ready*`,
          stickerWebpBase64: out.webpBase64,
          audioDataUrl: out.audioDataUrl,
          stickerHasAudioToggle: out.hasAudio,
        };
      }
      if (attachment.type === "image") {
        const out = await makeSticker(Buffer.from(attachment.base64, "base64"));
        return {
          category: "Download",
          reply: `✨ *TSticker Created* (512×512 WebP)`,
          stickerWebpBase64: out.webpBase64,
          imageDataUrl: out.dataUrl,
        };
      }
    }
    const label = (rawArgs || "ALADDIN MD79").trim().slice(0, 32);
    const svg = `<svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#021812"/>
          <stop offset="100%" stop-color="#054e3b"/>
        </linearGradient>
      </defs>
      <rect x="24" y="24" width="464" height="464" rx="72" fill="url(#g)" stroke="#20c997" stroke-width="10"/>
      <text x="256" y="235" text-anchor="middle" fill="#ecfdf5" font-family="sans-serif" font-size="44" font-weight="900">${label
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")}</text>
      <text x="256" y="305" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="24" font-weight="700">TEAM 7T9 ★ ALADDIN MD</text>
    </svg>`;
    const pngBuf = await sharp(Buffer.from(svg)).png().toBuffer();
    const sticker = await makeSticker(pngBuf);
    return {
      category: "Download",
      reply: `✨ *Text Sticker Created:* "${label}"`,
      stickerWebpBase64: sticker.webpBase64,
      imageDataUrl: sticker.dataUrl,
    };
  }

  if (command === "surah") {
    const q = rawArgs.trim() || "1";
    const cleanedKey = q.toLowerCase().replace(/[^a-z0-9]/g, "");
    const surahNum = /^\d+$/.test(q) ? Number(q) : SURAH_NAME_MAP[cleanedKey];
    if (!surahNum || surahNum < 1 || surahNum > 114) {
      return {
        category: "Download",
        status: "error",
        reply: [
          `📖 *Surah Lookup*`,
          `• Usage: \`${prefix}surah <1-114 or Surah Name>\``,
          `• Examples: \`${prefix}surah 36\`, \`${prefix}surah Yasin\`, \`${prefix}surah Rahman\`, \`${prefix}surah Mulk\``,
        ].join("\n"),
      };
    }
    try {
      const res = await fetchWithTimeout(
        `https://api.alquran.cloud/v1/surah/${surahNum}/editions/quran-uthmani,en.sahih,ur.jalandhry`,
        { timeoutMs: 10000 }
      );
      const data = (await res.json()) as {
        code?: number;
        data?: Array<{
          number: number;
          name: string;
          englishName: string;
          englishNameTranslation: string;
          revelationType: string;
          numberOfAyahs: number;
          ayahs: Array<{ numberInSurah: number; text: string }>;
        }>;
      };
      if (data.code !== 200 || !data.data?.length) {
        throw new Error("Surah fetch failed");
      }
      const ar = data.data[0];
      const en = data.data[1];
      const ur = data.data[2];
      const previewCount = Math.min(7, ar.ayahs.length);
      const blocks: string[] = [];
      for (let i = 0; i < previewCount; i++) {
        blocks.push(
          `*(${ar.ayahs[i].numberInSurah})* ${ar.ayahs[i].text}\n_${en?.ayahs[i]?.text || ""}_\n${
            ur?.ayahs[i]?.text || ""
          }`
        );
      }
      return {
        category: "Download",
        reply: [
          `📖 *Surah ${ar.englishName} (${ar.name})*`,
          `• Meaning: ${ar.englishNameTranslation} | Type: ${ar.revelationType} | Total Ayahs: *${ar.numberOfAyahs}*`,
          "",
          blocks.join("\n\n"),
          ar.numberOfAyahs > previewCount
            ? `\n📌 _Showing Ayahs 1–${previewCount} of ${ar.numberOfAyahs}. Read full Ayah anytime with \`${prefix}quran ${ar.number}:${previewCount + 1}\`._`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ Surah API unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "gitclone") {
    const raw = rawArgs.trim();
    const ghMatch = raw.match(/(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i);
    if (!ghMatch) {
      return {
        category: "Download",
        status: "error",
        reply: `🐙 *GitHub Repo Cloner*\nUsage: \`${prefix}gitclone <github repo URL or owner/repo>\`\nExample: \`${prefix}gitclone vercel/next.js\``,
      };
    }
    const owner = ghMatch[1];
    const repo = ghMatch[2].replace(/\.git$/i, "");
    try {
      const metaRes = await fetchWithTimeout(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        {
          timeoutMs: 8000,
          headers: { "User-Agent": "ALADDIN-MD79" },
        }
      );
      if (!metaRes.ok) {
        return {
          category: "Download",
          status: "error",
          reply: `🐙 Repository \`${owner}/${repo}\` not found (HTTP ${metaRes.status}).`,
        };
      }
      const info = (await metaRes.json()) as {
        full_name: string;
        description?: string;
        default_branch?: string;
        stargazers_count?: number;
        forks_count?: number;
        size?: number;
        language?: string;
        html_url?: string;
      };
      const branch = info.default_branch || "main";
      const zipUrl = `https://github.com/${owner}/${repo}/archive/refs/heads/${branch}.zip`;
      let fileDataUrl: string | undefined;
      let fileName: string | undefined;
      if ((info.size || 0) <= 10240) {
        try {
          const zipRes = await fetchWithTimeout(zipUrl, {
            timeoutMs: 15000,
            redirect: "follow",
            headers: { "User-Agent": "ALADDIN-MD79" },
          });
          if (zipRes.ok) {
            const buf = Buffer.from(await zipRes.arrayBuffer());
            if (buf.byteLength > 0 && buf.byteLength <= 12 * 1024 * 1024) {
              fileDataUrl = `data:application/zip;base64,${buf.toString("base64")}`;
              fileName = `${repo}-${branch}.zip`;
            }
          }
        } catch {
          // Link still provided below
        }
      }
      return {
        category: "Download",
        fileDataUrl,
        fileName,
        reply: [
          `🐙 *GitHub Repo Cloned: ${info.full_name}*`,
          info.description ? `• Info: ${info.description}` : "",
          `• Branch: \`${branch}\` | Language: ${info.language || "Mixed"}`,
          `• Stars: ⭐ ${(info.stargazers_count || 0).toLocaleString()} | Forks: 🍴 ${(
            info.forks_count || 0
          ).toLocaleString()}`,
          `• Zip Archive: ${zipUrl}`,
        ]
          .filter(Boolean)
          .join("\n"),
        ctaButton: { label: "DOWNLOAD ZIP", url: zipUrl },
      };
    } catch (err) {
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ GitHub clone failed: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "yts") {
    if (!rawArgs.trim()) {
      return {
        category: "Download",
        status: "error",
        reply: `▶️ *YouTube Search*\nUsage: \`${prefix}yts <search query>\`\nExample: \`${prefix}yts Arijit Singh new song\``,
      };
    }
    const items = await searchYoutubeVideosPublic(rawArgs.trim(), 6);
    if (items.length === 0) {
      return {
        category: "Download",
        reply: `▶️ *YouTube Search: ${rawArgs.trim()}*\n• Direct Link: https://www.youtube.com/results?search_query=${encodeURIComponent(
          rawArgs.trim()
        )}`,
      };
    }
    const list = items
      .map(
        (v, i) =>
          `${i + 1}. *${v.title}*\n   📺 ${v.channel} (${v.duration})\n   🔗 ${v.url}`
      )
      .join("\n\n");
    return {
      category: "Download",
      reply: `▶️ *YouTube Search Results (${rawArgs.trim()})*\n\n${list}`,
    };
  }

  if (command === "ytdl") {
    const target = rawArgs.trim();
    if (!target) {
      return {
        category: "Download",
        status: "error",
        reply: `📽️ *YouTube Downloader*\nUsage: \`${prefix}ytdl <YouTube URL or song/video title>\``,
      };
    }
    const urlMatch = target.match(/https?:\/\/\S+/i);
    if (urlMatch && isSafePublicUrl(urlMatch[0])) {
      const media = await resolveUniversalVideo(urlMatch[0]);
      if (media) {
        return {
          category: "Download",
          videoDataUrl: media.videoUrl,
          reply: `📽️ *YouTube Video Ready*\n• Title: *${media.title}*\n• Quality: ${media.quality || "MP4"}\n• Link: ${urlMatch[0]}`,
        };
      }
    }
    // Search YouTube and also look up audio match cleanly
    const found = await searchYoutubeVideosPublic(target, 3);
    const lines = found.map((v, i) => `${i + 1}. *${v.title}* (${v.duration})\n   🔗 ${v.url}`);
    return {
      category: "Download",
      reply: [
        `📽️ *YouTube Lookup: ${target}*`,
        lines.length ? `\n${lines.join("\n\n")}` : "",
        `\n💡 _Use \`${prefix}ytmp3 ${target}\` to download the full playable audio track directly!_`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }

  if (command === "video2") {
    if (!rawArgs.trim()) {
      return {
        category: "Download",
        status: "error",
        reply: `🎬 *Video Pro Search & Download*\nUsage: \`${prefix}video2 <video URL or title>\``,
      };
    }
    const urlMatch = rawArgs.trim().match(/https?:\/\/\S+/i);
    if (urlMatch && isSafePublicUrl(urlMatch[0])) {
      const media = await resolveUniversalVideo(urlMatch[0]);
      if (media) {
        return {
          category: "Download",
          videoDataUrl: media.videoUrl,
          reply: `🎬 *Video2 Ready (${media.platform})*\n• Title: *${media.title}*`,
        };
      }
    }
    const clip = urlMatch ? null : await downloadTopVideo(rawArgs.trim());
    if (clip) {
      return {
        category: "Download",
        videoDataUrl: clip.dataUrl,
        reply: `🎬 *${clip.title}*`,
      };
    }
    const yt = await searchYoutubeVideosPublic(rawArgs.trim(), 4);
    if (yt.length > 0) {
      return {
        category: "Download",
        reply: `🎬 *Video2 Results: ${rawArgs.trim()}*\n\n${yt
          .map((v, i) => `${i + 1}. *${v.title}* (${v.duration})\n   📺 ${v.channel} · ${v.url}`)
          .join("\n\n")}`,
      };
    }
    return {
      category: "Download",
      reply: `🎬 *Video2 Search*\n• Watch on YouTube: https://www.youtube.com/results?search_query=${encodeURIComponent(
        rawArgs.trim()
      )}`,
    };
  }

  if (
    command === "movie2" ||
    command === "cartoon" ||
    command === "cartoon2" ||
    command === "drama" ||
    command === "drama2"
  ) {
    const q = rawArgs.trim();
    if (!q) {
      return {
        category: "Download",
        status: "error",
        reply: `🎬 Usage: \`${prefix}${command} <title>\`\nExample: \`${prefix}${command} ${
          command.startsWith("cartoon")
            ? "Ben 10"
            : command.startsWith("drama")
            ? "Parizaad"
            : "Interstellar"
        }\``,
      };
    }

    try {
      if (command.startsWith("cartoon")) {
        // Jikan anime/cartoon + TVMaze animation search
        const [jikanRes, tvRes] = await Promise.all([
          fetchWithTimeout(
            `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(q)}&limit=3`,
            { timeoutMs: 7500 }
          ).catch(() => null),
          fetchWithTimeout(
            `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`,
            { timeoutMs: 7500 }
          ).catch(() => null),
        ]);
        if (tvRes?.ok) {
          const shows = (await tvRes.json()) as Array<{
            show?: {
              name?: string;
              genres?: string[];
              premiered?: string;
              rating?: { average?: number };
              summary?: string;
              image?: { medium?: string; original?: string };
              url?: string;
            };
          }>;
          const top = shows[0]?.show;
          if (top?.name) {
            const poster = top.image?.original || top.image?.medium;
            const imageDataUrl = poster ? await fetchImageDataUrl(poster) : null;
            const cleanSummary = (top.summary || "").replace(/<[^>]+>/g, "").trim();
            return {
              category: "Download",
              imageDataUrl: imageDataUrl || undefined,
              reply: [
                `📺 *Cartoon / Animated Series: ${top.name}*`,
                `• Premiered: ${top.premiered || "N/A"} | Rating: ⭐ ${
                  top.rating?.average || "N/A"
                }/10`,
                top.genres?.length ? `• Genres: ${top.genres.join(", ")}` : "",
                cleanSummary ? `• Story: ${cleanSummary.slice(0, 380)}` : "",
                top.url ? `• Info Link: ${top.url}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
            };
          }
        }
        if (jikanRes?.ok) {
          const jData = (await jikanRes.json()) as {
            data?: Array<{
              title?: string;
              episodes?: number;
              score?: number;
              synopsis?: string;
              url?: string;
              images?: { jpg?: { image_url?: string } };
            }>;
          };
          const a = jData.data?.[0];
          if (a?.title) {
            const img = a.images?.jpg?.image_url
              ? await fetchImageDataUrl(a.images.jpg.image_url)
              : null;
            return {
              category: "Download",
              imageDataUrl: img || undefined,
              reply: [
                `🎨 *Cartoon / Animation: ${a.title}*`,
                `• Episodes: ${a.episodes || "Ongoing"} | Score: ⭐ ${a.score || "N/A"}/10`,
                a.synopsis ? `• Story: ${a.synopsis.slice(0, 380)}` : "",
                a.url ? `• Link: ${a.url}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
            };
          }
        }
      }

      // Movie2 & Drama / Drama2 via TVMaze + iTunes
      const [tvRes, itunesRes] = await Promise.all([
        fetchWithTimeout(
          `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`,
          { timeoutMs: 7500 }
        ).catch(() => null),
        fetchWithTimeout(
          `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=movie&limit=2`,
          { timeoutMs: 7500 }
        ).catch(() => null),
      ]);

      if (!command.startsWith("drama") && itunesRes?.ok) {
        const itJson = (await itunesRes.json()) as {
          results?: Array<{
            trackName?: string;
            artistName?: string;
            releaseDate?: string;
            primaryGenreName?: string;
            longDescription?: string;
            artworkUrl100?: string;
            trackViewUrl?: string;
          }>;
        };
        const m = itJson.results?.[0];
        if (m?.trackName) {
          const poster = m.artworkUrl100?.replace("100x100bb", "600x600bb");
          const img = poster ? await fetchImageDataUrl(poster) : null;
          return {
            category: "Download",
            imageDataUrl: img || undefined,
            reply: [
              `🎬 *Movie2: ${m.trackName}* (${String(m.releaseDate || "").slice(0, 4)})`,
              `• Director: ${m.artistName || "Unknown"}`,
              `• Genre: ${m.primaryGenreName || "Film"}`,
              m.longDescription ? `• Plot: ${m.longDescription.slice(0, 380)}` : "",
              m.trackViewUrl ? `• Watch / Info: ${m.trackViewUrl}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }
      }

      if (tvRes?.ok) {
        const shows = (await tvRes.json()) as Array<{
          show?: {
            name?: string;
            language?: string;
            genres?: string[];
            premiered?: string;
            rating?: { average?: number };
            summary?: string;
            image?: { original?: string; medium?: string };
            url?: string;
          };
        }>;
        const top = shows[0]?.show;
        if (top?.name) {
          const poster = top.image?.original || top.image?.medium;
          const img = poster ? await fetchImageDataUrl(poster) : null;
          const cleanSummary = (top.summary || "").replace(/<[^>]+>/g, "").trim();
          return {
            category: "Download",
            imageDataUrl: img || undefined,
            reply: [
              `🎭 *${command.startsWith("drama") ? "Drama / Show" : "Movie2"}: ${top.name}*`,
              `• Language: ${top.language || "N/A"} | Premiered: ${top.premiered || "N/A"}`,
              `• Rating: ⭐ ${top.rating?.average || "N/A"}/10`,
              top.genres?.length ? `• Genres: ${top.genres.join(", ")}` : "",
              cleanSummary ? `• Plot: ${cleanSummary.slice(0, 380)}` : "",
              top.url ? `• Official Page: ${top.url}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }
      }

      // YouTube episode/trailer fallback for regional Pakistani/Turkish dramas & cartoons
      const yt = await searchYoutubeVideosPublic(`${q} ${command.replace(/2$/, "")}`, 4);
      if (yt.length > 0) {
        return {
          category: "Download",
          reply: `🎬 *${command.toUpperCase()} Results: ${q}*\n\n${yt
            .map((v, i) => `${i + 1}. *${v.title}* (${v.duration})\n   📺 ${v.channel} · ${v.url}`)
            .join("\n\n")}`,
        };
      }

      return {
        category: "Download",
        reply: `🎬 No match found for "${q}". Try another title or check spelling.`,
      };
    } catch (err) {
      return {
        category: "Download",
        status: "error",
        reply: `⚠️ Media catalog error: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  return null;
}
