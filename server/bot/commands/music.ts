import { downloadTopVideo } from "../../services/ytdlp.ts";
import { ENV, fetchWithTimeout } from "../../config/env.ts";
import { getMenuBannerDataUrl } from "../../services/phonkMenu.ts";
import type { CommandContext, CommandResult } from "../types.ts";

interface AudiusTrack {
  id: string;
  title?: string;
  duration?: number;
  genre?: string;
  permalink?: string;
  artwork?: { "150x150"?: string; "480x480"?: string; "1000x1000"?: string };
  user?: { name?: string; handle?: string };
}

interface ItunesTrack {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  previewUrl?: string;
  trackViewUrl?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  trackTimeMillis?: number;
  primaryGenreName?: string;
}

interface DeezerTrack {
  id: number;
  title?: string;
  duration?: number;
  preview?: string;
  link?: string;
  artist?: { name?: string };
  album?: { title?: string; cover_xl?: string; cover_big?: string; cover_medium?: string };
}

interface YoutubeSongMatch {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  url: string;
  thumbnailUrl: string;
  source: "youtube_api" | "youtube_public";
}

interface RadioStation {
  name: string;
  country: string;
  url_resolved: string;
  bitrate: number;
  tags: string;
}

interface JioSaavnArtist {
  id?: string;
  name?: string;
  role?: string;
}

interface JioSaavnSong {
  id: string;
  name?: string;
  title?: string;
  duration?: string | number;
  language?: string;
  playCount?: string | number;
  primaryArtists?: string;
  artists?: {
    primary?: JioSaavnArtist[];
    featured?: JioSaavnArtist[];
    all?: JioSaavnArtist[];
  };
  url?: string;
  perma_url?: string;
  album?: { name?: string };
  more_info?: {
    album?: string;
    duration?: string;
    language?: string;
    encrypted_media_url?: string;
    artistMap?: { primary_artists?: JioSaavnArtist[] };
  };
  image?: Array<{ quality?: string; link?: string; url?: string }> | string;
  downloadUrl?: Array<{ quality?: string; link?: string; url?: string }>;
}

const SONG_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_SONG_CACHE = 200;
const songCommandCache = new Map<string, { result: CommandResult; cachedAt: number }>();

function getCachedSongResult(key: string): CommandResult | null {
  const entry = songCommandCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > SONG_CACHE_TTL_MS) {
    songCommandCache.delete(key);
    return null;
  }
  return entry.result;
}

