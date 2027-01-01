import { evaluate } from "mathjs";
import { ENV, fetchWithTimeout } from "../../config/env.ts";
import { isSafePublicUrl } from "../../security/auth.ts";
import type { CommandContext, CommandResult } from "../types.ts";

// Films published this long ago are public domain (US rule: 96 years)
async function findPublicDomainMovie(title: string) {
  const words = title.replace(/[^\p{L}\p{N} ]/gu, " ").trim();
  if (!words) return null;
  const lastYear = new Date().getFullYear() - 96;
  try {
    const q = `title:(${words.toLowerCase()}) AND mediatype:movies AND collection:feature_films AND year:[1890 TO ${lastYear}]`;
    const res = await fetchWithTimeout(
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&sort[]=downloads+desc&rows=5&output=json`,
      { timeoutMs: 10000 }
    );
    const json = (await res.json()) as {
      response?: { docs?: { identifier: string; title: string; year: number }[] };
    };
    const wanted = words.toLowerCase().split(/\s+/).join(" ");
    for (const doc of json.response?.docs || []) {
      // Only a title that starts with what was asked, so a sequel or remake is not sent by mistake
      const found = String(doc.title).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();
      if (!found.replace(/^(the|a) /, "").startsWith(wanted.replace(/^(the|a) /, ""))) continue;
      const meta = (await (
        await fetchWithTimeout(`https://archive.org/metadata/${doc.identifier}`, { timeoutMs: 10000 })
      ).json()) as { files?: { name: string; size?: string }[] };
      const file = (meta.files || [])
        .filter((f) => f.name.endsWith(".mp4") && Number(f.size) > 5e6 && Number(f.size) < 900e6)
        .sort((a, b) => Number(a.size) - Number(b.size))[0];
      if (!file) continue;
      return {
        title: doc.title,
        year: doc.year,
        url: `https://archive.org/download/${doc.identifier}/${encodeURIComponent(file.name)}`,
        fileName: `${words}.mp4`,
        sizeMb: Math.round(Number(file.size) / 1e6),
      };
    }
  } catch {
    // Fall back to movie info
  }
  return null;
}

