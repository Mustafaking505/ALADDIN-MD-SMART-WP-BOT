import crypto from "node:crypto";
import { fetchWithTimeout } from "../../config/env.ts";
import type { CommandContext, CommandResult } from "../types.ts";

const MORSE_TABLE: Record<string, string> = {
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....",
  I: "..", J: ".---", K: "-.-", L: ".-..", M: "--", N: "-.", O: "---", P: ".--.",
  Q: "--.-", R: ".-.", S: "...", T: "-", U: "..-", V: "...-", W: ".--", X: "-..-",
  Y: "-.--", Z: "--..",
  "0": "-----", "1": ".----", "2": "..---", "3": "...--", "4": "....-",
  "5": ".....", "6": "-....", "7": "--...", "8": "---..", "9": "----.",
  " ": "/",
};

const REVERSE_MORSE: Record<string, string> = Object.fromEntries(
  Object.entries(MORSE_TABLE).map(([k, v]) => [v, k])
);

const SMALL_CAPS: Record<string, string> = {
  a: "ᴀ", b: "ʙ", c: "ᴄ", d: "ᴅ", e: "ᴇ", f: "ғ", g: "ɢ", h: "ʜ", i: "ɪ",
  j: "ᴊ", k: "ᴋ", l: "ʟ", m: "ᴍ", n: "ɴ", o: "ᴏ", p: "ᴘ", q: "ǫ", r: "ʀ",
  s: "s", t: "ᴛ", u: "ᴜ", v: "ᴠ", w: "ᴡ", x: "x", y: "ʏ", z: "ᴢ",
};

function mapAsciiOffset(input: string, upperStart: number, lowerStart: number): string {
  return Array.from(input)
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code >= 65 && code <= 90) return String.fromCodePoint(upperStart + (code - 65));
      if (code >= 97 && code <= 122) return String.fromCodePoint(lowerStart + (code - 97));
      return ch;
    })
    .join("");
}

const HOROSCOPE_DATA: Record<string, { dates: string; element: string; forecast: string; lucky: number }> = {
  aries: { dates: "Mar 21 – Apr 19", element: "Fire", forecast: "Bold initiative opens a surprise opportunity today. Trust your instincts on a fast decision.", lucky: 9 },
  taurus: { dates: "Apr 20 – May 20", element: "Earth", forecast: "Steady focus brings practical progress. A thoughtful message from someone close brightens your evening.", lucky: 6 },
  gemini: { dates: "May 21 – Jun 20", element: "Air", forecast: "Curiosity sparks great conversations. Share your creative idea—people are ready to listen.", lucky: 5 },
  cancer: { dates: "Jun 21 – Jul 22", element: "Water", forecast: "Protect your peace and prioritize close bonds. Small acts of kindness pay off twofold.", lucky: 2 },
  leo: { dates: "Jul 23 – Aug 22", element: "Fire", forecast: "Your natural confidence inspires everyone around you. Step up and lead with warmth.", lucky: 1 },
  virgo: { dates: "Aug 23 – Sep 22", element: "Earth", forecast: "Organizing one cluttered task frees up major momentum. Attention to detail wins praise.", lucky: 4 },
  libra: { dates: "Sep 23 – Oct 22", element: "Air", forecast: "Balance and diplomacy resolve a lingering question. Make time for music or art tonight.", lucky: 7 },
  scorpio: { dates: "Oct 23 – Nov 21", element: "Water", forecast: "Sharp intuition reveals what others miss. Channel your determination into a long-term goal.", lucky: 8 },
  sagittarius: { dates: "Nov 22 – Dec 21", element: "Fire", forecast: "Adventure and optimism guide your steps. Say yes to learning something completely new.", lucky: 3 },
  capricorn: { dates: "Dec 22 – Jan 19", element: "Earth", forecast: "Disciplined effort builds lasting rewards. Recognition arrives from steady persistence.", lucky: 10 },
  aquarius: { dates: "Jan 20 – Feb 18", element: "Air", forecast: "Fresh original thinking breaks an old stalemate. Connect with friends who match your vision.", lucky: 11 },
  pisces: { dates: "Feb 19 – Mar 20", element: "Water", forecast: "Creativity flows effortlessly today. Trust your empathy and take quiet time to recharge.", lucky: 12 },
};

