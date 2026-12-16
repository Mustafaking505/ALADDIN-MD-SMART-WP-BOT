import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { ENV } from "../config/env.ts";
import { getDb, getSettingsMap, invalidateSettingsCache, setSetting } from "../db/client.ts";

export interface AuthSession {
  role: "owner" | "admin";
  label: string;
}

export interface AuthenticatedRequest extends Request {
  adminSession?: AuthSession;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function safeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function getAuthBootstrapState(): Promise<{
  envConfigured: boolean;
  claimed: boolean;
  needsSetup: boolean;
}> {
  const envConfigured = Boolean(ENV.ADMIN_PASSCODE.trim());
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT id FROM auth_credentials WHERE id = 'primary_admin'`,
    args: [],
  });
  const claimed = res.rows.length > 0;
  return {
    envConfigured,
    claimed,
    needsSetup: !envConfigured && !claimed,
  };
}

export async function claimInitialAdminPassword(
  password: string,
  ownerLabel = "MUSTAFA KING"
): Promise<{ ok: boolean; error?: string }> {
  const state = await getAuthBootstrapState();
  if (!state.needsSetup) {
    return { ok: false, error: "Admin credentials are already configured." };
  }
  if (password.length < 8) {
    return { ok: false, error: "Passcode must be at least 8 characters." };
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const passwordHash = hashPassword(password, salt);
  const db = getDb();
  await db.execute({
    sql: `INSERT INTO auth_credentials (id, password_hash, salt, claimed_by, updated_at)
          VALUES ('primary_admin', ?, ?, ?, ?)`,
    args: [passwordHash, salt, ownerLabel, new Date().toISOString()],
  });
  return { ok: true };
}

export async function verifyAdminPasscode(password: string): Promise<boolean> {
  if (!password) return false;
  if (ENV.ADMIN_PASSCODE.trim()) {
    return safeEqualText(password, ENV.ADMIN_PASSCODE.trim());
  }
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT password_hash, salt FROM auth_credentials WHERE id = 'primary_admin'`,
    args: [],
  });
  if (res.rows.length === 0) return false;
  const storedHash = String(res.rows[0].password_hash);
  const salt = String(res.rows[0].salt);
  const candidate = hashPassword(password, salt);
  return safeEqualHex(candidate, storedHash);
}

export async function createAdminSession(
  role: "owner" | "admin",
  label: string
): Promise<{ token: string; expiresAt: string }> {
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 12).toISOString();
  const db = getDb();
  await db.execute({
    sql: `INSERT INTO sessions (token_hash, role, label, expires_at, created_at)
          VALUES (?, ?, ?, ?, ?)`,
    args: [tokenHash, role, label, expiresAt, now.toISOString()],
  });
  return { token, expiresAt };
}

export async function verifySessionToken(
  token: string
): Promise<AuthSession | null> {
  if (!token) return null;
  const db = getDb();
  const tokenHash = hashToken(token);
  const res = await db.execute({
    sql: `SELECT role, label, expires_at FROM sessions WHERE token_hash = ?`,
    args: [tokenHash],
  });
  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  if (new Date(String(row.expires_at)).getTime() < Date.now()) {
    await db.execute({
      sql: `DELETE FROM sessions WHERE token_hash = ?`,
      args: [tokenHash],
    });
    return null;
  }
  return {
    role: row.role === "owner" ? "owner" : "admin",
    label: String(row.label),
  };
}

export async function revokeSessionToken(token: string): Promise<void> {
  if (!token) return;
  const db = getDb();
  await db.execute({
    sql: `DELETE FROM sessions WHERE token_hash = ?`,
    args: [hashToken(token)],
  });
}

export async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const session = await verifySessionToken(token);
  if (!session) {
    res.status(401).json({
      error: "Unauthorized. Admin authentication required.",
    });
    return;
  }
  req.adminSession = session;
  next();
}

