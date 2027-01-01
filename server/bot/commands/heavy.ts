import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import tls from "node:tls";
import { fetchWithTimeout } from "../../config/env.ts";
import { isSafePublicUrl } from "../../security/auth.ts";
import { formatGeminiError, generateAiText } from "../../services/gemini.ts";
import type { CommandContext, CommandResult } from "../types.ts";
import { checkAndConsumeAiQuota } from "../users.ts";

const HEAVY_COMMANDS = new Set([
  "md5",
  "sha1",
  "sha256",
  "sha512",
  "dns",
  "ipinfo",
  "headers",
  "ssl",
  "base64",
  "hash",
  "passgen",
  "uuid",
  "json",
  "regex",
  "emailgen",
  "essay",
  "debug",
  "seo",
  "bmi",
  "age",
  "npm",
  "anime",
  "country",
  "binary",
]);

function isPrivateIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;
  if (
    ip === "127.0.0.1" ||
    ip === "0.0.0.0" ||
    ip === "::1" ||
    ip.startsWith("10.") ||
    ip.startsWith("192.168.") ||
    ip.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip) ||
    ip.toLowerCase().startsWith("fc") ||
    ip.toLowerCase().startsWith("fd") ||
    ip.toLowerCase().startsWith("fe80:")
  ) {
    return true;
  }
  return false;
}

function cleanHostname(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .split(":")[0]
    .toLowerCase();
}

function isSafeDomain(host: string): boolean {
  if (!host || host.length > 253) return false;
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    net.isIP(host) !== 0
  ) {
    return false;
  }
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host);
}