const stopwatchStore = new Map<string, { startedAt: number; laps: number[] }>();

function formatElapsed(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const remMs = Math.floor(ms % 1000);
  return `${mins}m ${String(secs).padStart(2, "0")}.${String(remMs).padStart(3, "0")}s`;
}

function factorizeSmall(n: number): number[] {
  const factors: number[] = [];
  let rem = n;
  while (rem % 2 === 0) {
    factors.push(2);
    rem = Math.floor(rem / 2);
  }
  let d = 3;
  while (d * d <= rem && factors.length < 32) {
    while (rem % d === 0) {
      factors.push(d);
      rem = Math.floor(rem / d);
    }
    d += 2;
  }
  if (rem > 1) factors.push(rem);
  return factors;
}

const UNIT_FACTORS: Record<string, { group: string; toBase: number; label: string }> = {
  km: { group: "length", toBase: 1000, label: "Kilometers" },
  m: { group: "length", toBase: 1, label: "Meters" },
  cm: { group: "length", toBase: 0.01, label: "Centimeters" },
  mm: { group: "length", toBase: 0.001, label: "Millimeters" },
  mi: { group: "length", toBase: 1609.344, label: "Miles" },
  ft: { group: "length", toBase: 0.3048, label: "Feet" },
  in: { group: "length", toBase: 0.0254, label: "Inches" },
  kg: { group: "mass", toBase: 1000, label: "Kilograms" },
  g: { group: "mass", toBase: 1, label: "Grams" },
  mg: { group: "mass", toBase: 0.001, label: "Milligrams" },
  lb: { group: "mass", toBase: 453.59237, label: "Pounds" },
  oz: { group: "mass", toBase: 28.349523, label: "Ounces" },
  b: { group: "data", toBase: 1, label: "Bytes" },
  kb: { group: "data", toBase: 1024, label: "Kilobytes" },
  mb: { group: "data", toBase: 1024 * 1024, label: "Megabytes" },
  gb: { group: "data", toBase: 1024 * 1024 * 1024, label: "Gigabytes" },
  tb: { group: "data", toBase: 1024 * 1024 * 1024 * 1024, label: "Terabytes" },
};

