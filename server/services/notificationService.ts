import { createRequire } from "node:module";
import type webpushTypes from "web-push";
import { ENV } from "../config/env.ts";
import { getDb, getSettingsMap, setSetting } from "../db/client.ts";
import { broadcastRealtimeEvent } from "./realtimeHub.ts";

const require = createRequire(import.meta.url);
const webpush = require("web-push") as typeof webpushTypes;

export type NotificationEventType =
  | "bot_started"
  | "bot_stopped"
  | "wa_connected"
  | "wa_disconnected"
  | "wa_reconnecting"
  | "wa_reconnected"
  | "new_message"
  | "command_executed"
  | "bot_error"
  | "settings_updated"
  | "test_notification";

export interface StoredNotification {
  id: number;
  type: string;
  title: string;
  body: string;
  severity: "info" | "success" | "warning" | "error";
  read: boolean;
  meta: Record<string, unknown>;
  createdAt: string;
}

let vapidConfigured = false;
let cachedPublicKey = "";
let vapidInitPromise: Promise<string> | null = null;
const lastPushAtByCategory = new Map<string, number>();

async function ensureVapidKeys(): Promise<string> {
  if (vapidConfigured && cachedPublicKey) return cachedPublicKey;
  if (vapidInitPromise) return vapidInitPromise;

  vapidInitPromise = (async () => {
    let pub = ENV.VAPID_PUBLIC_KEY.trim();
    let priv = ENV.VAPID_PRIVATE_KEY.trim();

    if (!pub || !priv) {
      const settings = await getSettingsMap();
      pub = (settings.vapid_public_key || "").trim();
      priv = (settings.vapid_private_key || "").trim();

      if (!pub || !priv) {
        const generated = webpush.generateVAPIDKeys();
        pub = generated.publicKey;
        priv = generated.privateKey;
        await setSetting("vapid_public_key", pub);
        await setSetting("vapid_private_key", priv);
      }
    }

    webpush.setVapidDetails(ENV.VAPID_SUBJECT, pub, priv);
    cachedPublicKey = pub;
    vapidConfigured = true;
    return pub;
  })();

  try {
    return await vapidInitPromise;
  } finally {
    vapidInitPromise = null;
  }
}

export async function getVapidPublicKey(): Promise<string> {
  return ensureVapidKeys();
}

export function isValidPushEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export async function savePushSubscription(params: {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}): Promise<void> {
  const now = new Date().toISOString();
  await getDb().execute({
    sql: `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(endpoint) DO UPDATE SET
            p256dh = excluded.p256dh,
            auth = excluded.auth,
            user_agent = excluded.user_agent,
            updated_at = excluded.updated_at`,
    args: [
      params.endpoint,
      params.p256dh,
      params.auth,
      (params.userAgent || "").slice(0, 200),
      now,
      now,
    ],
  });
}

export async function removePushSubscription(endpoint: string): Promise<number> {
  const res = await getDb().execute({
    sql: `DELETE FROM push_subscriptions WHERE endpoint = ?`,
    args: [endpoint],
  });
  return Number(res.rowsAffected || 0);
}

export async function getPushSubscriptionCount(): Promise<number> {
  const res = await getDb().execute(`SELECT COUNT(*) AS c FROM push_subscriptions`);
  return Number(res.rows[0]?.c || 0);
}

async function shouldDispatchWebPush(
  type: NotificationEventType,
  explicitPush?: boolean
): Promise<boolean> {
  if (explicitPush === false) return false;
  const settings = await getSettingsMap();

  if (
    type === "bot_started" ||
    type === "bot_stopped" ||
    type === "wa_connected" ||
    type === "wa_disconnected" ||
    type === "wa_reconnecting" ||
    type === "wa_reconnected"
  ) {
    return settings.push_notify_connection !== "false";
  }
  if (type === "bot_error") {
    return settings.push_notify_errors !== "false";
  }
  if (type === "command_executed") {
    return settings.push_notify_commands === "true";
  }
  if (type === "new_message") {
    return settings.push_notify_messages === "true";
  }
  if (type === "test_notification") {
    return true;
  }
  return Boolean(explicitPush);
}

async function dispatchWebPushPayloads(payload: {
  title: string;
  body: string;
  type: string;
  tag: string;
  url?: string;
}): Promise<{ sent: number; failed: number }> {
  const db = getDb();
  const subsRes = await db.execute(`SELECT endpoint, p256dh, auth FROM push_subscriptions`);
  if (subsRes.rows.length === 0) return { sent: 0, failed: 0 };

  await ensureVapidKeys();
  const jsonPayload = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;

  await Promise.allSettled(
    subsRes.rows.map(async (row) => {
      const endpoint = String(row.endpoint);
      try {
        await webpush.sendNotification(
          {
            endpoint,
            keys: {
              p256dh: String(row.p256dh),
              auth: String(row.auth),
            },
          },
          jsonPayload,
          { TTL: 1800 }
        );
        sent++;
      } catch (err) {
        failed++;
        const statusCode = (err as { statusCode?: number } | null)?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await removePushSubscription(endpoint).catch(() => {});
        }
      }
    })
  );

  return { sent, failed };
}

