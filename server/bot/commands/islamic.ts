import { fetchWithTimeout } from "../../config/env.ts";
import { getDb } from "../../db/client.ts";
import type { CommandContext, CommandResult } from "../types.ts";

const AUTHENTIC_DUAS = [
  {
    topic: "morning",
    title: "Morning Protection & Gratitude",
    arabic: "أَصْبَحْنَا وَأَصْبَحَ الْمُلْكُ لِلَّهِ، وَالْحَمْدُ لِلَّهِ، لَا إِلَهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ",
    english: "We have reached the morning and at this very time all sovereignty belongs to Allah, and all praise is for Allah. None has the right to be worshipped except Allah alone, without partner.",
    urdu: "ہم نے صبح کی اور اللہ ہی کے لیے تمام بادشاہت ہے، اور تمام تعریفیں اللہ کے لیے ہیں، اللہ کے سوا کوئی معبود نہیں وہ اکیلا ہے اس کا کوئی شریک نہیں۔",
    reference: "Sahih Muslim 2723 (Hisn al-Muslim #75)",
  },
  {
    topic: "knowledge",
    title: "Dua for Beneficial Knowledge",
    arabic: "رَبِّ زِدْنِي عِلْمًا",
    english: "My Lord, increase me in knowledge.",
    urdu: "اے میرے رب! میرے علم میں اضافہ فرما۔",
    reference: "Surah Taha (20:114)",
  },
  {
    topic: "travel",
    title: "Dua When Starting a Journey",
    arabic: "سُبْحَانَ الَّذِي سَخَّرَ لَنَا هَذَا وَمَا كُنَّا لَهُ مُقْرِنِينَ وَإِنَّا إِلَى رَبِّنَا لَمُنْقَلِبُونَ",
    english: "Glory to Him who has brought this under our control though we were unable to control it, and surely to our Lord we are returning.",
    urdu: "پاک ہے وہ ذات جس نے اسے ہمارے تابع کر دیا حالانکہ ہم اسے قابو کرنے کی طاقت نہ رکھتے تھے، اور بے شک ہم اپنے رب کی طرف لوٹ کر جانے والے ہیں۔",
    reference: "Surah Az-Zukhruf (43:13-14) · Sahih Muslim 1342",
  },
  {
    topic: "anxiety",
    title: "Dua for Relief from Anxiety & Hardship",
    arabic: "حَسْبُنَا اللَّهُ وَنِعْمَ الْوَكِيلُ",
    english: "Sufficient for us is Allah, and He is the best Disposer of affairs.",
    urdu: "ہمیں اللہ کافی ہے اور وہ بہترین کارساز ہے۔",
    reference: "Surah Aal-e-Imran (3:173) · Sahih al-Bukhari 4563",
  },
  {
    topic: "parents",
    title: "Dua for Parents",
    arabic: "رَّبِّ ارْحَمْهُمَا كَمَا رَبَّيَانِي صَغِيرًا",
    english: "My Lord, have mercy upon them as they brought me up when I was small.",
    urdu: "اے میرے رب! ان دونوں پر رحم فرما جیسا کہ انہوں نے بچپن میں میری پرورش کی۔",
    reference: "Surah Al-Isra (17:24)",
  },
];