function setCachedSongResult(key: string, result: CommandResult): void {
  if (!result.audioDataUrl) return;
  songCommandCache.set(key, { result, cachedAt: Date.now() });
  if (songCommandCache.size > MAX_SONG_CACHE) {
    const oldest = songCommandCache.keys().next().value;
    if (oldest) songCommandCache.delete(oldest);
  }
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = String(Math.floor(sec % 60)).padStart(2, "0");
  return `${m}:${s}`;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#039;|&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

const DERIVATIVE_HEAVY_RE = /\b(karaoke|instrumental|backing track|ringtone|8d audio|nightcore|techno|ambient version|tribute)\b/i;
const DERIVATIVE_LIGHT_RE = /\b(lofi|lo-fi|slowed|reverb|cover|remix|reprise|unplugged|dj|mashup|version)\b/i;

function isDerivativeTrack(query: string, title: string, artist: string): boolean {
  const qLow = query.toLowerCase();
  const hay = `${title} ${artist}`.toLowerCase();
  if (DERIVATIVE_HEAVY_RE.test(hay) && !DERIVATIVE_HEAVY_RE.test(qLow)) return true;
  if (DERIVATIVE_LIGHT_RE.test(hay) && !DERIVATIVE_LIGHT_RE.test(qLow)) return true;
  return false;
}

function scoreSongMatch(
  query: string,
  title: string,
  artist: string,
  playCount = 0
): { score: number; matchedRatio: number } {
  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (tokens.length === 0) return { score: 0, matchedRatio: 0 };
  const qClean = query.toLowerCase().trim();
  const hay = `${title} ${artist}`.toLowerCase();
  const titleLow = title.toLowerCase();
  const artistLow = artist.toLowerCase();

  let score = 0;
  let matchedCount = 0;
  for (const tok of tokens) {
    if (titleLow.includes(tok)) {
      score += 3;
      matchedCount++;
    } else if (artistLow.includes(tok)) {
      score += 2.5;
      matchedCount++;
    } else if (hay.includes(tok)) {
      score += 1.2;
      matchedCount++;
    } else {
      // Handle small Hindi/Punjabi spelling variations like nach vs naach, pyaar vs pyar
      const collapsedTok = tok.replace(/(.)\1+/g, "$1");
      const collapsedHay = hay.replace(/(.)\1+/g, "$1");
      if (collapsedTok.length >= 3 && collapsedHay.includes(collapsedTok)) {
        score += 2.4;
        matchedCount++;
      }
    }
  }
  const matchedRatio = matchedCount / tokens.length;
  if (titleLow === qClean) score += 8;
  else if (titleLow.startsWith(qClean)) score += 5;
  else if (titleLow.includes(qClean)) score += 3.5;

  if (matchedRatio === 1 && tokens.length >= 2) {
    score += 4;
  } else if (matchedRatio < 0.6 && tokens.length >= 2) {
    score -= 3;
  }

  // Popularity boost for authentic hit releases over obscure covers
  if (playCount > 1000) {
    score += Math.min(4.5, Math.log10(playCount) * 0.55);
  }

  // Penalize unofficial covers / nightcore / karaoke / lofi unless the user asked for them
  if (DERIVATIVE_HEAVY_RE.test(hay) && !DERIVATIVE_HEAVY_RE.test(qClean)) {
    score -= 8;
  } else if (DERIVATIVE_LIGHT_RE.test(hay) && !DERIVATIVE_LIGHT_RE.test(qClean)) {
    score -= 4.5;
  }

  return { score, matchedRatio };
}

function getJioSaavnArtists(song: JioSaavnSong): string {
  if (song.primaryArtists && song.primaryArtists.trim()) {
    return decodeHtmlEntities(song.primaryArtists);
  }
  const primary = song.artists?.primary || song.more_info?.artistMap?.primary_artists || [];
  if (primary.length > 0) {
    return decodeHtmlEntities(
      primary
        .map((a) => a.name || "")
        .filter(Boolean)
        .slice(0, 3)
        .join(", ")
    );
  }
  const all = song.artists?.all || [];
  if (all.length > 0) {
    return decodeHtmlEntities(
      all
        .map((a) => a.name || "")
        .filter(Boolean)
        .slice(0, 2)
        .join(", ")
    );
  }
  return "Artist";
}

function pickJioSaavnStreamUrl(song: JioSaavnSong): string | null {
  const list = song.downloadUrl || [];
  const preferredOrder = ["320kbps", "160kbps", "96kbps", "48kbps", "12kbps"];
  for (const q of preferredOrder) {
    const found = list.find((d) => (d.quality || "").toLowerCase() === q && (d.url || d.link));
    if (found) return found.url || found.link || null;
  }
  const last = [...list].reverse().find((d) => d.url || d.link);
  return last ? last.url || last.link || null : null;
}

function pickJioSaavnImageUrl(song: JioSaavnSong): string | undefined {
  if (typeof song.image === "string" && song.image.startsWith("http")) {
    return song.image.replace(/150x150|50x50/g, "500x500");
  }
  const list = Array.isArray(song.image) ? song.image : [];
  for (const q of ["500x500", "150x150", "50x50"]) {
    const found = list.find((img) => (img.quality || "").toLowerCase() === q && (img.url || img.link));
    if (found) return found.url || found.link || undefined;
  }
  const last = [...list].reverse().find((img) => img.url || img.link);
  return last ? last.url || last.link || undefined : undefined;
}

function pickAudiusArtworkUrl(track: AudiusTrack): string | undefined {
  return (
    track.artwork?.["480x480"] ||
    track.artwork?.["1000x1000"] ||
    track.artwork?.["150x150"] ||
    undefined
  );
}

function pickItunesArtworkUrl(track: ItunesTrack): string | undefined {
  const raw = track.artworkUrl100 || track.artworkUrl60;
  if (!raw) return undefined;
  return raw.replace(/100x100bb/i, "600x600bb").replace(/60x60bb/i, "600x600bb");
}

function pickDeezerArtworkUrl(track: DeezerTrack): string | undefined {
  return track.album?.cover_xl || track.album?.cover_big || track.album?.cover_medium || undefined;
}

async function searchJioSaavnSongs(query: string, limit = 10): Promise<JioSaavnSong[]> {
  const sumitEndpoint = `https://saavn.sumit.co/api/search/songs?query=${encodeURIComponent(
    query
  )}&limit=${limit}`;
  try {
    const res = await fetchWithTimeout(sumitEndpoint, {
      timeoutMs: 3200,
      headers: { "User-Agent": "ALADDIN-MD79/2.3" },
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: { results?: JioSaavnSong[] };
        results?: JioSaavnSong[];
      };
      const items = json.data?.results || json.results || [];
      const playable = items.filter((s) => Boolean(pickJioSaavnStreamUrl(s)));
      if (playable.length > 0) return playable;
    }
  } catch {
    // Fallback to official JioSaavn public API + song ID lookup
  }

  try {
    const officialRes = await fetchWithTimeout(
      `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&cc=in&includeMetaTags=1&n=${limit}&q=${encodeURIComponent(
        query
      )}`,
      {
        timeoutMs: 3000,
        headers: { "User-Agent": "Mozilla/5.0 (compatible; ALADDIN-MD79)" },
      }
    );
    if (officialRes.ok) {
      const json = (await officialRes.json()) as { results?: JioSaavnSong[] };
      const ids = (json.results || []).map((r) => r.id).filter(Boolean).slice(0, 5);
      if (ids.length > 0) {
        const detailRes = await fetchWithTimeout(
          `https://saavn.sumit.co/api/songs?ids=${encodeURIComponent(ids.join(","))}`,
          { timeoutMs: 2800 }
        );
        if (detailRes.ok) {
          const detailJson = (await detailRes.json()) as { data?: JioSaavnSong[] };
          const playable = (detailJson.data || []).filter((s) => Boolean(pickJioSaavnStreamUrl(s)));
          if (playable.length > 0) return playable;
        }
      }
    }
  } catch {
    // Ignore mirror error
  }

  return [];
}

async function searchAudiusTracks(query: string, limit = 4): Promise<AudiusTrack[]> {
  try {
    const res = await fetchWithTimeout(
      `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&limit=${limit}`,
      { timeoutMs: 2200 }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: AudiusTrack[] };
    return (json.data || []).filter((t) => t.id && (t.duration || 0) >= 35);
  } catch {
    return [];
  }
}

async function searchItunesTracks(query: string, country?: string, limit = 3): Promise<ItunesTrack[]> {
  try {
    const countryParam = country ? `&country=${country}` : "";
    const res = await fetchWithTimeout(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music${countryParam}&limit=${limit}`,
      { timeoutMs: 2200 }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { results?: ItunesTrack[] };
    return json.results || [];
  } catch {
    return [];
  }
}

async function searchDeezerTracks(query: string, limit = 4): Promise<DeezerTrack[]> {
  try {
    const res = await fetchWithTimeout(
      `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}`,
      { timeoutMs: 2400 }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: DeezerTrack[] };
    return (json.data || []).filter((t) => Boolean(t.preview));
  } catch {
    return [];
  }
}

function extractYoutubeVideoId(input: string): string | null {
  const m = input.match(
    /(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/|music\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/
  );
  return m ? m[1] : null;
}

function cleanYoutubeMusicQuery(ytTitle: string, channelName = ""): string {
  const cleaned = decodeHtmlEntities(ytTitle)
    .replace(/\([^)]*(?:official|video|audio|lyric|lyrics|hd|4k|uhd|mv|full song|full video|remix video)[^)]*\)/gi, " ")
    .replace(/\[[^\]]*(?:official|video|audio|lyric|lyrics|hd|4k|uhd|mv|full song|full video)[^\]]*\]/gi, " ")
    .replace(/\|.*$/g, " ")
    .replace(/\b(?:official\s+(?:music\s+)?video|official\s+audio|lyrical\s+video|full\s+video\s+song|4k\s+video)\b/gi, " ")
    .replace(/\b(?:feat\.?|ft\.?)\s+[^-|,]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length >= 3) return cleaned;
  return `${ytTitle} ${channelName}`.trim();
}

async function searchYoutubeSongs(
  queryOrUrl: string,
  youtubeApiKey: string,
  limit = 4
): Promise<YoutubeSongMatch[]> {
  const trimmed = queryOrUrl.trim();
  const directId = extractYoutubeVideoId(trimmed);

  // 1. Direct YouTube URL -> instant oEmbed / API lookup
  if (directId) {
    try {
      const oRes = await fetchWithTimeout(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${directId}`)}&format=json`,
        { timeoutMs: 2500 }
      );
      if (oRes.ok) {
        const oJson = (await oRes.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
        return [
          {
            videoId: directId,
            title: decodeHtmlEntities(oJson.title || "YouTube Audio"),
            channel: decodeHtmlEntities(oJson.author_name || "YouTube"),
            duration: "YouTube",
            url: `https://youtu.be/${directId}`,
            thumbnailUrl: oJson.thumbnail_url || `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
            source: "youtube_public",
          },
        ];
      }
    } catch {
      // Fallback with basic ID card
    }
    return [
      {
        videoId: directId,
        title: "YouTube Track",
        channel: "YouTube",
        duration: "YouTube",
        url: `https://youtu.be/${directId}`,
        thumbnailUrl: `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
        source: "youtube_public",
      },
    ];
  }

  // 2. Official YouTube Data API v3 when YOUTUBE_API_KEY is configured
  if (youtubeApiKey) {
    try {
      const res = await fetchWithTimeout(
        `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=${limit}&q=${encodeURIComponent(
          trimmed
        )}&key=${encodeURIComponent(youtubeApiKey)}`,
        { timeoutMs: 3200 }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          items?: Array<{
            id?: { videoId?: string };
            snippet?: {
              title?: string;
              channelTitle?: string;
              thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
            };
          }>;
        };
        const items = (data.items || []).filter((i) => Boolean(i.id?.videoId));
        if (items.length > 0) {
          return items.map((v) => {
            const vid = v.id!.videoId!;
            return {
              videoId: vid,
              title: decodeHtmlEntities(v.snippet?.title || trimmed),
              channel: decodeHtmlEntities(v.snippet?.channelTitle || "YouTube"),
              duration: "YouTube",
              url: `https://youtu.be/${vid}`,
              thumbnailUrl:
                v.snippet?.thumbnails?.high?.url ||
                v.snippet?.thumbnails?.medium?.url ||
                `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
              source: "youtube_api",
            };
          });
        }
      }
    } catch {
      // Fall through to fast YouTube ytInitialData search
    }
  }

  // 3. Fast YouTube Public Search JSON (ytInitialData)
  try {
    const res = await fetchWithTimeout(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(trimmed)}`,
      {
        timeoutMs: 3200,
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
          const results: YoutubeSongMatch[] = [];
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
              const title = decodeHtmlEntities(
                vr.title?.runs?.map((r) => r.text || "").join("") || ""
              );
              if (id && title && !seen.has(id)) {
                seen.add(id);
                results.push({
                  videoId: id,
                  title,
                  channel: decodeHtmlEntities(vr.ownerText?.runs?.[0]?.text || "YouTube"),
                  duration: vr.lengthText?.simpleText || "YouTube",
                  url: `https://youtu.be/${id}`,
                  thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
                  source: "youtube_public",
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

interface ResolvedAudioMatch {
  title: string;
  artist: string;
  album: string;
  language?: string;
  duration: string;
  format: string;
  sourceWeb: string;
  link?: string;
  imageUrl?: string;
  audioUrl: string;
  others: string[];
}

function buildSaavnMatch(
  bestSaavn: JioSaavnSong,
  rankedSaavn: JioSaavnSong[],
  query: string
): ResolvedAudioMatch | null {
  const streamUrl = pickJioSaavnStreamUrl(bestSaavn);
  if (!streamUrl) return null;
  const title = decodeHtmlEntities(bestSaavn.name || bestSaavn.title || query);
  const artist = getJioSaavnArtists(bestSaavn);
  const durSec = Number(bestSaavn.duration || bestSaavn.more_info?.duration || 0);
  const lang = (bestSaavn.language || bestSaavn.more_info?.language || "").toUpperCase();
  const others = rankedSaavn.slice(1, 4).map((t, i) => {
    const tTitle = decodeHtmlEntities(t.name || t.title || "Track");
    const tArt = getJioSaavnArtists(t);
    const tDur = Number(t.duration || 0);
    return `${i + 2}. ${tTitle} — ${tArt}${tDur > 0 ? ` (${formatDuration(tDur)})` : ""}`;
  });
  return {
    title,
    artist,
    album: decodeHtmlEntities(bestSaavn.album?.name || bestSaavn.more_info?.album || "Single"),
    language: lang || undefined,
    duration: durSec > 0 ? formatDuration(durSec) : "Full Track",
    format: "High-Quality AAC Audio",
    sourceWeb: "Saavn SumIT Mega-Catalog",
    link: bestSaavn.url || bestSaavn.perma_url,
    imageUrl: pickJioSaavnImageUrl(bestSaavn),
    audioUrl: streamUrl,
    others,
  };
}

function buildDeezerMatch(
  rankedDeezer: DeezerTrack[],
  query: string
): ResolvedAudioMatch | null {
  const topDz = rankedDeezer[0];
  if (!topDz?.preview) return null;
  const others = rankedDeezer.slice(1, 4).map(
    (t, i) =>
      `${i + 2}. ${t.title || "Track"} — ${t.artist?.name || "Artist"} (${formatDuration(
        t.duration || 0
      )})`
  );
  return {
    title: topDz.title || query,
    artist: topDz.artist?.name || "Artist",
    album: topDz.album?.title || "Single",
    duration: topDz.duration ? formatDuration(topDz.duration) : "Track Audio",
    format: "High-Quality MP3 Download",
    sourceWeb: "Deezer Global Music Engine",
    link: topDz.link,
    imageUrl: pickDeezerArtworkUrl(topDz),
    audioUrl: topDz.preview,
    others,
  };
}

function buildAudiusMatch(rankedAudius: AudiusTrack[]): ResolvedAudioMatch | null {
  const bestAudius = rankedAudius[0];
  if (!bestAudius) return null;
  const streamUrl = `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(
    bestAudius.id
  )}/stream`;
  const others = rankedAudius.slice(1, 4).map(
    (t, i) =>
      `${i + 2}. ${t.title || "Track"} — ${t.user?.name || "Artist"} (${formatDuration(
        t.duration || 0
      )})`
  );
  return {
    title: bestAudius.title || "Full Song",
    artist: bestAudius.user?.name || "Independent Creator",
    album: bestAudius.genre || "Music",
    duration: bestAudius.duration ? formatDuration(bestAudius.duration) : "Full Track",
    format: "Audius Full-Track MP3 Stream",
    sourceWeb: "Audius Open Music Network",
    link: bestAudius.permalink ? `https://audius.co${bestAudius.permalink}` : "https://audius.co",
    imageUrl: pickAudiusArtworkUrl(bestAudius),
    audioUrl: streamUrl,
    others,
  };
}

function buildItunesMatch(uniqueItunes: ItunesTrack[], query: string): ResolvedAudioMatch | null {
  const top = uniqueItunes[0];
  if (!top?.previewUrl) return null;
  const durSec = top.trackTimeMillis ? Math.round(top.trackTimeMillis / 1000) : 0;
  const others = uniqueItunes
    .slice(1, 4)
    .map(
      (t, i) =>
        `${i + 2}. ${t.trackName || "Unknown"} — ${t.artistName || "Artist"} (${
          t.trackViewUrl || "Catalog"
        })`
    );
  return {
    title: top.trackName || query,
    artist: top.artistName || "Artist",
    album: top.collectionName || "Single",
    duration: durSec > 0 ? formatDuration(durSec) : "Track Audio",
    format: "Apple M4A Direct Audio",
    sourceWeb: "iTunes Global Catalog",
    link: top.trackViewUrl,
    imageUrl: pickItunesArtworkUrl(top),
    audioUrl: top.previewUrl,
    others,
  };
}

// Primary .song / .music / .audio resolver: Saavn SumIT Mega-Catalog (Hindi/Punjabi/Bollywood/Urdu/English)
// Automatically uses Deezer/iTunes/Audius if Saavn only returns covers/nightcore/instrumental or missing artist match
async function resolveSongSaavnFirstMatch(query: string): Promise<ResolvedAudioMatch | null> {
  const saavnPromise = searchJioSaavnSongs(query, 10);
  const deezerPromise = searchDeezerTracks(query, 6);
  const itunesUsPromise = searchItunesTracks(query, "US", 4);
  const audiusPromise = searchAudiusTracks(query, 4);

  const saavnTracks = await saavnPromise;
  const rankedSaavn = [...saavnTracks].sort((a, b) => {
    const aEval = scoreSongMatch(
      query,
      decodeHtmlEntities(a.name || a.title || ""),
      getJioSaavnArtists(a),
      Number(a.playCount || 0)
    );
    const bEval = scoreSongMatch(
      query,
      decodeHtmlEntities(b.name || b.title || ""),
      getJioSaavnArtists(b),
      Number(b.playCount || 0)
    );
    return bEval.score - aEval.score;
  });

  const bestSaavn = rankedSaavn[0];
  const bestSaavnTitle = bestSaavn ? decodeHtmlEntities(bestSaavn.name || bestSaavn.title || "") : "";
  const bestSaavnArtist = bestSaavn ? getJioSaavnArtists(bestSaavn) : "";
  const bestSaavnPlays = bestSaavn ? Number(bestSaavn.playCount || 0) : 0;
  const saavnEval = bestSaavn
    ? scoreSongMatch(query, bestSaavnTitle, bestSaavnArtist, bestSaavnPlays)
    : { score: -99, matchedRatio: 0 };
  const saavnIsDerivative = bestSaavn
    ? isDerivativeTrack(query, bestSaavnTitle, bestSaavnArtist)
    : false;

  // Fast return ONLY if Saavn matched genuinely (high token coverage, popular or exact match, non-derivative)
  if (
    bestSaavn &&
    !saavnIsDerivative &&
    saavnEval.score >= 5 &&
    saavnEval.matchedRatio >= 0.75 &&
    bestSaavnPlays >= 5000
  ) {
    const built = buildSaavnMatch(bestSaavn, rankedSaavn, query);
    if (built) return built;
  }

  // Otherwise check Deezer / iTunes / Audius for authentic Hollywood / English / Desi hits
  const [deezerTracks, usItunes, audiusTracks] = await Promise.all([
    deezerPromise,
    itunesUsPromise,
    audiusPromise,
  ]);

  const rankedDeezer = [...deezerTracks].sort(
    (a, b) =>
      scoreSongMatch(query, b.title || "", b.artist?.name || "", 1_000_000).score -
      scoreSongMatch(query, a.title || "", a.artist?.name || "", 1_000_000).score
  );
  const bestDz = rankedDeezer[0];
  const dzEval = bestDz
    ? scoreSongMatch(query, bestDz.title || "", bestDz.artist?.name || "", 1_000_000)
    : { score: -99, matchedRatio: 0 };

  if (
    bestDz &&
    (dzEval.matchedRatio > saavnEval.matchedRatio ||
      dzEval.score > saavnEval.score ||
      saavnIsDerivative)
  ) {
    const dzMatch = buildDeezerMatch(rankedDeezer, query);
    if (dzMatch) return dzMatch;
  }

  const playableUs = usItunes
    .filter((t) => Boolean(t.previewUrl))
    .sort(
      (a, b) =>
        scoreSongMatch(query, b.trackName || "", b.artistName || "", 500_000).score -
        scoreSongMatch(query, a.trackName || "", a.artistName || "", 500_000).score
    );
  const itEval = playableUs[0]
    ? scoreSongMatch(query, playableUs[0].trackName || "", playableUs[0].artistName || "", 500_000)
    : { score: -99, matchedRatio: 0 };
  if (playableUs.length > 0 && (itEval.score > saavnEval.score || saavnIsDerivative)) {
    const itMatch = buildItunesMatch(playableUs, query);
    if (itMatch) return itMatch;
  }

  if (bestSaavn && !saavnIsDerivative && saavnEval.score >= 3) {
    const built = buildSaavnMatch(bestSaavn, rankedSaavn, query);
    if (built) return built;
  }

  const rankedAudius = [...audiusTracks].sort(
    (a, b) =>
      scoreSongMatch(query, b.title || "", b.user?.name || "").score -
      scoreSongMatch(query, a.title || "", a.user?.name || "").score
  );
  if (rankedAudius.length > 0 && saavnIsDerivative) {
    const auMatch = buildAudiusMatch(rankedAudius);
    if (auMatch) return auMatch;
  }

  if (bestSaavn) {
    const built = buildSaavnMatch(bestSaavn, rankedSaavn, query);
    if (built) return built;
  }

  if (rankedAudius.length > 0) {
    return buildAudiusMatch(rankedAudius);
  }

  return null;
}

// Separate Primary Web for .play / .play2: Deezer Global + iTunes Store + Audius Full-Track
// (Only falls back to Saavn if global engines return zero tracks)
async function resolvePlayDifferentWebMatch(query: string): Promise<ResolvedAudioMatch | null> {
  const wantsPhonkOrIndie = /\b(phonk|slowed|reverb|bass boosted|remix|ncs|montagem|passo bem solto|lofi)\b/i.test(
    query
  );

  const [deezerTracks, audiusTracks, pkTracks, inTracks] = await Promise.all([
    searchDeezerTracks(query, 8),
    searchAudiusTracks(query, 6),
    searchItunesTracks(query, "PK", 4),
    searchItunesTracks(query, "IN", 4),
  ]);

  const rankedDeezer = [...deezerTracks].sort(
    (a, b) =>
      scoreSongMatch(query, b.title || "", b.artist?.name || "", 1_000_000).score -
      scoreSongMatch(query, a.title || "", a.artist?.name || "", 1_000_000).score
  );
  const bestDz = rankedDeezer[0];
  const dzEval = bestDz
    ? scoreSongMatch(query, bestDz.title || "", bestDz.artist?.name || "", 1_000_000)
    : { score: -99, matchedRatio: 0 };

  const rankedAudius = [...audiusTracks].sort(
    (a, b) =>
      scoreSongMatch(query, b.title || "", b.user?.name || "").score -
      scoreSongMatch(query, a.title || "", a.user?.name || "").score
  );
  const bestAudius = rankedAudius[0];
  const audiusEval = bestAudius
    ? scoreSongMatch(query, bestAudius.title || "", bestAudius.user?.name || "")
    : { score: -99, matchedRatio: 0 };

  // Prefer Audius full-track when user wants phonk/indie OR Deezer has no strong match
  if (wantsPhonkOrIndie && bestAudius && audiusEval.score >= 3) {
    const au = buildAudiusMatch(rankedAudius);
    if (au) return au;
  }

  if (bestDz && dzEval.matchedRatio >= 0.5) {
    const dz = buildDeezerMatch(rankedDeezer, query);
    if (dz) return dz;
  }

  // Merge iTunes PK + IN + US
  let allItunes = [...pkTracks, ...inTracks].filter((t) => Boolean(t.previewUrl));
  if (allItunes.length === 0) {
    const usTracks = await searchItunesTracks(query, "US", 4);
    allItunes = usTracks.filter((t) => Boolean(t.previewUrl));
  }
  const seen = new Set<string>();
  const uniqueItunes = allItunes
    .filter((t) => {
      const k = `${(t.trackName || "").toLowerCase()}:${(t.artistName || "").toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort(
      (a, b) =>
        scoreSongMatch(query, b.trackName || "", b.artistName || "", 500_000).score -
        scoreSongMatch(query, a.trackName || "", a.artistName || "", 500_000).score
    );

  if (uniqueItunes.length > 0) {
    const it = buildItunesMatch(uniqueItunes, query);
    if (it) return it;
  }

  if (bestDz) {
    const dz = buildDeezerMatch(rankedDeezer, query);
    if (dz) return dz;
  }

  if (bestAudius) {
    const au = buildAudiusMatch(rankedAudius);
    if (au) return au;
  }

  // Backup Saavn fallback if primary Play engines had nothing
  return resolveSongSaavnFirstMatch(query);
}

export async function handleMusicCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings } = ctx;
  const prefix = settings.prefix || ".";
  const youtubeApiKey = (settings.youtube_api_key || ENV.YOUTUBE_API_KEY || "").trim();

  // =========================================================================
  // 1. .song2 / .ytsong — YouTube API Powered Universal Song + Cover Image
  // =========================================================================
  if (command === "song2" || command === "ytsong") {
    if (!rawArgs.trim()) {
      return {
        category: "Music",
        status: "error",
        reply: `Usage: ${prefix}${command} <song name, artist, or YouTube URL>\nExample: ${prefix}${command} Nach Meri Rani`,
      };
    }
    const query = rawArgs.trim();
    const cacheKey = `song2:${query.toLowerCase()}`;
    const cached = getCachedSongResult(cacheKey);
    if (cached) return cached;

    try {
      const [ytMatches, directAudioMatch] = await Promise.all([
        searchYoutubeSongs(query, youtubeApiKey, 4),
        extractYoutubeVideoId(query) ? Promise.resolve(null) : resolveSongSaavnFirstMatch(query),
      ]);

      const bestYt = ytMatches[0];
      let audioMatch = directAudioMatch;

      if (!audioMatch && bestYt) {
        const cleanedQuery = cleanYoutubeMusicQuery(bestYt.title, bestYt.channel);
        audioMatch = await resolveSongSaavnFirstMatch(cleanedQuery);
        if (!audioMatch && cleanedQuery.toLowerCase() !== query.toLowerCase()) {
          audioMatch = await resolveSongSaavnFirstMatch(query);
        }
      }

      if (!bestYt && !audioMatch) {
        return {
          category: "Music",
          status: "error",
          reply: `🎵 No YouTube or audio results found for "${query}".`,
        };
      }

      const ytOthers = ytMatches
        .slice(1, 4)
        .map(
          (v, i) =>
            `${i + 2}. ${v.title} — ${v.channel}${v.duration ? ` (${v.duration})` : ""}\n   🔗 ${v.url}`
        )
        .join("\n");

      const imageDataUrl =
        bestYt?.thumbnailUrl ||
        audioMatch?.imageUrl ||
        (await getMenuBannerDataUrl(settings));

      const replyLines = [
        `🎬 *${bestYt?.title || audioMatch?.title || query}*`,
        bestYt ? `• Channel: ${bestYt.channel}` : audioMatch ? `• Artist: ${audioMatch.artist}` : "",
        `• Duration: *${bestYt?.duration || audioMatch?.duration || "Full Track"}*`,
        `• Web: ${
          bestYt?.source === "youtube_api"
            ? "YouTube Data API v3 ⚡"
            : "YouTube Search + Direct Audio ⚡"
        }`,
        audioMatch ? `• Audio Stream: ${audioMatch.format}` : "• Audio Stream: YouTube Watch Reference",
        bestYt ? `• YouTube Link: ${bestYt.url}` : audioMatch?.link ? `• Link: ${audioMatch.link}` : "",
        ytOthers ? `\n*More YouTube Results:*\n${ytOthers}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const out: CommandResult = {
        category: "Music",
        reply: replyLines,
        imageDataUrl,
        audioDataUrl: audioMatch?.audioUrl,
      };
      setCachedSongResult(cacheKey, out);
      return out;
    } catch (err) {
      return {
        category: "Music",
        status: "error",
        reply: `⚠️ YouTube song lookup error: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  // =========================================================================
  // 2. .play / .play2 — Direct Global Downloader Web (Deezer / Audius / iTunes)
  // =========================================================================
  if (["play", "play2", "song3", "englishsong", "engsong"].includes(command)) {
    if (!rawArgs.trim()) {
      return {
        category: "Music",
        status: "error",
        reply: `Usage: ${prefix}${command} <song name or artist>\nExample: ${prefix}${command} Blinding Lights The Weeknd`,
      };
    }
    const query = rawArgs.trim();
    const cacheKey = `play:${query.toLowerCase()}`;
    const cached = getCachedSongResult(cacheKey);
    if (cached) return cached;

    try {
      const match = await resolvePlayDifferentWebMatch(query);
      if (match) {
        let imageDataUrl = match.imageUrl;
        if (!imageDataUrl) {
          const ytThumb = await searchYoutubeSongs(query, youtubeApiKey, 1);
          imageDataUrl = ytThumb[0]?.thumbnailUrl || (await getMenuBannerDataUrl(settings));
        }

        const out: CommandResult = {
          category: "Music",
          reply: [
            `🎧 *${match.title}*`,
            `• Artist: ${match.artist}`,
            `• Album: ${match.album}`,
            `• Web: ${match.sourceWeb} | Duration: *${match.duration}*`,
            `• Download Format: ${match.format}`,
            match.link ? `• Link: ${match.link}` : "",
            match.others.length > 0 ? `\n*Other Direct Tracks:*\n${match.others.join("\n")}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
          imageDataUrl,
          audioDataUrl: match.audioUrl,
        };
        setCachedSongResult(cacheKey, out);
        return out;
      }

      const ytFallback = await searchYoutubeSongs(query, youtubeApiKey, 3);
      if (ytFallback.length > 0) {
        const topYt = ytFallback[0];
        const cleanedAudio = await resolvePlayDifferentWebMatch(
          cleanYoutubeMusicQuery(topYt.title, topYt.channel)
        );
        const out: CommandResult = {
          category: "Music",
          reply: [
            `🎧 *${topYt.title}*`,
            `• Channel: ${topYt.channel}`,
            `• Duration: *${topYt.duration}*`,
            `• YouTube Link: ${topYt.url}`,
            ytFallback.length > 1
              ? `\n*Other Results:*\n${ytFallback
                  .slice(1)
                  .map((v, i) => `${i + 2}. ${v.title} (${v.duration}) — ${v.url}`)
                  .join("\n")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
          imageDataUrl: topYt.thumbnailUrl || (await getMenuBannerDataUrl(settings)),
          audioDataUrl: cleanedAudio?.audioUrl,
        };
        setCachedSongResult(cacheKey, out);
        return out;
      }

      return {
        category: "Music",
        status: "error",
        reply: `🎧 No direct audio found for "${query}". Try \`${prefix}song ${query}\` or \`${prefix}song2 ${query}\`.`,
      };
    } catch (err) {
      return {
        category: "Music",
        status: "error",
        reply: `⚠️ Direct audio web unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  // =========================================================================
  // 3. .song / .music / .audio — Mega Song Web (Hindi, Punjabi, English, Hollywood, Bollywood)
  // =========================================================================
  if (command === "song" || command === "music" || command === "audio") {
    if (!rawArgs.trim()) {
      return {
        category: "Music",
        status: "error",
        reply: `Usage: ${prefix}${command} <song name or artist>\nExample: ${prefix}${command} Nach Meri Rani`,
      };
    }
    const query = rawArgs.trim();
    const cacheKey = `song:${query.toLowerCase()}`;
    const cached = getCachedSongResult(cacheKey);
    if (cached) return cached;

    try {
      const match = await resolveSongSaavnFirstMatch(query);
      if (match) {
        let imageDataUrl = match.imageUrl;
        if (!imageDataUrl) {
          const ytThumb = await searchYoutubeSongs(query, youtubeApiKey, 1);
          imageDataUrl = ytThumb[0]?.thumbnailUrl || (await getMenuBannerDataUrl(settings));
        }

        const out: CommandResult = {
          category: "Music",
          reply: [
            `🎵 *${match.title}*`,
            `• Artist: ${match.artist}`,
            `• Album: ${match.album}`,
            match.language
              ? `• Language: ${match.language} | Full Duration: *${match.duration}*`
              : `• Full Duration: *${match.duration}*`,
            `• Web: ${match.sourceWeb}`,
            `• Format: ${match.format}`,
            match.link ? `• Link: ${match.link}` : "",
            match.others.length > 0 ? `\n*Other Full Tracks:*\n${match.others.join("\n")}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
          imageDataUrl,
          audioDataUrl: match.audioUrl,
        };
        setCachedSongResult(cacheKey, out);
        return out;
      }

      const ytFallback = await searchYoutubeSongs(query, youtubeApiKey, 3);
      if (ytFallback.length > 0) {
        const topYt = ytFallback[0];
        const cleanedAudio = await resolveSongSaavnFirstMatch(
          cleanYoutubeMusicQuery(topYt.title, topYt.channel)
        );
        const out: CommandResult = {
          category: "Music",
          reply: [
            `🎵 *${topYt.title}*`,
            `• Channel: ${topYt.channel}`,
            `• Duration: *${topYt.duration}*`,
            `• YouTube Link: ${topYt.url}`,
            ytFallback.length > 1
              ? `\n*Other Results:*\n${ytFallback
                  .slice(1)
                  .map((v, i) => `${i + 2}. ${v.title} (${v.duration}) — ${v.url}`)
                  .join("\n")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n"),
          imageDataUrl: topYt.thumbnailUrl || (await getMenuBannerDataUrl(settings)),
          audioDataUrl: cleanedAudio?.audioUrl,
        };
        setCachedSongResult(cacheKey, out);
        return out;
      }

      return {
        category: "Music",
        status: "error",
        reply: `🎵 No catalog results found for "${query}". Try \`${prefix}song2 ${query}\` or \`${prefix}play ${query}\`.`,
      };
    } catch (err) {
      return {
        category: "Music",
        status: "error",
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
    const clip = await downloadTopVideo(rawArgs.trim());
    if (clip) {
      return {
        category: "Music",
        videoDataUrl: clip.dataUrl,
        reply: `🎬 *${clip.title}*`,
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

    if (/^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(searchTitle)) {
      try {
        const oRes = await fetchWithTimeout(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(searchTitle)}&format=json`,
          { timeoutMs: 7000 }
        );
        if (oRes.ok) {
          const oJson = (await oRes.json()) as { title?: string; author_name?: string };
          ytMetaTitle = oJson.title || "";
          ytAuthor = oJson.author_name || "";
          if (ytMetaTitle) searchTitle = ytMetaTitle;
        }
      } catch {
        // Fallback to raw query
      }
    }

    if (command === "ytmp3") {
      try {
        const [saavnTracks, aRes] = await Promise.all([
          searchJioSaavnSongs(searchTitle, 3),
          fetchWithTimeout(
            `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(
              searchTitle
            )}&limit=2`,
            { timeoutMs: 5500 }
          ).catch(() => null),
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
            const title = decodeHtmlEntities(saavnMatch.name || saavnMatch.title || searchTitle);
            const artist = getJioSaavnArtists(saavnMatch);
            const durSec = Number(saavnMatch.duration || 0);
            return {
              category: "Music",
              reply: [
                `🎧 *YTMP3 Audio Match*`,
                ytMetaTitle ? `• Title: ${ytMetaTitle}${ytAuthor ? ` (${ytAuthor})` : ""}` : "",
                `• Matched Track: *${title}*`,
                `• Artist: ${artist}${durSec > 0 ? ` (${formatDuration(durSec)})` : ""}`,
                `• Format: High-Quality AAC Audio`,
                saavnMatch.url || saavnMatch.perma_url
                  ? `• Link: ${saavnMatch.url || saavnMatch.perma_url}`
                  : "",
              ]
                .filter(Boolean)
                .join("\n"),
              imageDataUrl: pickJioSaavnImageUrl(saavnMatch),
              audioDataUrl: streamUrl,
            };
          }
        }

        if (fullTrack) {
          const streamUrl = `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(
            fullTrack.id
          )}/stream`;
          return {
            category: "Music",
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
            imageDataUrl: pickAudiusArtworkUrl(fullTrack),
            audioDataUrl: streamUrl,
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
            reply: [
              `🎧 *Audio Catalog Match: ${track.trackName || searchTitle}*`,
              `• Artist: ${track.artistName || "Unknown"}`,
              `• Official Track: ${track.trackViewUrl || "N/A"}`,
            ].join("\n"),
            imageDataUrl: pickItunesArtworkUrl(track),
            audioDataUrl: track.previewUrl || undefined,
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
    const clip = await downloadTopVideo(rawArgs.trim());
    if (clip) {
      return {
        category: "Music",
        videoDataUrl: clip.dataUrl,
        reply: `📽️ *${clip.title}*`,
      };
    }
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
          `• Copyright Notice: Unlicensed YouTube MP4 downloads are restricted to respect creator rights and YouTube Terms of Service.`,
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