export async function notifyEvent(params: {
  type: NotificationEventType;
  title: string;
  body: string;
  severity?: "info" | "success" | "warning" | "error";
  meta?: Record<string, unknown>;
  push?: boolean;
  wsEventType?: string;
  wsData?: unknown;
  skipPersist?: boolean;
}): Promise<StoredNotification | null> {
  const now = new Date().toISOString();
  const severity = params.severity || "info";
  const meta = params.meta || {};
  let stored: StoredNotification = {
    id: Date.now(),
    type: params.type,
    title: params.title.slice(0, 140),
    body: params.body.slice(0, 500),
    severity,
    read: false,
    meta,
    createdAt: now,
  };

  try {
    if (!params.skipPersist) {
      const db = getDb();
      const insertRes = await db.execute({
        sql: `INSERT INTO notifications (type, title, body, severity, read, meta_json, created_at)
              VALUES (?, ?, ?, ?, 0, ?, ?)`,
        args: [
          params.type,
          stored.title,
          stored.body,
          severity,
          JSON.stringify(meta).slice(0, 2000),
          now,
        ],
      });
      if (insertRes.lastInsertRowid !== undefined) {
        stored.id = Number(insertRes.lastInsertRowid);
      }

      // Trim history cleanly if needed
      if (stored.id % 50 === 0) {
        void db
          .execute(
            `DELETE FROM notifications WHERE id NOT IN (SELECT id FROM notifications ORDER BY id DESC LIMIT 250)`
          )
          .catch(() => {});
      }
    }

    broadcastRealtimeEvent("notification:created", stored);
    if (params.wsEventType) {
      broadcastRealtimeEvent(params.wsEventType, params.wsData ?? stored);
    }

    const pushAllowed = await shouldDispatchWebPush(params.type, params.push);
    if (pushAllowed) {
      const throttleKey =
        params.type === "new_message" || params.type === "command_executed" || params.type === "bot_error"
          ? params.type
          : "";
      const nowMs = Date.now();
      const lastAt = throttleKey ? lastPushAtByCategory.get(throttleKey) || 0 : 0;
      const minGapMs = params.type === "bot_error" ? 10_000 : 3000;
      if (!throttleKey || nowMs - lastAt >= minGapMs) {
        if (throttleKey) lastPushAtByCategory.set(throttleKey, nowMs);
        void dispatchWebPushPayloads({
          title: stored.title,
          body: stored.body,
          type: params.type,
          tag: `aladdin-${params.type}`,
          url: "/",
        }).catch(() => {});
      }
    }

    return stored;
  } catch {
    return stored;
  }
}

export async function listNotifications(limit = 50): Promise<{
  items: StoredNotification[];
  unreadCount: number;
}> {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(150, limit));
  const [rowsRes, unreadRes] = await Promise.all([
    db.execute({
      sql: `SELECT * FROM notifications ORDER BY id DESC LIMIT ?`,
      args: [safeLimit],
    }),
    db.execute(`SELECT COUNT(*) AS c FROM notifications WHERE read = 0`),
  ]);

  const items: StoredNotification[] = rowsRes.rows.map((r) => {
    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(String(r.meta_json || "{}"));
    } catch {
      meta = {};
    }
    return {
      id: Number(r.id),
      type: String(r.type),
      title: String(r.title),
      body: String(r.body),
      severity: (String(r.severity || "info") as StoredNotification["severity"]),
      read: Number(r.read) === 1,
      meta,
      createdAt: String(r.created_at),
    };
  });

  return {
    items,
    unreadCount: Number(unreadRes.rows[0]?.c || 0),
  };
}

export async function markNotificationsRead(id?: number): Promise<void> {
  const db = getDb();
  if (typeof id === "number" && id > 0) {
    await db.execute({ sql: `UPDATE notifications SET read = 1 WHERE id = ?`, args: [id] });
  } else {
    await db.execute(`UPDATE notifications SET read = 1 WHERE read = 0`);
  }
}

export async function clearNotifications(): Promise<number> {
  const res = await getDb().execute(`DELETE FROM notifications`);
  return Number(res.rowsAffected || 0);
}

export async function sendTestPushNotification(): Promise<{ sent: number; failed: number }> {
  await notifyEvent({
    type: "test_notification",
    title: "ALADDIN MD79 — Test Alert",
    body: "Real-time WebSocket & Web Push background notifications are active!",
    severity: "success",
    push: false,
  });
  return dispatchWebPushPayloads({
    title: "ALADDIN MD79 — Test Alert",
    body: "Background Web Push notification test succeeded!",
    type: "test_notification",
    tag: "aladdin-test",
    url: "/",
  });
}