export async function handleIslamicCommand(
  ctx: CommandContext
): Promise<CommandResult | null> {
  const { command, rawArgs, settings, user } = ctx;
  const prefix = settings.prefix || ".";

  if (command === "dua") {
    const q = rawArgs.toLowerCase().trim();
    const matched =
      AUTHENTIC_DUAS.find(
        (d) =>
          d.topic.includes(q) ||
          d.title.toLowerCase().includes(q)
      ) || AUTHENTIC_DUAS[Math.floor(Math.random() * AUTHENTIC_DUAS.length)];

    return {
      category: "Islamic",
      reply: [
        `🤲 *${matched.title}*`,
        "",
        `${matched.arabic}`,
        "",
        `*English:* ${matched.english}`,
        `*Urdu:* ${matched.urdu}`,
        `📚 *Reference:* ${matched.reference}`,
      ].join("\n"),
    };
  }

  if (command === "prayer" || command === "namaz" || command === "salah") {
    if (!rawArgs) {
      return {
        category: "Islamic",
        reply: `Usage: ${prefix}prayer <city, country>\nExample: ${prefix}prayer Lahore, Pakistan`,
      };
    }
    const [cityPart, countryPart] = rawArgs.split(",").map((s) => s.trim());
    const city = cityPart;
    const country = countryPart || "";
    try {
      const url = `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(
        city
      )}&country=${encodeURIComponent(country)}&method=1`;
      const res = await fetchWithTimeout(url, { timeoutMs: 8000 });
      const data = (await res.json()) as {
        code?: number;
        data?: {
          timings: Record<string, string>;
          date: { readable: string; hijri: { date: string; month: { en: string }; year: string } };
          meta: { method: { name: string } };
        };
      };
      if (data.code !== 200 || !data.data) {
        return {
          category: "Islamic",
          reply: `🕌 Could not fetch prayer timings for "${rawArgs}". Try "City, Country".`,
        };
      }
      const t = data.data.timings;
      const d = data.data.date;
      return {
        category: "Islamic",
        reply: [
          `🕌 *Prayer Timings — ${city}${country ? `, ${country}` : ""}*`,
          `📅 ${d.readable} | ${d.hijri.date} (${d.hijri.month.en} ${d.hijri.year} AH)`,
          "",
          `• *Fajr:* ${t.Fajr}`,
          `• *Sunrise:* ${t.Sunrise}`,
          `• *Dhuhr:* ${t.Dhuhr}`,
          `• *Asr:* ${t.Asr}`,
          `• *Maghrib:* ${t.Maghrib}`,
          `• *Isha:* ${t.Isha}`,
          "",
          `📚 _Source: AlAdhan API (${data.data.meta.method.name})_`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Islamic",
        reply: `⚠️ Prayer time service unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (
    command === "hijri" ||
    command === "calendar" ||
    command === "islamiccalendar" ||
    command === "islamicdate"
  ) {
    try {
      const today = new Date();
      const dd = String(today.getDate()).padStart(2, "0");
      const mm = String(today.getMonth() + 1).padStart(2, "0");
      const yyyy = today.getFullYear();
      const res = await fetchWithTimeout(
        `https://api.aladhan.com/v1/gToH/${dd}-${mm}-${yyyy}`,
        { timeoutMs: 8000 }
      );
      const data = (await res.json()) as {
        data?: {
          hijri: {
            date: string;
            weekday: { en: string; ar: string };
            month: { en: string; ar: string; number: number };
            year: string;
            holidays: string[];
          };
          gregorian: { date: string };
        };
      };
      if (!data.data) throw new Error("No calendar data");
      const h = data.data.hijri;
      return {
        category: "Islamic",
        reply: [
          `🌙 *Islamic Hijri Calendar*`,
          `• Hijri Date: *${h.date}*`,
          `• Month: ${h.month.en} (${h.month.ar}) — Month #${h.month.number}`,
          `• Year: ${h.year} AH`,
          `• Day: ${h.weekday.en} (${h.weekday.ar})`,
          `• Gregorian: ${data.data.gregorian.date}`,
          h.holidays.length > 0 ? `• Observance: ${h.holidays.join(", ")}` : "",
          `📚 _Source: AlAdhan Hijri Calendar_`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Islamic",
        reply: `⚠️ Hijri calendar lookup failed: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "quran") {
    const ref = rawArgs.trim() || "1:1";
    try {
      const url = `https://api.alquran.cloud/v1/ayah/${encodeURIComponent(
        ref
      )}/editions/quran-uthmani,en.sahih,ur.jalandhry`;
      const res = await fetchWithTimeout(url, { timeoutMs: 8000 });
      const data = (await res.json()) as {
        code?: number;
        data?: Array<{
          text: string;
          numberInSurah: number;
          surah: { number: number; englishName: string; name: string };
          edition: { identifier: string };
        }>;
      };
      if (data.code !== 200 || !data.data || data.data.length === 0) {
        return {
          category: "Islamic",
          reply: `📖 Invalid Ayah reference "${ref}". Use format Surah:Ayah (e.g., \`${prefix}quran 2:255\` or \`${prefix}quran 1:1\`).`,
        };
      }
      const ar = data.data[0];
      const en = data.data[1];
      const ur = data.data[2];
      return {
        category: "Islamic",
        reply: [
          `📖 *Surah ${ar.surah.englishName} (${ar.surah.name}) — ${ar.surah.number}:${ar.numberInSurah}*`,
          "",
          `${ar.text}`,
          "",
          en ? `*English (Sahih International):* ${en.text}` : "",
          ur ? `*Urdu (Jalandhry):* ${ur.text}` : "",
          "",
          `📚 _Reference: Al-Quran ${ar.surah.number}:${ar.numberInSurah} (AlQuran Cloud)_`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Islamic",
        reply: `⚠️ Quran API unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "hadith") {
    const parts = rawArgs.trim().split(/\s+/).filter(Boolean);
    const bookAlias = (parts[0] || "bukhari").toLowerCase();
    const num = Number(parts[1]) || 1;
    const bookMap: Record<string, { slug: string; label: string }> = {
      bukhari: { slug: "eng-bukhari", label: "Sahih al-Bukhari" },
      muslim: { slug: "eng-muslim", label: "Sahih Muslim" },
      tirmidhi: { slug: "eng-tirmidhi", label: "Jami` at-Tirmidhi" },
      abudawud: { slug: "eng-abudawud", label: "Sunan Abi Dawud" },
      nasai: { slug: "eng-nasai", label: "Sunan an-Nasa'i" },
      ibnmajah: { slug: "eng-ibnmajah", label: "Sunan Ibn Majah" },
    };
    const book = bookMap[bookAlias] || bookMap.bukhari;
    try {
      const url = `https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/${book.slug}/${num}.json`;
      const res = await fetchWithTimeout(url, { timeoutMs: 8000 });
      if (!res.ok) {
        return {
          category: "Islamic",
          reply: `📜 Hadith #${num} not found in ${book.label}. Usage: ${prefix}hadith <bukhari|muslim|tirmidhi|abudawud> <number>`,
        };
      }
      const data = (await res.json()) as {
        hadiths?: Array<{
          hadithnumber: number;
          text: string;
          grades?: Array<{ name: string; grade: string }>;
        }>;
      };
      const h = data.hadiths?.[0];
      if (!h) throw new Error("Empty hadith payload");
      const gradeStr = h.grades?.map((g) => `${g.name}: ${g.grade}`).join(" | ");
      return {
        category: "Islamic",
        reply: [
          `📜 *${book.label} — Hadith #${h.hadithnumber}*`,
          "",
          h.text.slice(0, 1500),
          gradeStr ? `\n• *Grading:* ${gradeStr}` : "",
          `📚 _Reference: ${book.label}, Hadith ${h.hadithnumber}_`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    } catch (err) {
      return {
        category: "Islamic",
        reply: `⚠️ Hadith lookup unavailable: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  if (command === "tasbeeh" || command === "dhikr") {
    const db = getDb();
    const now = new Date().toISOString();
    const arg = rawArgs.trim();
    if (arg.toLowerCase() === "reset") {
      await db.execute({
        sql: `INSERT INTO tasbeeh_counts (phone, phrase, count, updated_at) VALUES (?, 'SubhanAllah', 0, ?)
              ON CONFLICT(phone) DO UPDATE SET count = 0, updated_at = excluded.updated_at`,
        args: [user.phone, now],
      });
      return {
        category: "Islamic",
        reply: `📿 Tasbeeh counter reset to *0*.`,
      };
    }

    const existing = await db.execute({
      sql: `SELECT phrase, count FROM tasbeeh_counts WHERE phone = ?`,
      args: [user.phone],
    });
    const currentPhrase =
      arg || (existing.rows[0] ? String(existing.rows[0].phrase) : "SubhanAllah");
    const newCount =
      existing.rows[0] && (!arg || arg === String(existing.rows[0].phrase))
        ? Number(existing.rows[0].count) + 1
        : 1;

    await db.execute({
      sql: `INSERT INTO tasbeeh_counts (phone, phrase, count, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET phrase = excluded.phrase, count = excluded.count, updated_at = excluded.updated_at`,
      args: [user.phone, currentPhrase, newCount, now],
    });

    return {
      category: "Islamic",
      reply: `📿 *Tasbeeh Counter*\n• Dhikr: *${currentPhrase}*\n• Count: *${newCount}*\n_Tip: Send ${prefix}tasbeeh reset to restart._`,
    };
  }

  if (command === "qibla") {
    const query = rawArgs.trim();
    if (!query) {
      return {
        category: "Islamic",
        status: "error",
        reply: `Usage: ${prefix}qibla <city name>\nExample: ${prefix}qibla Lahore`,
      };
    }
    try {
      const geoRes = await fetchWithTimeout(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
          query
        )}&count=1&language=en&format=json`,
        { timeoutMs: 8000 }
      );
      const geo = (await geoRes.json()) as {
        results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
      };
      const place = geo.results?.[0];
      if (!place) {
        return {
          category: "Islamic",
          status: "error",
          reply: `🧭 Could not locate city "${query}". Try e.g. \`${prefix}qibla Karachi\`.`,
        };
      }

      let bearingDeg: number;
      let sourceLabel = "Spherical Great-Circle Formula toward Kaaba (21.4225° N, 39.8262° E)";
      try {
        const qRes = await fetchWithTimeout(
          `https://api.aladhan.com/v1/qibla/${place.latitude}/${place.longitude}`,
          { timeoutMs: 7000 }
        );
        const qJson = (await qRes.json()) as { data?: { direction?: number } };
        if (typeof qJson.data?.direction === "number") {
          bearingDeg = qJson.data.direction;
          sourceLabel = "AlAdhan Qibla API (Kaaba: 21.4225° N, 39.8262° E)";
        } else {
          throw new Error("Missing direction");
        }
      } catch {
        const toRad = (d: number) => (d * Math.PI) / 180;
        const toDeg = (r: number) => (r * 180) / Math.PI;
        const lat1 = toRad(place.latitude);
        const lon1 = toRad(place.longitude);
        const lat2 = toRad(21.4225);
        const lon2 = toRad(39.8262);
        const y = Math.sin(lon2 - lon1);
        const x = Math.cos(lat1) * Math.tan(lat2) - Math.sin(lat1) * Math.cos(lon2 - lon1);
        bearingDeg = (toDeg(Math.atan2(y, x)) + 360) % 360;
      }

      const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
      const cardinal = dirs[Math.round(bearingDeg / 45) % 8];

      return {
        category: "Islamic",
        reply: [
          `🧭 *Qibla Direction — ${place.name}${place.country ? `, ${place.country}` : ""}*`,
          `• Bearing from True North: *${bearingDeg.toFixed(2)}° (${cardinal})*`,
          `• Coordinates: ${place.latitude.toFixed(4)}, ${place.longitude.toFixed(4)}`,
          `📚 _Reference: ${sourceLabel}_`,
        ].join("\n"),
      };
    } catch (err) {
      return {
        category: "Islamic",
        status: "error",
        reply: `⚠️ Qibla lookup failed: ${
          err instanceof Error ? err.message : "Network error"
        }`,
      };
    }
  }

  return null;
}
