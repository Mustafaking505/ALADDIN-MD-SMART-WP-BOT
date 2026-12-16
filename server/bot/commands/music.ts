import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fetchWithTimeout } from "../../config/env.ts";
import { getActiveServerProfile } from "../../config/serverProfiles.ts";
import type { CommandContext, CommandResult } from "../types.ts";

const execFileAsync = promisify(execFile);

interface AudiusTrack {
  id: string;
  title?: string;
  duration?: number;
  genre?: string;
  permalink?: string;
  artwork?: { "150x150"?: string; "480x480"?: string; "1000x1000"?: string } | null;
  user?: { name?: string; handle?: string };
}

interface ItunesTrack {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  previewUrl?: string;
  trackViewUrl?: string;
  artworkUrl100?: string;
  trackTimeMillis?: number;
  primaryGenreName?: string;
}

interface DeezerTrack {
  id: number;
  title?: string;
  duration?: number;
  link?: string;
  preview?: string;
  artist?: { name?: string };
  album?: { title?: string; cover_xl?: string; cover_big?: string; cover_medium?: string };
}

interface RadioStation {
  name: string;
  country: string;
  url_resolved: string;
  bitrate: number;
  tags: string;
}

interface JioSaavnSong {
  id: string;
  name?: string;
  duration?: string | number;
  language?: string;
  primaryArtists?: string;
  url?: string;
  album?: { name?: string };
  image?: Array<{ quality?: string; link?: string; url?: string }>;
  downloadUrl?: Array<{ quality?: string; link?: string; url?: string }>;
}

interface SoundCloudTrackResult {
  title: string;
  artist: string;
  durationSec: number;
  artworkUrl?: string;
  permalinkUrl: string;
  audioDataUrl: string;
  sourceLabel: string;
}

let cachedScClientId = "AIHZZjzO6rIdedSyW65nc3VZfwnq6n8n";
let cachedScClientAt = 0;

async function getSoundCloudClientId(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedScClientId && Date.now() - cachedScClientAt < 6 * 3600 * 1000) {
    return cachedScClientId;
  }
  try {
    const pageRes = await fetchWithTimeout("https://soundcloud.com", {
      timeoutMs: 6500,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
      },
    });
    if (pageRes.ok) {
      const html = await pageRes.text();
      const scripts = html.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js/g) || [];
      for (const jsUrl of scripts.slice(-5).reverse()) {
        const jsRes = await fetchWithTimeout(jsUrl, { timeoutMs: 6500 });
        if (!jsRes.ok) continue;
        const js = await jsRes.text();
        const m = js.match(/client_id[:=]"([a-zA-Z0-9]{20,40})"/);
        if (m?.[1]) {
          cachedScClientId = m[1];
          cachedScClientAt = Date.now();
          return cachedScClientId;
        }
      }
    }
  } catch {
    // Keep existing cachedScClientId
  }
  cachedScClientAt = Date.now();
  return cachedScClientId;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = String(Math.floor(sec % 60)).padStart(2, "0");
  return `${m}:${s}`;
}