export async function handleHeavyCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  if (!HEAVY_COMMANDS.has(ctx.command)) return null;
  const prefix = ctx.settings.prefix || ".";
  const botName = ctx.settings.bot_name || "ALADDIN MD𝟽𝟿";

  // 1. .dns <domain>
  if (ctx.command === "dns") {
    const host = cleanHostname(ctx.args[0] || "");
    if (!isSafeDomain(host)) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}dns <domain>\nExample: ${prefix}dns google.com`,
      };
    }
    try {
      const [a4, a6, mx, ns, txt] = await Promise.allSettled([
        dns.resolve4(host),
        dns.resolve6(host),
        dns.resolveMx(host),
        dns.resolveNs(host),
        dns.resolveTxt(host),
      ]);
      const lines = [`🌐 *DNS Lookup:* \`${host}\``];
      if (a4.status === "fulfilled" && a4.value.length) {
        lines.push(`• *A:* ${a4.value.slice(0, 5).join(", ")}`);
      }
      if (a6.status === "fulfilled" && a6.value.length) {
        lines.push(`• *AAAA:* ${a6.value.slice(0, 3).join(", ")}`);
      }
      if (mx.status === "fulfilled" && mx.value.length) {
        lines.push(
          `• *MX:* ${mx.value
            .sort((x, y) => x.priority - y.priority)
            .slice(0, 4)
            .map((m) => `${m.exchange} (${m.priority})`)
            .join(", ")}`
        );
      }
      if (ns.status === "fulfilled" && ns.value.length) {
        lines.push(`• *NS:* ${ns.value.slice(0, 4).join(", ")}`);
      }
      if (txt.status === "fulfilled" && txt.value.length) {
        lines.push(
          `• *TXT:* ${txt.value
            .slice(0, 2)
            .map((t) => t.join("").slice(0, 90))
            .join(" | ")}`
        );
      }
      if (lines.length === 1) {
        return {
          category: "Heavy",
          status: "error",
          reply: `⚠️ No public DNS records found for \`${host}\`.`,
        };
      }
      return { category: "Heavy", reply: lines.join("\n") };
    } catch (err) {
      return {
        category: "Heavy",
        status: "error",
        reply: `⚠️ DNS resolution failed: ${err instanceof Error ? err.message : "Unknown error"}`,
      };
    }
  }

  // 2. .ipinfo <ip>
  if (ctx.command === "ipinfo") {
    const ip = (ctx.args[0] || "").trim();
    if (!ip || net.isIP(ip) === 0 || isPrivateIp(ip)) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}ipinfo <public_ip>\nExample: ${prefix}ipinfo 8.8.8.8`,
      };
    }
    try {
      const r = await fetchWithTimeout(
        `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,country,regionName,city,zip,timezone,isp,org,as,query`,
        { timeoutMs: 8000 }
      );
      const data = (await r.json()) as {
        status?: string;
        message?: string;
        query?: string;
        country?: string;
        regionName?: string;
        city?: string;
        timezone?: string;
        isp?: string;
        org?: string;
        as?: string;
      };
      if (data.status !== "success") {
        return {
          category: "Heavy",
          status: "error",
          reply: `⚠️ IP lookup failed: ${data.message || "Invalid IP"}`,
        };
      }
      return {
        category: "Heavy",
        reply: [
          `📡 *IP Intelligence:* \`${data.query}\``,
          `• *Country:* ${data.country || "N/A"}`,
          `• *Region:* ${data.regionName || "N/A"} (${data.city || "N/A"})`,
          `• *Timezone:* ${data.timezone || "N/A"}`,
          `• *ISP:* ${data.isp || "N/A"}`,
          `• *Org:* ${data.org || "N/A"}`,
          `• *ASN:* ${data.as || "N/A"}`,
        ].join("\n"),
      };
    } catch {
      return {
        category: "Heavy",
        status: "error",
        reply: "⚠️ Could not reach IP geolocation service right now.",
      };
    }
  }

  // 3. .headers <url>
  if (ctx.command === "headers") {
    let target = (ctx.args[0] || "").trim();
    if (target && !/^https?:\/\//i.test(target)) {
      target = `https://${target}`;
    }
    if (!target || !isSafePublicUrl(target)) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}headers <public_url>\nExample: ${prefix}headers https://github.com`,
      };
    }
    try {
      const r = await fetchWithTimeout(target, {
        method: "HEAD",
        redirect: "manual",
        timeoutMs: 8000,
      });
      const important = [
        "server",
        "content-type",
        "cache-control",
        "strict-transport-security",
        "x-frame-options",
        "content-security-policy",
        "x-powered-by",
        "location",
      ];
      const lines = [
        `🔍 *HTTP Headers:* \`${target}\``,
        `• *Status:* ${r.status} ${r.statusText}`,
      ];
      for (const h of important) {
        const val = r.headers.get(h);
        if (val) {
          lines.push(`• *${h}:* ${val.slice(0, 140)}`);
        }
      }
      return { category: "Heavy", reply: lines.join("\n") };
    } catch (err) {
      return {
        category: "Heavy",
        status: "error",
        reply: `⚠️ Header inspection failed: ${err instanceof Error ? err.message : "Network error"}`,
      };
    }
  }

  // 4. .ssl <domain>
  if (ctx.command === "ssl") {
    const host = cleanHostname(ctx.args[0] || "");
    if (!isSafeDomain(host)) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}ssl <domain>\nExample: ${prefix}ssl github.com`,
      };
    }
    try {
      const certInfo = await new Promise<{
        subject: string;
        issuer: string;
        validFrom: string;
        validTo: string;
        daysLeft: number;
        altNames: string;
      }>((resolve, reject) => {
        const socket = tls.connect(
          { host, port: 443, servername: host, timeout: 7000, rejectUnauthorized: false },
          () => {
            const cert = socket.getPeerCertificate();
            socket.end();
            if (!cert || !cert.valid_to) {
              reject(new Error("No TLS certificate presented."));
              return;
            }
            const asText = (v?: string | string[]): string =>
              Array.isArray(v) ? v.join(", ") : v || "";
            const expMs = new Date(cert.valid_to).getTime();
            const daysLeft = Math.round((expMs - Date.now()) / 86400000);
            resolve({
              subject: asText(cert.subject?.CN) || host,
              issuer: asText(cert.issuer?.O) || asText(cert.issuer?.CN) || "Unknown CA",
              validFrom: cert.valid_from,
              validTo: cert.valid_to,
              daysLeft,
              altNames: (cert.subjectaltname || "").slice(0, 140),
            });
          }
        );
        socket.on("timeout", () => {
          socket.destroy();
          reject(new Error("TLS handshake timed out."));
        });
        socket.on("error", (err) => reject(err));
      });

      return {
        category: "Heavy",
        reply: [
          `🔒 *SSL/TLS Certificate:* \`${host}\``,
          `• *Common Name:* ${certInfo.subject}`,
          `• *Issuer:* ${certInfo.issuer}`,
          `• *Valid From:* ${certInfo.validFrom}`,
          `• *Expires On:* ${certInfo.validTo}`,
          `• *Days Remaining:* ${certInfo.daysLeft} days ${certInfo.daysLeft > 14 ? "✅" : "⚠️"}`,
          certInfo.altNames ? `• *SANs:* ${certInfo.altNames}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Heavy",
        status: "error",
        reply: `⚠️ SSL check failed: ${err instanceof Error ? err.message : "Error"}`,
      };
    }
  }

  // 5. .base64 <enc|dec> <text>
  if (ctx.command === "base64") {
    const mode = (ctx.args[0] || "").toLowerCase();
    const payload = ctx.rawArgs.replace(/^(enc|encode|dec|decode)\s+/i, "").trim();
    if (!["enc", "encode", "dec", "decode"].includes(mode) || !payload) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage:\n${prefix}base64 enc <text>\n${prefix}base64 dec <base64_text>`,
      };
    }
    if (mode === "enc" || mode === "encode") {
      const encoded = Buffer.from(payload, "utf8").toString("base64");
      return { category: "Heavy", reply: `🔐 *Base64 Encoded:*\n\`\`\`${encoded}\`\`\`` };
    }
    const decoded = Buffer.from(payload, "base64").toString("utf8");
    return { category: "Heavy", reply: `🔓 *Base64 Decoded:*\n${decoded}` };
  }

  // 6. .hash <sha256|sha512|md5> <text>
  const algos = new Set(["sha256", "sha512", "md5", "sha1"]);
  if (ctx.command === "hash" || algos.has(ctx.command)) {
    // .md5 / .sha1 / .sha256 / .sha512 are shortcuts for .hash <algo>
    const isShortcut = algos.has(ctx.command);
    const algoRaw = isShortcut ? ctx.command : (ctx.args[0] || "").toLowerCase();
    const algo = algos.has(algoRaw) ? algoRaw : "sha256";
    const text = !isShortcut && algos.has(algoRaw) ? ctx.args.slice(1).join(" ") : ctx.rawArgs;
    if (!text) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}hash <sha256|sha512|md5> <text>\nExample: ${prefix}hash sha256 Aladdin79`,
      };
    }
    const digest = crypto.createHash(algo).update(text, "utf8").digest("hex");
    return {
      category: "Heavy",
      reply: `🔑 *${algo.toUpperCase()} Digest:*\n\`${digest}\``,
    };
  }

  // 7. .passgen [length]
  if (ctx.command === "passgen") {
    const reqLen = Number(ctx.args[0] || 16);
    const len = Number.isFinite(reqLen) ? Math.min(64, Math.max(8, Math.floor(reqLen))) : 16;
    const charset =
      "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*()-_=+";
    const bytes = crypto.randomBytes(len);
    let pass = "";
    for (let i = 0; i < len; i++) {
      pass += charset[bytes[i] % charset.length];
    }
    return {
      category: "Heavy",
      reply: [
        `🛡️ *Strong Password Generated (${len} chars):*`,
        `\`${pass}\``,
        `_Generated with cryptographic CSPRNG entropy._`,
      ].join("\n"),
    };
  }

  // 8. .uuid [count]
  if (ctx.command === "uuid") {
    const countRaw = Number(ctx.args[0] || 1);
    const count = Number.isFinite(countRaw) ? Math.min(10, Math.max(1, Math.floor(countRaw))) : 1;
    const list = Array.from({ length: count }, () => `• \`${crypto.randomUUID()}\``);
    return {
      category: "Heavy",
      reply: `🆔 *UUID v4 Generator (${count}):*\n${list.join("\n")}`,
    };
  }

  // 9. .json <json_string>
  if (ctx.command === "json") {
    if (!ctx.rawArgs) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}json {"bot":"ALADDIN","team":79}`,
      };
    }
    try {
      const parsed = JSON.parse(ctx.rawArgs);
      const formatted = JSON.stringify(parsed, null, 2).slice(0, 2600);
      const keyCount =
        parsed && typeof parsed === "object"
          ? Array.isArray(parsed)
            ? `${parsed.length} array items`
            : `${Object.keys(parsed).length} top-level keys`
          : typeof parsed;
      return {
        category: "Heavy",
        reply: `✅ *Valid JSON (${keyCount}):*\n\`\`\`${formatted}\`\`\``,
      };
    } catch (err) {
      return {
        category: "Heavy",
        status: "error",
        reply: `❌ *Invalid JSON Syntax:*\n${err instanceof Error ? err.message : "Parse error"}`,
      };
    }
  }

  // 10. .regex <pattern> | <flags> | <text>
  if (ctx.command === "regex") {
    const parts = ctx.rawArgs.split("|").map((p) => p.trim());
    if (parts.length < 2 || !parts[0]) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}regex <pattern> | <flags> | <text>\nExample: ${prefix}regex \\d+ | g | Order 123 and 456`,
      };
    }
    const pattern = parts[0].slice(0, 120);
    const flags = parts.length >= 3 ? parts[1].replace(/[^gimsu]/g, "") : "g";
    const text = (parts.length >= 3 ? parts.slice(2).join("|") : parts[1]).slice(0, 800);
    try {
      const re = new RegExp(pattern, flags);
      const matches = Array.from(text.matchAll(re.global ? re : new RegExp(pattern, `${flags}g`)))
        .slice(0, 15)
        .map((m, i) => `${i + 1}. \`${m[0]}\``);
      return {
        category: "Heavy",
        reply:
          matches.length > 0
            ? `🔎 *Regex Matches (${matches.length}):*\n${matches.join("\n")}`
            : `ℹ️ Pattern \`/${pattern}/${flags}\` returned *0 matches*.`,
      };
    } catch (err) {
      return {
        category: "Heavy",
        status: "error",
        reply: `❌ Invalid regex: ${err instanceof Error ? err.message : "Syntax error"}`,
      };
    }
  }

  // 11-14. Gemini AI Heavy Commands (.emailgen, .essay, .debug, .seo)
  if (
    ctx.command === "emailgen" ||
    ctx.command === "essay" ||
    ctx.command === "debug" ||
    ctx.command === "seo"
  ) {
    if (!ctx.rawArgs) {
      const usageMap: Record<string, string> = {
        emailgen: `Usage: ${prefix}emailgen <subject / situation>\nExample: ${prefix}emailgen Requesting 2 days leave from manager`,
        essay: `Usage: ${prefix}essay <topic>\nExample: ${prefix}essay Future of Artificial Intelligence`,
        debug: `Usage: ${prefix}debug <paste error message or code snippet>`,
        seo: `Usage: ${prefix}seo <product or website topic>`,
      };
      return { category: "Heavy", status: "error", reply: usageMap[ctx.command] };
    }

    const quota = await checkAndConsumeAiQuota(ctx.user, ctx.settings);
    if (!quota.allowed) {
      return {
        category: "Heavy",
        status: "error",
        reply: `⚠️ Daily AI quota reached (${quota.limit}/day for ${ctx.user.role.toUpperCase()}). Upgrade to VIP or retry tomorrow.`,
      };
    }

    try {
      const sys = `You are ${botName}'s Heavy Productivity Engine. Format cleanly for WhatsApp using bold headers and concise structure.`;
      let prompt = ctx.rawArgs;
      if (ctx.command === "emailgen") {
        prompt = `Write a polished, ready-to-send professional email with Subject Line, Greeting, Body, and Sign-off for:\n${ctx.rawArgs}`;
      } else if (ctx.command === "essay") {
        prompt = `Write a well-structured, informative essay (~380 words) with an engaging Title, Introduction, 2 Body sections, and Conclusion on:\n${ctx.rawArgs}`;
      } else if (ctx.command === "debug") {
        prompt = `Analyze this code or error, pinpoint the exact root cause, and provide the corrected working code cleanly:\n${ctx.rawArgs}`;
      } else if (ctx.command === "seo") {
        prompt = `Generate an SEO optimization pack for "${ctx.rawArgs}":\n1) High-CTR Title (under 60 chars)\n2) Meta Description (under 155 chars)\n3) 10 Target Keywords\n4) 5 Hashtags`;
      }
      const reply = await generateAiText(prompt, sys, false);
      return {
        category: "Heavy",
        reply: `${reply}\n\n_Quota remaining today: ${quota.remaining}_`,
      };
    } catch (err) {
      return {
        category: "Heavy",
        status: "error",
        reply: `⚠️ ${formatGeminiError(err)}`,
      };
    }
  }

  // 15. .bmi <weight_kg> <height_cm>
  if (ctx.command === "bmi") {
    const weight = Number(ctx.args[0]);
    const heightCm = Number(ctx.args[1]);
    if (!Number.isFinite(weight) || !Number.isFinite(heightCm) || weight <= 0 || heightCm <= 30) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}bmi <weight_kg> <height_cm>\nExample: ${prefix}bmi 70 175`,
      };
    }
    const hM = heightCm / 100;
    const bmi = weight / (hM * hM);
    const cat =
      bmi < 18.5
        ? "Underweight"
        : bmi < 25
        ? "Normal / Healthy ✅"
        : bmi < 30
        ? "Overweight ⚠️"
        : "Obese ❗";
    const minIdeal = (18.5 * hM * hM).toFixed(1);
    const maxIdeal = (24.9 * hM * hM).toFixed(1);
    return {
      category: "Heavy",
      reply: [
        `⚖️ *BMI Health Calculator*`,
        `• *Weight:* ${weight} kg | *Height:* ${heightCm} cm`,
        `• *BMI Score:* *${bmi.toFixed(1)}*`,
        `• *Category:* ${cat}`,
        `• *Healthy Weight Range:* ${minIdeal} kg – ${maxIdeal} kg`,
      ].join("\n"),
    };
  }

  // 16. .age <YYYY-MM-DD>
  if (ctx.command === "age") {
    const rawDate = (ctx.args[0] || "").trim();
    const match = rawDate.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (!match) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}age <YYYY-MM-DD>\nExample: ${prefix}age 2002-08-14`,
      };
    }
    const dob = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const now = new Date();
    if (Number.isNaN(dob.getTime()) || dob > now) {
      return {
        category: "Heavy",
        status: "error",
        reply: "⚠️ Please provide a valid past birth date in YYYY-MM-DD format.",
      };
    }
    let years = now.getFullYear() - dob.getFullYear();
    let months = now.getMonth() - dob.getMonth();
    let days = now.getDate() - dob.getDate();
    if (days < 0) {
      months -= 1;
      const prevMonthDays = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
      days += prevMonthDays;
    }
    if (months < 0) {
      years -= 1;
      months += 12;
    }
    const totalDays = Math.floor((now.getTime() - dob.getTime()) / 86400000);
    let nextBday = new Date(now.getFullYear(), dob.getMonth(), dob.getDate());
    if (nextBday < now) {
      nextBday = new Date(now.getFullYear() + 1, dob.getMonth(), dob.getDate());
    }
    const daysUntilBday = Math.ceil((nextBday.getTime() - now.getTime()) / 86400000);
    return {
      category: "Heavy",
      reply: [
        `🎂 *Exact Age Breakdown*`,
        `• *Age:* ${years} years, ${months} months, ${days} days`,
        `• *Total Days Lived:* ${totalDays.toLocaleString()} days`,
        `• *Next Birthday:* in ${daysUntilBday} day(s)`,
      ].join("\n"),
    };
  }

  // 17. .npm <package>
  if (ctx.command === "npm") {
    const pkg = (ctx.args[0] || "").trim().toLowerCase();
    if (!pkg || !/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(pkg)) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}npm <package_name>\nExample: ${prefix}npm express`,
      };
    }
    try {
      const r = await fetchWithTimeout(`https://registry.npmjs.org/${pkg}`, { timeoutMs: 8000 });
      if (!r.ok) {
        return {
          category: "Heavy",
          status: "error",
          reply: `⚠️ npm package \`${pkg}\` was not found.`,
        };
      }
      const data = (await r.json()) as {
        name?: string;
        description?: string;
        license?: string;
        homepage?: string;
        "dist-tags"?: { latest?: string };
      };
      const latest = data["dist-tags"]?.latest || "unknown";
      return {
        category: "Heavy",
        reply: [
          `📦 *npm Registry:* \`${data.name || pkg}\``,
          `• *Latest Version:* v${latest}`,
          `• *License:* ${typeof data.license === "string" ? data.license : "N/A"}`,
          `• *Install:* \`npm i ${pkg}\``,
          data.description ? `• *Summary:* ${data.description}` : "",
          data.homepage ? `• *Homepage:* ${data.homepage}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch {
      return {
        category: "Heavy",
        status: "error",
        reply: "⚠️ Failed to fetch package metadata from npm registry.",
      };
    }
  }

  // 18. .anime <title>
  if (ctx.command === "anime") {
    if (!ctx.rawArgs) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}anime <title>\nExample: ${prefix}anime Jujutsu Kaisen`,
      };
    }
    try {
      const r = await fetchWithTimeout(
        `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(ctx.rawArgs)}&limit=1`,
        { timeoutMs: 4500 }
      );
      if (r.ok) {
        const data = (await r.json()) as {
          data?: Array<{
            title?: string;
            type?: string;
            episodes?: number;
            score?: number;
            status?: string;
            year?: number;
            synopsis?: string;
            url?: string;
            genres?: Array<{ name?: string }>;
          }>;
        };
        const item = data.data?.[0];
        if (item) {
          const genres = (item.genres || []).map((g) => g.name).filter(Boolean).join(", ");
          return {
            category: "Heavy",
            reply: [
              `🎌 *${item.title}* (${item.year || item.type || "Anime"})`,
              `• *Score:* ${item.score ?? "N/A"}/10 | *Episodes:* ${item.episodes ?? "?"}`,
              `• *Status:* ${item.status || "Unknown"}`,
              genres ? `• *Genres:* ${genres}` : "",
              item.synopsis ? `\n${item.synopsis.slice(0, 420)}...` : "",
              item.url ? `\n🔗 ${item.url}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }
      }
    } catch {
      // Fallback to AniList GraphQL
    }

    try {
      const gqlRes = await fetchWithTimeout("https://graphql.anilist.co", {
        method: "POST",
        timeoutMs: 7000,
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          query: `query ($search: String) {
            Media(search: $search, type: ANIME) {
              title { romaji english }
              format
              episodes
              averageScore
              status
              seasonYear
              genres
              description(asHtml: false)
              siteUrl
            }
          }`,
          variables: { search: ctx.rawArgs.trim() },
        }),
      });
      if (gqlRes.ok) {
        const gqlData = (await gqlRes.json()) as {
          data?: {
            Media?: {
              title?: { romaji?: string; english?: string };
              format?: string;
              episodes?: number;
              averageScore?: number;
              status?: string;
              seasonYear?: number;
              genres?: string[];
              description?: string;
              siteUrl?: string;
            };
          };
        };
        const media = gqlData.data?.Media;
        if (media) {
          const title = media.title?.english || media.title?.romaji || ctx.rawArgs;
          const score =
            typeof media.averageScore === "number"
              ? `${(media.averageScore / 10).toFixed(1)}/10`
              : "N/A";
          const desc = (media.description || "").replace(/<[^>]+>/g, "").trim();
          return {
            category: "Heavy",
            reply: [
              `🎌 *${title}* (${media.seasonYear || media.format || "Anime"})`,
              `• *Score:* ${score} | *Episodes:* ${media.episodes ?? "?"}`,
              `• *Status:* ${media.status || "Unknown"}`,
              media.genres?.length ? `• *Genres:* ${media.genres.join(", ")}` : "",
              desc ? `\n${desc.slice(0, 420)}...` : "",
              media.siteUrl ? `\n🔗 ${media.siteUrl}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          };
        }
      }
      return {
        category: "Heavy",
        status: "error",
        reply: `⚠️ No anime results found for "${ctx.rawArgs}".`,
      };
    } catch {
      return {
        category: "Heavy",
        status: "error",
        reply: "⚠️ Could not reach anime database right now.",
      };
    }
  }

  // 19. .country <name>
  if (ctx.command === "country") {
    if (!ctx.rawArgs) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage: ${prefix}country <name>\nExample: ${prefix}country Pakistan`,
      };
    }
    try {
      const toTitle = (s: string) =>
        s
          .trim()
          .split(/\s+/)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
          .join(" ");

      const wikiRes = await fetchWithTimeout(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(toTitle(ctx.rawArgs))}`,
        { timeoutMs: 8000 }
      ).catch(() => null);
      const wiki =
        wikiRes && wikiRes.ok
          ? ((await wikiRes.json()) as {
              title?: string;
              description?: string;
              extract?: string;
            })
          : null;

      const lookupName = wiki?.title && !/may refer to/i.test(wiki.description || "")
        ? wiki.title
        : toTitle(ctx.rawArgs);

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
          category: "Heavy",
          status: "error",
          reply: `⚠️ Country "${ctx.rawArgs}" not found.`,
        };
      }

      const latestPop = popData?.populationCounts?.length
        ? popData.populationCounts[popData.populationCounts.length - 1]
        : null;

      return {
        category: "Heavy",
        reply: [
          `🌍 *${capData?.name || lookupName}*`,
          wiki?.description ? `• *Overview:* ${wiki.description}` : "",
          `• *Capital:* ${capData?.capital || "N/A"}`,
          `• *Dial Code:* ${codeData?.dial_code || "N/A"} | *ISO:* ${capData?.iso2 || codeData?.code || "N/A"}`,
          latestPop?.value
            ? `• *Population (${latestPop.year || "latest"}):* ${Number(latestPop.value).toLocaleString()}`
            : "",
          `• *Currency:* ${curData?.currency || "N/A"}`,
          wiki?.extract ? `\n${wiki.extract.slice(0, 220).trim()}...` : "",
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch {
      return {
        category: "Heavy",
        status: "error",
        reply: "⚠️ Country lookup failed right now.",
      };
    }
  }

  // 20. .binary <enc|dec> <text>
  if (ctx.command === "binary") {
    const mode = (ctx.args[0] || "").toLowerCase();
    const payload = ctx.rawArgs.replace(/^(enc|encode|dec|decode)\s+/i, "").trim();
    if (!["enc", "encode", "dec", "decode"].includes(mode) || !payload) {
      return {
        category: "Heavy",
        status: "error",
        reply: `Usage:\n${prefix}binary enc <text>\n${prefix}binary dec <01001000 01101001>`,
      };
    }
    if (mode === "enc" || mode === "encode") {
      const bin = Array.from(Buffer.from(payload, "utf8"))
        .map((b) => b.toString(2).padStart(8, "0"))
        .join(" ");
      return { category: "Heavy", reply: `💻 *Binary Output:*\n\`${bin.slice(0, 1800)}\`` };
    }
    const bytes = payload
      .split(/\s+/)
      .filter((b) => /^[01]{1,8}$/.test(b))
      .map((b) => parseInt(b, 2));
    if (bytes.length === 0) {
      return {
        category: "Heavy",
        status: "error",
        reply: "⚠️ Provide valid 8-bit binary bytes separated by spaces.",
      };
    }
    const text = Buffer.from(bytes).toString("utf8");
    return { category: "Heavy", reply: `📝 *Decoded Text:*\n${text}` };
  }

  return null;
}
