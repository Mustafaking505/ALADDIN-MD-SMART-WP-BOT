import { ENV } from "../config/env.ts";
import { getDb } from "../db/client.ts";
import type { BotLanguage, BotUser, UserRole } from "./types.ts";

const userCache = new Map<string, { user: BotUser; cachedAt: number }>();
const inFlightUserLoads = new Map<string, Promise<BotUser>>();
const USER_CACHE_TTL_MS = 300_000;

let sudoCache: Set<string> | null = null;
let sudoCacheAt = 0;
const SUDO_CACHE_TTL_MS = 180_000;

export function invalidateUserCache(phone?: string): void {
  if (phone) {
    userCache.delete(normalizePhone(phone));
  } else {
    userCache.clear();
  }
}

export function invalidateSudoCache(): void {
  sudoCache = null;
  sudoCacheAt = 0;
}

export async function getSudoPhonesSet(): Promise<Set<string>> {
  const now = Date.now();
  if (sudoCache && now - sudoCacheAt < SUDO_CACHE_TTL_MS) {
    return sudoCache;
  }
  const res = await getDb().execute(`SELECT phone FROM sudo_users`);
  const set = new Set<string>();
  for (const r of res.rows) {
    const p = normalizePhone(String(r.phone || ""));
    if (p && p !== "0000000000") set.add(p);
  }
  sudoCache = set;
  sudoCacheAt = now;
  return set;
}

export async function isSudoPhone(rawPhone: string): Promise<boolean> {
  const clean = normalizePhone(rawPhone);
  if (isOwnerPhone(clean)) return true;
  const set = await getSudoPhonesSet();
  return set.has(clean);
}

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits || "0000000000";
}

export function isOwnerPhone(rawPhone: string): boolean {
  const clean = normalizePhone(rawPhone);
  return (
    clean === ENV.OWNER_PHONE ||
    clean === "923113921794" ||
    clean === "03113921794" ||
    clean.endsWith("3113921794")
  );
}

export function detectLanguage(text: string, fallback: BotLanguage = "en"): BotLanguage {
  if (/[\u0600-\u06FF]/.test(text)) {
    return "ur";
  }
  const romanUrduWords =
    /\b(kya|kaise|kaisa|hai|hain|hoon|hu|mera|meri|tera|aap|tum|bhai|yaar|shukriya|assalam|walaikum|khuda|allah|madad|batao|sunao|chalao|karo|nahi|han|jee|bohat|acha|theek|waqt|namaz)\b/i;
  if (romanUrduWords.test(text)) {
    return "roman_ur";
  }
  return fallback;
}

