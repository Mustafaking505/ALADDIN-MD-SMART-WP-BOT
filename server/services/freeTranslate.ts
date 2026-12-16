import { fetchWithTimeout } from "../config/env.ts";

const LANG_NAME_TO_CODE: Record<string, string> = {
  english: "en",
  eng: "en",
  en: "en",
  urdu: "ur",
  ur: "ur",
  hindi: "hi",
  hi: "hi",
  arabic: "ar",
  ar: "ar",
  punjabi: "pa",
  pa: "pa",
  pashto: "ps",
  ps: "ps",
  sindhi: "sd",
  sd: "sd",
  persian: "fa",
  farsi: "fa",
  fa: "fa",
  turkish: "tr",
  tr: "tr",
  spanish: "es",
  es: "es",
  french: "fr",
  fr: "fr",
  german: "de",
  de: "de",
  italian: "it",
  it: "it",
  portuguese: "pt",
  pt: "pt",
  russian: "ru",
  ru: "ru",
  chinese: "zh-CN",
  zh: "zh-CN",
  japanese: "ja",
  ja: "ja",
  korean: "ko",
  ko: "ko",
  indonesian: "id",
  id: "id",
  malay: "ms",
  ms: "ms",
  bengali: "bn",
  bangla: "bn",
  bn: "bn",
};

const ROMAN_URDU_MARKERS = new Set([
  "kya", "kia", "hai", "hain", "he", "nhi", "nahi", "nai", "karo", "kardo", "karna", "krna",
  "bhai", "yaar", "yr", "btao", "batao", "mujhe", "mjhe", "aap", "ap", "tum", "mera", "meri",
  "mere", "tera", "teri", "kaise", "kese", "kahan", "kyun", "ku", "acha", "achha", "theek",
  "thik", "chahiye", "chiye", "raha", "rahi", "rahe", "hora", "hoga", "hogi", "mat", "abhi",
  "abi", "pehle", "phele", "baad", "bad", "subah", "shaam", "kal", "aaj", "aj", "woh", "wo",
  "yeh", "ye", "sab", "kuch", "bilkul", "samjh", "samajh", "masla", "sahi", "sai", "banao",
  "bano", "likho", "bhejo", "gaya", "gayi", "gaye", "chalta", "sakta", "sakte", "wala", "wali",
  "wale", "liye", "mein", "me", "bhi", "aur", "lekin", "magar", "agar", "agr", "jab", "tab",
  "phir", "waise", "wese", "shukriya", "salam", "assalam", "walaikum", "jazakallah", "inshallah",
  "mashallah", "subhanallah", "alhamdulillah", "khuda", "allah", "hafiz", "jaan", "jan", "dost",
  "yar", "bohat", "buhot", "bohot", "zyada", "kam", "kaam", "bolo", "bol", "sun", "suno",
  "dekh", "dekho", "kardo", "karde", "karle", "karlo", "hogaya", "hogai", "chalo", "chal",
]);

export function looksLikeRomanUrduAlready(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (words.length === 0) return false;
  let hits = 0;
  for (const w of words) {
    if (ROMAN_URDU_MARKERS.has(w)) hits++;
  }
  return hits >= 2 || hits / words.length >= 0.22;
}

export function resolveTranslateLanguageCode(input: string): string {
  const clean = input.trim().toLowerCase().replace(/[^a-z-]/g, "");
  if (!clean) return "en";
  if (LANG_NAME_TO_CODE[clean]) return LANG_NAME_TO_CODE[clean];
  if (clean.length === 2 || /^[a-z]{2}-[a-z]{2}$/i.test(clean)) return clean;
  return "en";
}

interface GtxParsedResult {
  translated: string;
  translit: string;
  detectedLang: string;
}

function parseGoogleGtxPayload(json: unknown): GtxParsedResult {
  const arr = Array.isArray(json) ? json : [];
  const sentences = Array.isArray(arr[0]) ? arr[0] : [];
  let translated = "";
  let translit = "";
  for (const seg of sentences) {
    if (!Array.isArray(seg)) continue;
    if (typeof seg[0] === "string") {
      translated += seg[0];
    }
    if (typeof seg[2] === "string" && seg[2].trim()) {
      translit += (translit ? " " : "") + seg[2].trim();
    }
  }
  const detectedLang = typeof arr[2] === "string" ? arr[2] : "";
  return {
    translated: translated.trim(),
    translit: translit.trim(),
    detectedLang,
  };
}

async function googleGtxTranslate(
  text: string,
  sl: string,
  tl: string
): Promise<GtxParsedResult | null> {
  const endpoints = [
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sl
    )}&tl=${encodeURIComponent(tl)}&dt=t&dt=rm&q=${encodeURIComponent(text)}`,
    `https://translate.google.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sl
    )}&tl=${encodeURIComponent(tl)}&dt=t&dt=rm&q=${encodeURIComponent(text)}`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(url, {
        timeoutMs: 6000,
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
        },
      });
      if (!res.ok) continue;
      const json = (await res.json()) as unknown;
      const parsed = parseGoogleGtxPayload(json);
      if (parsed.translated || parsed.translit) {
        return parsed;
      }
    } catch {
      // Try backup Google mirror
    }
  }
  return null;
}

async function myMemoryTranslate(
  text: string,
  sl: string,
  tl: string
): Promise<string | null> {
  try {
    const src = sl === "auto" ? "en" : sl;
    if (src.toLowerCase() === tl.toLowerCase()) return text;
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text.slice(0, 500)
    )}&langpair=${encodeURIComponent(src)}|${encodeURIComponent(tl)}`;
    const res = await fetchWithTimeout(url, { timeoutMs: 6500 });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      responseStatus?: number;
      responseData?: { translatedText?: string };
    };
    const out = (json.responseData?.translatedText || "").trim();
    if (!out || json.responseStatus === 429 || /MYMEMORY WARNING/i.test(out)) return null;
    return out;
  } catch {
    return null;
  }
}