function makeSafeAudioFileName(title: string, ext = "mp3"): string {
  const cleaned = title
    .replace(/[^\w\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48)
    .replace(/\s+/g, "_");
  return `${cleaned || "ALADDIN-SONG"}.${ext}`;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function scoreSongMatch(query: string, title: string, artist: string): number {
  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (tokens.length === 0) return 0;
  const hay = `${title} ${artist}`.toLowerCase();
  const titleLow = title.toLowerCase();
  let score = 0;
  for (const tok of tokens) {
    if (titleLow.includes(tok)) score += 3;
    else if (hay.includes(tok)) score += 1.5;
  }
  if (titleLow.includes(query.toLowerCase().trim())) score += 5;
  return score;
}

function pickJioSaavnStreamUrl(song: JioSaavnSong): string | null {
  const list = song.downloadUrl || [];
  const preferredOrder = ["160kbps", "96kbps", "320kbps", "48kbps", "12kbps"];
  for (const q of preferredOrder) {
    const found = list.find((d) => (d.quality || "").toLowerCase() === q && (d.link || d.url));
    if (found) return found.link || found.url || null;
  }
  const last = [...list].reverse().find((d) => d.link || d.url);
  return last ? last.link || last.url || null : null;
}

function pickJioSaavnCoverUrl(song: JioSaavnSong): string | undefined {
  const imgs = song.image || [];
  const hiRes =
    imgs.find((i) => (i.quality || "").includes("500")) ||
    imgs[imgs.length - 1] ||
    imgs[0];
  return hiRes?.link || hiRes?.url || undefined;
}

function pickAudiusCoverUrl(track: AudiusTrack): string | undefined {
  return (
    track.artwork?.["480x480"] ||
    track.artwork?.["1000x1000"] ||
    track.artwork?.["150x150"] ||
    undefined
  );
}

function pickItunesCoverUrl(track: ItunesTrack): string | undefined {
  if (!track.artworkUrl100) return undefined;
  return track.artworkUrl100.replace(/100x100bb/i, "600x600bb");
}

async function searchJioSaavnSongs(query: string, limit = 6): Promise<JioSaavnSong[]> {
  const endpoints = [
    `https://jiosaavn-api-privatecvc2.vercel.app/search/songs?query=${encodeURIComponent(query)}&limit=${limit}`,
  ];
  for (const endpoint of endpoints) {
    try {
      const res = await fetchWithTimeout(endpoint, { timeoutMs: 5000 });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        data?: { results?: JioSaavnSong[] };
        results?: JioSaavnSong[];
      };
      const items = json.data?.results || json.results || [];
      const playable = items.filter((s) => Boolean(pickJioSaavnStreamUrl(s)));
      if (playable.length > 0) return playable;
    } catch {
      // Try next mirror
    }
  }
  return [];
}

interface ScRawTrack {
  title?: string;
  duration?: number;
  artwork_url?: string | null;
  permalink_url?: string;
  policy?: string;
  user?: { username?: string; avatar_url?: string };
  media?: {
    transcodings?: Array<{
      url?: string;
      snipped?: boolean;
      format?: { protocol?: string; mime_type?: string };
    }>;
  };
}

async function searchSoundCloudFullTrack(query: string): Promise<SoundCloudTrackResult | null> {
  let clientId = await getSoundCloudClientId(false);
  let res = await fetchWithTimeout(
    `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(
      query
    )}&client_id=${encodeURIComponent(clientId)}&limit=8`,
    { timeoutMs: 8500 }
  ).catch(() => null);

  if (res && (res.status === 401 || res.status === 403)) {
    clientId = await getSoundCloudClientId(true);
    res = await fetchWithTimeout(
      `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(
        query
      )}&client_id=${encodeURIComponent(clientId)}&limit=8`,
      { timeoutMs: 8500 }
    ).catch(() => null);
  }
  if (!res || !res.ok) return null;

  let json: { collection?: ScRawTrack[] } = {};
  try {
    json = (await res.json()) as { collection?: ScRawTrack[] };
  } catch {
    return null;
  }
  const candidates = (json.collection || []).filter(
    (t) =>
      t.title &&
      (t.duration || 0) >= 35_000 &&
      (t.media?.transcodings || []).length > 0 &&
      !String(t.policy || "").includes("SNIP")
  );
  if (candidates.length === 0) return null;

  candidates.sort(
    (a, b) =>
      scoreSongMatch(query, b.title || "", b.user?.username || "") -
      scoreSongMatch(query, a.title || "", a.user?.username || "")
  );

  const chosen = candidates[0];
  const transcodings = (chosen.media?.transcodings || []).filter((t) => t.url && !t.snipped);
  // Prefer direct progressive MP3 first, then HLS AAC/MP4, then any valid HLS stream
  const orderedTcs = [
    ...transcodings.filter((t) => t.format?.protocol === "progressive"),
    ...transcodings.filter(
      (t) => t.format?.protocol === "hls" && String(t.format?.mime_type || "").includes("mp4")
    ),
    ...transcodings,
  ];

  let resolvedUrl = "";
  let isProgressive = false;
  for (const tc of orderedTcs) {
    try {
      const r = await fetchWithTimeout(
        `${tc.url}${tc.url!.includes("?") ? "&" : "?"}client_id=${encodeURIComponent(clientId)}`,
        { timeoutMs: 5000 }
      );
      if (!r.ok) continue;
      const d = (await r.json()) as { url?: string };
      if (d?.url) {
        resolvedUrl = d.url;
        isProgressive = tc.format?.protocol === "progressive";
        break;
      }
    } catch {
      // Try next transcoding
    }
  }
  if (!resolvedUrl) return null;

  const rawArt = chosen.artwork_url || chosen.user?.avatar_url || "";
  const artworkUrl = rawArt ? rawArt.replace(/-large\./i, "-t500x500.") : undefined;
  const durSec = Math.round((chosen.duration || 0) / 1000);

  if (isProgressive) {
    return {
      title: chosen.title || query,
      artist: chosen.user?.username || "Artist",
      durationSec: durSec,
      artworkUrl,
      permalinkUrl: chosen.permalink_url || "https://soundcloud.com",
      audioDataUrl: resolvedUrl,
      sourceLabel: "SoundCloud Full MP3",
    };
  }

  // Transcode HLS m3u8 audio cleanly into an MP3 Buffer for guaranteed WhatsApp playback
  try {
    const { stdout } = await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-i",
        resolvedUrl,
        "-t",
        "480",
        "-vn",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        "-f",
        "mp3",
        "pipe:1",
      ],
      { maxBuffer: 20 * 1024 * 1024, encoding: "buffer" as unknown as BufferEncoding, timeout: 28_000 }
    );
    const mp3Buf = stdout as unknown as Buffer;
    if (mp3Buf.byteLength > 8192 && mp3Buf.byteLength <= 18 * 1024 * 1024) {
      return {
        title: chosen.title || query,
        artist: chosen.user?.username || "Artist",
        durationSec: durSec,
        artworkUrl,
        permalinkUrl: chosen.permalink_url || "https://soundcloud.com",
        audioDataUrl: `data:audio/mpeg;base64,${mp3Buf.toString("base64")}`,
        sourceLabel: "SoundCloud Full Track Audio",
      };
    }
  } catch {
    // Skip failed HLS conversion
  }

  return null;
}

async function searchDeezerTracks(query: string): Promise<DeezerTrack[]> {
  try {
    const res = await fetchWithTimeout(
      `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=5`,
      { timeoutMs: 5500 }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: DeezerTrack[] };
    return (json.data || []).filter((t) => Boolean(t.preview));
  } catch {
    return [];
  }
}

