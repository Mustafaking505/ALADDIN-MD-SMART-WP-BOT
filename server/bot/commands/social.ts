import { ENV, fetchWithTimeout } from "../../config/env.ts";
import { isSafePublicUrl } from "../../security/auth.ts";
import { downloadVideo } from "../../services/ytdlp.ts";
import type { CommandContext, CommandResult } from "../types.ts";

interface ResolvedVideoMedia {
  videoUrl: string;
  title: string;
  platform: string;
  quality?: string;
  author?: string;
}

function firstStringUrl(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === "string" && /^https?:\/\//i.test(val.trim())) {
    return val.trim();
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      const found = firstStringUrl(item);
      if (found) return found;
    }
  }
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>;
    const priorityKeys = [
      "hdplay",
      "hd",
      "video_hd",
      "download_url",
      "downloadUrl",
      "play",
      "video",
      "video_sd",
      "sd",
      "url",
      "link",
    ];
    for (const key of priorityKeys) {
      if (key in obj) {
        const found = firstStringUrl(obj[key]);
        if (found) return found;
      }
    }
  }
  return null;
}

export async function resolveUniversalVideo(rawUrl: string): Promise<ResolvedVideoMedia | null> {
  const url = rawUrl.trim();
  if (!isSafePublicUrl(url)) return null;

  const lower = url.toLowerCase();

  // 1. Direct video file / CDN video stream check
  if (/\.(mp4|mov|webm|m4v)(\?|$)/i.test(lower)) {
    return { videoUrl: url, title: "Direct Video Stream", platform: "Direct Video" };
  }

  // yt-dlp first; the web APIs below are only a fallback
  const local = await downloadVideo(url);
  if (local) {
    return { videoUrl: local.dataUrl, title: local.title, platform: new URL(url).hostname.replace(/^www\./, "") };
  }

  // 2. TikTok
  if (/tiktok\.com/i.test(lower)) {
    try {
      const res = await fetchWithTimeout("https://www.tikwm.com/api/", {
        method: "POST",
        timeoutMs: 10000,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `url=${encodeURIComponent(url)}&hd=1`,
      });
      if (res.ok) {
        const json = (await res.json()) as {
          code?: number;
          data?: {
            play?: string;
            hdplay?: string;
            wmplay?: string;
            title?: string;
            author?: { nickname?: string; unique_id?: string };
          };
        };
        const d = json.data;
        const vid = d?.hdplay || d?.play || d?.wmplay;
        if (vid && isSafePublicUrl(vid)) {
          return {
            videoUrl: vid,
            title: d?.title || "TikTok Video",
            platform: "TikTok",
            quality: d?.hdplay ? "HD No-Watermark" : "No-Watermark",
            author: d?.author?.nickname || d?.author?.unique_id,
          };
        }
      }
    } catch {
      // Try secondary TikTok resolver
    }
    try {
      const res = await fetchWithTimeout(
        `https://apis.davidcyriltech.my.id/download/tiktok?url=${encodeURIComponent(url)}`,
        { timeoutMs: 10000 }
      );
      if (res.ok) {
        const json = (await res.json()) as { result?: Record<string, unknown> };
        const vid = firstStringUrl(json.result?.video || json.result);
        if (vid && isSafePublicUrl(vid)) {
          return {
            videoUrl: vid,
            title: String(json.result?.title || "TikTok Video"),
            platform: "TikTok",
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // 3. YouTube / Shorts
  if (/youtube\.com|youtu\.be/i.test(lower)) {
    try {
      const res = await fetchWithTimeout(
        `https://apis.davidcyriltech.my.id/download/ytmp4?url=${encodeURIComponent(url)}`,
        { timeoutMs: 14000 }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          success?: boolean;
          result?: {
            download_url?: string;
            title?: string;
            quality?: string;
          };
        };
        const vid = json.result?.download_url;
        if (json.success && vid && isSafePublicUrl(vid)) {
          return {
            videoUrl: vid,
            title: json.result?.title || "YouTube Video",
            platform: "YouTube",
            quality: json.result?.quality || "MP4",
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // 4. Instagram Reels / Video Posts
  if (/instagram\.com|instagr\.am/i.test(lower)) {
    try {
      const res = await fetchWithTimeout(
        `https://apis.davidcyriltech.my.id/instagram?url=${encodeURIComponent(url)}`,
        { timeoutMs: 12000 }
      );
      if (res.ok) {
        const json = (await res.json()) as { success?: boolean; result?: unknown; data?: unknown };
        const vid = firstStringUrl(json.result || json.data);
        if (vid && isSafePublicUrl(vid)) {
          return {
            videoUrl: vid,
            title: "Instagram Reel / Video",
            platform: "Instagram",
          };
        }
      }
    } catch {
      // Try OG scrape fallback
    }
  }

  // 5. Facebook Videos / Reels / Watch
  if (/facebook\.com|fb\.watch|fb\.com/i.test(lower)) {
    try {
      const res = await fetchWithTimeout(
        `https://apis.davidcyriltech.my.id/facebook?url=${encodeURIComponent(url)}`,
        { timeoutMs: 12000 }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          success?: boolean;
          result?: { title?: string; downloads?: { hd?: { url?: string }; sd?: { url?: string } } };
        };
        const vid = firstStringUrl(json.result?.downloads || json.result);
        if (vid && isSafePublicUrl(vid)) {
          return {
            videoUrl: vid,
            title: (json.result?.title || "Facebook Video").replace(/\s+/g, " ").trim(),
            platform: "Facebook",
            quality: json.result?.downloads?.hd?.url ? "HD" : "SD",
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // 6. Twitter / X Videos
  if (/twitter\.com|x\.com/i.test(lower)) {
    try {
      const res = await fetchWithTimeout(
        `https://apis.davidcyriltech.my.id/twitter?url=${encodeURIComponent(url)}`,
        { timeoutMs: 12000 }
      );
      if (res.ok) {
        const json = (await res.json()) as { success?: boolean; result?: unknown };
        const vid = firstStringUrl(json.result);
        if (vid && isSafePublicUrl(vid)) {
          return {
            videoUrl: vid,
            title: "X / Twitter Video",
            platform: "Twitter / X",
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  // 7. Generic URL check: direct video content-type or HTML og:video / <video> extraction
  try {
    const res = await fetchWithTimeout(url, {
      timeoutMs: 9000,
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
        Accept: "text/html,video/*,*/*;q=0.8",
      },
    });
    if (res.ok) {
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct.startsWith("video/")) {
        return {
          videoUrl: res.url || url,
          title: "Video File",
          platform: "Direct Stream",
        };
      }
      if (ct.includes("text/html")) {
        const html = (await res.text()).slice(0, 350_000);
        const patterns = [
          /<meta[^>]+property=["']og:video:secure_url["'][^>]+content=["']([^"']+)["']/i,
          /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video:secure_url["']/i,
          /<meta[^>]+property=["']og:video["'][^>]+content=["']([^"']+)["']/i,
          /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:video["']/i,
          /<meta[^>]+name=["']twitter:player:stream["'][^>]+content=["']([^"']+)["']/i,
          /<(?:video|source)[^>]+src=["']([^"']+\.mp4[^"']*)["']/i,
        ];
        for (const re of patterns) {
          const m = html.match(re);
          const candidate = m?.[1]?.replace(/&amp;/g, "&").trim();
          if (candidate && isSafePublicUrl(candidate)) {
            const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
            return {
              videoUrl: candidate,
              title: titleMatch?.[1]?.trim().slice(0, 90) || "Web Video",
              platform: new URL(url).hostname.replace(/^www\./, ""),
            };
          }
        }
      }
    }
  } catch {
    // Ignore HTML scrape failures
  }

  return null;
}

export async function handleSocialCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings } = ctx;
  const prefix = settings.prefix || ".";

  if (command === "down" || command === "dl" || command === "download") {
    const urlMatch = rawArgs.trim().match(/https?:\/\/\S+/i);
    const targetUrl = urlMatch ? urlMatch[0] : "";
    if (!targetUrl || !isSafePublicUrl(targetUrl)) {
      return {
        category: "Social",
        status: "error",
        reply: [
          `📥 *Universal Video Downloader*`,
          `Usage: \`${prefix}down <video link>\``,
          `Supports: TikTok, YouTube, Instagram Reels, Facebook, X/Twitter, Pinterest, and direct MP4 links.`,
          `Example: \`${prefix}down https://www.tiktok.com/@scout2015/video/6718335390845095173\``,
        ].join("\n"),
      };
    }

    const media = await resolveUniversalVideo(targetUrl);
    if (!media) {
      return {
        category: "Social",
        status: "error",
        reply: `⚠️ Could not extract a downloadable video from that link. Make sure the post/reel/video is *public* and not private or age-restricted.\n• Link: ${targetUrl}`,
      };
    }

    return {
      category: "Social",
      videoDataUrl: media.videoUrl,
      reply: [
        `📥 *Video Downloaded (${media.platform})*`,
        `• Title: *${media.title}*`,
        media.author ? `• Creator: ${media.author}` : "",
        media.quality ? `• Quality: *${media.quality}*` : "",
        `• Source: ${targetUrl}`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }

  if (command === "yt" || command === "youtube" || command === "ytsearch") {
    if (!rawArgs) {
      return {
        category: "Social",
        reply: `Usage: ${prefix}yt <YouTube URL or search query>`,
      };
    }
    const input = rawArgs.trim();
    // If direct YouTube URL -> official oEmbed
    if (isSafePublicUrl(input, ["youtube.com", "youtu.be"])) {
      try {
        const res = await fetchWithTimeout(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(input)}&format=json`,
          { timeoutMs: 8000 }
        );
        if (!res.ok) throw new Error("Video unavailable or private");
        const data = (await res.json()) as {
          title?: string;
          author_name?: string;
          author_url?: string;
          thumbnail_url?: string;
        };
        return {
          category: "Social",
          reply: [
            `▶️ *YouTube Public Info*`,
            `• Title: *${data.title || "Unknown"}*`,
            `• Channel: ${data.author_name || "Unknown"} (${data.author_url || ""})`,
            `• URL: ${input}`,
          ].join("\n"),
        };
      } catch (err) {
        return {
          category: "Social",
          reply: `⚠️ Could not retrieve public YouTube info: ${
            err instanceof Error ? err.message : "Error"
          }`,
        };
      }
    }

    // Search via YouTube Data API v3 if key is configured
    const ytKey = (settings.youtube_api_key || ENV.YOUTUBE_API_KEY || "").trim();
    if (ytKey) {
      try {
        const res = await fetchWithTimeout(
          `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=5&q=${encodeURIComponent(
            input
          )}&key=${encodeURIComponent(ytKey)}`,
          { timeoutMs: 4500 }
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
            const list = items
              .map(
                (v, i) =>
                  `${i + 1}. *${v.snippet.title}* — ${v.snippet.channelTitle}\n   https://youtu.be/${v.id.videoId}`
              )
              .join("\n\n");
            return {
              category: "Social",
              reply: `▶️ *YouTube Search: ${input}*\n\n${list}`,
            };
          }
        }
      } catch {
        // Fall through to public YouTube search
      }
    }

    // Real YouTube Public Search JSON (ytInitialData)
    try {
      const res = await fetchWithTimeout(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(input)}`,
        {
          timeoutMs: 4500,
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
            const results: Array<{ id: string; title: string; channel: string; duration: string }> = [];
            const seen = new Set<string>();
            const walk = (node: unknown) => {
              if (results.length >= 5 || !node || typeof node !== "object") return;
              const obj = node as Record<string, unknown>;
              if (obj.videoRenderer && typeof obj.videoRenderer === "object") {
                const vr = obj.videoRenderer as {
                  videoId?: string;
                  title?: { runs?: Array<{ text?: string }> };
                  ownerText?: { runs?: Array<{ text?: string }> };
                  lengthText?: { simpleText?: string };
                };
                const id = vr.videoId;
                const title = vr.title?.runs?.map((r) => r.text || "").join("").trim() || "";
                if (id && title && !seen.has(id)) {
                  seen.add(id);
                  results.push({
                    id,
                    title,
                    channel: vr.ownerText?.runs?.[0]?.text || "YouTube",
                    duration: vr.lengthText?.simpleText || "",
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
            if (results.length > 0) {
              const list = results
                .map(
                  (v, i) =>
                    `${i + 1}. *${v.title}* — ${v.channel}${v.duration ? ` (${v.duration})` : ""}\n   https://youtu.be/${v.id}`
                )
                .join("\n\n");
              return {
                category: "Social",
                imageDataUrl: `https://i.ytimg.com/vi/${results[0].id}/hqdefault.jpg`,
                reply: `▶️ *YouTube Search: ${input}*\n\n${list}`,
              };
            }
          }
        }
      }
    } catch {
      // Fall through to link
    }

    return {
      category: "Social",
      reply: [
        `▶️ *YouTube Search: ${input}*`,
        `• Direct results page: https://www.youtube.com/results?search_query=${encodeURIComponent(input)}`,
      ].join("\n"),
    };
  }

  if (command === "tiktok") {
    if (!rawArgs || !isSafePublicUrl(rawArgs.trim(), ["tiktok.com"])) {
      return {
        category: "Social",
        reply: `Usage: ${prefix}tiktok <public TikTok video URL>`,
      };
    }
    try {
      const res = await fetchWithTimeout(
        `https://www.tiktok.com/oembed?url=${encodeURIComponent(rawArgs.trim())}`,
        { timeoutMs: 8000 }
      );
      if (!res.ok) {
        return {
          category: "Social",
          reply: `🎵 TikTok public oEmbed returned HTTP ${res.status}. Ensure the video is public and URL is valid.`,
        };
      }
      const data = (await res.json()) as {
        title?: string;
        author_name?: string;
        author_url?: string;
        thumbnail_url?: string;
      };
      return {
        category: "Social",
        reply: [
          `🎵 *TikTok Public Video Info*`,
          `• Creator: *${data.author_name || "Unknown"}* (${data.author_url || ""})`,
          `• Caption: ${data.title || "No caption"}`,
          `• Source: Official TikTok Public oEmbed`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Social",
        reply: `⚠️ TikTok info unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "ig" || command === "instagram") {
    if (!rawArgs) {
      return {
        category: "Social",
        reply: `Usage: ${prefix}ig <public Instagram post/profile URL or @username>`,
      };
    }
    const target = rawArgs.trim();
    if (isSafePublicUrl(target, ["instagram.com"])) {
      return {
        category: "Social",
        reply: [
          `📸 *Instagram Public Content Info*`,
          `• URL: ${target}`,
          `• Status: Instagram blocks unauthenticated scraping and requires a Meta Graph API token (\`instagram_oembed\` / Business Discovery) for post metadata.`,
          `• Tip: Configure a Meta App Access Token in API Settings to enable automated Instagram Graph lookups while respecting Meta platform rules.`,
        ].join("\n"),
      };
    }
    const handle = target.replace(/^@/, "");
    return {
      category: "Social",
      reply: `📸 *Instagram Public Profile*\n• Handle: @${handle}\n• Official Profile: https://www.instagram.com/${encodeURIComponent(handle)}/\n• Note: Full analytics require Meta Business Discovery OAuth.`,
    };
  }

  if (command === "fb" || command === "facebook") {
    if (!rawArgs) {
      return {
        category: "Social",
        reply: `Usage: ${prefix}fb <public Facebook page URL or page slug>`,
      };
    }
    const target = rawArgs.trim();
    const pageUrl = isSafePublicUrl(target, ["facebook.com", "fb.com"])
      ? target
      : `https://www.facebook.com/${encodeURIComponent(target.replace(/^@/, ""))}`;

    return {
      category: "Social",
      reply: [
        `📘 *Facebook Public Page Info*`,
        `• Page URL: ${pageUrl}`,
        `• Policy Notice: Meta restricts automated scraping of Facebook Pages. Official Page Insights and public post reads require a Meta Graph API Page/App token with \`pages_read_engagement\`.`,
      ].join("\n"),
    };
  }

  if (command === "pinterest" || command === "pin") {
    if (!rawArgs) {
      return {
        category: "Social",
        status: "error",
        reply: `Usage: ${prefix}pinterest <public pin URL or search query>\nExample: ${prefix}pinterest black gold minimal wallpaper`,
      };
    }
    const target = rawArgs.trim();
    if (isSafePublicUrl(target, ["pinterest.com", "pin.it"])) {
      try {
        const res = await fetchWithTimeout(
          `https://www.pinterest.com/oembed.json?url=${encodeURIComponent(target)}`,
          { timeoutMs: 8000 }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            title?: string;
            author_name?: string;
            author_url?: string;
            thumbnail_url?: string;
          };
          return {
            category: "Social",
            reply: [
              `📌 *Pinterest Public Pin Info*`,
              `• Title: *${data.title || "Pinterest Pin"}*`,
              data.author_name ? `• Creator: ${data.author_name}` : "",
              data.author_url ? `• Creator URL: ${data.author_url}` : "",
              `• Pin URL: ${target}`,
              data.thumbnail_url ? `• Preview Thumbnail: ${data.thumbnail_url}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }
      } catch {
        // Fallback below
      }
      return {
        category: "Social",
        reply: `📌 *Pinterest Pin Reference*\n• URL: ${target}\n• Note: Full media downloads require Pinterest API credentials or opening the public pin directly.`,
      };
    }

    return {
      category: "Social",
      reply: [
        `📌 *Pinterest Public Search*`,
        `• Query: *${target}*`,
        `• Browse Public Pins: https://www.pinterest.com/search/pins/?q=${encodeURIComponent(target)}`,
        `• Tip: Paste a public Pinterest Pin URL to fetch official oEmbed creator & title info.`,
      ].join("\n"),
    };
  }

  return null;
}