async function lingvaTranslate(text: string, sl: string, tl: string): Promise<string | null> {
  const mirrors = [
    "https://lingva.ml",
    "https://lingva.thedaviddelta.com",
  ];
  for (const base of mirrors) {
    try {
      const res = await fetchWithTimeout(
        `${base}/api/v1/${encodeURIComponent(sl)}/${encodeURIComponent(tl)}/${encodeURIComponent(
          text.slice(0, 1200)
        )}`,
        { timeoutMs: 5500 }
      );
      if (!res.ok) continue;
      const json = (await res.json()) as { translation?: string };
      if (json.translation?.trim()) return json.translation.trim();
    } catch {
      // Try next mirror
    }
  }
  return null;
}

function cleanRomanEnglishSpelling(raw: string): string {
  return raw
    .replace(/\bhan\b(?=[.!?,]|\s|$)/gi, "hain")
    .replace(/\bcunkah\b/gi, "kyunki")
    .replace(/\bkyonki\b/gi, "kyunki")
    .replace(/\bpoochh\b/gi, "pooch")
    .replace(/\bmajhe\b/gi, "mujhe")
    .replace(/\brport\b/gi, "report")
    .replace(/\s+/g, " ")
    .trim();
}

export async function freeTranslateText(
  text: string,
  targetLanguage: string
): Promise<{ translated: string; transliteration?: string; detectedLang?: string }> {
  const clean = text.trim().slice(0, 2000);
  const tl = resolveTranslateLanguageCode(targetLanguage);

  const gtx = await googleGtxTranslate(clean, "auto", tl);
  if (gtx?.translated) {
    return {
      translated: gtx.translated,
      transliteration: gtx.translit || undefined,
      detectedLang: gtx.detectedLang || undefined,
    };
  }

  const lingvaOut = await lingvaTranslate(clean, "auto", tl);
  if (lingvaOut) {
    return { translated: lingvaOut };
  }

  const mmSrc = /[\u0600-\u06FF]/.test(clean) ? "ur" : "en";
  const mmOut = await myMemoryTranslate(clean, mmSrc, tl);
  if (mmOut) {
    return { translated: mmOut };
  }

  throw new Error("Free translation mirrors are temporarily unreachable. Please retry.");
}

export async function freeTranslateEnglishToRomanEnglish(
  text: string
): Promise<string | null> {
  const clean = text.trim().slice(0, 1800);
  if (!clean) return null;
  if (looksLikeRomanUrduAlready(clean)) return null;

  // Google Translate en -> hi with dt=rm gives natural Latin-script Romanized Hindustani/Urdu!
  const gtx = await googleGtxTranslate(clean, "auto", "hi");
  if (!gtx) {
    // Fallback to MyMemory en -> ur if GTX didn't respond
    const ur = await myMemoryTranslate(clean, "en", "ur");
    return ur || null;
  }

  // Only auto-translate when the incoming message was genuinely English
  if (gtx.detectedLang && gtx.detectedLang.toLowerCase() !== "en") {
    return null;
  }

  if (gtx.translit) {
    return cleanRomanEnglishSpelling(gtx.translit);
  }

  // Backup transliteration pass via Urdu if Hindi translit missing
  const gtxUr = await googleGtxTranslate(clean, "en", "ur");
  if (gtxUr?.translit) {
    return cleanRomanEnglishSpelling(gtxUr.translit);
  }
  return gtxUr?.translated || gtx.translated || null;
}

export async function freeTranslateRomanToEnglish(text: string): Promise<string> {
  const clean = text.trim().slice(0, 2000);
  // Try auto-detect first (Google detects Roman Urdu/Hindi as hi-Latn cleanly)
  const gtxAuto = await googleGtxTranslate(clean, "auto", "en");
  if (gtxAuto?.translated && gtxAuto.translated.toLowerCase() !== clean.toLowerCase()) {
    return gtxAuto.translated;
  }

  const gtxHi = await googleGtxTranslate(clean, "hi", "en");
  if (gtxHi?.translated && gtxHi.translated.toLowerCase() !== clean.toLowerCase()) {
    return gtxHi.translated;
  }

  const gtxUr = await googleGtxTranslate(clean, "ur", "en");
  if (gtxUr?.translated) {
    return gtxUr.translated;
  }

  const lingvaOut = await lingvaTranslate(clean, "hi", "en");
  if (lingvaOut) return lingvaOut;

  const mm = await myMemoryTranslate(clean, "hi", "en");
  if (mm) return mm;

  throw new Error("Could not translate Roman text right now. Please try again.");
}