export async function getOrCreateUser(
  rawPhone: string,
  displayName?: string
): Promise<BotUser> {
  const phone = normalizePhone(rawPhone);
  const cached = userCache.get(phone);
  if (cached && Date.now() - cached.cachedAt < USER_CACHE_TTL_MS) {
    if (
      cached.user.role === "vip" &&
      cached.user.vip_until &&
      new Date(cached.user.vip_until).getTime() < Date.now()
    ) {
      // Fall through to expire VIP in DB
    } else {
      return cached.user;
    }
  }

  const inFlight = inFlightUserLoads.get(phone);
  if (inFlight) return inFlight;

  const loadPromise = (async (): Promise<BotUser> => {
    const db = getDb();
    const res = await db.execute({
      sql: `SELECT * FROM users WHERE phone = ?`,
      args: [phone],
    });

    const now = new Date().toISOString();
    if (res.rows.length === 0) {
      const isOwner = isOwnerPhone(phone);
      const role: UserRole = isOwner ? "owner" : "free";
      const name = displayName?.trim() || (isOwner ? "MUSTAFA KING" : `User ${phone.slice(-4)}`);
      await db.execute({
        sql: `INSERT OR IGNORE INTO users (phone, name, role, level, xp, coins, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [phone, name, role, isOwner ? 99 : 1, isOwner ? 99999 : 0, isOwner ? 99999 : 100, now, now],
      });
      const newUser: BotUser = {
        phone,
        name,
        role,
        level: isOwner ? 99 : 1,
        xp: isOwner ? 99999 : 0,
        coins: isOwner ? 99999 : 100,
        vip_until: null,
        banned: 0,
        blocked: 0,
        daily_last_claim: null,
        command_count: 0,
        ai_calls_today: 0,
        ai_calls_date: null,
        language: "en",
        created_at: now,
        updated_at: now,
      };
      userCache.set(phone, { user: newUser, cachedAt: Date.now() });
      return newUser;
    }

    const user = rowToUser(res.rows[0]);
    if (isOwnerPhone(phone) && user.role !== "owner") {
      user.role = "owner";
      void db
        .execute({
          sql: `UPDATE users SET role = 'owner', updated_at = ? WHERE phone = ?`,
          args: [now, phone],
        })
        .catch(() => {});
    }

    // Check expired VIP
    if (user.role === "vip" && user.vip_until) {
      if (new Date(user.vip_until).getTime() < Date.now()) {
        void db
          .execute({
            sql: `UPDATE users SET role = 'free', vip_until = NULL, updated_at = ? WHERE phone = ?`,
            args: [now, phone],
          })
          .catch(() => {});
        user.role = "free";
        user.vip_until = null;
      }
    }
    userCache.set(phone, { user, cachedAt: Date.now() });
    return user;
  })();

  inFlightUserLoads.set(phone, loadPromise);
  try {
    return await loadPromise;
  } finally {
    if (inFlightUserLoads.get(phone) === loadPromise) {
      inFlightUserLoads.delete(phone);
    }
  }
}

export function rowToUser(row: Record<string, unknown>): BotUser {
  return {
    phone: String(row.phone),
    name: String(row.name),
    role: String(row.role) as UserRole,
    level: Number(row.level),
    xp: Number(row.xp),
    coins: Number(row.coins),
    vip_until: row.vip_until ? String(row.vip_until) : null,
    banned: Number(row.banned),
    blocked: Number(row.blocked),
    daily_last_claim: row.daily_last_claim ? String(row.daily_last_claim) : null,
    command_count: Number(row.command_count),
    ai_calls_today: Number(row.ai_calls_today),
    ai_calls_date: row.ai_calls_date ? String(row.ai_calls_date) : null,
    language: (String(row.language || "en") as BotLanguage),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export async function awardUserProgress(
  phone: string,
  xpGain: number,
  coinsGain: number
): Promise<{ level: number; xp: number; coins: number; leveledUp: boolean }> {
  const db = getDb();
  const cached = userCache.get(phone)?.user;
  let oldLevel = cached?.level ?? 1;
  let curXp = cached?.xp ?? 0;
  let curCoins = cached?.coins ?? 100;

  if (!cached) {
    const res = await db.execute({
      sql: `SELECT level, xp, coins FROM users WHERE phone = ?`,
      args: [phone],
    });
    if (res.rows[0]) {
      oldLevel = Number(res.rows[0].level);
      curXp = Number(res.rows[0].xp);
      curCoins = Number(res.rows[0].coins);
    }
  }

  const newXp = curXp + xpGain;
  const newCoins = Math.max(0, curCoins + coinsGain);
  const newLevel = Math.max(oldLevel, Math.floor(newXp / 100) + 1);
  const now = new Date().toISOString();

  if (cached) {
    cached.xp = newXp;
    cached.coins = newCoins;
    cached.level = newLevel;
    cached.command_count += 1;
    cached.updated_at = now;
  }

  void db
    .execute({
      sql: `UPDATE users SET xp = ?, coins = ?, level = ?, command_count = command_count + 1, updated_at = ? WHERE phone = ?`,
      args: [newXp, newCoins, newLevel, now, phone],
    })
    .catch(() => {});
  return {
    level: newLevel,
    xp: newXp,
    coins: newCoins,
    leveledUp: newLevel > oldLevel,
  };
}

export async function checkAndConsumeAiQuota(
  user: BotUser,
  settings: Record<string, string>
): Promise<{ allowed: boolean; remaining: number; limit: number }> {
  if (user.role === "owner" || user.role === "admin") {
    return { allowed: true, remaining: 9999, limit: 9999 };
  }
  const today = new Date().toISOString().slice(0, 10);
  const limit =
    user.role === "vip"
      ? Number(settings.vip_daily_ai_limit || 150)
      : Number(settings.free_daily_ai_limit || 15);

  const usedToday = user.ai_calls_date === today ? user.ai_calls_today : 0;
  if (usedToday >= limit) {
    return { allowed: false, remaining: 0, limit };
  }

  const db = getDb();
  await db.execute({
    sql: `UPDATE users SET ai_calls_today = ?, ai_calls_date = ?, updated_at = ? WHERE phone = ?`,
    args: [usedToday + 1, today, new Date().toISOString(), user.phone],
  });
  return { allowed: true, remaining: limit - (usedToday + 1), limit };
}

export function isPrivileged(user: BotUser, isAdminSession: boolean): boolean {
  return isAdminSession || user.role === "owner" || user.role === "admin";
}