export async function handleExtraCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, args, rawArgs, user } = ctx;

  // 1. .reverse
  if (command === "reverse") {
    if (!rawArgs) return { category: "Text", status: "error", reply: "❓ Usage: `.reverse <text>`" };
    const rev = Array.from(rawArgs).reverse().join("");
    return { category: "Text", reply: `🔁 *Reversed Text*\n\n${rev}\n\n• Characters: ${rawArgs.length}` };
  }

  // 2. .upper
  if (command === "upper") {
    if (!rawArgs) return { category: "Text", status: "error", reply: "❓ Usage: `.upper <text>`" };
    return { category: "Text", reply: `🔠 *UPPERCASE*\n\n${rawArgs.toUpperCase()}` };
  }

  // 3. .lower
  if (command === "lower") {
    if (!rawArgs) return { category: "Text", status: "error", reply: "❓ Usage: `.lower <text>`" };
    return { category: "Text", reply: `🔡 *lowercase*\n\n${rawArgs.toLowerCase()}` };
  }

  // 4. .wordcount
  if (command === "wordcount") {
    if (!rawArgs) return { category: "Text", status: "error", reply: "❓ Usage: `.wordcount <paragraph>`" };
    const words = rawArgs.trim().split(/\s+/).filter(Boolean).length;
    const chars = rawArgs.length;
    const charsNoSpace = rawArgs.replace(/\s+/g, "").length;
    const lines = rawArgs.split(/\r?\n/).length;
    const sentences = rawArgs.split(/[.!?]+/).filter((s) => s.trim().length > 0).length;
    const readSec = Math.max(1, Math.round((words / 200) * 60));
    return {
      category: "Text",
      reply: [
        `📊 *Word & Text Analysis*`,
        `• Words: *${words}*`,
        `• Characters (with spaces): *${chars}*`,
        `• Characters (no spaces): *${charsNoSpace}*`,
        `• Sentences: *${sentences}* | Lines: *${lines}*`,
        `• Est. Reading Time: ~${readSec}s`,
      ].join("\n"),
    };
  }

  // 5. .palindrome
  if (command === "palindrome") {
    if (!rawArgs) return { category: "Text", status: "error", reply: "❓ Usage: `.palindrome <word or phrase>`" };
    const clean = rawArgs.toLowerCase().replace(/[^a-z0-9]/g, "");
    const reversed = Array.from(clean).reverse().join("");
    const isPal = clean.length > 0 && clean === reversed;
    return {
      category: "Text",
      reply: isPal
        ? `✅ *Palindrome Verified!*\n"${rawArgs}" reads the exact same forwards and backwards (\`${clean}\`).`
        : `❌ *Not a Palindrome*\nCleaned: \`${clean}\`\nReversed: \`${reversed}\``,
    };
  }

  // 6. .morse
  if (command === "morse") {
    const mode = (args[0] || "").toLowerCase();
    const payload = args.slice(1).join(" ").trim();
    if (!mode || !payload || !["enc", "dec"].includes(mode)) {
      return { category: "Text", status: "error", reply: "❓ Usage: `.morse enc <text>` or `.morse dec <morse>`" };
    }
    if (mode === "enc") {
      const encoded = payload
        .toUpperCase()
        .split("")
        .map((c) => MORSE_TABLE[c] || c)
        .join(" ");
      return { category: "Text", reply: `📡 *Morse Encoded*\n\`${encoded}\`` };
    }
    const decoded = payload
      .trim()
      .split(/\s+/)
      .map((code) => REVERSE_MORSE[code] ?? code)
      .join("");
    return { category: "Text", reply: `📡 *Morse Decoded*\n${decoded}` };
  }

  // 7. .hex
  if (command === "hex") {
    const mode = (args[0] || "").toLowerCase();
    const payload = args.slice(1).join(" ").trim();
    if (!mode || !payload || !["enc", "dec"].includes(mode)) {
      return { category: "Dev", status: "error", reply: "❓ Usage: `.hex enc <text>` or `.hex dec <hex_string>`" };
    }
    if (mode === "enc") {
      return {
        category: "Dev",
        reply: `🔣 *Hex Encoded*\n\`${Buffer.from(payload, "utf8").toString("hex")}\``,
      };
    }
    const cleanHex = payload.replace(/\s+/g, "");
    if (!/^[0-9a-fA-F]+$/.test(cleanHex) || cleanHex.length % 2 !== 0) {
      return { category: "Dev", status: "error", reply: "⚠️ Invalid hexadecimal string." };
    }
    return {
      category: "Dev",
      reply: `🔣 *Hex Decoded*\n${Buffer.from(cleanHex, "hex").toString("utf8")}`,
    };
  }

  // 8. .urlenc
  if (command === "urlenc") {
    const mode = (args[0] || "").toLowerCase();
    const payload = args.slice(1).join(" ").trim();
    if (!mode || !payload || !["enc", "dec"].includes(mode)) {
      return { category: "Dev", status: "error", reply: "❓ Usage: `.urlenc enc <text>` or `.urlenc dec <encoded>`" };
    }
    try {
      const out = mode === "enc" ? encodeURIComponent(payload) : decodeURIComponent(payload);
      return { category: "Dev", reply: `🔗 *URL ${mode === "enc" ? "Encoded" : "Decoded"}*\n\`${out}\`` };
    } catch {
      return { category: "Dev", status: "error", reply: "⚠️ Malformed URL-encoded input." };
    }
  }

  // 9. .slug
  if (command === "slug") {
    if (!rawArgs) return { category: "Dev", status: "error", reply: "❓ Usage: `.slug <title or heading>`" };
    const slug = rawArgs
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return { category: "Dev", reply: `🔖 *SEO URL Slug*\n\`${slug || "n-a"}\`` };
  }

  // 10. .fancy
  if (command === "fancy") {
    if (!rawArgs) return { category: "Text", status: "error", reply: "❓ Usage: `.fancy <text>`" };
    const t = rawArgs.slice(0, 120);
    const boldSerif = mapAsciiOffset(t, 0x1d400, 0x1d41a);
    const script = mapAsciiOffset(t, 0x1d4d0, 0x1d4ea);
    const mono = mapAsciiOffset(t, 0x1d670, 0x1d68a);
    const doubleStruck = mapAsciiOffset(t, 0x1d538, 0x1d552);
    const smallCaps = t
      .toLowerCase()
      .split("")
      .map((c) => SMALL_CAPS[c] ?? c)
      .join("");
    return {
      category: "Text",
      reply: [
        `✨ *Fancy Fonts Generator*`,
        `1. *Bold:* ${boldSerif}`,
        `2. *Script:* ${script}`,
        `3. *Small-Caps:* ${smallCaps}`,
        `4. *Monospace:* ${mono}`,
        `5. *Royal Outline:* ${doubleStruck}`,
      ].join("\n"),
    };
  }

  // 11. .percent
  if (command === "percent") {
    const a = Number(args[0]);
    const b = Number(args[1]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) {
      return { category: "Math", status: "error", reply: "❓ Usage: `.percent <part> <total>` (e.g. `.percent 45 60`)" };
    }
    const pct = (a / b) * 100;
    const pctOf = (a / 100) * b;
    return {
      category: "Math",
      reply: [
        `📐 *Percentage Calculator*`,
        `• *${a}* out of *${b}* = *${pct.toFixed(2)}%*`,
        `• *${a}%* of *${b}* = *${pctOf.toFixed(2)}*`,
      ].join("\n"),
    };
  }

  // 12. .discount
  if (command === "discount") {
    const price = Number(args[0]);
    const off = Number(args[1]);
    if (!Number.isFinite(price) || !Number.isFinite(off) || price < 0 || off < 0 || off > 100) {
      return { category: "Finance", status: "error", reply: "❓ Usage: `.discount <price> <discount%>` (e.g. `.discount 5000 25`)" };
    }
    const savings = (price * off) / 100;
    const finalPrice = price - savings;
    return {
      category: "Finance",
      reply: [
        `🏷️ *Discount Breakdown*`,
        `• Original Price: *${price.toFixed(2)}*`,
        `• Discount (${off}%): *-${savings.toFixed(2)}*`,
        `• Final Price: *${finalPrice.toFixed(2)}*`,
      ].join("\n"),
    };
  }

  // 13. .tip
  if (command === "tip") {
    const bill = Number(args[0]);
    const tipPct = Number(args[1] ?? 10);
    const people = Math.max(1, Math.min(100, Math.floor(Number(args[2] ?? 1) || 1)));
    if (!Number.isFinite(bill) || bill <= 0 || !Number.isFinite(tipPct) || tipPct < 0) {
      return { category: "Finance", status: "error", reply: "❓ Usage: `.tip <bill> <tip%> [people]` (e.g. `.tip 2400 15 4`)" };
    }
    const tipAmt = (bill * tipPct) / 100;
    const total = bill + tipAmt;
    return {
      category: "Finance",
      reply: [
        `🧾 *Tip & Split Calculator*`,
        `• Base Bill: ${bill.toFixed(2)}`,
        `• Tip (${tipPct}%): ${tipAmt.toFixed(2)}`,
        `• Grand Total: *${total.toFixed(2)}*`,
        `• Per Person (${people}): *${(total / people).toFixed(2)}*`,
      ].join("\n"),
    };
  }

  // 14. .loan
  if (command === "loan") {
    const principal = Number(args[0]);
    const annualRate = Number(args[1]);
    const months = Math.floor(Number(args[2]));
    if (!Number.isFinite(principal) || principal <= 0 || !Number.isFinite(annualRate) || annualRate < 0 || !Number.isFinite(months) || months < 1 || months > 600) {
      return { category: "Finance", status: "error", reply: "❓ Usage: `.loan <amount> <annual_rate%> <months>` (e.g. `.loan 500000 12 24`)" };
    }
    const r = annualRate / 12 / 100;
    const emi = r === 0
      ? principal / months
      : (principal * r * Math.pow(1 + r, months)) / (Math.pow(1 + r, months) - 1);
    const totalPaid = emi * months;
    const interest = totalPaid - principal;
    return {
      category: "Finance",
      reply: [
        `🏦 *Loan & EMI Schedule*`,
        `• Principal: *${principal.toLocaleString()}*`,
        `• Rate: *${annualRate}%/yr* | Term: *${months} months*`,
        `• Monthly Payment (EMI): *${emi.toFixed(2)}*`,
        `• Total Interest: *${interest.toFixed(2)}*`,
        `• Total Repayment: *${totalPaid.toFixed(2)}*`,
      ].join("\n"),
    };
  }

  // 15. .temp
  if (command === "temp") {
    const val = Number(args[0]);
    const unit = (args[1] || "c").toUpperCase();
    if (!Number.isFinite(val) || !["C", "F", "K"].includes(unit)) {
      return { category: "Math", status: "error", reply: "❓ Usage: `.temp <value> <C|F|K>` (e.g. `.temp 37 C`)" };
    }
    const c = unit === "C" ? val : unit === "F" ? ((val - 32) * 5) / 9 : val - 273.15;
    const f = (c * 9) / 5 + 32;
    const k = c + 273.15;
    return {
      category: "Math",
      reply: [
        `🌡️ *Temperature Conversion*`,
        `• Celsius: *${c.toFixed(2)} °C*`,
        `• Fahrenheit: *${f.toFixed(2)} °F*`,
        `• Kelvin: *${k.toFixed(2)} K*`,
      ].join("\n"),
    };
  }

  // 16. .unit
  if (command === "unit") {
    const val = Number(args[0]);
    const from = (args[1] || "").toLowerCase();
    const to = (args[2] || "").toLowerCase();
    const uFrom = UNIT_FACTORS[from];
    const uTo = UNIT_FACTORS[to];
    if (!Number.isFinite(val) || !uFrom || !uTo || uFrom.group !== uTo.group) {
      return {
        category: "Math",
        status: "error",
        reply:
          "❓ Usage: `.unit <val> <from> <to>`\n• Length: km, m, cm, mm, mi, ft, in\n• Weight: kg, g, mg, lb, oz\n• Data: b, kb, mb, gb, tb",
      };
    }
    const converted = (val * uFrom.toBase) / uTo.toBase;
    return {
      category: "Math",
      reply: `📏 *Unit Converter*\n• *${val} ${from}* (${uFrom.label}) = *${converted.toFixed(4)} ${to}* (${uTo.label})`,
    };
  }

  // 17. .prime
  if (command === "prime") {
    const num = Number(args[0]);
    if (!Number.isInteger(num) || num < 2 || num > 1_000_000_000_000) {
      return { category: "Math", status: "error", reply: "❓ Usage: `.prime <integer between 2 and 1000000000000>`" };
    }
    const factors = factorizeSmall(num);
    const isPrime = factors.length === 1;
    return {
      category: "Math",
      reply: isPrime
        ? `🔢 *${num}* is a **PRIME NUMBER** ✅`
        : `🔢 *${num}* is **COMPOSITE**\n• Prime Factors: \`${factors.join(" × ")}\``,
    };
  }

  // 18. .hexcolor
  if (command === "hexcolor") {
    const raw = (args[0] || "").replace(/^#/, "").trim();
    if (!/^[0-9a-fA-F]{6}$/.test(raw)) {
      return { category: "Dev", status: "error", reply: "❓ Usage: `.hexcolor #10b981`" };
    }
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
      h /= 6;
    }
    const inv = `#${[255 - r, 255 - g, 255 - b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
    const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    return {
      category: "Dev",
      reply: [
        `🎨 *Color Inspector: #${raw.toUpperCase()}*`,
        `• RGB: \`rgb(${r}, ${g}, ${b})\``,
        `• HSL: \`hsl(${Math.round(h * 360)}°, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)\``,
        `• Brightness: *${luma > 128 ? "Light" : "Dark"}* (${luma}/255)`,
        `• Complementary / Inverted: \`${inv.toUpperCase()}\``,
      ].join("\n"),
    };
  }

  // 19. .rndnum
  if (command === "rndnum") {
    const min = Math.floor(Number(args[0] ?? 1));
    const max = Math.floor(Number(args[1] ?? 100));
    const count = Math.max(1, Math.min(10, Math.floor(Number(args[2] ?? 1) || 1)));
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min || max - min > 1_000_000_000) {
      return { category: "Fun", status: "error", reply: "❓ Usage: `.rndnum <min> <max> [count]` (e.g. `.rndnum 1 100 5`)" };
    }
    const picks: number[] = [];
    for (let i = 0; i < count; i++) {
      picks.push(crypto.randomInt(min, max + 1));
    }
    return {
      category: "Fun",
      reply: `🎲 *Random Number${count > 1 ? "s" : ""} (${min}–${max})*\n\n• Result: *${picks.join(", ")}*`,
    };
  }

  // 20. .pick
  if (command === "pick") {
    const parts = rawArgs
      .split(/\||,/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length < 2) {
      return { category: "Fun", status: "error", reply: "❓ Usage: `.pick option1 | option2 | option3`" };
    }
    const winner = parts[crypto.randomInt(0, parts.length)];
    return {
      category: "Fun",
      reply: `🎯 *Random Picker*\n• Options: ${parts.join(" • ")}\n• Chosen: **${winner}**`,
    };
  }

  // 21. .iq
  if (command === "iq") {
    const target = rawArgs || user.name;
    const score = 85 + (crypto.createHash("md5").update(target.toLowerCase()).digest()[0] % 75);
    const tier = score >= 145 ? "Genius Mastermind 🧠" : score >= 125 ? "Sharp Strategist ⚡" : "Quick Thinker ✨";
    return {
      category: "Fun",
      reply: `🧠 *IQ Meter*\n• Subject: *${target}*\n• Score: *${score} IQ*\n• Rank: ${tier}`,
    };
  }

  // 22. .luck
  if (command === "luck") {
    const target = rawArgs || user.name;
    const dayKey = new Date().toISOString().slice(0, 10);
    const pct = crypto.createHash("sha256").update(`${dayKey}:${target.toLowerCase()}`).digest()[0] % 101;
    const bar = "🟩".repeat(Math.round(pct / 20)) + "⬛".repeat(5 - Math.round(pct / 20));
    return {
      category: "Fun",
      reply: `🍀 *Daily Luck Reading (${dayKey})*\n• Name: *${target}*\n• Luck Score: *${pct}%*\n• Meter: ${bar}`,
    };
  }

  // 23. .horoscope
  if (command === "horoscope") {
    const sign = (args[0] || "").toLowerCase();
    const info = HOROSCOPE_DATA[sign];
    if (!info) {
      return {
        category: "Fun",
        status: "error",
        reply: `❓ Usage: \`.horoscope <sign>\`\nSigns: ${Object.keys(HOROSCOPE_DATA).join(", ")}`,
      };
    }
    return {
      category: "Fun",
      reply: [
        `♈ *Daily Horoscope — ${sign.toUpperCase()}*`,
        `• Dates: ${info.dates} | Element: ${info.element}`,
        `• Forecast: ${info.forecast}`,
        `• Lucky Number: *${info.lucky}*`,
      ].join("\n"),
    };
  }

  // 24. .synonym
  if (command === "synonym") {
    if (!rawArgs) return { category: "Internet", status: "error", reply: "❓ Usage: `.synonym <word>`" };
    try {
      const res = await fetchWithTimeout(
        `https://api.datamuse.com/words?rel_syn=${encodeURIComponent(rawArgs)}&max=12`,
        { timeoutMs: 7000 }
      );
      if (!res.ok) throw new Error("API error");
      const list = (await res.json()) as Array<{ word?: string }>;
      const words = list.map((x) => x.word).filter(Boolean);
      if (words.length === 0) {
        return { category: "Internet", reply: `📚 No direct synonyms found for *${rawArgs}*.` };
      }
      return {
        category: "Internet",
        reply: `📚 *Synonyms for "${rawArgs}"*\n\n• ${words.join(", ")}`,
      };
    } catch {
      return { category: "Internet", status: "error", reply: "⚠️ Synonym lookup failed right now." };
    }
  }

  // 25. .rhyme
  if (command === "rhyme") {
    if (!rawArgs) return { category: "Internet", status: "error", reply: "❓ Usage: `.rhyme <word>`" };
    try {
      const res = await fetchWithTimeout(
        `https://api.datamuse.com/words?rel_rhy=${encodeURIComponent(rawArgs)}&max=15`,
        { timeoutMs: 7000 }
      );
      if (!res.ok) throw new Error("API error");
      const list = (await res.json()) as Array<{ word?: string }>;
      const words = list.map((x) => x.word).filter(Boolean);
      if (words.length === 0) {
        return { category: "Internet", reply: `🎤 No rhymes found for *${rawArgs}*.` };
      }
      return {
        category: "Internet",
        reply: `🎤 *Rhymes for "${rawArgs}"*\n\n• ${words.join(", ")}`,
      };
    } catch {
      return { category: "Internet", status: "error", reply: "⚠️ Rhyme lookup failed right now." };
    }
  }

  // 26. .catfact
  if (command === "catfact") {
    try {
      const res = await fetchWithTimeout("https://catfact.ninja/fact", { timeoutMs: 7000 });
      const data = (await res.json()) as { fact?: string };
      if (!data.fact) throw new Error("No fact");
      return { category: "Fun", reply: `🐱 *Cat Fact*\n\n${data.fact}` };
    } catch {
      return { category: "Fun", reply: "🐱 *Cat Fact*\n\nCats spend nearly 70% of their lives sleeping and have over 20 muscles controlling their ears." };
    }
  }

  // 27. .dogfact
  if (command === "dogfact") {
    try {
      const res = await fetchWithTimeout("https://dogapi.dog/api/v2/facts?limit=1", { timeoutMs: 7000 });
      const data = (await res.json()) as { data?: Array<{ attributes?: { body?: string } }> };
      const body = data.data?.[0]?.attributes?.body;
      if (!body) throw new Error("No fact");
      return { category: "Fun", reply: `🐶 *Dog Fact*\n\n${body}` };
    } catch {
      return { category: "Fun", reply: "🐶 *Dog Fact*\n\nEvery dog's nose print is completely unique, just like human fingerprints." };
    }
  }

  // 28. .holidays (Live Worldwide Public Holidays)
  if (command === "holidays") {
    try {
      const res = await fetchWithTimeout("https://date.nager.at/api/v3/NextPublicHolidaysWorldwide", { timeoutMs: 7000 });
      if (!res.ok) throw new Error("Holidays API error");
      const items = (await res.json()) as Array<{
        date?: string;
        localName?: string;
        name?: string;
        countryCode?: string;
      }>;
      const top = items.slice(0, 8);
      if (top.length === 0) throw new Error("Empty holidays");
      const lines = top.map(
        (h) => `• *${h.date}* [${h.countryCode || "GLB"}] — ${h.name || h.localName}`
      );
      return {
        category: "Internet",
        reply: [
          `🎉 *Upcoming Worldwide Public Holidays*`,
          ``,
          ...lines,
        ].join("\n"),
      };
    } catch {
      return { category: "Internet", status: "error", reply: "⚠️ Unable to load upcoming global holidays right now." };
    }
  }

  // 29. .countdown
  if (command === "countdown") {
    const dateStr = args[0];
    if (!dateStr) return { category: "Utility", status: "error", reply: "❓ Usage: `.countdown <YYYY-MM-DD> [Event Title]`" };
    const target = new Date(`${dateStr}T00:00:00Z`);
    if (Number.isNaN(target.getTime())) {
      return { category: "Utility", status: "error", reply: "⚠️ Invalid date format. Use `YYYY-MM-DD` (e.g. `.countdown 2027-01-01 New Year`)." };
    }
    const label = args.slice(1).join(" ") || dateStr;
    const diffMs = target.getTime() - Date.now();
    const absMs = Math.abs(diffMs);
    const days = Math.floor(absMs / 86_400_000);
    const hours = Math.floor((absMs % 86_400_000) / 3_600_000);
    const mins = Math.floor((absMs % 3_600_000) / 60_000);
    return {
      category: "Utility",
      reply:
        diffMs >= 0
          ? `⏳ *Countdown: ${label}*\n• *${days}d ${hours}h ${mins}m* remaining until ${dateStr}`
          : `📅 *Event Elapsed: ${label}*\n• *${days}d ${hours}h ${mins}m* ago (${dateStr})`,
    };
  }

  // 30. .stopwatch
  if (command === "stopwatch") {
    const sub = (args[0] || "check").toLowerCase();
    const key = user.phone;
    if (sub === "start" || sub === "reset") {
      stopwatchStore.set(key, { startedAt: Date.now(), laps: [] });
      return { category: "Utility", reply: `⏱️ *Stopwatch Started!*\nSend \`.stopwatch lap\` or \`.stopwatch stop\` anytime.` };
    }
    const current = stopwatchStore.get(key);
    if (!current) {
      stopwatchStore.set(key, { startedAt: Date.now(), laps: [] });
      return { category: "Utility", reply: `⏱️ *Stopwatch Started!* (0m 00.000s)\nUse \`.stopwatch lap\`, \`.stopwatch check\`, or \`.stopwatch stop\`.` };
    }
    const elapsed = Date.now() - current.startedAt;
    if (sub === "lap") {
      current.laps.push(elapsed);
      return {
        category: "Utility",
        reply: `⏱️ *Lap #${current.laps.length}:* *${formatElapsed(elapsed)}*`,
      };
    }
    if (sub === "stop") {
      stopwatchStore.delete(key);
      const lapLines =
        current.laps.length > 0
          ? `\n• Laps: ${current.laps.map((l, i) => `#${i + 1} ${formatElapsed(l)}`).join(" | ")}`
          : "";
      return {
        category: "Utility",
        reply: `🏁 *Stopwatch Stopped*\n• Final Time: *${formatElapsed(elapsed)}*${lapLines}`,
      };
    }
    return {
      category: "Utility",
      reply: `⏱️ *Stopwatch Running:* *${formatElapsed(elapsed)}* (${current.laps.length} laps)`,
    };
  }

  return null;
}
