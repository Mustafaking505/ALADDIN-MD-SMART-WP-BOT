import crypto from "node:crypto";
import net from "node:net";
import { domainToASCII, domainToUnicode } from "node:url";
import QRCode from "qrcode";
import sharp from "sharp";
import { fetchWithTimeout } from "../../config/env.ts";
import { isSafePublicUrl } from "../../security/auth.ts";
import type { CommandContext, CommandResult } from "../types.ts";

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isBlockedHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  if (!h || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (/^(127\.|10\.|192\.168\.|0\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(h)) return true;
  if (h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true;
  return false;
}

function checkTcpPort(host: string, port: number, timeoutMs = 2200): Promise<{ port: number; open: boolean; ms: number }> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const sock = new net.Socket();
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
        // ignore
      }
      resolve({ port, open, ms: Math.round(performance.now() - t0) });
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(false));
    sock.once("error", () => finish(false));
    sock.connect(port, host);
  });
}

function parseHexColor(input: string, fallback = "#10b981"): string {
  const clean = input.trim();
  return /^#[0-9a-fA-F]{6}$/.test(clean) ? clean : fallback;
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) => {
    const k = (n + hn / 30) % 12;
    const c = ln - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * c)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const HTTP_STATUS_DB: Record<number, { title: string; desc: string; tip: string }> = {
  200: { title: "OK", desc: "Request succeeded cleanly.", tip: "Healthy response." },
  201: { title: "Created", desc: "New resource created successfully.", tip: "Common on POST endpoints." },
  204: { title: "No Content", desc: "Success with empty response body.", tip: "Common on DELETE/PUT." },
  301: { title: "Moved Permanently", desc: "Permanent URL redirect.", tip: "Update bookmarks and canonical links." },
  302: { title: "Found", desc: "Temporary redirect to another URL.", tip: "Verify Location header." },
  400: { title: "Bad Request", desc: "Malformed syntax or failed payload validation.", tip: "Check JSON body & required fields." },
  401: { title: "Unauthorized", desc: "Authentication token or credentials missing/invalid.", tip: "Send valid Authorization Bearer header." },
  403: { title: "Forbidden", desc: "Authenticated but insufficient permissions or WAF block.", tip: "Verify user role/IP whitelist." },
  404: { title: "Not Found", desc: "Requested route or resource does not exist.", tip: "Check spelling and API mount path." },
  405: { title: "Method Not Allowed", desc: "HTTP verb unsupported on this endpoint.", tip: "Switch GET/POST/PUT/DELETE." },
  408: { title: "Request Timeout", desc: "Server timed out waiting for client request.", tip: "Retry or inspect network lag." },
  413: { title: "Payload Too Large", desc: "Upload exceeds server size limit.", tip: "Compress file or split payload." },
  429: { title: "Too Many Requests", desc: "Rate limit quota exceeded.", tip: "Respect Retry-After header and backoff." },
  500: { title: "Internal Server Error", desc: "Unhandled exception on server backend.", tip: "Inspect server logs immediately." },
  502: { title: "Bad Gateway", desc: "Upstream proxy received invalid response.", tip: "Check backend process uptime/port." },
  503: { title: "Service Unavailable", desc: "Server overloaded or in maintenance.", tip: "Check health check & scaling." },
  504: { title: "Gateway Timeout", desc: "Upstream server took too long to respond.", tip: "Optimize slow queries or timeouts." },
};