export async function handleInternetCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings } = ctx;
  const prefix = settings.prefix || ".";

  if (command === "calculate" || command === "calc" || command === "calculator") {
    if (!rawArgs) {
      return {
        category: "Internet",
        reply: `Usage: ${prefix}${command} <expression>\nExample: ${prefix}${command} sqrt(144) + (18 * 4) / 3`,
      };
    }
    try {
      const result = evaluate(rawArgs);
      return {
        category: "Internet",
        reply: `🧮 *Calculation*\n• Expression: \`${rawArgs}\`\n• Result: *${String(result)}*`,
      };
    } catch (err) {
      return {
        category: "Internet",
        status: "error",
        reply: `⚠️ Invalid expression: ${
          err instanceof Error ? err.message : "Cannot evaluate"
        }`,
      };
    }
  }

  if (command === "wiki" || command === "wikipedia") {
    if (!rawArgs) {
      return { category: "Internet", reply: `Usage: ${prefix}${command} <topic>` };
    }
    try {
      const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
        rawArgs.trim()
      )}`;
      const res = await fetchWithTimeout(url, {
        timeoutMs: 8000,
        headers: { "User-Agent": "ALADDIN-MD79/2.0" },
      });
      if (!res.ok) {
        return {
          category: "Internet",
          reply: `📚 No Wikipedia article found for "${rawArgs}".`,
        };
      }
      const data = (await res.json()) as {
        title?: string;
        description?: string;
        extract?: string;
        content_urls?: { desktop?: { page?: string } };
      };
      return {
        category: "Internet",
        reply: [
          `📖 *${data.title || rawArgs}*`,
          data.description ? `_${data.description}_` : "",
          "",
          data.extract || "No summary available.",
          data.content_urls?.desktop?.page
            ? `\n🔗 ${data.content_urls.desktop.page}`
            : "",
        ]
          .filter((l) => l !== "")
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ Wikipedia lookup failed: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "define") {
    if (!rawArgs) {
      return { category: "Internet", reply: `Usage: ${prefix}define <english word>` };
    }
    const word = rawArgs.trim().split(/\s+/)[0];
    try {
      const res = await fetchWithTimeout(
        `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
        { timeoutMs: 8000 }
      );
      if (!res.ok) {
        return {
          category: "Internet",
          reply: `📕 Word "${word}" not found in dictionary.`,
        };
      }
      const entries = (await res.json()) as Array<{
        word: string;
        phonetic?: string;
        meanings?: Array<{
          partOfSpeech: string;
          definitions: Array<{ definition: string; example?: string }>;
        }>;
      }>;
      const first = entries[0];
      const lines = (first.meanings || []).slice(0, 3).map((m) => {
        const def = m.definitions[0];
        return `• *(${m.partOfSpeech})* ${def.definition}${
          def.example ? `\n  _Ex: "${def.example}"_` : ""
        }`;
      });
      return {
        category: "Internet",
        reply: `📘 *${first.word}* ${first.phonetic || ""}\n\n${lines.join("\n")}`,
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ Dictionary service unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "weather") {
    if (!rawArgs) {
      return { category: "Internet", reply: `Usage: ${prefix}weather <city name>` };
    }
    try {
      const geoRes = await fetchWithTimeout(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
          rawArgs
        )}&count=1&language=en&format=json`,
        { timeoutMs: 8000 }
      );
      const geoData = (await geoRes.json()) as {
        results?: Array<{
          name: string;
          country: string;
          latitude: number;
          longitude: number;
        }>;
      };
      const place = geoData.results?.[0];
      if (!place) {
        return {
          category: "Internet",
          reply: `🌦️ Could not find city "${rawArgs}".`,
        };
      }
      const wRes = await fetchWithTimeout(
        `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code`,
        { timeoutMs: 8000 }
      );
      const wData = (await wRes.json()) as {
        current?: {
          temperature_2m: number;
          relative_humidity_2m: number;
          apparent_temperature: number;
          wind_speed_10m: number;
          weather_code: number;
        };
      };
      const c = wData.current;
      if (!c) throw new Error("Missing forecast data");
      return {
        category: "Internet",
        reply: [
          `🌤️ *Weather — ${place.name}, ${place.country}*`,
          `• Temperature: ${c.temperature_2m}°C (Feels like ${c.apparent_temperature}°C)`,
          `• Humidity: ${c.relative_humidity_2m}%`,
          `• Wind Speed: ${c.wind_speed_10m} km/h`,
          `• Source: Open-Meteo Live Forecast`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ Weather lookup failed: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "google") {
    if (!rawArgs) {
      return { category: "Internet", reply: `Usage: ${prefix}google <search query>` };
    }
    try {
      const ddgRes = await fetchWithTimeout(
        `https://api.duckduckgo.com/?q=${encodeURIComponent(
          rawArgs
        )}&format=json&no_html=1&skip_disambig=1`,
        { timeoutMs: 8000 }
      );
      const ddg = (await ddgRes.json()) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
      };
      const topics = (ddg.RelatedTopics || [])
        .filter((t) => t.Text && t.FirstURL)
        .slice(0, 4)
        .map((t, i) => `${i + 1}. ${t.Text}\n   ${t.FirstURL}`);

      if (ddg.AbstractText || topics.length > 0) {
        return {
          category: "Internet",
          reply: [
            `🔍 *Search Results: ${rawArgs}*`,
            ddg.AbstractText ? `\n${ddg.AbstractText}\n${ddg.AbstractURL || ""}` : "",
            topics.length > 0 ? `\n*Related Links:*\n${topics.join("\n")}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }
      // Fallback to Wikipedia search API for broader queries
      const wikiRes = await fetchWithTimeout(
        `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
          rawArgs
        )}&limit=5&namespace=0&format=json`,
        { timeoutMs: 8000 }
      );
      const wiki = (await wikiRes.json()) as [string, string[], string[], string[]];
      const titles = wiki[1] || [];
      const urls = wiki[3] || [];
      if (titles.length === 0) {
        return {
          category: "Internet",
          reply: `🔍 No instant web results found for "${rawArgs}".`,
        };
      }
      const list = titles.map((t, i) => `${i + 1}. *${t}*\n   ${urls[i]}`).join("\n");
      return {
        category: "Internet",
        reply: `🔍 *Web Results for "${rawArgs}"*\n\n${list}`,
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ Web search unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "news") {
    try {
      const q = rawArgs || "technology";
      const res = await fetchWithTimeout(
        `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(
          q
        )}&tags=story&hitsPerPage=5`,
        { timeoutMs: 8000 }
      );
      const data = (await res.json()) as {
        hits?: Array<{ title?: string; url?: string; author?: string; created_at?: string }>;
      };
      const hits = (data.hits || []).filter((h) => h.title);
      if (hits.length === 0) {
        return {
          category: "Internet",
          reply: `📰 No recent stories found for "${q}".`,
        };
      }
      const lines = hits.map(
        (h, i) =>
          `${i + 1}. *${h.title}*\n   ${h.url || `https://news.ycombinator.com`} (${String(
            h.created_at || ""
          ).slice(0, 10)})`
      );
      return {
        category: "Internet",
        reply: `🗞️ *Latest News (${q})*\n\n${lines.join("\n\n")}`,
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ News feed unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "movie") {
    if (!rawArgs) {
      return { category: "Internet", reply: `Usage: ${prefix}movie <movie or show title>` };
    }
    try {
      const free = await findPublicDomainMovie(rawArgs);
      if (free) {
        return {
          category: "Internet",
          fileDataUrl: free.url,
          fileName: free.fileName,
          reply: `🎬 *${free.title} (${free.year})*\n• Public domain film (Internet Archive)\n• Size: ${free.sizeMb} MB`,
        };
      }
      const links = [
        `• Trailer: https://www.youtube.com/results?search_query=${encodeURIComponent(`${rawArgs} trailer`)}`,
        `• Where to watch: https://www.justwatch.com/pk/search?q=${encodeURIComponent(rawArgs)}`,
      ];
      if (ENV.OMDB_API_KEY) {
        const res = await fetchWithTimeout(
          `https://www.omdbapi.com/?t=${encodeURIComponent(rawArgs)}&apikey=${encodeURIComponent(
            ENV.OMDB_API_KEY
          )}`,
          { timeoutMs: 8000 }
        );
        const m = (await res.json()) as Record<string, string>;
        if (m.Response === "True") {
          return {
            category: "Internet",
            reply: [
              `🎬 *${m.Title} (${m.Year})*`,
              `• Rating: ⭐ ${m.imdbRating}/10 | Runtime: ${m.Runtime}`,
              `• Genre: ${m.Genre}`,
              `• Director: ${m.Director}`,
              `• Cast: ${m.Actors}`,
              `• Plot: ${m.Plot}`,
              ...links,
            ].join("\n"),
          };
        }
      }
      // Free Apple iTunes Movie Search fallback (zero API key needed)
      const res = await fetchWithTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(
          rawArgs
        )}&media=movie&limit=2`,
        { timeoutMs: 8000 }
      );
      const data = (await res.json()) as {
        results?: Array<{
          trackName?: string;
          artistName?: string;
          releaseDate?: string;
          primaryGenreName?: string;
          longDescription?: string;
          trackViewUrl?: string;
        }>;
      };
      const film = data.results?.[0];
      if (!film) {
        return {
          category: "Internet",
          reply: [`🎬 *${rawArgs}*`, ...links].join("\n"),
        };
      }
      return {
        category: "Internet",
        reply: [
          `🎬 *${film.trackName}* (${String(film.releaseDate || "").slice(0, 4)})`,
          `• Director: ${film.artistName || "Unknown"}`,
          `• Genre: ${film.primaryGenreName || "Film"}`,
          `• Synopsis: ${(film.longDescription || "N/A").slice(0, 400)}`,
          `• Link: ${film.trackViewUrl || ""}`,
          ...links,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ Movie lookup unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "shorturl") {
    if (!rawArgs || !isSafePublicUrl(rawArgs.trim())) {
      return {
        category: "Internet",
        reply: `Usage: ${prefix}shorturl <valid https:// URL>`,
      };
    }
    try {
      const res = await fetchWithTimeout(
        `https://is.gd/create.php?format=simple&url=${encodeURIComponent(rawArgs.trim())}`,
        { timeoutMs: 8000 }
      );
      const short = (await res.text()).trim();
      if (!res.ok || !short.startsWith("http")) {
        throw new Error(short || "Shortener rejected URL");
      }
      return {
        category: "Internet",
        reply: `🔗 *Shortened URL*\n• Original: ${rawArgs.trim()}\n• Short Link: ${short}`,
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ URL shortener unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "currency" || command === "rate") {
    const parts = rawArgs.trim().split(/\s+/).filter(Boolean);
    if (parts.length < 2) {
      return {
        category: "Internet",
        reply: `Usage: ${prefix}currency <amount> <FROM> <TO>\nExample: ${prefix}currency 100 USD PKR`,
      };
    }
    let amount = 1;
    let from = "";
    let to = "";
    if (!Number.isNaN(Number(parts[0])) && parts.length >= 3) {
      amount = Number(parts[0]);
      from = parts[1].toUpperCase();
      to = parts[2].toUpperCase();
    } else {
      from = parts[0].toUpperCase();
      to = parts[1].toUpperCase();
    }
    try {
      const res = await fetchWithTimeout(
        `https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`,
        { timeoutMs: 8000 }
      );
      if (!res.ok) throw new Error(`Exchange API HTTP ${res.status}`);
      const data = (await res.json()) as {
        result?: string;
        rates?: Record<string, number>;
        time_last_update_utc?: string;
      };
      const rate = data.rates?.[to];
      if (!rate) {
        return {
          category: "Internet",
          reply: `💱 Currency code "${from}" or "${to}" not recognized. Use 3-letter ISO codes (e.g. USD, PKR, EUR, SAR, GBP).`,
        };
      }
      const converted = (amount * rate).toLocaleString("en-US", {
        maximumFractionDigits: 2,
      });
      return {
        category: "Internet",
        reply: [
          `💱 *Live Currency Exchange*`,
          `• ${amount} *${from}* = *${converted} ${to}*`,
          `• Rate: 1 ${from} = ${rate.toFixed(4)} ${to}`,
          `• Updated: ${data.time_last_update_utc || "Live"}`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ Currency service unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "crypto" || command === "coin") {
    const query = (rawArgs.trim() || "bitcoin").toLowerCase();
    const SYMBOL_MAP: Record<string, string> = {
      btc: "bitcoin",
      eth: "ethereum",
      sol: "solana",
      bnb: "binancecoin",
      doge: "dogecoin",
      xrp: "ripple",
      ton: "the-open-network",
      usdt: "tether",
      ada: "cardano",
      trx: "tron",
      ltc: "litecoin",
    };
    const coinId = SYMBOL_MAP[query] || query;
    try {
      const res = await fetchWithTimeout(
        `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(
          coinId
        )}&vs_currencies=usd,pkr,eur&include_24hr_change=true`,
        { timeoutMs: 8000 }
      );
      if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
      const data = (await res.json()) as Record<
        string,
        { usd?: number; pkr?: number; eur?: number; usd_24h_change?: number }
      >;
      const info = data[coinId];
      if (!info || info.usd === undefined) {
        return {
          category: "Internet",
          reply: `🪙 Coin "${rawArgs}" not found. Try \`${prefix}crypto btc\`, \`eth\`, \`sol\`, \`ton\`, or \`doge\`.`,
        };
      }
      const change = info.usd_24h_change ?? 0;
      const trend = change >= 0 ? `📈 +${change.toFixed(2)}%` : `📉 ${change.toFixed(2)}%`;
      return {
        category: "Internet",
        reply: [
          `🪙 *Crypto Price — ${coinId.toUpperCase()}*`,
          `• USD: *$${info.usd.toLocaleString("en-US", { maximumFractionDigits: 4 })}*`,
          info.pkr ? `• PKR: *Rs ${info.pkr.toLocaleString("en-US", { maximumFractionDigits: 2 })}*` : "",
          info.eur ? `• EUR: *€${info.eur.toLocaleString("en-US", { maximumFractionDigits: 4 })}*` : "",
          `• 24h Change: ${trend}`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ Crypto feed unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "github" || command === "gh") {
    const username = rawArgs.trim().replace(/^@/, "");
    if (!username) {
      return {
        category: "Internet",
        reply: `Usage: ${prefix}github <username>\nExample: ${prefix}github torvalds`,
      };
    }
    try {
      const res = await fetchWithTimeout(
        `https://api.github.com/users/${encodeURIComponent(username)}`,
        {
          timeoutMs: 8000,
          headers: { "User-Agent": "ALADDIN-MD79/2.0" },
        }
      );
      if (!res.ok) {
        return {
          category: "Internet",
          reply: `🐙 GitHub profile "${username}" not found.`,
        };
      }
      const u = (await res.json()) as {
        login?: string;
        name?: string;
        bio?: string;
        public_repos?: number;
        followers?: number;
        following?: number;
        location?: string;
        html_url?: string;
      };
      return {
        category: "Internet",
        reply: [
          `🐙 *GitHub Profile — ${u.name || u.login}* (@${u.login})`,
          u.bio ? `• Bio: ${u.bio}` : "",
          `• Public Repos: *${u.public_repos ?? 0}*`,
          `• Followers: *${u.followers ?? 0}* | Following: *${u.following ?? 0}*`,
          u.location ? `• Location: ${u.location}` : "",
          `• Profile: ${u.html_url}`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Internet",
        reply: `⚠️ GitHub lookup failed: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "time" || command === "worldclock") {
    const query = rawArgs.trim() || "Islamabad";
    try {
      let timeZone = "";
      let placeLabel = query;

      // First try direct IANA timezone like Asia/Karachi or UTC
      if (query.includes("/") || query.toUpperCase() === "UTC") {
        try {
          new Intl.DateTimeFormat("en-US", { timeZone: query }).format(new Date());
          timeZone = query;
        } catch {
          timeZone = "";
        }
      }

      if (!timeZone) {
        const geoRes = await fetchWithTimeout(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
            query
          )}&count=1&language=en&format=json`,
          { timeoutMs: 8000 }
        );
        const geo = (await geoRes.json()) as {
          results?: Array<{ name: string; country?: string; timezone?: string }>;
        };
        const hit = geo.results?.[0];
        if (!hit || !hit.timezone) {
          return {
            category: "Internet",
            status: "error",
            reply: `🕒 Could not find timezone for "${query}". Try a city name like "Lahore", "London", or "Dubai".`,
          };
        }
        timeZone = hit.timezone;
        placeLabel = hit.country ? `${hit.name}, ${hit.country}` : hit.name;
      }

      const now = new Date();
      const formatted = new Intl.DateTimeFormat("en-US", {
        timeZone,
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        timeZoneName: "short",
      }).format(now);

      return {
        category: "Internet",
        reply: [
          `🕒 *World Clock — ${placeLabel}*`,
          `• Local Time: *${formatted}*`,
          `• Timezone ID: \`${timeZone}\``,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Internet",
        status: "error",
        reply: `⚠️ World clock lookup failed: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  return null;
}