export async function handleMusicCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings } = ctx;
  const prefix = settings.prefix || ".";
  const serverProfile = getActiveServerProfile(settings);
  const tMult = serverProfile.timeoutMultiplier;

  // =========================================================================
  // .song3 — All English Songs Finder (Famous Hits + Indie/Underground/Remixes)
  // Sends Cover Art Image + Details + Playable Full Audio directly on WhatsApp
  // =========================================================================
  if (command === "song3" || command === "engsong" || command === "englishsong") {
    if (!rawArgs.trim()) {
      return {
        category: "Music",
        reply: [
          `🎧 *English All-Songs Engine (${prefix}song3)*`,
          `Usage: \`${prefix}song3 <English song name, artist, or remix>\``,
          `Supports BOTH billboard hits & underground/indie/nightcore/phonk tracks with Cover Art + Audio!`,
          `Example: \`${prefix}song3 Linkin Park In The End\``,
        ].join("\n"),
      };
    }

    const query = rawArgs.trim();
    try {
      const qEnc = encodeURIComponent(query);
      const fetchJsonSafe = async <T,>(url: string, timeoutMs: number): Promise<T | null> => {
        try {
          const r = await fetchWithTimeout(url, { timeoutMs });
          if (!r.ok) return null;
          return (await r.json()) as T;
        } catch {
          return null;
        }
      };

      const [saavnTracks, scTrack, audiusJson, deezerTracks, itunesUsJson, itunesGbJson] =
        await Promise.all([
          searchJioSaavnSongs(query, 8).catch(() => [] as JioSaavnSong[]),
          searchSoundCloudFullTrack(query).catch(() => null),
          fetchJsonSafe<{ data?: AudiusTrack[] }>(
            `https://discoveryprovider.audius.co/v1/tracks/search?query=${qEnc}&limit=5`,
            Math.round(6500 * tMult)
          ),
          searchDeezerTracks(query).catch(() => [] as DeezerTrack[]),
          fetchJsonSafe<{ results?: ItunesTrack[] }>(
            `https://itunes.apple.com/search?term=${qEnc}&media=music&country=US&limit=4`,
            Math.round(6500 * tMult)
          ),
          fetchJsonSafe<{ results?: ItunesTrack[] }>(
            `https://itunes.apple.com/search?term=${qEnc}&media=music&country=GB&limit=3`,
            Math.round(6500 * tMult)
          ),
        ]);

      const audiusTracks = (audiusJson?.data || []).filter((t) => t.id && (t.duration || 0) >= 35);
      const usTracks = (itunesUsJson?.results || []).filter((t) => Boolean(t.previewUrl));
      const gbTracks = (itunesGbJson?.results || []).filter((t) => Boolean(t.previewUrl));

      // Score JioSaavn English matches vs SoundCloud full tracks vs Audius full tracks
      const saavnEnglishFirst = [...saavnTracks].sort((a, b) => {
        const aEn = (a.language || "").toLowerCase() === "english" ? 3 : 0;
        const bEn = (b.language || "").toLowerCase() === "english" ? 3 : 0;
        return (
          bEn +
          scoreSongMatch(query, decodeHtmlEntities(b.name || ""), decodeHtmlEntities(b.primaryArtists || "")) -
          (aEn +
            scoreSongMatch(query, decodeHtmlEntities(a.name || ""), decodeHtmlEntities(a.primaryArtists || "")))
        );
      });

      const bestSaavn = saavnEnglishFirst[0];
      const bestAudius = [...audiusTracks].sort(
        (a, b) =>
          scoreSongMatch(query, b.title || "", b.user?.name || "") -
          scoreSongMatch(query, a.title || "", a.user?.name || "")
      )[0];

      const saavnScore = bestSaavn
        ? scoreSongMatch(query, decodeHtmlEntities(bestSaavn.name || ""), decodeHtmlEntities(bestSaavn.primaryArtists || "")) +
          ((bestSaavn.language || "").toLowerCase() === "english" ? 2 : 0)
        : -1;
      const scScore = scTrack ? scoreSongMatch(query, scTrack.title, scTrack.artist) : -1;
      const audiusScore = bestAudius
        ? scoreSongMatch(query, bestAudius.title || "", bestAudius.user?.name || "")
        : -1;

      const isUndergroundHint = /\b(remix|nightcore|sped up|slowed|reverb|phonk|mashup|edit|lofi|lo-fi|cover|instrumental|unreleased|type beat)\b/i.test(
        query
      );

      // Pick best full-length English track across JioSaavn, SoundCloud & Audius
      if (
        bestSaavn &&
        !isUndergroundHint &&
        saavnScore >= scScore &&
        saavnScore >= audiusScore
      ) {
        const streamUrl = pickJioSaavnStreamUrl(bestSaavn);
        if (streamUrl) {
          const title = decodeHtmlEntities(bestSaavn.name || query);
          const artist = decodeHtmlEntities(bestSaavn.primaryArtists || "Artist");
          const album = decodeHtmlEntities(bestSaavn.album?.name || "Single");
          const durSec = Number(bestSaavn.duration || 0);
          const coverUrl = pickJioSaavnCoverUrl(bestSaavn);
          return {
            category: "Music",
            imageDataUrl: coverUrl,
            audioDataUrl: streamUrl,
            fileName: makeSafeAudioFileName(`${title} - ${artist}`, "m4a"),
            reply: [
              `🎵 *${title}*`,
              `• Artist: *${artist}*`,
              `• Album: ${album}`,
              `• Duration: *${durSec > 0 ? formatDuration(durSec) : "Full Track"}*`,
              `• Source: English Global Full-Track Audio`,
              bestSaavn.url ? `• Link: ${bestSaavn.url}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }
      }

      if (scTrack && (scScore >= audiusScore || !bestAudius)) {
        return {
          category: "Music",
          imageDataUrl: scTrack.artworkUrl,
          audioDataUrl: scTrack.audioDataUrl,
          fileName: makeSafeAudioFileName(`${scTrack.title} - ${scTrack.artist}`, "mp3"),
          reply: [
            `🎵 *${scTrack.title}*`,
            `• Artist: *${scTrack.artist}*`,
            `• Duration: *${scTrack.durationSec > 0 ? formatDuration(scTrack.durationSec) : "Full Track"}*`,
            `• Engine: ${scTrack.sourceLabel}`,
            `• Link: ${scTrack.permalinkUrl}`,
          ].join("\n"),
        };
      }

      if (bestAudius) {
        const streamUrl = `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(
          bestAudius.id
        )}/stream`;
        return {
          category: "Music",
          imageDataUrl: pickAudiusCoverUrl(bestAudius),
          audioDataUrl: streamUrl,
          fileName: makeSafeAudioFileName(
            `${bestAudius.title || query} - ${bestAudius.user?.name || "Artist"}`,
            "mp3"
          ),
          reply: [
            `🎵 *${bestAudius.title || query}*`,
            `• Artist: *${bestAudius.user?.name || "Creator"}*`,
            `• Genre: ${bestAudius.genre || "English"} | Duration: *${formatDuration(
              bestAudius.duration || 0
            )}*`,
            `• Source: Audius Open Full-Track Stream`,
            `• Link: ${
              bestAudius.permalink ? `https://audius.co${bestAudius.permalink}` : "https://audius.co"
            }`,
          ].join("\n"),
        };
      }

      if (bestSaavn) {
        const streamUrl = pickJioSaavnStreamUrl(bestSaavn);
        if (streamUrl) {
          const title = decodeHtmlEntities(bestSaavn.name || query);
          const artist = decodeHtmlEntities(bestSaavn.primaryArtists || "Artist");
          return {
            category: "Music",
            imageDataUrl: pickJioSaavnCoverUrl(bestSaavn),
            audioDataUrl: streamUrl,
            fileName: makeSafeAudioFileName(`${title} - ${artist}`, "m4a"),
            reply: `🎵 *${title}*\n• Artist: *${artist}*\n• Duration: *${formatDuration(
              Number(bestSaavn.duration || 0)
            )}*`,
          };
        }
      }

      if (deezerTracks.length > 0) {
        const dz = [...deezerTracks].sort(
          (a, b) =>
            scoreSongMatch(query, b.title || "", b.artist?.name || "") -
            scoreSongMatch(query, a.title || "", a.artist?.name || "")
        )[0];
        return {
          category: "Music",
          imageDataUrl: dz.album?.cover_big || dz.album?.cover_xl || dz.album?.cover_medium,
          audioDataUrl: dz.preview,
          fileName: makeSafeAudioFileName(`${dz.title || query} - ${dz.artist?.name || "Artist"}`, "mp3"),
          reply: [
            `🎵 *${dz.title || query}*`,
            `• Artist: *${dz.artist?.name || "Artist"}*`,
            `• Album: ${dz.album?.title || "Single"}`,
            `• Duration: ${dz.duration ? formatDuration(dz.duration) : "Track Preview"}`,
            dz.link ? `• Link: ${dz.link}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }

      const itTrack = [...usTracks, ...gbTracks][0];
      if (itTrack) {
        return {
          category: "Music",
          imageDataUrl: pickItunesCoverUrl(itTrack),
          audioDataUrl: itTrack.previewUrl,
          fileName: makeSafeAudioFileName(
            `${itTrack.trackName || query} - ${itTrack.artistName || "Artist"}`,
            "m4a"
          ),
          reply: [
            `🎵 *${itTrack.trackName || query}*`,
            `• Artist: *${itTrack.artistName || "Artist"}*`,
            `• Album: ${itTrack.collectionName || "Single"}`,
            `• Genre: ${itTrack.primaryGenreName || "English"}`,
            itTrack.trackViewUrl ? `• Official Link: ${itTrack.trackViewUrl}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }

      return {
        category: "Music",
        status: "error",
        reply: `🎵 Could not find any English song matching "${query}". Try adding the artist name!`,
      };
    } catch (err) {
      return {
        category: "Music",
        status: "error",
        reply: `⚠️ English song lookup error: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (
    command === "song" ||
    command === "play" ||
    command === "play2" ||
    command === "music" ||
    command === "audio"
  ) {
    if (!rawArgs) {
      return {
        category: "Music",
        reply: `Usage: ${prefix}${command} <song name or artist>`,
      };
    }
    try {
      const q = encodeURIComponent(rawArgs);
      // Query JioSaavn (full Bollywood/Pakistani/Hindi/Punjabi/Urdu/Global AAC), Audius, & iTunes PK/IN/US in parallel
      const [saavnTracks, audiusRes, itunesPkRes, itunesInRes, itunesUsRes] = await Promise.all([
        searchJioSaavnSongs(rawArgs, 6),
        fetchWithTimeout(`https://discoveryprovider.audius.co/v1/tracks/search?query=${q}&limit=4`, {
          timeoutMs: Math.round(4200 * tMult),
        }).catch(() => null),
        fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&media=music&country=PK&limit=3`, {
          timeoutMs: Math.round(3800 * tMult),
        }).catch(() => null),
        fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&media=music&country=IN&limit=3`, {
          timeoutMs: Math.round(3800 * tMult),
        }).catch(() => null),
        fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&media=music&limit=3`, {
          timeoutMs: Math.round(3800 * tMult),
        }).catch(() => null),
      ]);

      let audiusTracks: AudiusTrack[] = [];
      if (audiusRes && audiusRes.ok) {
        try {
          const aJson = (await audiusRes.json()) as { data?: AudiusTrack[] };
          audiusTracks = (aJson.data || []).filter((t) => t.id && (t.duration || 0) >= 35);
        } catch {
          audiusTracks = [];
        }
      }

      const collectItunes = async (res: Response | null): Promise<ItunesTrack[]> => {
        if (!res || !res.ok) return [];
        try {
          const d = (await res.json()) as { results?: ItunesTrack[] };
          return d.results || [];
        } catch {
          return [];
        }
      };

      const [pkTracks, inTracks, usTracks] = await Promise.all([
        collectItunes(itunesPkRes),
        collectItunes(itunesInRes),
        collectItunes(itunesUsRes),
      ]);

      const rankedSaavn = [...saavnTracks].sort(
        (a, b) =>
          scoreSongMatch(rawArgs, decodeHtmlEntities(b.name || ""), decodeHtmlEntities(b.primaryArtists || "")) -
          scoreSongMatch(rawArgs, decodeHtmlEntities(a.name || ""), decodeHtmlEntities(a.primaryArtists || ""))
      );
      const rankedAudius = [...audiusTracks].sort(
        (a, b) =>
          scoreSongMatch(rawArgs, b.title || "", b.user?.name || "") -
          scoreSongMatch(rawArgs, a.title || "", a.user?.name || "")
      );

      const bestSaavn = rankedSaavn[0];
      const bestAudius = rankedAudius[0];
      const saavnScore = bestSaavn
        ? scoreSongMatch(rawArgs, decodeHtmlEntities(bestSaavn.name || ""), decodeHtmlEntities(bestSaavn.primaryArtists || ""))
        : -1;
      const audiusScore = bestAudius
        ? scoreSongMatch(rawArgs, bestAudius.title || "", bestAudius.user?.name || "")
        : -1;

      const isDesiQuery =
        /\b(arijit|atif|rahat|nusrat|bollywood|hindi|punjabi|pakistani|urdu|sidhu|ap dhillon|talha|young stunners|coke studio|jubin|shreya|sonu|lata|kishore|diljit|karan aujla|asim azhar|ali zafar|kaifi|bayaan|hasan raheem|pasoori|tum hi ho|afreen|tajdar|humsafar|channa|kesariya|heeriye|zaalima|tere|mera|dil|pyar|ishq|yaar|janam|bewafa|sanam|aashiqui)\b/i.test(
          rawArgs
        );
      const isPhonkOrIndie = /\b(phonk|slowed|reverb|bass boosted|remix|ncs|montagem|passo bem solto)\b/i.test(
        rawArgs
      );

      // Prefer JioSaavn full track whenever it matches well, for all South Asian queries, or whenever Audius lacks a superior match
      const useSaavn =
        Boolean(bestSaavn) &&
        (isDesiQuery || !isPhonkOrIndie || saavnScore >= audiusScore || !bestAudius);

      if (useSaavn && bestSaavn) {
        const streamUrl = pickJioSaavnStreamUrl(bestSaavn);
        if (streamUrl) {
          const title = decodeHtmlEntities(bestSaavn.name || rawArgs);
          const artist = decodeHtmlEntities(bestSaavn.primaryArtists || "Artist");
          const album = decodeHtmlEntities(bestSaavn.album?.name || "Single");
          const durSec = Number(bestSaavn.duration || 0);
          const dur = durSec > 0 ? formatDuration(durSec) : "Full Track";
          const langLabel = (bestSaavn.language || "Music").toUpperCase();
          const coverUrl = pickJioSaavnCoverUrl(bestSaavn);
          const others = rankedSaavn
            .slice(1, 4)
            .map((t, i) => {
              const tTitle = decodeHtmlEntities(t.name || "Track");
              const tArt = decodeHtmlEntities(t.primaryArtists || "Artist");
              const tDur = Number(t.duration || 0);
              return `${i + 2}. ${tTitle} — ${tArt}${tDur > 0 ? ` (${formatDuration(tDur)})` : ""}`;
            })
            .join("\n");

          return {
            category: "Music",
            imageDataUrl: coverUrl,
            audioDataUrl: streamUrl,
            fileName: makeSafeAudioFileName(`${title} - ${artist}`, "m4a"),
            reply: [
              `🎵 *${title}*`,
              `• Artist: ${artist}`,
              `• Album: ${album}`,
              `• Language: ${langLabel} | Full Duration: *${dur}*`,
              `• Format: High-Quality AAC Audio`,
              bestSaavn.url ? `• Link: ${bestSaavn.url}` : "",
              others ? `\n*Other Full Tracks:*\n${others}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }
      }

      if (bestAudius) {
        const streamUrl = `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(
          bestAudius.id
        )}/stream`;
        const dur = bestAudius.duration ? formatDuration(bestAudius.duration) : "Full Track";
        const permalink = bestAudius.permalink
          ? `https://audius.co${bestAudius.permalink}`
          : "https://audius.co";
        const title = bestAudius.title || "Full Song";
        const artist = bestAudius.user?.name || "Independent Creator";

        const others = rankedAudius
          .slice(1, 3)
          .map(
            (t, i) =>
              `${i + 2}. ${t.title || "Track"} — ${t.user?.name || "Artist"} (${formatDuration(
                t.duration || 0
              )})`
          )
          .join("\n");

        return {
          category: "Music",
          imageDataUrl:
            pickAudiusCoverUrl(bestAudius) ||
            pickItunesCoverUrl(usTracks[0] || pkTracks[0] || {}),
          audioDataUrl: streamUrl,
          fileName: makeSafeAudioFileName(`${title} - ${artist}`, "mp3"),
          reply: [
            `🎵 *${title}*`,
            `• Artist: ${artist}`,
            `• Genre: ${bestAudius.genre || "Music"} | Full Duration: *${dur}*`,
            `• Source: Audius Open Full-Track Stream`,
            `• Link: ${permalink}`,
            others ? `\n*Other Full Tracks:*\n${others}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }

      const regionalTracks = [...pkTracks, ...inTracks, ...usTracks].filter((t) => t.previewUrl);
      const seen = new Set<string>();
      const uniqueRegional: ItunesTrack[] = [];
      for (const t of regionalTracks) {
        const key = `${(t.trackName || "").toLowerCase()}:${(t.artistName || "").toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          uniqueRegional.push(t);
        }
      }

      if (uniqueRegional.length > 0) {
        const top = uniqueRegional[0];
        const durSec = top.trackTimeMillis ? Math.round(top.trackTimeMillis / 1000) : 0;
        const alternatives = uniqueRegional
          .slice(1, 3)
          .map(
            (t, i) =>
              `${i + 2}. ${t.trackName || "Unknown"} — ${t.artistName || "Artist"} (${t.trackViewUrl || "N/A"})`
          )
          .join("\n");

        return {
          category: "Music",
          imageDataUrl: pickItunesCoverUrl(top),
          audioDataUrl: top.previewUrl || undefined,
          fileName: makeSafeAudioFileName(
            `${top.trackName || rawArgs} - ${top.artistName || "Artist"}`,
            "m4a"
          ),
          reply: [
            `🎵 *${top.trackName || "Unknown Track"}*`,
            `• Artist: ${top.artistName || "Unknown"}`,
            `• Album: ${top.collectionName || "Single"}`,
            `• Genre: ${top.primaryGenreName || "Music"} | Duration: ${formatDuration(durSec)}`,
            `• Official Catalog Link: ${top.trackViewUrl || "N/A"}`,
            alternatives ? `\n*Other Matches:*\n${alternatives}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }

      // Final SoundCloud fallback if .song query wasn't on JioSaavn/Audius/iTunes
      const scFallback = await searchSoundCloudFullTrack(rawArgs).catch(() => null);
      if (scFallback) {
        return {
          category: "Music",
          imageDataUrl: scFallback.artworkUrl,
          audioDataUrl: scFallback.audioDataUrl,
          fileName: makeSafeAudioFileName(`${scFallback.title} - ${scFallback.artist}`, "mp3"),
          reply: `🎵 *${scFallback.title}*\n• Artist: ${scFallback.artist}\n• Duration: *${formatDuration(
            scFallback.durationSec
          )}*\n• Link: ${scFallback.permalinkUrl}`,
        };
      }

      return {
        category: "Music",
        reply: `🎵 No catalog results found for "${rawArgs}".`,
      };
    } catch (err) {
      return {
        category: "Music",
        reply: `⚠️ Music catalog service unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "lyrics") {
    if (!rawArgs) {
      return {
        category: "Music",
        reply: `Usage: ${prefix}lyrics <Song Title or Artist - Song>\nExample: ${prefix}lyrics Pasoori Ali Sethi`,
      };
    }
    const query = rawArgs.trim();
    try {
      // 1. Primary: LRCLIB open lyrics catalog (supports Bollywood, Pakistani, Punjabi, Urdu & global tracks with or without '-')
      try {
        const lrcRes = await fetchWithTimeout(
          `https://lrclib.net/api/search?q=${encodeURIComponent(query.replace(/\s*-\s*/, " "))}`,
          { timeoutMs: 6500, headers: { "User-Agent": "ALADDIN-MD79/2.2" } }
        );
        if (lrcRes.ok) {
          const items = (await lrcRes.json()) as Array<{
            trackName?: string;
            artistName?: string;
            plainLyrics?: string;
            syncedLyrics?: string;
          }>;
          const match = items.find((i) => (i.plainLyrics || i.syncedLyrics || "").trim().length > 20);
          if (match) {
            const rawLyrics = (
              match.plainLyrics ||
              (match.syncedLyrics || "").replace(/\[\d{2}:\d{2}(?:\.\d{2,3})?\]\s*/g, "")
            ).trim();
            const truncated =
              rawLyrics.length > 2500 ? `${rawLyrics.slice(0, 2500)}\n\n... [truncated]` : rawLyrics;
            return {
              category: "Music",
              reply: `🎼 *Lyrics: ${match.trackName || query}${
                match.artistName ? ` — ${match.artistName}` : ""
              }*\n\n${truncated}`,
            };
          }
        }
      } catch {
        // Fallback to Lyrics.ovh
      }

      // 2. Fallback: Lyrics.ovh when "Artist - Song" format is supplied
      if (query.includes("-")) {
        const [artistRaw, ...songParts] = query.split("-");
        const artist = artistRaw.trim();
        const title = songParts.join("-").trim();
        const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
        const res = await fetchWithTimeout(url, { timeoutMs: 7000 });
        if (res.ok) {
          const data = (await res.json()) as { lyrics?: string };
          const lyrics = (data.lyrics || "").trim();
          if (lyrics) {
            const truncated =
              lyrics.length > 2500 ? `${lyrics.slice(0, 2500)}\n\n... [truncated]` : lyrics;
            return {
              category: "Music",
              reply: `🎼 *Lyrics: ${title} — ${artist}*\n\n${truncated}`,
            };
          }
        }
      }

      return {
        category: "Music",
        reply: `📝 Lyrics not found for "${query}". Try including both song name and artist (e.g., \`${prefix}lyrics Tum Hi Ho Arijit Singh\`).`,
      };
    } catch (err) {
      return {
        category: "Music",
        reply: `⚠️ Lyrics service unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "radio") {
    const query = rawArgs || "Pakistan";
    try {
      const mirrors = ["https://de1.api.radio-browser.info", "https://at1.api.radio-browser.info"];
      let stations: RadioStation[] = [];
      for (const host of mirrors) {
        try {
          const url = `${host}/json/stations/search?name=${encodeURIComponent(
            query
          )}&limit=5&hidebroken=true&order=clickcount&reverse=true`;
          const res = await fetchWithTimeout(url, {
            timeoutMs: 6500,
            headers: { "User-Agent": "ALADDIN-MD79/2.2" },
          });
          if (!res.ok) continue;
          stations = (await res.json()) as RadioStation[];
          if (stations.length === 0) {
            const tagUrl = `${host}/json/stations/bytag/${encodeURIComponent(
              query
            )}?limit=5&hidebroken=true`;
            const tagRes = await fetchWithTimeout(tagUrl, {
              timeoutMs: 6500,
              headers: { "User-Agent": "ALADDIN-MD79/2.2" },
            });
            stations = tagRes.ok ? ((await tagRes.json()) as RadioStation[]) : [];
          }
          if (stations.length > 0) break;
        } catch {
          // Try next radio directory mirror
        }
      }

      if (stations.length === 0) {
        return {
          category: "Music",
          reply: `📻 No live public radio stations found for "${query}". Try a genre like "lofi", "quran", "jazz", or a country name.`,
        };
      }
      const lines = stations.map(
        (s, i) =>
          `${i + 1}. *${s.name.trim()}* (${s.country || "Global"}, ${s.bitrate || 128}kbps)\n   Stream: ${s.url_resolved}`
      );
      return {
        category: "Music",
        reply: `📻 *Live Public Radio Streams (${query})*\n\n${lines.join("\n\n")}`,
        audioDataUrl: stations[0]?.url_resolved,
      };
    } catch (err) {
      return {
        category: "Music",
        reply: `⚠️ Radio directory unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "video") {
    if (!rawArgs) {
      return {
        category: "Music",
        reply: `Usage: ${prefix}video <song or video title>`,
      };
    }
    try {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
        rawArgs
      )}&media=musicVideo&limit=3`;
      const res = await fetchWithTimeout(url, { timeoutMs: 8000 });
      const data = res.ok ? ((await res.json()) as { results?: ItunesTrack[] }) : { results: [] };
      const videos = data.results || [];
      if (videos.length === 0) {
        return {
          category: "Music",
          reply: `🎬 *Video Search: ${rawArgs}*\n• Watch on YouTube: https://www.youtube.com/results?search_query=${encodeURIComponent(
            rawArgs
          )}`,
        };
      }
      const list = videos
        .map(
          (v, i) =>
            `${i + 1}. *${v.trackName || "Video"}* — ${v.artistName || "Artist"}\n   🔗 ${
              v.trackViewUrl || v.previewUrl || ""
            }`
        )
        .join("\n\n");
      return {
        category: "Music",
        reply: `🎬 *Official Music Video Results (${rawArgs})*\n\n${list}\n\n• YouTube Search: https://www.youtube.com/results?search_query=${encodeURIComponent(
          rawArgs
        )}`,
      };
    } catch {
      return {
        category: "Music",
        reply: `🎬 *Video Search: ${rawArgs}*\n• YouTube: https://www.youtube.com/results?search_query=${encodeURIComponent(
          rawArgs
        )}`,
      };
    }
  }

  if (command === "ytmp3" || command === "ytmp4") {
    if (!rawArgs) {
      return {
        category: "Music",
        status: "error",
        reply: `Usage: ${prefix}${command} <YouTube URL or song/video title>\nExample: ${prefix}${command} ATLXS Passo Bem Solto`,
      };
    }
    let searchTitle = rawArgs.trim();
    let ytMetaTitle = "";
    let ytAuthor = "";
    let ytThumb = "";

    if (/^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(searchTitle)) {
      try {
        const oRes = await fetchWithTimeout(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(searchTitle)}&format=json`,
          { timeoutMs: 7000 }
        );
        if (oRes.ok) {
          const oJson = (await oRes.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
          };
          ytMetaTitle = oJson.title || "";
          ytAuthor = oJson.author_name || "";
          ytThumb = oJson.thumbnail_url || "";
          if (ytMetaTitle) searchTitle = ytMetaTitle;
        }
      } catch {
        // Fallback to raw query
      }
    }

    if (command === "ytmp3") {
      try {
        const [saavnTracks, aRes, scMatch] = await Promise.all([
          searchJioSaavnSongs(searchTitle, 3),
          fetchWithTimeout(
            `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(
              searchTitle
            )}&limit=2`,
            { timeoutMs: 5500 }
          ).catch(() => null),
          searchSoundCloudFullTrack(searchTitle).catch(() => null),
        ]);
        const aJson =
          aRes && aRes.ok ? ((await aRes.json()) as { data?: AudiusTrack[] }) : { data: [] };
        const fullTrack = (aJson.data || []).find(
          (t) => t.id && (t.duration || 0) >= 35
        );
        const saavnMatch = saavnTracks[0];

        if (saavnMatch) {
          const streamUrl = pickJioSaavnStreamUrl(saavnMatch);
          if (streamUrl) {
            const title = decodeHtmlEntities(saavnMatch.name || searchTitle);
            const artist = decodeHtmlEntities(saavnMatch.primaryArtists || "Artist");
            const durSec = Number(saavnMatch.duration || 0);
            return {
              category: "Music",
              imageDataUrl: pickJioSaavnCoverUrl(saavnMatch) || ytThumb || undefined,
              audioDataUrl: streamUrl,
              fileName: makeSafeAudioFileName(`${title} - ${artist}`, "m4a"),
              reply: [
                `🎧 *YTMP3 Audio Match*`,
                ytMetaTitle ? `• Title: ${ytMetaTitle}${ytAuthor ? ` (${ytAuthor})` : ""}` : "",
                `• Matched Track: *${title}*`,
                `• Artist: ${artist}${durSec > 0 ? ` (${formatDuration(durSec)})` : ""}`,
                `• Format: High-Quality AAC Audio`,
                saavnMatch.url ? `• Link: ${saavnMatch.url}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
            };
          }
        }

        if (scMatch) {
          return {
            category: "Music",
            imageDataUrl: scMatch.artworkUrl || ytThumb || undefined,
            audioDataUrl: scMatch.audioDataUrl,
            fileName: makeSafeAudioFileName(`${scMatch.title} - ${scMatch.artist}`, "mp3"),
            reply: `🎧 *YTMP3 Full Audio*\n• Track: *${scMatch.title}*\n• Artist: ${scMatch.artist}\n• Link: ${scMatch.permalinkUrl}`,
          };
        }

        if (fullTrack) {
          const streamUrl = `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(
            fullTrack.id
          )}/stream`;
          return {
            category: "Music",
            imageDataUrl: pickAudiusCoverUrl(fullTrack) || ytThumb || undefined,
            audioDataUrl: streamUrl,
            fileName: makeSafeAudioFileName(
              `${fullTrack.title || searchTitle} - ${fullTrack.user?.name || "Artist"}`,
              "mp3"
            ),
            reply: [
              `🎧 *YTMP3 Audio Match*`,
              ytMetaTitle ? `• YouTube Title: ${ytMetaTitle}${ytAuthor ? ` (${ytAuthor})` : ""}` : "",
              `• Matched Track: *${fullTrack.title || searchTitle}*`,
              `• Creator: ${fullTrack.user?.name || "Artist"} (${formatDuration(
                fullTrack.duration || 0
              )})`,
              `• Source: Audius Open MP3 Stream`,
              `• Link: ${
                fullTrack.permalink ? `https://audius.co${fullTrack.permalink}` : "https://audius.co"
              }`,
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }

        const itRes = await fetchWithTimeout(
          `https://itunes.apple.com/search?term=${encodeURIComponent(
            searchTitle
          )}&media=music&country=PK&limit=1`,
          { timeoutMs: 5500 }
        );
        const itJson = itRes.ok
          ? ((await itRes.json()) as { results?: ItunesTrack[] })
          : { results: [] };
        const track = itJson.results?.[0];
        if (track) {
          return {
            category: "Music",
            imageDataUrl: pickItunesCoverUrl(track) || ytThumb || undefined,
            audioDataUrl: track.previewUrl || undefined,
            fileName: makeSafeAudioFileName(
              `${track.trackName || searchTitle} - ${track.artistName || "Artist"}`,
              "m4a"
            ),
            reply: [
              `🎧 *Audio Catalog Match: ${track.trackName || searchTitle}*`,
              `• Artist: ${track.artistName || "Unknown"}`,
              `• Official Track: ${track.trackViewUrl || "N/A"}`,
            ].join("\n"),
          };
        }

        return {
          category: "Music",
          status: "error",
          reply: `🎧 No playable audio match found for "${searchTitle}".`,
        };
      } catch (err) {
        return {
          category: "Music",
          status: "error",
          reply: `⚠️ Audio lookup error: ${
            err instanceof Error ? err.message : "Network error"
          }`,
        };
      }
    }

    // .ytmp4
    try {
      const mvRes = await fetchWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(
          searchTitle
        )}&media=musicVideo&limit=2`,
        { timeoutMs: 7000 }
      );
      const mvJson = mvRes.ok
        ? ((await mvRes.json()) as { results?: ItunesTrack[] })
        : { results: [] };
      const mv = mvJson.results?.[0];
      return {
        category: "Music",
        reply: [
          `📽️ *YTMP4 Video Information*`,
          ytMetaTitle ? `• Video Title: *${ytMetaTitle}*` : `• Search Query: *${searchTitle}*`,
          ytAuthor ? `• Channel: ${ytAuthor}` : "",
          mv?.trackViewUrl ? `• Official Music Video: ${mv.trackViewUrl}` : "",
          `• Watch Directly: ${
            /^https?:\/\//i.test(rawArgs.trim())
              ? rawArgs.trim()
              : `https://www.youtube.com/results?search_query=${encodeURIComponent(searchTitle)}`
          }`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch {
      return {
        category: "Music",
        reply: `📽️ *Video Reference*\n• Query: ${searchTitle}\n• YouTube: https://www.youtube.com/results?search_query=${encodeURIComponent(
          searchTitle
        )}`,
      };
    }
  }

  return null;
}
