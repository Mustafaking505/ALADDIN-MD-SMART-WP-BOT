import crypto from "node:crypto";
import QRCode from "qrcode";
import sharp from "sharp";
import { ENV, fetchWithTimeout } from "../../config/env.ts";
import { isSafePublicUrl } from "../../security/auth.ts";
import { generateFreeAiImage } from "../../services/freeImageGen.ts";
import { formatGeminiError, generateAiText } from "../../services/gemini.ts";
import type { CommandContext, CommandResult } from "../types.ts";

// Temporary Mail session store per user phone (Mail.tm + GuerrillaMail)
const tempMailSessions = new Map<
  string,
  {
    provider: "mail.tm" | "guerrillamail";
    address: string;
    token: string;
    createdAt: number;
  }
>();

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\r?\n/g, " ").trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w.slice(0, maxChars);
    else if (cur.length + 1 + w.length <= maxChars) cur += ` ${w}`;
    else {
      lines.push(cur);
      cur = w.slice(0, maxChars);
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

async function svgToJpegDataUrl(svg: string): Promise<string> {
  const buf = await sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer();
  return `data:image/jpeg;base64,${buf.toString("base64")}`;
}

async function fetchImageAsDataUrl(url: string): Promise<string | null> {
  if (!isSafePublicUrl(url)) return null;
  try {
    const res = await fetchWithTimeout(url, {
      timeoutMs: 12000,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; ALADDIN-MD79/2.3)",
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

export async function handleMegaHeavy40Command(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, attachment, user } = ctx;
  const prefix = settings.prefix || ".";

  // 1. .fx <amount> <FROM> <TO>
  if (command === "fx") {
    const parts = rawArgs.trim().toUpperCase().split(/\s+/).filter(Boolean);
    const amount = Number(parts[0]) || 1;
    const from = (parts[1] || "USD").replace(/[^A-Z]/g, "").slice(0, 3) || "USD";
    const to = (parts[2] || "PKR").replace(/[^A-Z]/g, "").slice(0, 3) || "PKR";
    if (!rawArgs.trim()) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `💱 *Live Currency Converter*\nUsage: \`${prefix}fx <amount> <FROM> <TO>\`\nExample: \`${prefix}fx 100 USD PKR\``,
      };
    }
    try {
      const res = await fetchWithTimeout(`https://open.er-api.com/v6/latest/${from}`, {
        timeoutMs: 8000,
      });
      const json = (await res.json()) as {
        result?: string;
        rates?: Record<string, number>;
        time_last_update_utc?: string;
      };
      const rate = json.rates?.[to];
      if (!rate) {
        return {
          category: "Mega Pro",
          status: "error",
          reply: `💱 Unknown currency code (${from} → ${to}). Use standard 3-letter codes like USD, PKR, EUR, GBP, AED, SAR, INR.`,
        };
      }
      const converted = (amount * rate).toLocaleString("en-US", { maximumFractionDigits: 2 });
      return {
        category: "Mega Pro",
        reply: [
          `💱 *Live Forex Conversion*`,
          `• *${amount.toLocaleString()} ${from}* = *${converted} ${to}*`,
          `• 1 ${from} = ${rate.toFixed(4)} ${to}`,
          `• Updated: ${json.time_last_update_utc || "Live"}`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Forex API error: ${err instanceof Error ? err.message : "Network error"}`,
      };
    }
  }

  // 2. .stocks <symbol>
  if (command === "stocks") {
    const sym = (rawArgs.trim().split(/\s+/)[0] || "NVDA").toUpperCase();
    try {
      const res = await fetchWithTimeout(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
          sym
        )}?interval=1d&range=5d`,
        {
          timeoutMs: 8000,
          headers: { "User-Agent": "Mozilla/5.0" },
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        chart?: {
          result?: Array<{
            meta?: {
              symbol?: string;
              currency?: string;
              exchangeName?: string;
              regularMarketPrice?: number;
              chartPreviousClose?: number;
              regularMarketDayHigh?: number;
              regularMarketDayLow?: number;
            };
          }>;
        };
      };
      const meta = json.chart?.result?.[0]?.meta;
      if (!meta || meta.regularMarketPrice === undefined) {
        return {
          category: "Mega Pro",
          status: "error",
          reply: `📈 Ticker \`${sym}\` not found. Try AAPL, TSLA, NVDA, MSFT, BTC-USD, or OGDC.KA.`,
        };
      }
      const prev = meta.chartPreviousClose || meta.regularMarketPrice;
      const diff = meta.regularMarketPrice - prev;
      const pct = prev ? (diff / prev) * 100 : 0;
      const arrow = diff >= 0 ? "🟢 ▲" : "🔴 ▼";
      return {
        category: "Mega Pro",
        reply: [
          `📈 *Live Market Quote: ${meta.symbol}*`,
          `• Exchange: ${meta.exchangeName || "Global"} (${meta.currency || "USD"})`,
          `• Price: *${meta.regularMarketPrice.toFixed(2)} ${meta.currency || ""}*`,
          `• Change: ${arrow} ${diff >= 0 ? "+" : ""}${diff.toFixed(2)} (${pct.toFixed(2)}%)`,
          meta.regularMarketDayHigh
            ? `• Day Range: ${meta.regularMarketDayLow?.toFixed(2)} – ${meta.regularMarketDayHigh.toFixed(2)}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Market lookup failed: ${err instanceof Error ? err.message : "Network error"}`,
      };
    }
  }

  // 3. .gold
  if (command === "gold") {
    try {
      const [goldRes, silverRes, fxRes] = await Promise.all([
        fetchWithTimeout("https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=1d&range=1d", {
          timeoutMs: 8000,
          headers: { "User-Agent": "Mozilla/5.0" },
        }),
        fetchWithTimeout("https://query1.finance.yahoo.com/v8/finance/chart/SI=F?interval=1d&range=1d", {
          timeoutMs: 8000,
          headers: { "User-Agent": "Mozilla/5.0" },
        }).catch(() => null),
        fetchWithTimeout("https://open.er-api.com/v6/latest/USD", { timeoutMs: 8000 }).catch(() => null),
      ]);
      const gJson = (await goldRes.json()) as {
        chart?: { result?: Array<{ meta?: { regularMarketPrice?: number } }> };
      };
      const ozUsd = gJson.chart?.result?.[0]?.meta?.regularMarketPrice;
      if (!ozUsd) throw new Error("Gold price unavailable");
      const sJson = silverRes?.ok
        ? ((await silverRes.json()) as {
            chart?: { result?: Array<{ meta?: { regularMarketPrice?: number } }> };
          })
        : null;
      const silverOzUsd = sJson?.chart?.result?.[0]?.meta?.regularMarketPrice;
      const fxJson = fxRes?.ok
        ? ((await fxRes.json()) as { rates?: Record<string, number> })
        : null;
      const pkrRate = fxJson?.rates?.PKR || 278.5;
      const perGramUsd = ozUsd / 31.1035;
      const perTolaUsd = perGramUsd * 11.6638;
      return {
        category: "Mega Pro",
        reply: [
          `🪙 *Live Gold & Silver Bullion Rates*`,
          `• *Gold (24K) / Ounce:* $${ozUsd.toFixed(2)}`,
          `• *Gold (24K) / Gram:* $${perGramUsd.toFixed(2)} (₨ ${Math.round(
            perGramUsd * pkrRate
          ).toLocaleString()})`,
          `• *Gold (24K) / Tola:* $${perTolaUsd.toFixed(2)} (₨ ${Math.round(
            perTolaUsd * pkrRate
          ).toLocaleString()})`,
          silverOzUsd
            ? `• *Silver / Ounce:* $${silverOzUsd.toFixed(2)} (₨ ${Math.round(
                (silverOzUsd / 31.1035) * 11.6638 * pkrRate
              ).toLocaleString()} / Tola)`
            : "",
          `• *FX Reference:* 1 USD = ₨ ${pkrRate.toFixed(2)}`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Bullion feed unavailable: ${err instanceof Error ? err.message : "Error"}`,
      };
    }
  }

  // 4. .bins <6-digit BIN>
  if (command === "bins") {
    const bin = rawArgs.replace(/\D/g, "").slice(0, 8);
    if (bin.length < 6) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `💳 *Bank Card BIN Inspector*\nUsage: \`${prefix}bins <first 6-8 digits>\`\nExample: \`${prefix}bins 457173\``,
      };
    }
    try {
      const res = await fetchWithTimeout(`https://lookup.binlist.net/${bin}`, {
        timeoutMs: 8000,
        headers: { "Accept-Version": "3" },
      });
      if (!res.ok) {
        return {
          category: "Mega Pro",
          status: "error",
          reply: `💳 BIN \`${bin}\` not found or rate-limited (HTTP ${res.status}).`,
        };
      }
      const d = (await res.json()) as {
        scheme?: string;
        type?: string;
        brand?: string;
        country?: { name?: string; emoji?: string; currency?: string };
        bank?: { name?: string; city?: string; url?: string };
      };
      return {
        category: "Mega Pro",
        reply: [
          `💳 *BIN Lookup: ${bin}*`,
          `• Network: ${(d.scheme || "N/A").toUpperCase()} (${d.brand || d.type || "Standard"})`,
          `• Type: ${(d.type || "N/A").toUpperCase()}`,
          `• Country: ${d.country?.emoji || ""} ${d.country?.name || "Unknown"} (${
            d.country?.currency || "-"
          })`,
          `• Issuing Bank: ${d.bank?.name || "Unknown"}${d.bank?.city ? `, ${d.bank.city}` : ""}`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ BIN lookup error: ${err instanceof Error ? err.message : "Network error"}`,
      };
    }
  }

  // 5. .tempemail
  if (command === "tempemail" || command === "tempmail") {
    try {
      // 1. Try Mail.tm first if active domains exist
      try {
        const domRes = await fetchWithTimeout("https://api.mail.tm/domains", { timeoutMs: 3200 });
        if (domRes.ok) {
          const domJson = (await domRes.json()) as { "hydra:member"?: Array<{ domain: string }> };
          const domain = domJson["hydra:member"]?.[0]?.domain;
          if (domain) {
            const userSlug = `ald${crypto.randomBytes(4).toString("hex")}`;
            const address = `${userSlug}@${domain}`;
            const password = crypto.randomBytes(10).toString("hex");
            const regRes = await fetchWithTimeout("https://api.mail.tm/accounts", {
              method: "POST",
              timeoutMs: 3500,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ address, password }),
            });
            if (regRes.ok) {
              const tokRes = await fetchWithTimeout("https://api.mail.tm/token", {
                method: "POST",
                timeoutMs: 3500,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ address, password }),
              });
              const tokJson = (await tokRes.json()) as { token?: string };
              if (tokJson.token) {
                tempMailSessions.set(user.phone, {
                  provider: "mail.tm",
                  address,
                  token: tokJson.token,
                  createdAt: Date.now(),
                });
                return {
                  category: "Mega Pro",
                  reply: [
                    `📧 *Disposable Temp Email Active!*`,
                    `• Email: \`${address}\``,
                    `• Check Inbox anytime: \`${prefix}readmail\``,
                    `• Tip: Use this email for quick signups or OTP checks without exposing your personal inbox.`,
                  ].join("\n"),
                };
              }
            }
          }
        }
      } catch {
        // Fallback to GuerrillaMail
      }

      // 2. Reliable GuerrillaMail API
      const gmRes = await fetchWithTimeout(
        "https://api.guerrillamail.com/ajax.php?f=get_email_address&lang=en",
        {
          timeoutMs: 5500,
          headers: { "User-Agent": "ALADDIN-MD79/2.3" },
        }
      );
      if (!gmRes.ok) throw new Error(`Temp mail HTTP ${gmRes.status}`);
      const gmJson = (await gmRes.json()) as { email_addr?: string; sid_token?: string };
      if (!gmJson.email_addr || !gmJson.sid_token) {
        throw new Error("No temp email address returned");
      }

      tempMailSessions.set(user.phone, {
        provider: "guerrillamail",
        address: gmJson.email_addr,
        token: gmJson.sid_token,
        createdAt: Date.now(),
      });

      return {
        category: "Mega Pro",
        reply: [
          `📧 *Disposable Temp Email Active!*`,
          `• Email: \`${gmJson.email_addr}\``,
          `• Check Inbox anytime: \`${prefix}readmail\``,
          `• Tip: Use this email for quick signups or OTP checks without exposing your personal inbox.`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Temp mail service busy: ${err instanceof Error ? err.message : "Try again"}`,
      };
    }
  }

  // 6. .readmail
  if (command === "readmail") {
    const sess = tempMailSessions.get(user.phone);
    if (!sess) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `📭 You have no active temp inbox yet. Generate one first with \`${prefix}tempemail\`.`,
      };
    }
    try {
      if (sess.provider === "guerrillamail") {
        const gmListRes = await fetchWithTimeout(
          `https://api.guerrillamail.com/ajax.php?f=get_email_list&offset=0&sid_token=${encodeURIComponent(
            sess.token
          )}`,
          {
            timeoutMs: 6000,
            headers: { "User-Agent": "ALADDIN-MD79/2.3" },
          }
        );
        const gmList = (await gmListRes.json()) as {
          list?: Array<{
            mail_id?: string | number;
            mail_from?: string;
            mail_subject?: string;
            mail_excerpt?: string;
          }>;
        };
        const items = gmList.list || [];
        if (items.length === 0) {
          return {
            category: "Mega Pro",
            reply: `📭 Inbox \`${sess.address}\` is currently empty. Send a test email or OTP there and run \`${prefix}readmail\` again.`,
          };
        }
        const list = items
          .slice(0, 5)
          .map(
            (m, i) =>
              `${i + 1}. *${m.mail_subject || "(No Subject)"}*\n   From: ${
                m.mail_from || "Unknown"
              }\n   Preview: ${(m.mail_excerpt || "").slice(0, 140)}`
          )
          .join("\n\n");
        return {
          category: "Mega Pro",
          reply: `📬 *Inbox: ${sess.address}*\n\n${list}`,
        };
      }

      const msgRes = await fetchWithTimeout("https://api.mail.tm/messages", {
        timeoutMs: 6000,
        headers: { Authorization: `Bearer ${sess.token}` },
      });
      const data = (await msgRes.json()) as {
        "hydra:member"?: Array<{
          id: string;
          from?: { address?: string; name?: string };
          subject?: string;
          intro?: string;
          createdAt?: string;
        }>;
      };
      const items = data["hydra:member"] || [];
      if (items.length === 0) {
        return {
          category: "Mega Pro",
          reply: `📭 Inbox \`${sess.address}\` is currently empty. Send a test email or OTP there and run \`${prefix}readmail\` again.`,
        };
      }
      const list = items
        .slice(0, 5)
        .map(
          (m, i) =>
            `${i + 1}. *${m.subject || "(No Subject)"}*\n   From: ${
              m.from?.address || "Unknown"
            }\n   Preview: ${(m.intro || "").slice(0, 140)}`
        )
        .join("\n\n");
      return {
        category: "Mega Pro",
        reply: `📬 *Inbox: ${sess.address}*\n\n${list}`,
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Could not read temp inbox: ${err instanceof Error ? err.message : "Error"}`,
      };
    }
  }

  // 7. .wayback <url>
  if (command === "wayback") {
    const target = rawArgs.trim();
    if (!target || !isSafePublicUrl(target.startsWith("http") ? target : `https://${target}`)) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🕰️ *Wayback Machine Archive*\nUsage: \`${prefix}wayback <domain or URL>\`\nExample: \`${prefix}wayback openai.com\``,
      };
    }
    try {
      const res = await fetchWithTimeout(
        `https://archive.org/wayback/available?url=${encodeURIComponent(target)}`,
        { timeoutMs: 8000 }
      );
      const data = (await res.json()) as {
        archived_snapshots?: {
          closest?: { available?: boolean; url?: string; timestamp?: string; status?: string };
        };
      };
      const snap = data.archived_snapshots?.closest;
      if (!snap?.available || !snap.url) {
        return {
          category: "Mega Pro",
          reply: `🕰️ No Wayback Machine snapshot found for \`${target}\`.`,
        };
      }
      const ts = snap.timestamp || "";
      const dateFmt =
        ts.length >= 8 ? `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}` : ts;
      return {
        category: "Mega Pro",
        reply: [
          `🕰️ *Wayback Machine Snapshot Found*`,
          `• Target: ${target}`,
          `• Snapshot Date: *${dateFmt}*`,
          `• Archive URL: ${snap.url}`,
        ].join("\n"),
        ctaButton: { label: "VIEW ARCHIVE", url: snap.url },
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Wayback lookup error: ${err instanceof Error ? err.message : "Network error"}`,
      };
    }
  }

  // 8. .shortlink <url>
  if (command === "shortlink") {
    const target = rawArgs.trim();
    if (!target || !isSafePublicUrl(target)) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🔗 *Pro Link Shortener*\nUsage: \`${prefix}shortlink <https://...>\``,
      };
    }
    try {
      const res = await fetchWithTimeout(
        `https://tinyurl.com/api-create.php?url=${encodeURIComponent(target)}`,
        { timeoutMs: 8000 }
      );
      const short = (await res.text()).trim();
      if (!res.ok || !short.startsWith("http")) throw new Error("Shortener busy");
      return {
        category: "Mega Pro",
        reply: `🔗 *Shortened URL Ready*\n• Short: ${short}\n• Original: ${target}`,
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ URL shortener failed: ${err instanceof Error ? err.message : "Error"}`,
      };
    }
  }

  // 9. .unshort <short-url>
  if (command === "unshort") {
    const target = rawArgs.trim();
    if (!target || !isSafePublicUrl(target)) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🔎 *Link Unshortener & Safety Inspector*\nUsage: \`${prefix}unshort <https://tinyurl.com/...>\``,
      };
    }
    try {
      const res = await fetchWithTimeout(target, {
        method: "HEAD",
        timeoutMs: 8000,
        redirect: "follow",
        headers: { "User-Agent": "ALADDIN-MD79/2.3" },
      });
      return {
        category: "Mega Pro",
        reply: [
          `🔎 *Expanded Final Destination*`,
          `• Short URL: ${target}`,
          `• Final URL: *${res.url || target}*`,
          `• HTTP Status: ${res.status}`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Could not resolve URL: ${err instanceof Error ? err.message : "Network error"}`,
      };
    }
  }

  // 10. .ssweb <url>
  if (command === "ssweb") {
    const rawUrl = rawArgs.trim();
    const fullUrl = rawUrl && !/^https?:\/\//i.test(rawUrl) ? `https://${rawUrl}` : rawUrl;
    if (!fullUrl || !isSafePublicUrl(fullUrl)) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🖥️ *Live Website Screenshot*\nUsage: \`${prefix}ssweb <https://example.com>\``,
      };
    }
    // thum.io takes the target URL as-is; an encoded one is rejected with 400
    const imgData =
      (await fetchImageAsDataUrl(
        `https://image.thum.io/get/width/1280/crop/800/noanimate/${new URL(fullUrl).href}`
      )) ||
      (await fetchImageAsDataUrl(
        `https://s0.wp.com/mshots/v1/${encodeURIComponent(fullUrl)}?w=1280`
      ));
    if (!imgData) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Website screenshot service timed out for ${fullUrl}. Check the domain and try again.`,
      };
    }
    return {
      category: "Mega Pro",
      imageDataUrl: imgData,
      reply: `🖥️ *Live Website Capture*\n• Target: ${fullUrl}`,
    };
  }

  // 11. .wallpaper <topic>
  if (command === "wallpaper") {
    const topic = rawArgs.trim() || "emerald neon dark mountain landscape";
    try {
      const gen = await generateFreeAiImage(
        `ultra HD 4K mobile and desktop wallpaper, ${topic}, dramatic cinematic lighting, crisp obsidian & emerald reflections, no text`
      );
      return {
        category: "Mega Pro",
        imageDataUrl: gen.dataUrl,
        reply: `🖼️ *HD Wallpaper Ready*\n• Theme: _${topic}_\n• Engine: ${gen.provider}`,
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Wallpaper generator busy: ${formatGeminiError(err)}`,
      };
    }
  }

  // 12–20. Studio Card PNG Generators (Zero API dependency — instant Sharp SVG)
  if (
    command === "quote" ||
    command === "tweet" ||
    command === "ytcard" ||
    command === "spotifycard" ||
    command === "idvip" ||
    command === "certificate" ||
    command === "newspaper" ||
    command === "wanted2" ||
    command === "glitchtext"
  ) {
    if (!rawArgs.trim() && command !== "idvip" && command !== "quote") {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🎨 Usage: \`${prefix}${command} <title | subtitle or author>\``,
      };
    }
    const defaultQuotes = [
      "Silence is the sharpest power when your results speak first. | ALADDIN MD79",
      "Build in private, strike like thunder, shine like emerald. | TEAM 7T9",
      "Discipline beats luck every single day of the year. | MUSTAFA KING",
      "Real kings never chase attention — they command respect. | ALADDIN MD79",
    ];
    const pickedDefaultQuote =
      defaultQuotes[Math.floor(Math.random() * defaultQuotes.length)];
    const effectiveRaw =
      rawArgs.trim() ||
      (command === "quote" ? pickedDefaultQuote : `${user.name} | TEAM 7T9 VIP`);
    const [p1Raw, p2Raw] = effectiveRaw
      .split("|")
      .map((s) => s.trim());
    const main = p1Raw || user.name;
    const sub = p2Raw || user.name;

    if (command === "quote") {
      const lines = wrapLines(main, 30, 5);
      const svg = `<svg width="1080" height="1080" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#020a08"/><stop offset="100%" stop-color="#064e3b"/></linearGradient></defs>
        <rect width="1080" height="1080" fill="url(#bg)"/>
        <rect x="48" y="48" width="984" height="984" rx="44" fill="none" stroke="#20c997" stroke-width="4" opacity="0.6"/>
        <text x="120" y="210" fill="#20c997" font-family="serif" font-size="140" font-weight="bold">“</text>
        ${lines
          .map(
            (l, i) =>
              `<text x="540" y="${390 + i * 74}" text-anchor="middle" fill="#ecfdf5" font-family="sans-serif" font-size="52" font-weight="800">${escapeXml(
                l
              )}</text>`
          )
          .join("")}
        <line x1="360" y1="810" x2="720" y2="810" stroke="#20c997" stroke-width="3"/>
        <text x="540" y="880" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="34" font-weight="700">— ${escapeXml(
          sub.toUpperCase()
        )}</text>
        <text x="540" y="960" text-anchor="middle" fill="#34d399" opacity="0.6" font-family="sans-serif" font-size="22" letter-spacing="4">ALADDIN MD79 STUDIO</text>
      </svg>`;
      return {
        category: "Mega Pro",
        imageDataUrl: await svgToJpegDataUrl(svg),
        reply: `💎 *Quote Poster Generated*`,
      };
    }

    if (command === "tweet") {
      const handle = p2Raw ? `@${sub.replace(/^@/, "")}` : `@${user.name.replace(/\s+/g, "").toLowerCase()}`;
      const bodyText = p2Raw ? main : main;
      const lines = wrapLines(bodyText, 38, 4);
      const svg = `<svg width="1080" height="620" xmlns="http://www.w3.org/2000/svg">
        <rect width="1080" height="620" fill="#090d11"/>
        <rect x="44" y="44" width="992" height="532" rx="34" fill="#111820" stroke="#1f2d3a" stroke-width="3"/>
        <circle cx="132" cy="140" r="46" fill="#064e3b" stroke="#20c997" stroke-width="4"/>
        <text x="132" y="156" text-anchor="middle" fill="#ecfdf5" font-family="sans-serif" font-size="38" font-weight="900">${escapeXml(
          handle[1]?.toUpperCase() || "A"
        )}</text>
        <text x="205" y="132" fill="#ffffff" font-family="sans-serif" font-size="32" font-weight="800">${escapeXml(
          handle.replace("@", "").toUpperCase()
        )} ✓</text>
        <text x="205" y="170" fill="#64748b" font-family="sans-serif" font-size="24">${escapeXml(
          handle
        )}</text>
        ${lines
          .map(
            (l, i) =>
              `<text x="90" y="${265 + i * 56}" fill="#f1f5f9" font-family="sans-serif" font-size="38" font-weight="600">${escapeXml(
                l
              )}</text>`
          )
          .join("")}
        <line x1="90" y1="490" x2="990" y2="490" stroke="#1e293b" stroke-width="2"/>
        <text x="90" y="538" fill="#20c997" font-family="sans-serif" font-size="24" font-weight="700">💬 4.2K   🔁 18.9K   ❤️ 94.1K   ✦ ALADDIN MD79</text>
      </svg>`;
      return {
        category: "Mega Pro",
        imageDataUrl: await svgToJpegDataUrl(svg),
        reply: `🐦 *X/Twitter Card Generated*`,
      };
    }

    if (command === "ytcard") {
      const titleLines = wrapLines(main, 28, 2);
      const svg = `<svg width="1280" height="720" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="yt" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#040807"/><stop offset="100%" stop-color="#064e3b"/></linearGradient></defs>
        <rect width="1280" height="720" fill="url(#yt)"/>
        <rect x="44" y="44" width="1192" height="632" rx="34" fill="none" stroke="#20c997" stroke-width="4" opacity="0.5"/>
        <rect x="92" y="100" width="220" height="52" rx="14" fill="#ef4444"/>
        <text x="202" y="135" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="26" font-weight="900">▶ PREMIERE</text>
        ${titleLines
          .map(
            (l, i) =>
              `<text x="92" y="${290 + i * 90}" fill="#ffffff" font-family="sans-serif" font-size="68" font-weight="900">${escapeXml(
                l
              )}</text>`
          )
          .join("")}
        <text x="92" y="520" fill="#6ee7b7" font-family="sans-serif" font-size="34" font-weight="700">📺 ${escapeXml(
          sub
        )} · 4K ULTRA HD</text>
        <rect x="92" y="575" width="1096" height="12" rx="6" fill="#134e4a"/>
        <rect x="92" y="575" width="740" height="12" rx="6" fill="#ef4444"/>
      </svg>`;
      return {
        category: "Mega Pro",
        imageDataUrl: await svgToJpegDataUrl(svg),
        reply: `📺 *YouTube Viral Card Generated*`,
      };
    }

    if (command === "spotifycard") {
      const svg = `<svg width="1080" height="620" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="sp" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#02150f"/><stop offset="100%" stop-color="#0b3b2c"/></linearGradient></defs>
        <rect width="1080" height="620" fill="url(#sp)"/>
        <rect x="64" y="90" width="260" height="260" rx="28" fill="#064e3b" stroke="#20c997" stroke-width="5"/>
        <text x="194" y="245" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="96">🎵</text>
        <text x="370" y="175" fill="#20c997" font-family="sans-serif" font-size="24" font-weight="800" letter-spacing="4">NOW PLAYING</text>
        <text x="370" y="245" fill="#ffffff" font-family="sans-serif" font-size="52" font-weight="900">${escapeXml(
          main.slice(0, 22)
        )}</text>
        <text x="370" y="305" fill="#a7f3d0" font-family="sans-serif" font-size="32">${escapeXml(
          sub.slice(0, 30)
        )}</text>
        <rect x="64" y="430" width="952" height="12" rx="6" fill="#064e3b"/>
        <rect x="64" y="430" width="590" height="12" rx="6" fill="#20c997"/>
        <text x="64" y="485" fill="#6ee7b7" font-family="sans-serif" font-size="24">1:48</text>
        <text x="955" y="485" fill="#6ee7b7" font-family="sans-serif" font-size="24">3:29</text>
        <text x="540" y="555" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="34" font-weight="800">⏮     ⏸     ⏭</text>
      </svg>`;
      return {
        category: "Mega Pro",
        imageDataUrl: await svgToJpegDataUrl(svg),
        reply: `🎧 *Spotify Music Card Generated*`,
      };
    }

    if (command === "idvip") {
      const serial = crypto.randomBytes(3).toString("hex").toUpperCase();
      const svg = `<svg width="1080" height="660" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="vip" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#020b09"/><stop offset="55%" stop-color="#064e3b"/><stop offset="100%" stop-color="#031410"/></linearGradient></defs>
        <rect width="1080" height="660" fill="url(#vip)"/>
        <rect x="34" y="34" width="1012" height="592" rx="36" fill="none" stroke="#fbbf24" stroke-width="5"/>
        <text x="86" y="122" fill="#fbbf24" font-family="sans-serif" font-size="34" font-weight="900" letter-spacing="4">👑 TEAM 7T9 · VIP ACCESS PASS</text>
        <text x="86" y="255" fill="#ffffff" font-family="sans-serif" font-size="60" font-weight="900">${escapeXml(
          main.toUpperCase().slice(0, 22)
        )}</text>
        <text x="86" y="325" fill="#6ee7b7" font-family="sans-serif" font-size="34" font-weight="700">ROLE: ${escapeXml(
          sub.toUpperCase().slice(0, 28)
        )}</text>
        <text x="86" y="425" fill="#d1fae5" font-family="monospace" font-size="28">CARD ID: ALD-7T9-${serial}</text>
        <text x="86" y="475" fill="#d1fae5" font-family="monospace" font-size="28">HOLDER: +${escapeXml(
          user.phone
        )}</text>
        <rect x="770" y="390" width="210" height="170" rx="20" fill="#021f17" stroke="#20c997" stroke-width="3"/>
        <text x="875" y="492" text-anchor="middle" fill="#20c997" font-family="sans-serif" font-size="48" font-weight="900">VVIP</text>
      </svg>`;
      return {
        category: "Mega Pro",
        imageDataUrl: await svgToJpegDataUrl(svg),
        reply: `🪪 *Team 7T9 VIP ID Card Issued* (\`ALD-7T9-${serial}\`)`,
      };
    }

    if (command === "certificate") {
      const svg = `<svg width="1280" height="900" xmlns="http://www.w3.org/2000/svg">
        <rect width="1280" height="900" fill="#04110e"/>
        <rect x="36" y="36" width="1208" height="828" rx="22" fill="none" stroke="#fbbf24" stroke-width="8"/>
        <rect x="56" y="56" width="1168" height="788" rx="16" fill="none" stroke="#20c997" stroke-width="2"/>
        <text x="640" y="175" text-anchor="middle" fill="#fbbf24" font-family="serif" font-size="56" font-weight="bold" letter-spacing="6">CERTIFICATE OF EXCELLENCE</text>
        <text x="640" y="255" text-anchor="middle" fill="#a7f3d0" font-family="sans-serif" font-size="28">THIS HONOR IS PROUDLY PRESENTED TO</text>
        <text x="640" y="385" text-anchor="middle" fill="#ffffff" font-family="serif" font-size="78" font-weight="bold">${escapeXml(
          main.slice(0, 24)
        )}</text>
        <line x1="280" y1="420" x2="1000" y2="420" stroke="#20c997" stroke-width="3"/>
        <text x="640" y="510" text-anchor="middle" fill="#ecfdf5" font-family="sans-serif" font-size="36" font-weight="600">${escapeXml(
          sub.slice(0, 48)
        )}</text>
        <text x="640" y="720" text-anchor="middle" fill="#fbbf24" font-family="sans-serif" font-size="28" font-weight="700">VERIFIED BY ALADDIN MD79 · TEAM 7T9</text>
      </svg>`;
      return {
        category: "Mega Pro",
        imageDataUrl: await svgToJpegDataUrl(svg),
        reply: `🏆 *Official Certificate Generated*`,
      };
    }

    if (command === "newspaper") {
      const headLines = wrapLines(main.toUpperCase(), 24, 2);
      const subLines = wrapLines(p2Raw ? sub : `Exclusive report verified by ${user.name} via Team 7T9.`, 44, 3);
      const svg = `<svg width="1080" height="1080" xmlns="http://www.w3.org/2000/svg">
        <rect width="1080" height="1080" fill="#f3ebd8"/>
        <rect x="40" y="40" width="1000" height="1000" fill="none" stroke="#1c1917" stroke-width="6"/>
        <text x="540" y="130" text-anchor="middle" fill="#1c1917" font-family="serif" font-size="64" font-weight="900">THE ALADDIN CHRONICLE</text>
        <line x1="70" y1="160" x2="1010" y2="160" stroke="#1c1917" stroke-width="4"/>
        <rect x="70" y="185" width="940" height="58" fill="#991b1b"/>
        <text x="540" y="226" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="32" font-weight="900" letter-spacing="6">BREAKING SPECIAL EDITION</text>
        ${headLines
          .map(
            (l, i) =>
              `<text x="540" y="${350 + i * 86}" text-anchor="middle" fill="#09090b" font-family="serif" font-size="68" font-weight="900">${escapeXml(
                l
              )}</text>`
          )
          .join("")}
        <rect x="85" y="510" width="910" height="270" rx="12" fill="#064e3b"/>
        <text x="540" y="660" text-anchor="middle" fill="#6ee7b7" font-family="sans-serif" font-size="44" font-weight="900">7T9 LIVE PRESS</text>
        ${subLines
          .map(
            (l, i) =>
              `<text x="540" y="${860 + i * 44}" text-anchor="middle" fill="#292524" font-family="serif" font-size="30">${escapeXml(
                l
              )}</text>`
          )
          .join("")}
      </svg>`;
      return {
        category: "Mega Pro",
        imageDataUrl: await svgToJpegDataUrl(svg),
        reply: `📰 *Breaking Newspaper Front Page Ready*`,
      };
    }

    if (command === "wanted2") {
      const bounty = p2Raw || "$7,900,000";
      const svg = `<svg width="960" height="1200" xmlns="http://www.w3.org/2000/svg">
        <rect width="960" height="1200" fill="#e7d3ad"/>
        <rect x="42" y="42" width="876" height="1116" fill="none" stroke="#3f2713" stroke-width="10"/>
        <text x="480" y="175" text-anchor="middle" fill="#3f2713" font-family="serif" font-size="112" font-weight="900">WANTED</text>
        <text x="480" y="235" text-anchor="middle" fill="#7c2d12" font-family="serif" font-size="34" font-weight="bold">DEAD OR ALIVE · TEAM 7T9</text>
        <rect x="180" y="280" width="600" height="520" fill="#291a0d" stroke="#3f2713" stroke-width="8"/>
        <text x="480" y="575" text-anchor="middle" fill="#e7d3ad" font-family="serif" font-size="120" font-weight="900">${escapeXml(
          main[0]?.toUpperCase() || "A"
        )}</text>
        <text x="480" y="905" text-anchor="middle" fill="#3f2713" font-family="serif" font-size="60" font-weight="900">${escapeXml(
          main.toUpperCase().slice(0, 18)
        )}</text>
        <text x="480" y="1025" text-anchor="middle" fill="#7c2d12" font-family="serif" font-size="72" font-weight="900">${escapeXml(
          bounty
        )}</text>
      </svg>`;
      let imageDataUrl = await svgToJpegDataUrl(svg);
      if (ctx.attachment?.type === "image") {
        // Put the attached photo inside the poster frame instead of the initial letter.
        const portrait = await sharp(Buffer.from(ctx.attachment.base64, "base64"))
          .rotate()
          .resize(592, 512, { fit: "cover", position: "attention" })
          .modulate({ saturation: 0.45 })
          .tint({ r: 196, g: 154, b: 108 })
          .toBuffer();
        const poster = await sharp(Buffer.from(imageDataUrl.split(",")[1], "base64"))
          .composite([{ input: portrait, left: 184, top: 284 }])
          .jpeg({ quality: 90 })
          .toBuffer();
        imageDataUrl = `data:image/jpeg;base64,${poster.toString("base64")}`;
      }
      return {
        category: "Mega Pro",
        imageDataUrl,
        reply: `🤠 *Wanted Poster Generated*`,
      };
    }

    if (command === "glitchtext") {
      const txt = main.toUpperCase().slice(0, 18);
      const svg = `<svg width="1200" height="540" xmlns="http://www.w3.org/2000/svg">
        <rect width="1200" height="540" fill="#030708"/>
        <text x="592" y="292" text-anchor="middle" fill="#ef4444" opacity="0.85" font-family="sans-serif" font-size="92" font-weight="900">${escapeXml(
          txt
        )}</text>
        <text x="608" y="298" text-anchor="middle" fill="#22d3ee" opacity="0.85" font-family="sans-serif" font-size="92" font-weight="900">${escapeXml(
          txt
        )}</text>
        <text x="600" y="295" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="92" font-weight="900">${escapeXml(
          txt
        )}</text>
        <text x="600" y="385" text-anchor="middle" fill="#20c997" font-family="monospace" font-size="28" letter-spacing="6">CYBER GLITCH · TEAM 7T9</text>
      </svg>`;
      return {
        category: "Mega Pro",
        imageDataUrl: await svgToJpegDataUrl(svg),
        reply: `⚡ *Cyber Glitch Typography Banner*`,
      };
    }
  }

  // 21–28. AI Career, Writing & Viral Social Engines
  if (
    command === "cv" ||
    command === "emailpro" ||
    command === "captionpro" ||
    command === "bio2" ||
    command === "roast" ||
    command === "compliment" ||
    command === "pickup" ||
    command === "shayari2"
  ) {
    const topic = rawArgs.trim() || user.name;
    try {
      const promptMap: Record<string, { title: string; prompt: string; sys: string }> = {
        cv: {
          title: "📄 *Professional Resume / CV*",
          prompt: `Create a clean, ATS-friendly, WhatsApp-formatted Resume/CV for: ${topic}. Include Headline, Summary, Key Skills, Experience/Projects bullets, and Education template.`,
          sys: "You are an expert executive career coach.",
        },
        emailpro: {
          title: "✉️ *Executive Email Draft*",
          prompt: `Write a crisp, persuasive professional email (Subject line + Body + Sign-off) for: ${topic}`,
          sys: "You are a senior corporate communications writer.",
        },
        captionpro: {
          title: "🔥 *Viral Reels / TikTok Captions*",
          prompt: `Generate 5 viral short-form video hooks + captions + trending hashtags for: ${topic}`,
          sys: "You are a viral social media strategist.",
        },
        bio2: {
          title: "✨ *5 VIP Aesthetic Bios*",
          prompt: `Generate 5 aesthetic WhatsApp & Instagram profile bios (mix of English & Roman Urdu swagger) for: ${topic}`,
          sys: "You craft ultra-clean aesthetic social media bios.",
        },
        roast: {
          title: "🔥 *Savage Comedy Roast*",
          prompt: `Write a hilarious, clever, clean (halal-friendly, no profanity/slurs) comedic roast battle verse targeting: ${topic}`,
          sys: "You are a witty PG-13 comedy roast champion fluent in English & Roman Urdu.",
        },
        compliment: {
          title: "💎 *Royal Compliment*",
          prompt: `Write a heartfelt, uplifting, unforgettable royal compliment in English + 1 Roman Urdu line for: ${topic}`,
          sys: "You write poetic, inspiring compliments.",
        },
        pickup: {
          title: "😎 *Smooth Bilingual Rizz Lines*",
          prompt: `Write 4 smooth, respectful, witty pickup/rizz lines (2 in English, 2 in Roman Urdu) for: ${topic}`,
          sys: "You write charming, clean bilingual rizz lines.",
        },
        shayari2: {
          title: "🥀 *Deep Urdu & Roman Urdu Shayari*",
          prompt: `Write 2 soulful original couplets (Urdu script + Roman Urdu + brief English meaning) on mood/topic: ${topic}`,
          sys: "You are a classical Urdu & Roman Urdu poet.",
        },
      };
      const spec = promptMap[command];
      const out = await generateAiText(spec.prompt, spec.sys, true);
      return {
        category: "Mega Pro",
        reply: `${spec.title}\n\n${out}`,
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Generator error: ${formatGeminiError(err)}`,
      };
    }
  }

  // 29. .recipe <dish>
  if (command === "recipe") {
    const dish = rawArgs.trim() || "Biryani";
    try {
      const res = await fetchWithTimeout(
        `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(dish)}`,
        { timeoutMs: 7500 }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          meals?: Array<Record<string, string | null>> | null;
        };
        const meal = data.meals?.[0];
        if (meal?.strMeal) {
          const ingredients: string[] = [];
          for (let i = 1; i <= 15; i++) {
            const ing = meal[`strIngredient${i}`]?.trim();
            const meas = meal[`strMeasure${i}`]?.trim();
            if (ing) ingredients.push(`• ${ing}${meas ? ` (${meas})` : ""}`);
          }
          const poster = meal.strMealThumb
            ? await fetchImageAsDataUrl(meal.strMealThumb)
            : null;
          return {
            category: "Mega Pro",
            imageDataUrl: poster || undefined,
            reply: [
              `🍳 *Recipe: ${meal.strMeal}*`,
              `• Cuisine: ${meal.strArea || "Global"} | Category: ${meal.strCategory || "Dish"}`,
              ``,
              `*Ingredients:*`,
              ingredients.slice(0, 12).join("\n"),
              ``,
              `*Instructions:*`,
              (meal.strInstructions || "").slice(0, 900),
            ].join("\n"),
          };
        }
      }
      const aiRecipe = await generateAiText(
        `Give a concise authentic recipe (Ingredients list + numbered steps + prep time) for: ${dish}`,
        "You are a master chef.",
        true
      );
      return { category: "Mega Pro", reply: `🍳 *Chef Recipe: ${dish}*\n\n${aiRecipe}` };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Recipe error: ${formatGeminiError(err)}`,
      };
    }
  }

  // 30. .fitness <goal | weight kg>
  if (command === "fitness") {
    const [goalRaw, weightRaw] = rawArgs.split("|").map((s) => s.trim());
    const goal = (goalRaw || "lean muscle").toLowerCase();
    const weightKg = Number(weightRaw) || 70;
    const isCut = /fat|loss|cut|slim|weight/i.test(goal);
    const calories = Math.round(weightKg * (isCut ? 26 : 34));
    const protein = Math.round(weightKg * 2.0);
    const carbs = Math.round((calories * 0.45) / 4);
    const fats = Math.round((calories * 0.25) / 9);
    return {
      category: "Mega Pro",
      reply: [
        `💪 *Smart Fitness & Macro Blueprint*`,
        `• Goal: *${goalRaw || "Lean Muscle & Strength"}* | Weight: *${weightKg} kg*`,
        `• Daily Target: *${calories} kcal/day*`,
        `• Macros: 🥩 Protein *${protein}g* · 🍚 Carbs *${carbs}g* · 🥑 Fats *${fats}g*`,
        `• Water Intake: ${(weightKg * 0.04).toFixed(1)} Liters / day`,
        ``,
        `🏋️ *Recommended Split:*`,
        `1. Push (Chest, Shoulders, Triceps) + 15m HIIT`,
        `2. Pull (Back, Biceps, Rear Delts)`,
        `3. Legs & Core Power + 8,000 steps daily`,
      ].join("\n"),
    };
  }

  // 31. .whois2 <domain>
  if (command === "whois2") {
    const domain = rawArgs
      .trim()
      .replace(/^https?:\/\//i, "")
      .split("/")[0]
      .toLowerCase();
    if (!domain || !domain.includes(".")) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🌐 *Deep RDAP WHOIS Inspector*\nUsage: \`${prefix}whois2 <domain.com>\``,
      };
    }
    const tld = domain.split(".").pop() || "";
    const rdapEndpoints: string[] = [];
    if (tld === "com") rdapEndpoints.push(`https://rdap.verisign.com/com/v1/domain/${encodeURIComponent(domain)}`);
    else if (tld === "net") rdapEndpoints.push(`https://rdap.verisign.com/net/v1/domain/${encodeURIComponent(domain)}`);
    else if (tld === "org") rdapEndpoints.push(`https://rdap.publicinterestregistry.org/rdap/domain/${encodeURIComponent(domain)}`);
    else if (tld === "io") rdapEndpoints.push(`https://rdap.nic.io/domain/${encodeURIComponent(domain)}`);
    else if (tld === "ai") rdapEndpoints.push(`https://rdap.nic.ai/domain/${encodeURIComponent(domain)}`);
    rdapEndpoints.push(`https://rdap.org/domain/${encodeURIComponent(domain)}`);

    for (const endpoint of rdapEndpoints) {
      try {
        const res = await fetchWithTimeout(endpoint, {
          timeoutMs: 4500,
          headers: {
            "User-Agent": "ALADDIN-MD79-RDAP/2.3",
            Accept: "application/rdap+json, application/json",
          },
        });
        if (!res.ok) continue;
        const d = (await res.json()) as {
          ldhName?: string;
          status?: string[];
          events?: Array<{ eventAction?: string; eventDate?: string }>;
          nameservers?: Array<{ ldhName?: string }>;
        };
        const regEvent = d.events?.find((e) => e.eventAction === "registration")?.eventDate?.slice(0, 10);
        const expEvent = d.events?.find((e) => e.eventAction === "expiration")?.eventDate?.slice(0, 10);
        const ns = (d.nameservers || []).map((n) => n.ldhName).filter(Boolean).slice(0, 4);
        return {
          category: "Mega Pro",
          reply: [
            `🌐 *Deep WHOIS / RDAP: ${d.ldhName || domain}*`,
            regEvent ? `• Registered: ${regEvent}` : "",
            expEvent ? `• Expires: ${expEvent}` : "",
            d.status?.length ? `• Status: ${d.status.slice(0, 3).join(", ")}` : "",
            ns.length ? `• Nameservers: ${ns.join(", ")}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      } catch {
        // Try next RDAP server
      }
    }

    try {
      const [aRes, nsRes, mxRes] = await Promise.all([
        fetchWithTimeout(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=A`, { timeoutMs: 4000 }),
        fetchWithTimeout(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=NS`, { timeoutMs: 4000 }),
        fetchWithTimeout(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`, { timeoutMs: 4000 }),
      ]);
      const aJson = aRes.ok ? ((await aRes.json()) as { Answer?: Array<{ data: string }> }) : {};
      const nsJson = nsRes.ok ? ((await nsRes.json()) as { Answer?: Array<{ data: string }> }) : {};
      const mxJson = mxRes.ok ? ((await mxRes.json()) as { Answer?: Array<{ data: string }> }) : {};
      const ips = (aJson.Answer || []).map((x) => x.data).slice(0, 4).join(", ");
      const nss = (nsJson.Answer || []).map((x) => x.data.replace(/\.$/, "")).slice(0, 4).join(", ");
      const mxs = (mxJson.Answer || []).map((x) => x.data.replace(/\.$/, "")).slice(0, 3).join(", ");
      if (ips || nss || mxs) {
        return {
          category: "Mega Pro",
          reply: [
            `🌐 *Deep Domain Intelligence: ${domain}*`,
            `• DNS Status: Active ✅`,
            ips ? `• IPv4: ${ips}` : "",
            nss ? `• Nameservers: ${nss}` : "",
            mxs ? `• Mail Servers: ${mxs}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        };
      }
    } catch {
      // Ignore
    }

    return {
      category: "Mega Pro",
      status: "error",
      reply: `🌐 Domain WHOIS lookup failed for \`${domain}\`.`,
    };
  }

  // 32. .techstack <domain>
  if (command === "techstack") {
    const raw = rawArgs.trim();
    const url = raw && !/^https?:\/\//i.test(raw) ? `https://${raw}` : raw;
    if (!url || !isSafePublicUrl(url)) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🛠️ *Website Tech Stack Detector*\nUsage: \`${prefix}techstack <example.com>\``,
      };
    }
    try {
      const res = await fetchWithTimeout(url, {
        timeoutMs: 8000,
        redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; ALADDIN-MD79)" },
      });
      const html = (await res.text()).slice(0, 120_000);
      const server = res.headers.get("server") || "Hidden";
      const powered = res.headers.get("x-powered-by") || "N/A";
      const detected: string[] = [];
      if (/wp-content|wordpress/i.test(html)) detected.push("WordPress");
      if (/_next\/static|__NEXT_DATA__/i.test(html)) detected.push("Next.js");
      if (/react/i.test(html)) detected.push("React");
      if (/tailwindcss|tailwind/i.test(html)) detected.push("Tailwind CSS");
      if (/cloudflare|cf-ray/i.test(server + (res.headers.get("cf-ray") || ""))) detected.push("Cloudflare CDN");
      if (/vercel/i.test(server + (res.headers.get("x-vercel-id") || ""))) detected.push("Vercel");
      if (/shopify/i.test(html)) detected.push("Shopify");
      return {
        category: "Mega Pro",
        reply: [
          `🛠️ *Tech Stack Report: ${url}*`,
          `• HTTP Status: ${res.status}`,
          `• Server Header: \`${server}\``,
          `• X-Powered-By: \`${powered}\``,
          `• Detected Stack: ${detected.length ? detected.join(", ") : "Custom HTML/JS"}`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Inspection failed: ${err instanceof Error ? err.message : "Timeout"}`,
      };
    }
  }

  // 33. .ping2 <url/host>
  if (command === "ping2") {
    const raw = rawArgs.trim() || "https://www.google.com";
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    if (!isSafePublicUrl(url)) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🛰️ Usage: \`${prefix}ping2 <public domain or URL>\``,
      };
    }
    const t0 = performance.now();
    try {
      const res = await fetchWithTimeout(url, { method: "HEAD", timeoutMs: 7000 });
      const ms = Math.round(performance.now() - t0);
      return {
        category: "Mega Pro",
        reply: `🛰️ *HTTPS Probe Result*\n• Target: ${url}\n• Status: *HTTP ${res.status}*\n• Latency: *${ms} ms*`,
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Host unreachable (${Math.round(performance.now() - t0)}ms): ${
          err instanceof Error ? err.message : "Error"
        }`,
      };
    }
  }

  // 34. .password <length>
  if (command === "password") {
    const len = Math.min(64, Math.max(8, Number(rawArgs.trim()) || 18));
    const charset =
      "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*_-+=";
    const bytes = crypto.randomBytes(len);
    let pw = "";
    for (let i = 0; i < len; i++) {
      pw += charset[bytes[i] % charset.length];
    }
    const entropy = Math.round(len * Math.log2(charset.length));
    return {
      category: "Mega Pro",
      reply: [
        `🔐 *Cryptographic Password Generated*`,
        `• Password: \`${pw}\``,
        `• Length: *${len} chars* | Entropy: *~${entropy} bits* (Unbreakable CSPRNG)`,
      ].join("\n"),
    };
  }

  // 35. .qrcode2 <text>
  if (command === "qrcode2") {
    if (!rawArgs.trim()) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🔳 *Emerald Pro QR Generator*\nUsage: \`${prefix}qrcode2 <URL or text>\``,
      };
    }
    const dataUrl = await QRCode.toDataURL(rawArgs.trim(), {
      width: 640,
      margin: 2,
      color: { dark: "#10b981", light: "#030b08" },
    });
    return {
      category: "Mega Pro",
      imageDataUrl: dataUrl,
      reply: `🔳 *Emerald Obsidian QR Code Ready*\n• Content: ${rawArgs.trim().slice(0, 140)}`,
    };
  }

  // 36. .ocr (reply/attach image)
  if (command === "ocr") {
    if (!attachment || attachment.type !== "image") {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `📄 *Smart Image OCR*\nReply to any photo/screenshot/document image with \`${prefix}ocr\` to extract all text cleanly.`,
      };
    }
    try {
      const extracted = await generateAiText(
        "Extract ALL visible text from this image accurately, preserving paragraphs and numbers. Support English, Urdu, Arabic, and Roman Urdu.",
        "You are a precision OCR text extraction engine. Return only the extracted text cleanly.",
        true,
        { base64: attachment.base64, mimeType: attachment.mimeType || "image/jpeg" }
      );
      return {
        category: "Mega Pro",
        reply: `📄 *Extracted Image Text (OCR)*\n\n${extracted}`,
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ OCR error: ${formatGeminiError(err)}`,
      };
    }
  }

  // 37. .mathpro <expression or problem>
  if (command === "mathpro") {
    if (!rawArgs.trim()) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `🧮 *Math Pro Solver*\nUsage: \`${prefix}mathpro <expression or word problem>\`\nExample: \`${prefix}mathpro (45 * 18) + sqrt(144)\``,
      };
    }
    const cleanExpr = rawArgs.trim().replace(/\^/g, "**").replace(/sqrt\(/gi, "Math.sqrt(");
    if (/^[0-9+\-*/().\s*%Mathsqrt]+$/.test(cleanExpr) && !/__|constructor|process|global/i.test(cleanExpr)) {
      try {
        const val = Function(`"use strict"; return (${cleanExpr})`)() as unknown;
        if (typeof val === "number" && Number.isFinite(val)) {
          return {
            category: "Mega Pro",
            reply: `🧮 *Math Pro Instant Result*\n• Input: \`${rawArgs.trim()}\`\n• Answer: *${val}*`,
          };
        }
      } catch {
        // Fall through to Gemini step-by-step solver
      }
    }
    try {
      const out = await generateAiText(
        `Solve accurately with clean steps and bold final answer:\n${rawArgs.trim()}`,
        "You are an expert mathematics solver.",
        true
      );
      return { category: "Mega Pro", reply: `🧮 *Math Pro Solution*\n\n${out}` };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Math solver error: ${formatGeminiError(err)}`,
      };
    }
  }

  // 38. .nasa
  if (command === "nasa") {
    try {
      const res = await fetchWithTimeout(
        `https://api.nasa.gov/planetary/apod?api_key=DEMO_KEY`,
        { timeoutMs: 2800 }
      );
      if (res.ok) {
        const d = (await res.json()) as {
          title?: string;
          date?: string;
          explanation?: string;
          url?: string;
          media_type?: string;
        };
        const img =
          d.media_type === "image" && d.url ? await fetchImageAsDataUrl(d.url) : null;
        if (d.title) {
          return {
            category: "Mega Pro",
            imageDataUrl: img || undefined,
            reply: [
              `🚀 *NASA Astronomy Picture of the Day*`,
              `• Title: *${d.title}* (${d.date || "Today"})`,
              `• Details: ${(d.explanation || "").slice(0, 650)}...`,
              d.url && !img ? `• Media Link: ${d.url}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }
      }
    } catch {
      // Fallback to Spaceflight News public API
    }
    try {
      const spRes = await fetchWithTimeout(
        "https://api.spaceflightnewsapi.net/v4/articles/?limit=1",
        { timeoutMs: 8000 }
      );
      const sp = (await spRes.json()) as {
        results?: Array<{ title?: string; summary?: string; image_url?: string; url?: string }>;
      };
      const art = sp.results?.[0];
      if (art?.title) {
        const img = art.image_url ? await fetchImageAsDataUrl(art.image_url) : null;
        return {
          category: "Mega Pro",
          imageDataUrl: img || undefined,
          reply: `🚀 *NASA & Spaceflight Dispatch*\n• *${art.title}*\n• ${(art.summary || "").slice(
            0,
            400
          )}\n• Link: ${art.url || ""}`,
        };
      }
    } catch {
      // Ignore
    }
    return {
      category: "Mega Pro",
      status: "error",
      reply: `⚠️ NASA space feed temporarily rate-limited. Retry in a minute.`,
    };
  }

  // 39. .pokedex <pokemon>
  if (command === "pokedex") {
    const q = (rawArgs.trim() || "pikachu").toLowerCase().replace(/[^a-z0-9-]/g, "");
    try {
      const res = await fetchWithTimeout(`https://pokeapi.co/api/v2/pokemon/${q}`, {
        timeoutMs: 8000,
      });
      if (!res.ok) {
        return {
          category: "Mega Pro",
          status: "error",
          reply: `⚡ Pokémon \`${q}\` not found in Pokédex. Try pikachu, charizard, mewtwo, or greninja.`,
        };
      }
      const p = (await res.json()) as {
        name: string;
        id: number;
        height: number;
        weight: number;
        types: Array<{ type: { name: string } }>;
        abilities: Array<{ ability: { name: string } }>;
        stats: Array<{ base_stat: number; stat: { name: string } }>;
        sprites?: { other?: { "official-artwork"?: { front_default?: string } }; front_default?: string };
      };
      const artUrl =
        p.sprites?.other?.["official-artwork"]?.front_default || p.sprites?.front_default;
      const img = artUrl ? await fetchImageAsDataUrl(artUrl) : null;
      const statsStr = p.stats
        .slice(0, 6)
        .map((s) => `${s.stat.name.toUpperCase()}: ${s.base_stat}`)
        .join(" · ");
      return {
        category: "Mega Pro",
        imageDataUrl: img || undefined,
        reply: [
          `⚡ *Pokédex #${p.id}: ${p.name.toUpperCase()}*`,
          `• Types: ${p.types.map((t) => t.type.name.toUpperCase()).join(" / ")}`,
          `• Abilities: ${p.abilities.map((a) => a.ability.name).join(", ")}`,
          `• Height: ${(p.height / 10).toFixed(1)} m | Weight: ${(p.weight / 10).toFixed(1)} kg`,
          `• Stats: ${statsStr}`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Pokédex unavailable: ${err instanceof Error ? err.message : "Error"}`,
      };
    }
  }

  // 40. .country2 <country>
  if (command === "country2") {
    const q = rawArgs.trim() || "Pakistan";
    try {
      const toTitle = (s: string) =>
        s
          .trim()
          .split(/\s+/)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(" ");

      const wikiRes = await fetchWithTimeout(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(toTitle(q))}`,
        { timeoutMs: 8000 }
      ).catch(() => null);
      const wiki =
        wikiRes && wikiRes.ok
          ? ((await wikiRes.json()) as {
              title?: string;
              description?: string;
              extract?: string;
              thumbnail?: { source?: string };
            })
          : null;

      const lookupName = wiki?.title && !/may refer to/i.test(wiki.description || "")
        ? wiki.title
        : toTitle(q);

      const postCn = async <T>(path: string, country: string): Promise<T | null> => {
        try {
          const r = await fetchWithTimeout(`https://countriesnow.space/api/v0.1/countries/${path}`, {
            method: "POST",
            timeoutMs: 8000,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ country }),
          });
          if (!r.ok) return null;
          const j = (await r.json()) as { error?: boolean; data?: T };
          return j && !j.error && j.data ? j.data : null;
        } catch {
          return null;
        }
      };

      const [capData, curData, codeData, popData] = await Promise.all([
        postCn<{ name?: string; capital?: string; iso2?: string; iso3?: string }>("capital", lookupName),
        postCn<{ currency?: string; iso2?: string }>("currency", lookupName),
        postCn<{ code?: string; dial_code?: string }>("codes", lookupName),
        postCn<{ populationCounts?: Array<{ year?: number; value?: number }> }>("population", lookupName),
      ]);

      if (!capData && !curData && !codeData && !wiki?.extract) {
        return {
          category: "Mega Pro",
          status: "error",
          reply: `🌍 Country "${q}" not found.`,
        };
      }

      const iso2 = (capData?.iso2 || curData?.iso2 || codeData?.code || "").toLowerCase();
      const flagUrl = iso2 ? `https://flagcdn.com/w640/${iso2}.png` : wiki?.thumbnail?.source || "";
      const flagImg = flagUrl ? await fetchImageAsDataUrl(flagUrl) : null;
      const latestPop = popData?.populationCounts?.length
        ? popData.populationCounts[popData.populationCounts.length - 1]
        : null;

      return {
        category: "Mega Pro",
        imageDataUrl: flagImg || undefined,
        reply: [
          `🌍 *Country Profile: ${capData?.name || lookupName}*`,
          wiki?.description ? `• Classification: ${wiki.description}` : "",
          `• Capital: *${capData?.capital || "N/A"}* | Dial Code: *${codeData?.dial_code || "N/A"}*`,
          `• ISO Codes: *${(capData?.iso2 || codeData?.code || "N/A").toUpperCase()}* / ${capData?.iso3 || "N/A"}`,
          latestPop?.value
            ? `• Population (${latestPop.year || "latest"}): *${Number(latestPop.value).toLocaleString()}*`
            : "",
          `• Currency: *${curData?.currency || "N/A"}*`,
          wiki?.extract ? `\n📖 ${wiki.extract.slice(0, 260).trim()}${wiki.extract.length > 260 ? "..." : ""}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Mega Pro",
        status: "error",
        reply: `⚠️ Country API error: ${err instanceof Error ? err.message : "Error"}`,
      };
    }
  }

  return null;
}