export function isSafePublicUrl(rawUrl: string, allowedHosts?: string[]): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "169.254.169.254" ||
      host.endsWith(".local") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    if (allowedHosts && allowedHosts.length > 0) {
      return allowedHosts.some(
        (allowed) => host === allowed || host.endsWith(`.${allowed}`)
      );
    }
    return true;
  } catch {
    return false;
  }
}

export function verifyWhatsAppSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined
): boolean {
  if (!ENV.WHATSAPP_APP_SECRET) return true; // Optional if user hasn't set App Secret yet
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expected = crypto
    .createHmac("sha256", ENV.WHATSAPP_APP_SECRET)
    .update(rawBody)
    .digest("hex");
  const provided = signatureHeader.slice(7);
  return safeEqualHex(expected, provided);
}

// =========================================================================
// Connect WhatsApp Access Password Lock (Open by default until Owner enables)
// =========================================================================

export async function isWaConnectLocked(
  existingSettings?: Record<string, string>
): Promise<boolean> {
  const settings = existingSettings || (await getSettingsMap());
  return (
    settings.wa_connect_lock_enabled === "true" &&
    Boolean(settings.wa_connect_passcode_hash && settings.wa_connect_passcode_salt)
  );
}

export async function setWaConnectPasscode(
  passcode: string
): Promise<{ ok: boolean; error?: string }> {
  const clean = passcode.trim();
  if (clean.length < 4 || clean.length > 128) {
    return {
      ok: false,
      error: "Connect WhatsApp password must be between 4 and 128 characters.",
    };
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = hashPassword(clean, salt);
  await setSetting("wa_connect_passcode_salt", salt);
  await setSetting("wa_connect_passcode_hash", hash);
  await setSetting("wa_connect_lock_enabled", "true");
  invalidateSettingsCache();
  return { ok: true };
}

export async function clearWaConnectPasscode(): Promise<void> {
  await setSetting("wa_connect_lock_enabled", "false");
  await setSetting("wa_connect_passcode_hash", "");
  await setSetting("wa_connect_passcode_salt", "");
  invalidateSettingsCache();
}

export async function verifyWaConnectPasscode(passcode: string): Promise<boolean> {
  const clean = passcode.trim();
  if (!clean) return false;
  const settings = await getSettingsMap();
  if (!(await isWaConnectLocked(settings))) return true;
  const candidate = hashPassword(clean, settings.wa_connect_passcode_salt);
  return safeEqualHex(candidate, settings.wa_connect_passcode_hash);
}

function getWaUnlockSigningKey(passcodeHash: string): string {
  const baseSecret =
    ENV.WHATSAPP_APP_SECRET || ENV.ADMIN_PASSCODE || "aladdin-md79-wa-connect-lock";
  return `${baseSecret}:${passcodeHash}`;
}

export async function createWaUnlockToken(): Promise<string> {
  const settings = await getSettingsMap();
  const passcodeHash = settings.wa_connect_passcode_hash || "";
  const exp = Date.now() + 1000 * 60 * 60 * 24;
  const nonce = crypto.randomBytes(12).toString("hex");
  const payload = `${exp}.${nonce}`;
  const sig = crypto
    .createHmac("sha256", getWaUnlockSigningKey(passcodeHash))
    .update(payload)
    .digest("hex");
  return `${payload}.${sig}`;
}

export async function verifyWaUnlockToken(token: string): Promise<boolean> {
  if (!token) return false;
  const parts = token.trim().split(".");
  if (parts.length !== 3) return false;
  const [expRaw, nonce, sig] = parts;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now() || !nonce || !sig) return false;

  const settings = await getSettingsMap();
  if (!(await isWaConnectLocked(settings))) return true;
  const expectedSig = crypto
    .createHmac("sha256", getWaUnlockSigningKey(settings.wa_connect_passcode_hash))
    .update(`${expRaw}.${nonce}`)
    .digest("hex");
  return safeEqualHex(sig, expectedSig);
}