export async function handleHeavyProCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, args, settings, attachment } = ctx;
  const prefix = settings.prefix || ".";

  // =========================================================================
  // .LOGON <name> — Heavy Multi-Style Typography Studio Poster
  // =========================================================================
  if (command === "logon" || command === "nameart") {
    const rawName = (rawArgs || ctx.user.name || "ALADDIN").trim().slice(0, 20);
    if (!rawName) {
      return {
        category: "Media",
        status: "error",
        reply: `✨ Usage: \`${prefix}logon <name>\`\nExample: \`${prefix}logon ZOHAIB\``,
      };
    }
    const upper = escapeXml(rawName.toUpperCase());
    const spaced = escapeXml(rawName.toUpperCase().split("").join(" "));
    const fontSizeMain = rawName.length > 13 ? 64 : rawName.length > 9 ? 78 : 94;
    const fontSizeWide = rawName.length > 13 ? 44 : rawName.length > 9 ? 54 : 66;

    const svg = Buffer.from(
      `<svg width="1080" height="1080" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="bg" cx="50%" cy="40%" r="75%">
            <stop offset="0%" stop-color="#0a2e22"/>
            <stop offset="55%" stop-color="#04110c"/>
            <stop offset="100%" stop-color="#010403"/>
          </radialGradient>
          <linearGradient id="emeraldGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#6ee7b7"/>
            <stop offset="50%" stop-color="#10b981"/>
            <stop offset="100%" stop-color="#047857"/>
          </linearGradient>
          <linearGradient id="goldGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#fef08a"/>
            <stop offset="45%" stop-color="#eab308"/>
            <stop offset="100%" stop-color="#a16207"/>
          </linearGradient>
          <linearGradient id="crimsonGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#fda4af"/>
            <stop offset="50%" stop-color="#f43f5e"/>
            <stop offset="100%" stop-color="#be123c"/>
          </linearGradient>
          <linearGradient id="chromeGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="52%" stop-color="#cbd5e1"/>
            <stop offset="100%" stop-color="#64748b"/>
          </linearGradient>
        </defs>

        <rect width="1080" height="1080" fill="url(#bg)"/>
        <rect x="28" y="28" width="1024" height="1024" rx="40" fill="none" stroke="rgba(52,211,153,0.35)" stroke-width="3"/>

        <text x="540" y="92" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700" fill="#34d399" text-anchor="middle" letter-spacing="8">ALADDIN MD 7T9 • MULTI-STYLE LOGON STUDIO</text>

        <!-- Style 1: CYBER NEON 3D -->
        <rect x="64" y="124" width="952" height="162" rx="24" fill="rgba(6, 78, 59, 0.28)" stroke="#10b981" stroke-width="2"/>
        <text x="92" y="156" font-family="DejaVu Sans Mono, monospace" font-size="14" fill="#6ee7b7" letter-spacing="3">01 // CYBER NEON 3D</text>
        <text x="546" y="248" font-family="DejaVu Sans, Arial, sans-serif" font-size="${fontSizeMain}" font-weight="900" fill="#022c22" text-anchor="middle">${upper}</text>
        <text x="540" y="242" font-family="DejaVu Sans, Arial, sans-serif" font-size="${fontSizeMain}" font-weight="900" fill="url(#emeraldGrad)" stroke="#a7f3d0" stroke-width="2" text-anchor="middle">${upper}</text>

        <!-- Style 2: ROYAL GOLD METALLIC -->
        <rect x="64" y="306" width="952" height="162" rx="24" fill="rgba(24, 24, 27, 0.72)" stroke="#eab308" stroke-width="2"/>
        <text x="92" y="338" font-family="DejaVu Sans Mono, monospace" font-size="14" fill="#fde047" letter-spacing="3">02 // ROYAL GOLD EMBLEM</text>
        <text x="545" y="428" font-family="DejaVu Serif, Georgia, serif" font-size="${fontSizeMain}" font-weight="900" fill="#000000" text-anchor="middle">${upper}</text>
        <text x="540" y="422" font-family="DejaVu Serif, Georgia, serif" font-size="${fontSizeMain}" font-weight="900" fill="url(#goldGrad)" stroke="#fef9c3" stroke-width="1.5" text-anchor="middle">${upper}</text>

        <!-- Style 3: MATRIX TERMINAL -->
        <rect x="64" y="488" width="952" height="162" rx="24" fill="rgba(2, 6, 23, 0.85)" stroke="#22d3ee" stroke-width="2"/>
        <text x="92" y="520" font-family="DejaVu Sans Mono, monospace" font-size="14" fill="#67e8f9" letter-spacing="3">03 // MATRIX HACKER GRID</text>
        <text x="540" y="604" font-family="DejaVu Sans Mono, monospace" font-size="${fontSizeWide}" font-weight="700" fill="#22d3ee" text-anchor="middle">&lt;[ ${upper} ]&gt;</text>

        <!-- Style 4: CRIMSON PHONK -->
        <rect x="64" y="670" width="952" height="162" rx="24" fill="rgba(45, 10, 20, 0.55)" stroke="#f43f5e" stroke-width="2"/>
        <text x="92" y="702" font-family="DejaVu Sans Mono, monospace" font-size="14" fill="#fda4af" letter-spacing="3">04 // CRIMSON PHONK SLAB</text>
        <text x="546" y="792" font-family="DejaVu Sans, Arial, sans-serif" font-size="${fontSizeMain}" font-weight="900" font-style="italic" fill="#09090b" text-anchor="middle">${upper}</text>
        <text x="540" y="786" font-family="DejaVu Sans, Arial, sans-serif" font-size="${fontSizeMain}" font-weight="900" font-style="italic" fill="url(#crimsonGrad)" stroke="#ffe4e6" stroke-width="1.5" text-anchor="middle">${upper}</text>

        <!-- Style 5: PLATINUM CHROME -->
        <rect x="64" y="852" width="952" height="150" rx="24" fill="rgba(15, 23, 42, 0.8)" stroke="#94a3b8" stroke-width="2"/>
        <text x="92" y="884" font-family="DejaVu Sans Mono, monospace" font-size="14" fill="#e2e8f0" letter-spacing="3">05 // PLATINUM LUXURY MONOGRAM</text>
        <text x="540" y="960" font-family="DejaVu Sans, Arial, sans-serif" font-size="${Math.max(32, fontSizeWide - 8)}" font-weight="800" fill="url(#chromeGrad)" text-anchor="middle" letter-spacing="6">${spaced}</text>

        <text x="540" y="1036" font-family="DejaVu Sans, Arial, sans-serif" font-size="16" font-weight="700" fill="#6ee7b7" text-anchor="middle">GENERATED BY ALADDIN MD 7T9 • LAIBA QUEEN &amp; MUSTAFA KING</text>
      </svg>`
    );

    const png = await sharp(svg).png({ compressionLevel: 9 }).toBuffer();
    const dataUrl = `data:image/png;base64,${png.toString("base64")}`;
    return {
      category: "Media",
      reply: `👑 *LOGON 5-Style Studio Artwork Ready for:* *${rawName.toUpperCase()}*\n• Includes: Cyber Neon 3D, Royal Gold, Matrix Grid, Crimson Phonk & Platinum Monogram`,
      imageDataUrl: dataUrl,
      fileDataUrl: dataUrl,
      fileName: `logon-${rawName.toLowerCase().replace(/[^a-z0-9]/g, "") || "7t9"}.png`,
    };
  }

  // =========================================================================
  // A. NETWORK, SECURITY & WEB ENGINEERING (12 Commands)
  // =========================================================================

  // 1. .robots <domain>
  if (command === "robots") {
    const domain = (args[0] || "").replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
    const url = domain ? `https://${domain}/robots.txt` : "";
    if (!domain || isBlockedHost(domain) || !isSafePublicUrl(url)) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}robots example.com` };
    }
    const res = await fetchWithTimeout(url, { timeoutMs: 8000 });
    const body = res.ok ? (await res.text()).slice(0, 1400) : `HTTP ${res.status} — No robots.txt found`;
    return {
      category: "Heavy",
      reply: `🤖 *robots.txt Audit — ${domain}* (HTTP ${res.status})\n\`\`\`\n${body.trim()}\n\`\`\``,
    };
  }

  // 2. .sitemap <domain>
  if (command === "sitemap") {
    const domain = (args[0] || "").replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
    const url = domain ? `https://${domain}/sitemap.xml` : "";
    if (!domain || isBlockedHost(domain) || !isSafePublicUrl(url)) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}sitemap example.com` };
    }
    const res = await fetchWithTimeout(url, { timeoutMs: 8000 });
    if (!res.ok) {
      return { category: "Heavy", reply: `🗺️ *Sitemap Audit — ${domain}*\n• HTTP ${res.status}: No standard /sitemap.xml exposed.` };
    }
    const xml = (await res.text()).slice(0, 200000);
    const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/gi)].map((m) => m[1].trim());
    return {
      category: "Heavy",
      reply: [
        `🗺️ *Sitemap Audit — ${domain}*`,
        `• Total URLs/Sitemaps Found: *${locs.length}*`,
        ...locs.slice(0, 8).map((l, i) => `${i + 1}. ${l}`),
      ].join("\n"),
    };
  }

  // 3. .portscan <host>
  if (command === "portscan") {
    const host = (args[0] || "").replace(/^https?:\/\//i, "").split("/")[0].split(":")[0].toLowerCase();
    if (!host || isBlockedHost(host) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}portscan github.com` };
    }
    const ports = [80, 443, 21, 22, 25, 53];
    const results = await Promise.all(ports.map((p) => checkTcpPort(host, p)));
    return {
      category: "Heavy",
      reply: [
        `🛡️ *Public Service Port Check — ${host}*`,
        ...results.map((r) => `• Port *${r.port}*: ${r.open ? `OPEN ✅ (${r.ms}ms)` : "CLOSED / FILTERED ⚪"}`),
      ].join("\n"),
    };
  }

  // 4. .pinghost <domain>
  if (command === "pinghost") {
    const raw = args[0] || "";
    const url = raw.startsWith("http") ? raw : raw ? `https://${raw}` : "";
    if (!url || !isSafePublicUrl(url)) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}pinghost https://google.com` };
    }
    const t0 = performance.now();
    const res = await fetchWithTimeout(url, { method: "HEAD", timeoutMs: 8000, redirect: "follow" });
    const ms = Math.round(performance.now() - t0);
    return {
      category: "Heavy",
      reply: `📡 *Host Ping Benchmark*\n• Target: ${url}\n• Status: *HTTP ${res.status}*\n• Response Latency: *${ms} ms*`,
    };
  }

  // 5. .jwt <token>
  if (command === "jwt") {
    const token = args[0] || "";
    const parts = token.split(".");
    if (parts.length < 2) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}jwt <header.payload.signature>` };
    }
    const decodeB64Url = (s: string) => {
      const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
      return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64").toString("utf8");
    };
    try {
      const header = JSON.parse(decodeB64Url(parts[0]));
      const payload = JSON.parse(decodeB64Url(parts[1]));
      const expStr = payload.exp
        ? new Date(Number(payload.exp) * 1000).toISOString() +
          (Date.now() > Number(payload.exp) * 1000 ? " (EXPIRED ⚠️)" : " (VALID ✅)")
        : "No expiry claim";
      return {
        category: "Heavy",
        reply: [
          `🔑 *JWT Inspector*`,
          `• Algorithm: *${header.alg || "unknown"}* | Type: *${header.typ || "JWT"}*`,
          `• Expiry: ${expStr}`,
          `\`\`\`json\n${JSON.stringify(payload, null, 2).slice(0, 1200)}\n\`\`\``,
        ].join("\n"),
      };
    } catch {
      return { category: "Heavy", status: "error", reply: "⚠️ Invalid JWT Base64URL encoding." };
    }
  }

  // 6. .hmac [sha256|sha512] | <secret> | <text>
  if (command === "hmac") {
    const segs = rawArgs.split("|").map((s) => s.trim());
    let algo: "sha256" | "sha512" = "sha256";
    let secret = "";
    let message = "";
    if (segs.length >= 3 && segs[1] && segs[2]) {
      algo = (segs[0] || "").toLowerCase() === "sha512" ? "sha512" : "sha256";
      secret = segs[1];
      message = segs.slice(2).join(" | ");
    } else if (segs.length === 2 && segs[0] && segs[1]) {
      secret = segs[0];
      message = segs[1];
    } else {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}hmac sha256 | secret | message (or ${prefix}hmac secret | message)` };
    }
    const digest = crypto.createHmac(algo, secret).update(message).digest("hex");
    return {
      category: "Heavy",
      reply: `🔐 *HMAC-${algo.toUpperCase()} Signature*\n\`${digest}\``,
    };
  }

  // 7. .cidr <ip/prefix>
  if (command === "cidr") {
    const match = (args[0] || "").match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
    if (!match) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}cidr 192.168.1.0/24` };
    }
    const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
    const prefixLen = Number(match[5]);
    if (octets.some((o) => o > 255) || prefixLen > 32) {
      return { category: "Heavy", status: "error", reply: "⚠️ Invalid IPv4 address or CIDR prefix (0-32)." };
    }
    const ipInt = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
    const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
    const network = (ipInt & mask) >>> 0;
    const broadcast = (network | (~mask >>> 0)) >>> 0;
    const intToIp = (n: number) => `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
    const total = Math.pow(2, 32 - prefixLen);
    const usable = prefixLen >= 31 ? total : Math.max(0, total - 2);
    return {
      category: "Heavy",
      reply: [
        `🌐 *IPv4 CIDR Calculator (${args[0]})*`,
        `• Network Address: *${intToIp(network)}*`,
        `• Broadcast Address: *${intToIp(broadcast)}*`,
        `• Subnet Mask: *${intToIp(mask)}*`,
        `• Usable Host Range: *${prefixLen >= 31 ? intToIp(network) : intToIp(network + 1)}* → *${prefixLen >= 31 ? intToIp(broadcast) : intToIp(broadcast - 1)}*`,
        `• Total IPs: *${total.toLocaleString()}* (Usable: *${usable.toLocaleString()}*)`,
      ].join("\n"),
    };
  }

  // 8. .mac <mac_address>
  if (command === "mac") {
    const clean = (args[0] || "").replace(/[^0-9a-fA-F]/g, "").toUpperCase();
    if (clean.length !== 12) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}mac 00:1A:2B:3C:4D:5E` };
    }
    const pairs = clean.match(/.{2}/g) || [];
    const firstByte = parseInt(pairs[0] || "00", 16);
    const isMulticast = (firstByte & 1) === 1;
    const isLocal = (firstByte & 2) === 2;
    return {
      category: "Heavy",
      reply: [
        `🔌 *MAC Address Analyzer*`,
        `• Colon Format: \`${pairs.join(":")}\``,
        `• Dash Format: \`${pairs.join("-")}\``,
        `• Cisco Format: \`${clean.slice(0, 4)}.${clean.slice(4, 8)}.${clean.slice(8, 12)}\``,
        `• OUI Prefix: *${pairs.slice(0, 3).join(":")}*`,
        `• Cast Type: *${isMulticast ? "Multicast" : "Unicast"}* · Scope: *${isLocal ? "Locally Administered" : "Globally Unique (OUI)"}*`,
      ].join("\n"),
    };
  }

  // 9. .useragent <string>
  if (command === "useragent") {
    if (!rawArgs) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}useragent <User-Agent string>` };
    }
    const ua = rawArgs;
    const osName = /Android/i.test(ua)
      ? "Android"
      : /iPhone|iPad|iOS/i.test(ua)
      ? "iOS"
      : /Windows NT/i.test(ua)
      ? "Windows"
      : /Mac OS X/i.test(ua)
      ? "macOS"
      : /Linux/i.test(ua)
      ? "Linux"
      : "Unknown OS";
    const browser = /Edg\//i.test(ua)
      ? "Microsoft Edge"
      : /Chrome\//i.test(ua)
      ? "Google Chrome / Chromium"
      : /Firefox\//i.test(ua)
      ? "Mozilla Firefox"
      : /Safari\//i.test(ua)
      ? "Apple Safari"
      : /curl/i.test(ua)
      ? "cURL CLI"
      : "Custom Client";
    const device = /Mobile|Android|iPhone/i.test(ua) ? "Mobile" : /Bot|Spider|Crawl/i.test(ua) ? "Crawler/Bot" : "Desktop";
    return {
      category: "Heavy",
      reply: `🖥️ *User-Agent Inspector*\n• OS: *${osName}*\n• Engine/Browser: *${browser}*\n• Device Class: *${device}*`,
    };
  }

  // 10. .httpcode <code>
  if (command === "httpcode") {
    const code = Number(args[0]);
    if (!Number.isInteger(code) || code < 100 || code > 599) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}httpcode 429` };
    }
    const entry = HTTP_STATUS_DB[code];
    const cls =
      code < 200 ? "Informational" : code < 300 ? "Success" : code < 400 ? "Redirection" : code < 500 ? "Client Error" : "Server Error";
    return {
      category: "Heavy",
      reply: [
        `🌐 *HTTP ${code} — ${entry?.title || cls}*`,
        `• Class: *${cls}*`,
        `• Meaning: ${entry?.desc || "Standard HTTP status code in this range."}`,
        `• Action Tip: ${entry?.tip || "Check request headers and endpoint docs."}`,
      ].join("\n"),
    };
  }

  // 11. .chmod <755|rwxr-xr-x>
  if (command === "chmod") {
    const val = (args[0] || "").trim();
    if (/^[0-7]{3}$/.test(val)) {
      const sym = (d: string) => {
        const n = Number(d);
        return `${n & 4 ? "r" : "-"}${n & 2 ? "w" : "-"}${n & 1 ? "x" : "-"}`;
      };
      const rwx = `${sym(val[0])}${sym(val[1])}${sym(val[2])}`;
      return {
        category: "Heavy",
        reply: [
          `🔒 *Linux Permission Calculator (${val})*`,
          `• Symbolic: \`${rwx}\``,
          `• Owner: \`${sym(val[0])}\` | Group: \`${sym(val[1])}\` | Public: \`${sym(val[2])}\``,
          `• Command: \`chmod ${val} <file>\``,
        ].join("\n"),
      };
    }
    if (/^[rwx-]{9}$/.test(val)) {
      const oct = (s: string) =>
        (s[0] === "r" ? 4 : 0) + (s[1] === "w" ? 2 : 0) + (s[2] === "x" ? 1 : 0);
      const code = `${oct(val.slice(0, 3))}${oct(val.slice(3, 6))}${oct(val.slice(6, 9))}`;
      return {
        category: "Heavy",
        reply: `🔒 *Linux Permission Calculator*\n• Symbolic: \`${val}\`\n• Octal: *${code}* (\`chmod ${code}\`)`,
      };
    }
    return { category: "Heavy", status: "error", reply: `Usage: ${prefix}chmod 755 OR ${prefix}chmod rwxr-xr-x` };
  }

  // 12. .cron <expr>
  if (command === "cron") {
    const parts = rawArgs.trim().split(/\s+/);
    if (parts.length !== 5) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}cron */5 * * * *` };
    }
    const [min, hr, dom, mon, dow] = parts;
    const describe = (val: string, unit: string) =>
      val === "*" ? `Every ${unit}` : val.startsWith("*/") ? `Every ${val.slice(2)} ${unit}(s)` : `At ${unit} ${val}`;
    return {
      category: "Heavy",
      reply: [
        `⏰ *Cron Schedule Breakdown* (\`${parts.join(" ")}\`)`,
        `• Minute: *${describe(min, "minute")}*`,
        `• Hour: *${describe(hr, "hour")}*`,
        `• Day of Month: *${describe(dom, "day")}*`,
        `• Month: *${describe(mon, "month")}*`,
        `• Day of Week: *${describe(dow, "weekday")}*`,
      ].join("\n"),
    };
  }

  // =========================================================================
  // B. DEVELOPER, DATA & CODE UTILITIES (12 Commands)
  // =========================================================================

  // 13. .csv2json <csv>
  if (command === "csv2json") {
    const lines = rawArgs.replace(/\\n/g, "\n").trim().split(/\r?\n|;/).filter(Boolean);
    if (lines.length < 2) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}csv2json name,role\\nAli,VIP` };
    }
    const headers = lines[0].split(",").map((h) => h.trim());
    const rows = lines.slice(1, 30).map((line) => {
      const vals = line.split(",").map((v) => v.trim());
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        obj[h || `col_${idx}`] = vals[idx] ?? "";
      });
      return obj;
    });
    return {
      category: "Heavy",
      reply: `📋 *CSV → JSON (${rows.length} rows)*\n\`\`\`json\n${JSON.stringify(rows, null, 2).slice(0, 1500)}\n\`\`\``,
    };
  }

  // 14. .json2csv <json_array>
  if (command === "json2csv") {
    try {
      const parsed = JSON.parse(rawArgs);
      if (!Array.isArray(parsed) || parsed.length === 0 || typeof parsed[0] !== "object") {
        throw new Error("Provide a non-empty JSON array of objects.");
      }
      const keys = Object.keys(parsed[0] as Record<string, unknown>);
      const csvLines = [
        keys.join(","),
        ...parsed.slice(0, 30).map((row) =>
          keys.map((k) => JSON.stringify((row as Record<string, unknown>)[k] ?? "")).join(",")
        ),
      ];
      return {
        category: "Heavy",
        reply: `📊 *JSON → CSV*\n\`\`\`\n${csvLines.join("\n").slice(0, 1500)}\n\`\`\``,
      };
    } catch {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}json2csv [{"name":"Ali","role":"VIP"}]` };
    }
  }

  // 15. .sqlfmt <query>
  if (command === "sqlfmt") {
    if (!rawArgs) return { category: "Heavy", status: "error", reply: `Usage: ${prefix}sqlfmt select id, name from users where role = 'vip'` };
    const keywords = ["SELECT", "FROM", "WHERE", "AND", "OR", "ORDER BY", "GROUP BY", "LIMIT", "INSERT INTO", "VALUES", "UPDATE", "SET", "DELETE FROM", "INNER JOIN", "LEFT JOIN", "ON"];
    let formatted = rawArgs.replace(/\s+/g, " ").trim();
    for (const kw of keywords) {
      const re = new RegExp(`\\b${kw}\\b`, "gi");
      formatted = formatted.replace(re, `\n${kw}`);
    }
    return { category: "Heavy", reply: `🗄️ *Formatted SQL*\n\`\`\`sql\n${formatted.trim()}\n\`\`\`` };
  }

  // 16. .xmlfmt <xml>
  if (command === "xmlfmt") {
    if (!rawArgs || !rawArgs.includes("<")) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}xmlfmt <root><item>7T9</item></root>` };
    }
    let indent = 0;
    const tokens = rawArgs.replace(/>\s*</g, ">\n<").split("\n");
    const out = tokens.map((line) => {
      const t = line.trim();
      if (/^<\/.+>/.test(t)) indent = Math.max(0, indent - 1);
      const pad = "  ".repeat(indent) + t;
      if (/^<[^!?/][^>]*[^/]>$/.test(t) && !/<\/[^>]+>$/.test(t)) indent++;
      return pad;
    });
    return { category: "Heavy", reply: `🧩 *Formatted XML/HTML*\n\`\`\`xml\n${out.join("\n").slice(0, 1500)}\n\`\`\`` };
  }

  // 17. .yamlfmt <json>
  if (command === "yamlfmt") {
    try {
      const obj = JSON.parse(rawArgs);
      const toYaml = (val: unknown, depth = 0): string => {
        const sp = "  ".repeat(depth);
        if (Array.isArray(val)) {
          return val.map((v) => `${sp}- ${typeof v === "object" && v !== null ? "\n" + toYaml(v, depth + 1) : String(v)}`).join("\n");
        }
        if (val && typeof val === "object") {
          return Object.entries(val as Record<string, unknown>)
            .map(([k, v]) =>
              typeof v === "object" && v !== null
                ? `${sp}${k}:\n${toYaml(v, depth + 1)}`
                : `${sp}${k}: ${String(v)}`
            )
            .join("\n");
        }
        return `${sp}${String(val)}`;
      };
      return { category: "Heavy", reply: `📄 *JSON → YAML*\n\`\`\`yaml\n${toYaml(obj).slice(0, 1500)}\n\`\`\`` };
    } catch {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}yamlfmt {"bot":"Aladdin","team":"7T9"}` };
    }
  }

  // 18. .diff <text1> || <text2>
  if (command === "diff") {
    const parts = rawArgs.split("||");
    if (parts.length < 2) return { category: "Heavy", status: "error", reply: `Usage: ${prefix}diff old text || new text` };
    const aLines = parts[0].replace(/\\n/g, "\n").trim().split(/\r?\n| /);
    const bLines = parts[1].replace(/\\n/g, "\n").trim().split(/\r?\n| /);
    const removed = aLines.filter((x) => !bLines.includes(x)).map((x) => `- ${x}`);
    const added = bLines.filter((x) => !aLines.includes(x)).map((x) => `+ ${x}`);
    return {
      category: "Heavy",
      reply: `🔍 *Text Diff Summary*\n\`\`\`diff\n${[...removed, ...added].join("\n") || "No differences detected"}\n\`\`\``,
    };
  }

  // 19. .rot13 <text>
  if (command === "rot13") {
    if (!rawArgs) return { category: "Heavy", status: "error", reply: `Usage: ${prefix}rot13 <text>` };
    const out = rawArgs.replace(/[a-zA-Z]/g, (c) => {
      const base = c <= "Z" ? 65 : 97;
      return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
    });
    return { category: "Heavy", reply: `🔐 *ROT13 Cipher Output*\n\`${out}\`` };
  }

  // 20. .ascii <text>
  if (command === "ascii") {
    if (!rawArgs) return { category: "Heavy", status: "error", reply: `Usage: ${prefix}ascii ALADDIN` };
    const clean = rawArgs.slice(0, 60);
    const dec = [...clean].map((c) => c.charCodeAt(0)).join(" ");
    const hex = [...clean].map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")).join(" ");
    return {
      category: "Heavy",
      reply: `🔢 *ASCII Byte Encoder*\n• Text: ${clean}\n• Decimal: \`${dec}\`\n• Hex: \`${hex}\``,
    };
  }

  // 21. .punycode <domain>
  if (command === "punycode") {
    if (!args[0]) return { category: "Heavy", status: "error", reply: `Usage: ${prefix}punycode münchen.de` };
    const d = args[0].trim();
    const ascii = domainToASCII(d) || d;
    const unicode = domainToUnicode(ascii) || d;
    return {
      category: "Heavy",
      reply: `🌐 *IDN Punycode Converter*\n• Unicode: *${unicode}*\n• ASCII (ACE): \`${ascii}\``,
    };
  }

  // 22. .semver <v1> <v2>
  if (command === "semver") {
    const parseV = (s: string) => s.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
    if (args.length < 2) return { category: "Heavy", status: "error", reply: `Usage: ${prefix}semver 1.4.2 2.0.0` };
    const a = parseV(args[0]);
    const b = parseV(args[1]);
    let cmp = 0;
    for (let i = 0; i < 3; i++) {
      if ((a[i] || 0) !== (b[i] || 0)) {
        cmp = (a[i] || 0) > (b[i] || 0) ? 1 : -1;
        break;
      }
    }
    const relation = cmp === 0 ? "EQUAL (=)" : cmp > 0 ? `${args[0]} is NEWER (>)` : `${args[1]} is NEWER (<)`;
    return {
      category: "Heavy",
      reply: `📦 *SemVer Comparator*\n• Compare: \`${args[0]}\` vs \`${args[1]}\`\n• Result: *${relation}*`,
    };
  }

  // 23. .gitignore <stack>
  if (command === "gitignore") {
    const stack = (args[0] || "node").toLowerCase();
    const presets: Record<string, string> = {
      node: "node_modules/\ndist/\n.env\n.env.local\n*.log\ncoverage/\n.DS_Store",
      python: "__pycache__/\n*.py[cod]\n.venv/\nvenv/\n.env\ndist/\n*.egg-info/",
      react: "node_modules/\ndist/\nbuild/\n.env*\n.vite/\ncoverage/\n*.local",
      android: "*.apk\n*.aab\n.gradle/\nlocal.properties\nbuild/\n.idea/\n*.iml",
    };
    return {
      category: "Heavy",
      reply: `📄 *.gitignore (${stack})*\n\`\`\`\n${presets[stack] || presets.node}\n\`\`\``,
    };
  }

  // 24. .docker <stack>
  if (command === "docker") {
    const stack = (args[0] || "node").toLowerCase();
    const dockerfiles: Record<string, string> = {
      node: `FROM node:22-alpine\nWORKDIR /app\nCOPY package*.json ./\nRUN npm ci --omit=dev\nCOPY . .\nEXPOSE 3000\nCMD ["npm", "start"]`,
      python: `FROM python:3.12-slim\nWORKDIR /app\nCOPY requirements.txt .\nRUN pip install --no-cache-dir -r requirements.txt\nCOPY . .\nCMD ["python", "app.py"]`,
      static: `FROM nginx:alpine\nCOPY dist/ /usr/share/nginx/html\nEXPOSE 80\nCMD ["nginx", "-g", "daemon off;"]`,
    };
    return {
      category: "Heavy",
      reply: `🐳 *Production Dockerfile (${stack})*\n\`\`\`dockerfile\n${dockerfiles[stack] || dockerfiles.node}\n\`\`\``,
    };
  }

  // =========================================================================
  // C. HEAVY VISUAL CARD & IMAGE EFFECTS (10 Commands)
  // =========================================================================

  // 25. .badge <label> | <value> | [#hex]
  if (command === "badge") {
    const segs = rawArgs.split("|").map((s) => s.trim());
    const label = escapeXml((segs[0] || "TEAM 7T9").slice(0, 24));
    const value = escapeXml((segs[1] || "ONLINE").slice(0, 24));
    const color = parseHexColor(segs[2] || "#10b981", "#10b981");
    const svg = Buffer.from(
      `<svg width="640" height="140" xmlns="http://www.w3.org/2000/svg">
        <rect width="640" height="140" rx="22" fill="#030712"/>
        <rect x="20" y="20" width="290" height="100" rx="14" fill="#1e293b"/>
        <rect x="310" y="20" width="310" height="100" rx="14" fill="${color}"/>
        <text x="165" y="82" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="700" fill="#f8fafc" text-anchor="middle">${label}</text>
        <text x="465" y="82" font-family="DejaVu Sans, Arial, sans-serif" font-size="30" font-weight="900" fill="#020617" text-anchor="middle">${value}</text>
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "Media",
      reply: `🏷️ *HD Status Badge Ready*`,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // 26. .cert <name> | [title]
  if (command === "cert") {
    const segs = rawArgs.split("|").map((s) => s.trim());
    const recipient = escapeXml((segs[0] || ctx.user.name || "CHAMPION").slice(0, 28));
    const award = escapeXml((segs[1] || "ELITE TEAM 7T9 HONOR").slice(0, 40));
    const dateStr = escapeXml(new Date().toISOString().slice(0, 10));
    const svg = Buffer.from(
      `<svg width="1000" height="680" xmlns="http://www.w3.org/2000/svg">
        <rect width="1000" height="680" fill="#04120d"/>
        <rect x="26" y="26" width="948" height="628" rx="18" fill="none" stroke="#eab308" stroke-width="6"/>
        <rect x="44" y="44" width="912" height="592" rx="12" fill="none" stroke="#10b981" stroke-width="2"/>
        <text x="500" y="132" font-family="DejaVu Serif, Georgia, serif" font-size="48" font-weight="900" fill="#fde047" text-anchor="middle" letter-spacing="5">CERTIFICATE OF HONOR</text>
        <text x="500" y="190" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" fill="#a7f3d0" text-anchor="middle" letter-spacing="3">ALADDIN MD 7T9 ROYAL REGISTRY</text>
        <text x="500" y="278" font-family="DejaVu Sans, Arial, sans-serif" font-size="24" fill="#94a3b8" text-anchor="middle">PROUDLY PRESENTED TO</text>
        <text x="500" y="366" font-family="DejaVu Serif, Georgia, serif" font-size="64" font-weight="900" fill="#ffffff" text-anchor="middle">${recipient}</text>
        <line x1="200" y1="396" x2="800" y2="396" stroke="#eab308" stroke-width="2"/>
        <text x="500" y="460" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" font-weight="700" fill="#34d399" text-anchor="middle">${award}</text>
        <text x="230" y="575" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" fill="#cbd5e1" text-anchor="middle">Issued: ${dateStr}</text>
        <text x="760" y="575" font-family="DejaVu Serif, Georgia, serif" font-size="22" font-weight="700" fill="#fde047" text-anchor="middle">LAIBA QUEEN &amp; MUSTAFA KING</text>
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "Media",
      reply: `🏆 *Royal Certificate Issued for ${segs[0] || ctx.user.name}*`,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // 27. .idcard <name> | [role]
  if (command === "idcard") {
    const segs = rawArgs.split("|").map((s) => s.trim());
    const name = escapeXml((segs[0] || ctx.user.name).slice(0, 24).toUpperCase());
    const role = escapeXml((segs[1] || "CYBER AGENT 7T9").slice(0, 26).toUpperCase());
    const idCode = escapeXml(`7T9-${ctx.user.phone.slice(-6)}`);
    const svg = Buffer.from(
      `<svg width="860" height="500" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="idg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#042f2e"/>
            <stop offset="100%" stop-color="#020617"/>
          </linearGradient>
        </defs>
        <rect width="860" height="500" rx="30" fill="url(#idg)" stroke="#10b981" stroke-width="5"/>
        <rect x="44" y="44" width="180" height="200" rx="22" fill="#064e3b" stroke="#34d399" stroke-width="3"/>
        <text x="134" y="160" font-family="DejaVu Sans, Arial, sans-serif" font-size="68" font-weight="900" fill="#6ee7b7" text-anchor="middle">7T9</text>
        <text x="260" y="96" font-family="DejaVu Sans Mono, monospace" font-size="22" font-weight="700" fill="#34d399" letter-spacing="4">ALADDIN MD • OFFICIAL PASS</text>
        <text x="260" y="170" font-family="DejaVu Sans, Arial, sans-serif" font-size="48" font-weight="900" fill="#ffffff">${name}</text>
        <text x="260" y="224" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" font-weight="700" fill="#fde047">${role}</text>
        <line x1="44" y1="300" x2="816" y2="300" stroke="rgba(52,211,153,0.35)" stroke-width="2"/>
        <text x="48" y="360" font-family="DejaVu Sans Mono, monospace" font-size="22" fill="#94a3b8">AGENT ID: ${idCode}</text>
        <text x="48" y="405" font-family="DejaVu Sans Mono, monospace" font-size="22" fill="#6ee7b7">CLEARANCE: LEVEL ${ctx.user.level} • ${ctx.user.role.toUpperCase()}</text>
        <text x="48" y="452" font-family="DejaVu Sans, Arial, sans-serif" font-size="18" fill="#64748b">VERIFIED BY TEAM 7T9 SECURITY MATRIX</text>
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "Media",
      reply: `🪪 *Agent ID Card Generated*`,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // 28. .qrwifi <SSID> | <password> | [WPA]
  if (command === "qrwifi") {
    const segs = rawArgs.split("|").map((s) => s.trim());
    if (!segs[0]) return { category: "Media", status: "error", reply: `Usage: ${prefix}qrwifi MyWiFi | MyPass123 | WPA` };
    const ssid = segs[0].replace(/([\\;,:"])/g, "\\$1");
    const pass = (segs[1] || "").replace(/([\\;,:"])/g, "\\$1");
    const enc = (segs[2] || (pass ? "WPA" : "nopass")).toUpperCase();
    const payload = `WIFI:T:${enc};S:${ssid};P:${pass};;`;
    const dataUrl = await QRCode.toDataURL(payload, { width: 640, margin: 2 });
    return {
      category: "Media",
      reply: `📶 *Wi-Fi Instant Connect QR Ready*\n• Network: *${segs[0]}* (${enc})`,
      imageDataUrl: dataUrl,
    };
  }

  // 29. .qrvcard <name> | <phone> | [email]
  if (command === "qrvcard") {
    const segs = rawArgs.split("|").map((s) => s.trim());
    if (segs.length < 2 || !segs[0] || !segs[1]) {
      return { category: "Media", status: "error", reply: `Usage: ${prefix}qrvcard Mustafa King | +923113921794 | team7t9@example.com` };
    }
    const vcard = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      `FN:${segs[0]}`,
      `TEL:${segs[1]}`,
      segs[2] ? `EMAIL:${segs[2]}` : "",
      "END:VCARD",
    ]
      .filter(Boolean)
      .join("\n");
    const dataUrl = await QRCode.toDataURL(vcard, { width: 640, margin: 2 });
    return {
      category: "Media",
      reply: `📇 *vCard Contact QR Ready for ${segs[0]}*`,
      imageDataUrl: dataUrl,
    };
  }

  // 30. .barcode <text>
  if (command === "barcode") {
    const txt = (rawArgs || "7T9-2026").slice(0, 28);
    let bars = "";
    let x = 50;
    for (let i = 0; i < txt.length && x < 740; i++) {
      const code = txt.charCodeAt(i);
      for (let b = 0; b < 4; b++) {
        const w = ((code >> b) & 1) ? 6 : 3;
        if (b % 2 === 0) {
          bars += `<rect x="${x}" y="40" width="${w}" height="180" fill="#020617"/>`;
        }
        x += w + 3;
      }
    }
    const svg = Buffer.from(
      `<svg width="800" height="290" xmlns="http://www.w3.org/2000/svg">
        <rect width="800" height="290" rx="18" fill="#ffffff"/>
        ${bars}
        <text x="400" y="258" font-family="DejaVu Sans Mono, monospace" font-size="26" font-weight="700" fill="#020617" text-anchor="middle">${escapeXml(txt)}</text>
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "Media",
      reply: `🏷️ *Barcode Generated:* \`${txt}\``,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // 31. .invert
  if (command === "invert") {
    if (!attachment || attachment.type !== "image") {
      return { category: "Media", status: "error", reply: `🎞️ Attach or reply to a photo with \`${prefix}invert\`.` };
    }
    const out = await sharp(Buffer.from(attachment.base64, "base64")).negate({ alpha: false }).jpeg({ quality: 90 }).toBuffer();
    return { category: "Media", reply: `🎞️ *Negative Film Invert Applied*`, imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}` };
  }

  // 32. .sepia
  if (command === "sepia") {
    if (!attachment || attachment.type !== "image") {
      return { category: "Media", status: "error", reply: `🤎 Attach or reply to a photo with \`${prefix}sepia\`.` };
    }
    const out = await sharp(Buffer.from(attachment.base64, "base64"))
      .grayscale()
      .tint({ r: 175, g: 132, b: 86 })
      .jpeg({ quality: 90 })
      .toBuffer();
    return { category: "Media", reply: `🤎 *Vintage Sepia Tone Applied*`, imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}` };
  }

  // 33. .pixelate [blockSize]
  if (command === "pixelate") {
    if (!attachment || attachment.type !== "image") {
      return { category: "Media", status: "error", reply: `👾 Attach or reply to a photo with \`${prefix}pixelate [8-40]\`.` };
    }
    const raw = Buffer.from(attachment.base64, "base64");
    const meta = await sharp(raw).metadata();
    const w = meta.width || 600;
    const h = meta.height || 600;
    const factor = Math.min(40, Math.max(6, Number(args[0]) || 16));
    const small = await sharp(raw).resize(Math.max(12, Math.round(w / factor)), Math.max(12, Math.round(h / factor)), { kernel: "nearest" }).toBuffer();
    const out = await sharp(small).resize(w, h, { kernel: "nearest" }).jpeg({ quality: 90 }).toBuffer();
    return { category: "Media", reply: `👾 *Retro Pixel Art Effect Applied*`, imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}` };
  }

  // 34. .flipimg [h|v]
  if (command === "flipimg") {
    if (!attachment || attachment.type !== "image") {
      return { category: "Media", status: "error", reply: `🔄 Attach or reply to a photo with \`${prefix}flipimg [h|v]\`.` };
    }
    const vertical = args[0]?.toLowerCase() === "v";
    const pipe = sharp(Buffer.from(attachment.base64, "base64"));
    const out = await (vertical ? pipe.flip() : pipe.flop()).jpeg({ quality: 90 }).toBuffer();
    return {
      category: "Media",
      reply: `🔄 *Image Flipped (${vertical ? "Vertical" : "Horizontal"})*`,
      imageDataUrl: `data:image/jpeg;base64,${out.toString("base64")}`,
    };
  }

  // =========================================================================
  // D. MATH, SCIENCE, FINANCE & PRODUCTIVITY (16 Commands)
  // =========================================================================

  // 35. .compound <principal> <rate%> <years>
  if (command === "compound") {
    const [p, r, t] = args.map(Number);
    if (![p, r, t].every(Number.isFinite) || p <= 0 || t <= 0) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}compound 100000 12 5` };
    }
    const amount = p * Math.pow(1 + r / 100, t);
    const interest = amount - p;
    return {
      category: "Heavy",
      reply: [
        `📈 *Compound Interest Projection*`,
        `• Principal: *${p.toLocaleString()}*`,
        `• Rate: *${r}%/yr* · Duration: *${t} years*`,
        `• Interest Earned: *${Math.round(interest).toLocaleString()}*`,
        `• Final Value: *${Math.round(amount).toLocaleString()}*`,
      ].join("\n"),
    };
  }

  // 36. .emi <loan> <annual_rate%> <months>
  if (command === "emi") {
    const [p, annualR, months] = args.map(Number);
    if (![p, annualR, months].every(Number.isFinite) || p <= 0 || months <= 0) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}emi 500000 14 24` };
    }
    const r = annualR / 12 / 100;
    const emi = r === 0 ? p / months : (p * r * Math.pow(1 + r, months)) / (Math.pow(1 + r, months) - 1);
    const totalPay = emi * months;
    return {
      category: "Heavy",
      reply: [
        `🏦 *Monthly Loan EMI Breakdown*`,
        `• Monthly EMI: *${Math.round(emi).toLocaleString()}*`,
        `• Total Interest: *${Math.round(totalPay - p).toLocaleString()}*`,
        `• Total Payable: *${Math.round(totalPay).toLocaleString()}*`,
      ].join("\n"),
    };
  }

  // 37. .profit <cost> <sell>
  if (command === "profit") {
    const [cost, sell] = args.map(Number);
    if (!Number.isFinite(cost) || !Number.isFinite(sell) || cost <= 0) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}profit 1200 1650` };
    }
    const diff = sell - cost;
    const margin = (diff / sell) * 100;
    const markup = (diff / cost) * 100;
    return {
      category: "Heavy",
      reply: [
        `💹 *Profit & Margin Analyzer*`,
        `• ${diff >= 0 ? "Net Profit" : "Net Loss"}: *${diff.toFixed(2)}*`,
        `• Profit Margin: *${margin.toFixed(2)}%*`,
        `• Markup: *${markup.toFixed(2)}%*`,
      ].join("\n"),
    };
  }

  // 38. .gpa <grades or scores>
  if (command === "gpa") {
    if (args.length === 0) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}gpa A A- B+ B OR ${prefix}gpa 88 92 79` };
    }
    const gradeMap: Record<string, number> = {
      "A+": 4.0, A: 4.0, "A-": 3.7, "B+": 3.3, B: 3.0, "B-": 2.7,
      "C+": 2.3, C: 2.0, "C-": 1.7, "D+": 1.3, D: 1.0, F: 0.0,
    };
    const pts = args.map((g) => {
      const up = g.toUpperCase();
      if (up in gradeMap) return gradeMap[up];
      const num = Number(g);
      if (Number.isFinite(num)) {
        if (num <= 4) return Math.max(0, num);
        if (num >= 85) return 4.0;
        if (num >= 80) return 3.7;
        if (num >= 75) return 3.3;
        if (num >= 70) return 3.0;
        if (num >= 65) return 2.7;
        if (num >= 60) return 2.3;
        if (num >= 50) return 2.0;
        return 0;
      }
      return NaN;
    }).filter((x) => !Number.isNaN(x));
    if (pts.length === 0) return { category: "Heavy", status: "error", reply: `Usage: ${prefix}gpa A B+ A-` };
    const avg = pts.reduce((a, b) => a + b, 0) / pts.length;
    return {
      category: "Heavy",
      reply: `🎓 *GPA Calculator (${pts.length} subjects)*\n• Computed GPA: *${avg.toFixed(2)} / 4.00*`,
    };
  }

  // 39. .quadratic <a> <b> <c>
  if (command === "quadratic") {
    const [a, b, c] = args.map(Number);
    if (![a, b, c].every(Number.isFinite) || a === 0) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}quadratic 1 -5 6` };
    }
    const disc = b * b - 4 * a * c;
    const vx = -b / (2 * a);
    const vy = a * vx * vx + b * vx + c;
    let rootsStr = "";
    if (disc > 0) {
      const r1 = (-b + Math.sqrt(disc)) / (2 * a);
      const r2 = (-b - Math.sqrt(disc)) / (2 * a);
      rootsStr = `x₁ = *${r1.toFixed(4)}*, x₂ = *${r2.toFixed(4)}*`;
    } else if (disc === 0) {
      rootsStr = `x = *${vx.toFixed(4)}* (Double Root)`;
    } else {
      const real = (-b / (2 * a)).toFixed(3);
      const imag = (Math.sqrt(-disc) / (2 * a)).toFixed(3);
      rootsStr = `x₁ = *${real} + ${imag}i*, x₂ = *${real} - ${imag}i*`;
    }
    return {
      category: "Heavy",
      reply: [
        `📐 *Quadratic Solver (${a}x² + ${b}x + ${c} = 0)*`,
        `• Discriminant (Δ): *${disc}*`,
        `• Roots: ${rootsStr}`,
        `• Vertex: (${vx.toFixed(2)}, ${vy.toFixed(2)})`,
      ].join("\n"),
    };
  }

  // 40. .matrix <a b c d | a,b;c,d>
  if (command === "matrix") {
    const nums = rawArgs
      .replace(/[;,]+/g, " ")
      .trim()
      .split(/\s+/)
      .map(Number);
    if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) {
      return { category: "Heavy", status: "error", reply: `Usage (2x2 matrix): ${prefix}matrix 4 7 2 6 (or ${prefix}matrix 4,7;2,6)` };
    }
    const [a, b, c, d] = nums as [number, number, number, number];
    const det = a * d - b * c;
    const inverseLine =
      det !== 0
        ? `• Inverse: \`[[${(d / det).toFixed(3)}, ${(-b / det).toFixed(3)}], [${(-c / det).toFixed(3)}, ${(a / det).toFixed(3)}]]\``
        : `• Inverse: _Singular matrix (det = 0)_`;
    return {
      category: "Heavy",
      reply: [
        `🔢 *2×2 Matrix Analyzer*`,
        `• Determinant: *${det}*`,
        `• Trace: *${a + d}*`,
        `• Transpose: \`[[${a}, ${c}], [${b}, ${d}]]\``,
        inverseLine,
      ].join("\n"),
    };
  }

  // 41. .stats <n1 n2 n3...>
  if (command === "stats") {
    const nums = args.slice(0, 500).map(Number).filter(Number.isFinite);
    if (nums.length < 2) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}stats 10 20 20 35 50` };
    }
    const sorted = [...nums].sort((x, y) => x - y);
    const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    const variance = nums.reduce((acc, n) => acc + (n - mean) ** 2, 0) / nums.length;
    return {
      category: "Heavy",
      reply: [
        `📊 *Descriptive Statistics (${nums.length} items)*`,
        `• Mean: *${mean.toFixed(3)}* | Median: *${median}*`,
        `• Min: *${sorted[0]}* | Max: *${sorted[sorted.length - 1]}*`,
        `• Std Dev (σ): *${Math.sqrt(variance).toFixed(3)}* | Variance: *${variance.toFixed(3)}*`,
      ].join("\n"),
    };
  }

  // 42. .roman <number|roman>
  if (command === "roman") {
    const inp = (args[0] || "").trim().toUpperCase();
    if (!inp) return { category: "Heavy", status: "error", reply: `Usage: ${prefix}roman 2026 OR ${prefix}roman MMXXVI` };
    if (/^\d+$/.test(inp)) {
      let n = Number(inp);
      if (n < 1 || n > 3999) return { category: "Heavy", status: "error", reply: "Enter an integer between 1 and 3999." };
      const table: Array<[number, string]> = [
        [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
        [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
      ];
      let res = "";
      for (const [v, sym] of table) {
        while (n >= v) {
          res += sym;
          n -= v;
        }
      }
      return { category: "Heavy", reply: `🏛️ *Roman Numeral:* ${inp} = *${res}*` };
    }
    const rMap: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    if (!/^[IVXLCDM]+$/.test(inp)) return { category: "Heavy", status: "error", reply: "Invalid Roman numeral." };
    let total = 0;
    for (let i = 0; i < inp.length; i++) {
      const cur = rMap[inp[i]];
      const next = rMap[inp[i + 1]] || 0;
      total += cur < next ? -cur : cur;
    }
    return { category: "Heavy", reply: `🏛️ *Decimal Value:* ${inp} = *${total}*` };
  }

  // 43. .epoch [timestamp|date]
  if (command === "epoch") {
    const val = rawArgs.trim();
    const dt = !val
      ? new Date()
      : /^\d{9,13}$/.test(val)
      ? new Date(val.length === 10 ? Number(val) * 1000 : Number(val))
      : new Date(val);
    if (Number.isNaN(dt.getTime())) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}epoch 1765500000 OR ${prefix}epoch 2026-12-12` };
    }
    return {
      category: "Heavy",
      reply: [
        `⏱️ *Unix Epoch Converter*`,
        `• Seconds: \`${Math.floor(dt.getTime() / 1000)}\``,
        `• Milliseconds: \`${dt.getTime()}\``,
        `• UTC: *${dt.toUTCString()}*`,
        `• ISO-8601: \`${dt.toISOString()}\``,
      ].join("\n"),
    };
  }

  // 44. .timezone <city|tz1> [city|tz2]
  if (command === "timezone") {
    const aliases: Record<string, string> = {
      karachi: "Asia/Karachi",
      lahore: "Asia/Karachi",
      islamabad: "Asia/Karachi",
      pakistan: "Asia/Karachi",
      london: "Europe/London",
      uk: "Europe/London",
      dubai: "Asia/Dubai",
      uae: "Asia/Dubai",
      riyadh: "Asia/Riyadh",
      makkah: "Asia/Riyadh",
      jeddah: "Asia/Riyadh",
      delhi: "Asia/Kolkata",
      mumbai: "Asia/Kolkata",
      india: "Asia/Kolkata",
      newyork: "America/New_York",
      nyc: "America/New_York",
      losangeles: "America/Los_Angeles",
      tokyo: "Asia/Tokyo",
      singapore: "Asia/Singapore",
      istanbul: "Europe/Istanbul",
      paris: "Europe/Paris",
      berlin: "Europe/Berlin",
      sydney: "Australia/Sydney",
      utc: "UTC",
      gmt: "UTC",
    };
    const resolveTz = (raw: string): string => {
      const cleaned = raw.trim();
      const key = cleaned.toLowerCase().replace(/[\s_-]+/g, "");
      if (aliases[key]) return aliases[key];
      try {
        const allZones = Intl.supportedValuesOf("timeZone");
        const exact = allZones.find((z) => z.toLowerCase() === cleaned.toLowerCase());
        if (exact) return exact;
        const partial = allZones.find((z) => z.toLowerCase().includes(cleaned.toLowerCase()));
        if (partial) return partial;
      } catch {
        // ignore
      }
      return cleaned;
    };

    const tz1 = resolveTz(args[0] || "Asia/Karachi");
    const tz2 = resolveTz(args[1] || (tz1 === "Asia/Karachi" ? "America/New_York" : "Asia/Karachi"));
    try {
      const now = new Date();
      const fmt = (tz: string) =>
        new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          dateStyle: "medium",
          timeStyle: "medium",
        }).format(now);
      return {
        category: "Heavy",
        reply: [
          `🌍 *Live Timezone Comparison*`,
          `• *${tz1}:* ${fmt(tz1)}`,
          `• *${tz2}:* ${fmt(tz2)}`,
        ].join("\n"),
      };
    } catch {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}timezone London (or ${prefix}timezone Asia/Karachi Europe/London)` };
    }
  }

  // 45. .aspect <w> <h>
  if (command === "aspect") {
    const w = Number(args[0]);
    const h = Number(args[1]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}aspect 1920 1080` };
    }
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const g = gcd(Math.round(w), Math.round(h));
    const rw = Math.round(w) / g;
    const rh = Math.round(h) / g;
    return {
      category: "Heavy",
      reply: [
        `📐 *Aspect Ratio Calculator (${w}×${h})*`,
        `• Exact Ratio: *${rw}:${rh}* (${(w / h).toFixed(3)})`,
        `• 720p Equivalent: *${Math.round((720 * w) / h)}×720*`,
        `• 1080p Equivalent: *${Math.round((1080 * w) / h)}×1080*`,
      ].join("\n"),
    };
  }

  // 46. .px2rem <px> [base]
  if (command === "px2rem") {
    const px = Number(args[0]);
    const base = Number(args[1]) || 16;
    if (!Number.isFinite(px) || base <= 0) {
      return { category: "Heavy", status: "error", reply: `Usage: ${prefix}px2rem 24 16` };
    }
    return {
      category: "Heavy",
      reply: `🎨 *CSS Unit Converter*\n• \`${px}px\` (base ${base}px) = *${(px / base).toFixed(4)}rem* | *${((px / base) * 100).toFixed(1)}%*`,
    };
  }

  // 47. .colorpalette <#hex>
  if (command === "colorpalette") {
    const hex = parseHexColor(args[0] || "#10b981");
    const { h, s, l } = hexToHsl(hex);
    const palette = [
      hex,
      hslToHex(h + 25, s, Math.min(82, l + 12)),
      hslToHex(h - 25, s, Math.max(22, l - 12)),
      hslToHex(h + 180, s, l),
      hslToHex(h, Math.max(15, s - 45), 14),
    ];
    const rects = palette
      .map(
        (c, i) =>
          `<rect x="${40 + i * 176}" y="95" width="160" height="220" rx="20" fill="${c}"/>
           <text x="${120 + i * 176}" y="355" font-family="DejaVu Sans Mono, monospace" font-size="22" font-weight="700" fill="#f8fafc" text-anchor="middle">${c.toUpperCase()}</text>`
      )
      .join("");
    const svg = Buffer.from(
      `<svg width="960" height="410" xmlns="http://www.w3.org/2000/svg">
        <rect width="960" height="410" rx="26" fill="#030712"/>
        <text x="480" y="58" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" font-weight="900" fill="#6ee7b7" text-anchor="middle">ALADDIN MD 7T9 • HARMONIOUS PALETTE</text>
        ${rects}
      </svg>`
    );
    const png = await sharp(svg).png().toBuffer();
    return {
      category: "Media",
      reply: `🎨 *5-Color Harmony Palette*\n• Colors: ${palette.map((c) => `\`${c.toUpperCase()}\``).join(" • ")}`,
      imageDataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
  }

  // 48. .wordfreq <text>
  if (command === "wordfreq") {
    if (!rawArgs) return { category: "Heavy", status: "error", reply: `Usage: ${prefix}wordfreq <paragraph>` };
    const words = rawArgs.toLowerCase().match(/[a-z0-9']+/g) || [];
    const counts = new Map<string, number>();
    for (const w of words) counts.set(w, (counts.get(w) || 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const readSec = Math.max(1, Math.round((words.length / 200) * 60));
    return {
      category: "Heavy",
      reply: [
        `📝 *Text Frequency & Readability*`,
        `• Words: *${words.length}* | Unique: *${counts.size}* | Est. Read Time: *${readSec}s*`,
        `• Top Words: ${top.map(([w, c]) => `${w} (${c})`).join(", ") || "N/A"}`,
      ].join("\n"),
    };
  }

  // 49. .lorem [paragraphs]
  if (command === "lorem") {
    const count = Math.min(5, Math.max(1, Number(args[0]) || 2));
    const sample =
      "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.";
    return {
      category: "Heavy",
      reply: `📄 *Lorem Ipsum (${count} paragraph${count > 1 ? "s" : ""})*\n\n${Array(count).fill(sample).join("\n\n")}`,
    };
  }

  // 50. .pomodoro [focus_mins]
  if (command === "pomodoro") {
    const focus = Math.min(90, Math.max(15, Number(args[0]) || 25));
    const shortBrk = Math.max(5, Math.round(focus / 5));
    const now = new Date();
    const fmtTime = (addMins: number) =>
      new Date(now.getTime() + addMins * 60000).toISOString().slice(11, 16) + " UTC";
    return {
      category: "Heavy",
      reply: [
        `🍅 *Pomodoro Deep-Focus Schedule (${focus}m / ${shortBrk}m)*`,
        `• Sprint 1: *${fmtTime(0)} → ${fmtTime(focus)}*`,
        `• Break 1: *${fmtTime(focus)} → ${fmtTime(focus + shortBrk)}*`,
        `• Sprint 2: *${fmtTime(focus + shortBrk)} → ${fmtTime(focus * 2 + shortBrk)}*`,
        `• Long Break: *${fmtTime(focus * 2 + shortBrk)} → ${fmtTime(focus * 2 + shortBrk + 15)}*`,
      ].join("\n"),
    };
  }

  return null;
}
