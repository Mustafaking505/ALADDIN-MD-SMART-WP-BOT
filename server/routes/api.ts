import express from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";
import { z } from "zod";
import path from "node:path";
import { processBotMessage, invalidateBotEngineCaches } from "../bot/engine.ts";
import { getOrCreateUser, invalidateUserCache, normalizePhone } from "../bot/users.ts";
import { ENV, fetchWithTimeout, getPublicIntegrationStatus } from "../config/env.ts";
import { getDb, getSettingsMap, invalidateSettingsCache, logError, setSetting } from "../db/client.ts";
import {
  claimInitialAdminPassword,
  clearWaConnectPasscode,
  createAdminSession,
  createWaUnlockToken,
  getAuthBootstrapState,
  isSafePublicUrl,
  isWaConnectLocked,
  requireAdmin,
  revokeSessionToken,
  setWaConnectPasscode,
  verifyAdminPasscode,
  verifySessionToken,
  verifyWaConnectPasscode,
  verifyWaUnlockToken,
  type AuthenticatedRequest,
} from "../security/auth.ts";
import { runCustomCommandRecord } from "../services/customCommandRunner.ts";
import { runJarvisAiChat } from "../services/jarvisAi.ts";
import {
  getHostedMediaFile,
  getPublicBotImageBuffer,
  invalidateMenuMediaCache,
  saveCustomBotImage,
  saveCustomMenuSong,
  warmMenuMediaCache,
} from "../services/phonkMenu.ts";
import {
  buildWavFromPcmOrAudio,
  compressImage,
  generateQrCode,
  getImageInfo,
  imagesToPdf,
  inspectPdf,
  makeSticker,
  mergePdfs,
  removeBackground,
  resizeImage,
  splitPdf,
} from "../services/mediaProcessor.ts";
import { sendWhatsAppCloudText } from "../services/whatsappCloud.ts";
import { buildAladdinBotZipBuffer } from "../services/botZipExport.ts";
import {
  applyAlwaysOnPresenceToActiveSessions,
  getAllWhatsAppSessions,
  getPublicSessionsOverview,
  getSessionStateForRequester,
  getWhatsAppMdStatus,
  isConnectedSessionLocked,
  normalizeWaPairingPhone,
  sendWhatsAppMdDocument,
  sendWhatsAppMdText,
  startWhatsAppMd,
  startWhatsAppSession,
  stopWhatsAppMd,
  stopWhatsAppSession,
  verifySessionAccess,
} from "../services/whatsappMd.ts";
import {
  clearNotifications,
  getPushSubscriptionCount,
  getVapidPublicKey,
  isValidPushEndpoint,
  listNotifications,
  markNotificationsRead,
  removePushSubscription,
  savePushSubscription,
  sendTestPushNotification,
} from "../services/notificationService.ts";
import {
  broadcastRealtimeEvent,
  getRealtimeClientCount,
} from "../services/realtimeHub.ts";

function sanitizeSettingsForClient(raw: Record<string, string>): Record<string, string> {
  const copy = { ...raw };
  delete copy.vapid_private_key;
  delete copy.admin_passcode_hash;
  delete copy.wa_connect_passcode_hash;
  return copy;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
});

const simulatorLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Rate limit exceeded. Wait a moment before sending more commands." },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many authentication attempts. Try again later." },
});

export function createApiRouter() {
  const router = express.Router();

  // Health Check
  router.get("/health", async (_req, res) => {
    try {
      const t0 = performance.now();
      await getDb().execute("SELECT 1");
      const dbLatencyMs = Math.round((performance.now() - t0) * 100) / 100;
      res.json({
        status: "ok",
        bot: "ALADDIN MD𝟽𝟿",
        owner: "MUSTAFA KING",
        uptimeSeconds: Math.round(process.uptime()),
        dbLatencyMs,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({
        status: "degraded",
        error: err instanceof Error ? err.message : "Database check failed",
      });
    }
  });

  // Public overview (non-sensitive summary only)
  router.get("/public/overview", async (_req, res) => {
    try {
      const db = getDb();
      const [settings, userCount, cmdCount, customCount, groupCount] = await Promise.all([
        getSettingsMap(),
        db.execute("SELECT COUNT(*) AS c FROM users"),
        db.execute("SELECT COUNT(*) AS c FROM command_logs"),
        db.execute("SELECT COUNT(*) AS c FROM custom_commands WHERE enabled = 1"),
        db.execute("SELECT COUNT(*) AS c FROM groups"),
      ]);
      const waOverview = getPublicSessionsOverview();
      res.json({
        botName: settings.bot_name || "ALADDIN MD𝟽𝟿",
        ownerName: settings.owner_name || "MUSTAFA KING",
        ownerPhone: settings.owner_phone || ENV.OWNER_DISPLAY_PHONE || "03113921794",
        prefix: settings.prefix || ".",
        bio: settings.bio || "",
        onlineStatus: settings.online_status || "online",
        maintenanceMode: settings.maintenance_mode === "true",
        menuStyle: settings.menu_style || "team79",
        themePreset: settings.theme_preset || "sea_green_shadow",
        menuSongTitle: settings.menu_song_title || "ATLXS - PASSO BEM SOLTO (Slowed)",
        menuImageMode: settings.menu_image_mode || "default",
        menuImageUrl: settings.menu_image_url || "",
        botImageVersion: settings.bot_image_version || "1",
        waConnectLocked: await isWaConnectLocked(settings),
        totalUsers: Number(userCount.rows[0].c),
        totalGroups: Number(groupCount.rows[0].c),
        totalCommandsExecuted: Number(cmdCount.rows[0].c),
        activeCustomCommands: Number(customCount.rows[0].c),
        integrations: getPublicIntegrationStatus(),
        whatsappMdStatus: getWhatsAppMdStatus().status,
        connectedDevicesCount: waOverview.connectedCount,
        uptimeSeconds: Math.round(process.uptime()),
      });
    } catch (err) {
      await logError("public_overview", err);
      res.status(500).json({ error: "Failed to load overview" });
    }
  });

  // Public Unlock endpoint when Owner enables Connect WhatsApp Password Lock
  router.post("/public/wa-connect/unlock", authLimiter, async (req, res) => {
    const schema = z.object({ passcode: z.string().min(1).max(128) });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Access password is required." });
      return;
    }
    const valid = await verifyWaConnectPasscode(parsed.data.passcode);
    if (!valid) {
      res.status(401).json({ error: "Incorrect Connect WhatsApp password." });
      return;
    }
    const unlockToken = await createWaUnlockToken();
    res.json({ ok: true, unlockToken });
  });

  // Live Bot Image (served dynamically so Admin Panel changes reflect everywhere live)
  router.get("/public/bot-image", async (req, res) => {
    try {
      const settings = await getSettingsMap();
      if (settings.menu_image_mode === "url" && settings.menu_image_url && isSafePublicUrl(settings.menu_image_url)) {
        res.redirect(settings.menu_image_url);
        return;
      }
      const preferAvatar = req.query.avatar === "1";
      const img = getPublicBotImageBuffer(settings, preferAvatar);
      if (!img) {
        res.status(404).end();
        return;
      }
      res.setHeader("Content-Type", img.mimeType);
      res.setHeader("Cache-Control", "no-store");
      res.send(img.buffer);
    } catch {
      res.status(404).end();
    }
  });

  // Hosted Media Files (for .tourl command)
  router.get("/media/hosted/:id", (req, res) => {
    const file = getHostedMediaFile(String(req.params.id || ""));
    if (!file) {
      res.status(404).json({ error: "Hosted file not found." });
      return;
    }
    res.setHeader("Content-Type", file.mimeType);
    res.send(file.buffer);
  });

  // Auth Bootstrap & Session Endpoints
  router.get("/auth/status", async (_req, res) => {
    const state = await getAuthBootstrapState();
    res.json(state);
  });

  router.post("/auth/setup", authLimiter, async (req, res) => {
    const schema = z.object({
      passcode: z.string().min(8).max(128),
      ownerLabel: z.string().min(2).max(50).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Passcode must be between 8 and 128 characters." });
      return;
    }
    const claimed = await claimInitialAdminPassword(
      parsed.data.passcode,
      parsed.data.ownerLabel || "MUSTAFA KING"
    );
    if (!claimed.ok) {
      res.status(409).json({ error: claimed.error });
      return;
    }
    const session = await createAdminSession("owner", parsed.data.ownerLabel || "MUSTAFA KING");
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      role: "owner",
      label: parsed.data.ownerLabel || "MUSTAFA KING",
    });
  });

  router.post("/auth/login", authLimiter, async (req, res) => {
    const schema = z.object({ passcode: z.string().min(1).max(200) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Passcode is required." });
      return;
    }
    const state = await getAuthBootstrapState();
    if (state.needsSetup) {
      res.status(409).json({
        error: "Admin passcode has not been initialized yet. Complete first-run setup.",
      });
      return;
    }
    const valid = await verifyAdminPasscode(parsed.data.passcode);
    if (!valid) {
      res.status(401).json({ error: "Invalid admin passcode." });
      return;
    }
    const session = await createAdminSession("owner", "MUSTAFA KING");
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      role: "owner",
      label: "MUSTAFA KING",
    });
  });

  router.get("/auth/me", async (req, res) => {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const session = await verifySessionToken(token);
    if (!session) {
      res.status(401).json({ authenticated: false });
      return;
    }
    res.json({ authenticated: true, ...session });
  });

  router.post("/auth/logout", async (req, res) => {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    await revokeSessionToken(token);
    res.json({ ok: true });
  });

  // Live Bot Terminal / Simulator
  router.post("/bot/simulate", simulatorLimiter, async (req, res) => {
    const schema = z.object({
      phone: z.string().min(3).max(24).default("923001112233"),
      senderName: z.string().min(1).max(40).optional(),
      text: z.string().min(1).max(4000),
      attachment: z
        .object({
          type: z.enum(["image", "audio", "pdf", "file"]),
          mimeType: z.string().min(3).max(100),
          base64: z.string().max(16 * 1024 * 1024),
          filename: z.string().max(150).optional(),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid message payload." });
      return;
    }

    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const adminSession = await verifySessionToken(token);

    const out = await processBotMessage({
      phone: parsed.data.phone,
      senderName: parsed.data.senderName,
      text: parsed.data.text,
      attachment: parsed.data.attachment,
      isAdminSession: Boolean(adminSession),
      channel: "simulator",
    });
    res.json(out);
  });

  // Live Streaming Bot Terminal (SSE for sequential commands like .hack and .attack)
  router.post("/bot/simulate/stream", simulatorLimiter, async (req, res) => {
    const schema = z.object({
      phone: z.string().min(3).max(24).default("923001112233"),
      senderName: z.string().min(1).max(40).optional(),
      text: z.string().min(1).max(4000),
      attachment: z
        .object({
          type: z.enum(["image", "audio", "pdf", "file"]),
          mimeType: z.string().min(3).max(100),
          base64: z.string().max(16 * 1024 * 1024),
          filename: z.string().max(150).optional(),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid message payload." });
      return;
    }

    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const adminSession = await verifySessionToken(token);

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    let closed = false;
    req.on("close", () => {
      closed = true;
    });

    const writeEvent = (event: string, data: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const out = await processBotMessage({
        phone: parsed.data.phone,
        senderName: parsed.data.senderName,
        text: parsed.data.text,
        attachment: parsed.data.attachment,
        isAdminSession: Boolean(adminSession),
        channel: "simulator",
        onIntermediateMessage: async (stepText) => {
          writeEvent("step", { text: stepText });
        },
      });
      writeEvent("done", out);
    } catch (err) {
      writeEvent("error", {
        error: err instanceof Error ? err.message : "Streaming execution failed",
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  });

  // Media Studio Routes (Functional Image, PDF, QR, Audio Tools)
  router.post("/media/qr", simulatorLimiter, async (req, res) => {
    const text = String(req.body?.text || "").trim();
    if (!text || text.length > 2000) {
      res.status(400).json({ error: "Provide text between 1 and 2000 characters." });
      return;
    }
    const qr = await generateQrCode(text);
    res.json(qr);
  });

  router.post("/media/sticker", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Upload an image file." });
        return;
      }
      const out = await makeSticker(req.file.buffer);
      res.json(out);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to create sticker",
      });
    }
  });

  router.post("/media/resize", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Upload an image file." });
        return;
      }
      const width = Number(req.body?.width || 800);
      const height = Number(req.body?.height || 800);
      const out = await resizeImage(req.file.buffer, width, height);
      res.json(out);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to resize image",
      });
    }
  });

  router.post("/media/removebg", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Upload an image file." });
        return;
      }
      const tolerance = Number(req.body?.tolerance || 42);
      const out = await removeBackground(req.file.buffer, tolerance);
      res.json(out);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to remove background",
      });
    }
  });

  router.post("/media/info", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Upload an image file." });
        return;
      }
      const info = await getImageInfo(req.file.buffer);
      res.json({ ...info, originalName: req.file.originalname, mimeType: req.file.mimetype });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to inspect image",
      });
    }
  });

  router.post("/media/compress", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Upload an image file." });
        return;
      }
      const quality = Number(req.body?.quality || 65);
      const out = await compressImage(req.file.buffer, quality);
      res.json(out);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to compress image",
      });
    }
  });

  router.post("/media/img2pdf", upload.array("files", 10), async (req, res) => {
    try {
      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length === 0) {
        res.status(400).json({ error: "Upload at least one image file." });
        return;
      }
      const out = await imagesToPdf(files.map((f) => f.buffer));
      res.json(out);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to convert images to PDF",
      });
    }
  });

  router.post("/media/pdfmerge", upload.array("files", 10), async (req, res) => {
    try {
      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length < 2) {
        res.status(400).json({ error: "Upload at least two PDF files to merge." });
        return;
      }
      const out = await mergePdfs(files.map((f) => f.buffer));
      res.json(out);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to merge PDFs",
      });
    }
  });

  router.post("/media/pdfsplit", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Upload a PDF file." });
        return;
      }
      const startPage = Number(req.body?.startPage || 1);
      const endPage = Number(req.body?.endPage || 1);
      const out = await splitPdf(req.file.buffer, startPage, endPage);
      res.json(out);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to split PDF",
      });
    }
  });

  router.post("/media/pdfinspect", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Upload a PDF file." });
        return;
      }
      const info = await inspectPdf(req.file.buffer);
      res.json(info);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to inspect PDF",
      });
    }
  });

  router.post("/media/audioconv", upload.single("file"), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Upload an audio or raw PCM file." });
        return;
      }
      const sampleRate = Number(req.body?.sampleRate || 24000);
      const channels = Number(req.body?.channels || 1);
      const out = buildWavFromPcmOrAudio(req.file.buffer, sampleRate, channels);
      res.json(out);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to process audio",
      });
    }
  });

  // =========================================================================
  // ADMIN-PROTECTED ROUTES (Server-Side Bearer Session Authorization)
  // =========================================================================

  router.get("/admin/dashboard", requireAdmin, async (_req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const [
        settings,
        userCount,
        vipCount,
        groupCount,
        msgCount,
        cmdCount,
        categoryStats,
        recentCmds,
        recentMessages,
        errorLogs,
        feedbackRows,
        remindersRows,
      ] = await Promise.all([
        getSettingsMap(),
        db.execute("SELECT COUNT(*) AS c FROM users"),
        db.execute("SELECT COUNT(*) AS c FROM users WHERE role = 'vip'"),
        db.execute("SELECT COUNT(*) AS c FROM groups"),
        db.execute("SELECT COUNT(*) AS c FROM wa_messages"),
        db.execute("SELECT COUNT(*) AS c FROM command_logs"),
        db.execute(
          "SELECT category, COUNT(*) AS count, AVG(latency_ms) AS avg_latency FROM command_logs GROUP BY category ORDER BY count DESC"
        ),
        db.execute(
          "SELECT id, phone, command, args, category, latency_ms, language, created_at FROM command_logs ORDER BY id DESC LIMIT 20"
        ),
        db.execute(
          "SELECT id, direction, phone, body, msg_type, status, created_at FROM wa_messages ORDER BY id DESC LIMIT 20"
        ),
        db.execute(
          "SELECT id, source, message, created_at FROM error_logs ORDER BY id DESC LIMIT 25"
        ),
        db.execute(
          "SELECT id, phone, type, content, status, created_at FROM feedback ORDER BY id DESC LIMIT 20"
        ),
        db.execute(
          "SELECT id, phone, message, trigger_at, status FROM reminders ORDER BY id DESC LIMIT 15"
        ),
      ]);

      const totalMem = os.totalmem();
      const freeMem = os.freemem();

      res.json({
        settings: sanitizeSettingsForClient(settings),
        metrics: {
          totalUsers: Number(userCount.rows[0].c),
          vipUsers: Number(vipCount.rows[0].c),
          totalGroups: Number(groupCount.rows[0].c),
          totalMessages: Number(msgCount.rows[0].c),
          totalCommands: Number(cmdCount.rows[0].c),
          uptimeSeconds: Math.round(process.uptime()),
          ramUsedMb: Math.round((totalMem - freeMem) / 1048576),
          ramTotalMb: Math.round(totalMem / 1048576),
          cpuCores: os.cpus().length,
          loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
          nodeVersion: process.version,
        },
        integrations: getPublicIntegrationStatus(),
        categoryStats: categoryStats.rows.map((r) => ({
          category: String(r.category),
          count: Number(r.count),
          avgLatencyMs: Math.round(Number(r.avg_latency || 0)),
        })),
        recentCommands: recentCmds.rows,
        recentMessages: recentMessages.rows,
        errorLogs: errorLogs.rows,
        feedback: feedbackRows.rows,
        reminders: remindersRows.rows,
      });
    } catch (err) {
      await logError("admin_dashboard", err);
      res.status(500).json({ error: "Failed to load admin dashboard data." });
    }
  });

  // Users, VIP & Admin Management
  router.get("/admin/users", requireAdmin, async (_req, res) => {
    const resRows = await getDb().execute(
      `SELECT phone, name, role, level, xp, coins, vip_until, banned, blocked, command_count, language, updated_at
       FROM users ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'vip' THEN 2 ELSE 3 END, xp DESC`
    );
    res.json({ users: resRows.rows });
  });

  router.patch("/admin/users/:phone", requireAdmin, async (req, res) => {
    const schema = z.object({
      role: z.enum(["free", "vip", "admin", "owner"]).optional(),
      banned: z.number().int().min(0).max(1).optional(),
      blocked: z.number().int().min(0).max(1).optional(),
      coins: z.number().int().min(0).max(10000000).optional(),
      vipDays: z.number().int().min(1).max(3650).optional(),
      name: z.string().min(1).max(60).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid user update payload." });
      return;
    }
    const phone = normalizePhone(req.params.phone);
    const db = getDb();
    const existing = await db.execute({
      sql: `SELECT * FROM users WHERE phone = ?`,
      args: [phone],
    });
    if (existing.rows.length === 0) {
      res.status(404).json({ error: "User not found." });
      return;
    }

    const row = existing.rows[0];
    const nextRole = parsed.data.role ?? String(row.role);
    const nextBanned = parsed.data.banned ?? Number(row.banned);
    const nextBlocked = parsed.data.blocked ?? Number(row.blocked);
    const nextCoins = parsed.data.coins ?? Number(row.coins);
    const nextName = parsed.data.name ?? String(row.name);
    let nextVipUntil = row.vip_until ? String(row.vip_until) : null;
    if (nextRole === "vip" && parsed.data.vipDays) {
      nextVipUntil = new Date(Date.now() + parsed.data.vipDays * 86400000).toISOString();
    } else if (nextRole === "free") {
      nextVipUntil = null;
    }

    await db.execute({
      sql: `UPDATE users SET role = ?, banned = ?, blocked = ?, coins = ?, name = ?, vip_until = ?, updated_at = ? WHERE phone = ?`,
      args: [
        nextRole,
        nextBanned,
        nextBlocked,
        nextCoins,
        nextName,
        nextVipUntil,
        new Date().toISOString(),
        phone,
      ],
    });
    invalidateUserCache(phone);
    res.json({ ok: true });
  });

  // Owner VIP Number Manager (supports local 03... or intl 923..., creates or upgrades user even before first message)
  router.post("/admin/vip/add", requireAdmin, async (req, res) => {
    const schema = z.object({
      phone: z.string().min(7).max(25),
      name: z.string().trim().max(60).optional(),
      days: z.number().int().min(1).max(3650).default(30),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Enter a valid WhatsApp phone number and duration (1-3650 days)." });
      return;
    }
    const cleanPhone =
      normalizeWaPairingPhone(parsed.data.phone) || normalizePhone(parsed.data.phone);
    if (!cleanPhone || cleanPhone.length < 7 || cleanPhone.length > 16) {
      res.status(400).json({ error: "Invalid phone number format. Use 03xxxxxxxxx or 923xxxxxxxxx." });
      return;
    }

    const db = getDb();
    const now = new Date().toISOString();
    const vipUntil = new Date(Date.now() + parsed.data.days * 86400000).toISOString();
    const existing = await db.execute({
      sql: `SELECT phone, name, role FROM users WHERE phone = ?`,
      args: [cleanPhone],
    });
    const displayName =
      parsed.data.name ||
      (existing.rows[0]?.name ? String(existing.rows[0].name) : `VIP ${cleanPhone.slice(-4)}`);

    await db.execute({
      sql: `INSERT INTO users (phone, name, role, vip_until, banned, blocked, created_at, updated_at)
            VALUES (?, ?, 'vip', ?, 0, 0, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET
              name = CASE WHEN ? != '' THEN ? ELSE users.name END,
              role = CASE WHEN users.role IN ('owner', 'admin') THEN users.role ELSE 'vip' END,
              vip_until = excluded.vip_until,
              banned = 0,
              blocked = 0,
              updated_at = excluded.updated_at`,
      args: [
        cleanPhone,
        displayName,
        vipUntil,
        now,
        now,
        parsed.data.name || "",
        parsed.data.name || "",
      ],
    });

    invalidateUserCache(cleanPhone);
    res.json({
      ok: true,
      phone: cleanPhone,
      name: displayName,
      role: existing.rows[0]?.role === "owner" || existing.rows[0]?.role === "admin" ? String(existing.rows[0].role) : "vip",
      vipUntil,
    });
  });

  router.post("/admin/vip/remove", requireAdmin, async (req, res) => {
    const schema = z.object({ phone: z.string().min(7).max(25) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid phone number required." });
      return;
    }
    const cleanPhone =
      normalizeWaPairingPhone(parsed.data.phone) || normalizePhone(parsed.data.phone);
    await getDb().execute({
      sql: `UPDATE users SET role = CASE WHEN role IN ('owner', 'admin') THEN role ELSE 'free' END, vip_until = NULL, updated_at = ? WHERE phone = ?`,
      args: [new Date().toISOString(), cleanPhone],
    });
    invalidateUserCache(cleanPhone);
    res.json({ ok: true, phone: cleanPhone });
  });

  // Custom Commands CRUD & Live Code Handler Setup
  router.get("/admin/commands", requireAdmin, async (_req, res) => {
    const resRows = await getDb().execute(
      `SELECT * FROM custom_commands ORDER BY updated_at DESC`
    );
    res.json({ commands: resRows.rows });
  });

  router.post("/admin/commands", requireAdmin, async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      trigger: z.string().min(1).max(32),
      response: z.string().max(25000).default(""),
      category: z.string().min(1).max(40).default("Custom"),
      handlerType: z.enum(["template", "api", "js_sandbox"]).default("template"),
      handlerCode: z.string().max(150000).default(""),
      apiUrl: z.string().max(2000).default(""),
      vipOnly: z.boolean().default(false),
      enabled: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid custom command payload." });
      return;
    }
    const trigger = parsed.data.trigger.trim().toLowerCase().replace(/^[./!]/, "");
    if (!/^[a-z0-9_-]{1,32}$/.test(trigger)) {
      res.status(400).json({ error: "Trigger must contain only letters, numbers, - or _." });
      return;
    }
    if (parsed.data.handlerType === "api" && !isSafePublicUrl(parsed.data.apiUrl.replace(/\{args\}/g, "test"))) {
      res.status(400).json({ error: "Provide a valid public https:// API URL." });
      return;
    }
    await getDb().execute({
      sql: `INSERT INTO custom_commands (trigger, response, category, handler_type, handler_code, api_url, vip_only, enabled, created_by, usage_count, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            ON CONFLICT(trigger) DO UPDATE SET
              response = excluded.response,
              category = excluded.category,
              handler_type = excluded.handler_type,
              handler_code = excluded.handler_code,
              api_url = excluded.api_url,
              vip_only = excluded.vip_only,
              enabled = excluded.enabled,
              updated_at = excluded.updated_at`,
      args: [
        trigger,
        parsed.data.response || "(Custom Command)",
        parsed.data.category,
        parsed.data.handlerType,
        parsed.data.handlerCode,
        parsed.data.apiUrl,
        parsed.data.vipOnly ? 1 : 0,
        parsed.data.enabled ? 1 : 0,
        req.adminSession?.label || "MUSTAFA KING",
        new Date().toISOString(),
      ],
    });
    invalidateBotEngineCaches();
    res.json({ ok: true, trigger });
  });

  router.post("/admin/commands/test", requireAdmin, async (req, res) => {
    const schema = z.object({
      trigger: z.string().default("test"),
      response: z.string().max(25000).default(""),
      category: z.string().default("Custom"),
      handlerType: z.enum(["template", "api", "js_sandbox"]).default("template"),
      handlerCode: z.string().max(150000).default(""),
      apiUrl: z.string().max(2000).default(""),
      rawArgs: z.string().max(2000).default(""),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid test payload." });
      return;
    }
    try {
      const settings = await getSettingsMap();
      const user = await getOrCreateUser(ENV.OWNER_PHONE, "MUSTAFA KING");
      const rawArgs = parsed.data.rawArgs.trim();
      const out = await runCustomCommandRecord(
        {
          trigger: parsed.data.trigger,
          response: parsed.data.response,
          category: parsed.data.category,
          handler_type: parsed.data.handlerType,
          handler_code: parsed.data.handlerCode,
          api_url: parsed.data.apiUrl,
        },
        {
          user,
          command: parsed.data.trigger,
          args: rawArgs ? rawArgs.split(/\s+/) : [],
          rawArgs,
          settings,
          language: "en",
          isAdminSession: true,
        }
      );
      res.json({ ok: true, result: out });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Test execution failed",
      });
    }
  });

  router.delete("/admin/commands/:trigger", requireAdmin, async (req, res) => {
    const trigger = req.params.trigger.trim().toLowerCase();
    await getDb().execute({
      sql: `DELETE FROM custom_commands WHERE trigger = ?`,
      args: [trigger],
    });
    invalidateBotEngineCaches();
    res.json({ ok: true });
  });

  // Auto-Replies CRUD
  router.get("/admin/autoreplies", requireAdmin, async (_req, res) => {
    const rows = await getDb().execute(`SELECT * FROM auto_replies ORDER BY id DESC`);
    res.json({ autoReplies: rows.rows });
  });

  router.post("/admin/autoreplies", requireAdmin, async (req, res) => {
    const schema = z.object({
      keyword: z.string().min(1).max(120),
      response: z.string().min(1).max(2000),
      matchType: z.enum(["contains", "exact"]).default("contains"),
      language: z.enum(["all", "en", "ur", "roman_ur"]).default("all"),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid auto-reply payload." });
      return;
    }
    await getDb().execute({
      sql: `INSERT INTO auto_replies (keyword, response, match_type, language, enabled, created_at)
            VALUES (?, ?, ?, ?, 1, ?)
            ON CONFLICT(keyword) DO UPDATE SET response = excluded.response, match_type = excluded.match_type, language = excluded.language`,
      args: [
        parsed.data.keyword.trim().toLowerCase(),
        parsed.data.response.trim(),
        parsed.data.matchType,
        parsed.data.language,
        new Date().toISOString(),
      ],
    });
    res.json({ ok: true });
  });

  router.delete("/admin/autoreplies/:id", requireAdmin, async (req, res) => {
    await getDb().execute({
      sql: `DELETE FROM auto_replies WHERE id = ?`,
      args: [Number(req.params.id)],
    });
    res.json({ ok: true });
  });

  // Broadcast Management
  router.get("/admin/broadcasts", requireAdmin, async (_req, res) => {
    const rows = await getDb().execute(`SELECT * FROM broadcasts ORDER BY id DESC LIMIT 30`);
    res.json({ broadcasts: rows.rows });
  });

  router.post("/admin/broadcasts", requireAdmin, async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      message: z.string().min(1).max(2000),
      targetRole: z.enum(["all", "vip", "free"]).default("all"),
      sendLive: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid broadcast payload." });
      return;
    }
    const db = getDb();
    const roleFilter =
      parsed.data.targetRole === "all"
        ? `banned = 0 AND blocked = 0`
        : `banned = 0 AND blocked = 0 AND role = '${parsed.data.targetRole}'`;
    const usersRes = await db.execute(`SELECT phone FROM users WHERE ${roleFilter}`);
    const recipients = usersRes.rows.map((r) => String(r.phone));

    let delivered = 0;
    if (parsed.data.sendLive && ENV.WHATSAPP_ACCESS_TOKEN && ENV.WHATSAPP_PHONE_NUMBER_ID) {
      for (const phone of recipients.slice(0, 50)) {
        const sent = await sendWhatsAppCloudText(phone, parsed.data.message);
        if (sent.ok) delivered++;
      }
    }

    await db.execute({
      sql: `INSERT INTO broadcasts (message, target_role, recipient_count, delivered_count, status, created_by, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        parsed.data.message,
        parsed.data.targetRole,
        recipients.length,
        delivered,
        parsed.data.sendLive && delivered > 0 ? "dispatched" : "recorded",
        req.adminSession?.label || "MUSTAFA KING",
        new Date().toISOString(),
      ],
    });

    res.json({
      ok: true,
      recipientCount: recipients.length,
      deliveredCount: delivered,
    });
  });

  // Bot Settings (Live Hot-Update)
  router.put("/admin/settings", requireAdmin, async (req, res) => {
    const allowedKeys = new Set([
      "bot_name",
      "owner_name",
      "prefix",
      "bio",
      "online_status",
      "maintenance_mode",
      "auto_reply_enabled",
      "auto_lang_detect",
      "welcome_message",
      "goodbye_message",
      "custom_menu_header",
      "menu_style",
      "custom_menu_template",
      "menu_song_mode",
      "menu_song_audius_id",
      "menu_song_title",
      "menu_song_url",
      "menu_image_mode",
      "menu_image_url",
      "bot_image_version",
      "free_daily_ai_limit",
      "vip_daily_ai_limit",
      "default_language",
      "theme_preset",
      "antidelete_gc",
      "antidelete_pm",
      "antiedit_enabled",
      "viewonce_notice_enabled",
      "antionce_enabled",
      "autoreact_enabled",
      "alwayson_enabled",
      "message_retention_hours",
      "hosted_media_ttl_hours",
      "mode",
      "description",
      "stickername",
      "delpath",
      "autoread",
      "autotyping",
      "recording",
      "online",
      "statusview",
      "statuslike",
      "statusemoji",
      "autoreact_mode",
      "reactemojis",
      "owneremojis",
      "mentionreply",
      "setmentionreply",
      "mentionreply_ai",
      "welcome_enabled",
      "goodbye_enabled",
      "antistatus",
      "antilink_mode",
      "anticall",
      "anticallmsg",
      "anticallmsg_text",
      "adminaction",
      "antivv",
      "autovv",
      "push_notify_connection",
      "push_notify_errors",
      "push_notify_commands",
      "push_notify_messages",
    ]);
    const body = req.body as Record<string, unknown>;
    for (const [k, v] of Object.entries(body)) {
      if (allowedKeys.has(k) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean")) {
        if ((k === "menu_image_url" || k === "menu_song_url") && String(v).trim() && !isSafePublicUrl(String(v).trim())) {
          res.status(400).json({ error: `Invalid public URL for ${k}` });
          return;
        }
        await setSetting(k, String(v));
      }
    }
    if (typeof body.antionce_enabled !== "undefined") {
      await setSetting("viewonce_notice_enabled", String(body.antionce_enabled));
    } else if (typeof body.viewonce_notice_enabled !== "undefined") {
      await setSetting("antionce_enabled", String(body.viewonce_notice_enabled));
    }
    if (typeof body.online !== "undefined") {
      await setSetting("alwayson_enabled", String(body.online));
      await setSetting("online_status", String(body.online) === "true" ? "online" : "offline");
    } else if (typeof body.alwayson_enabled !== "undefined") {
      await setSetting("online", String(body.alwayson_enabled));
    }
    if (body.menu_image_mode || body.menu_image_url) {
      await setSetting("bot_image_version", String(Date.now()));
    }
    invalidateSettingsCache();
    invalidateBotEngineCaches();
    invalidateMenuMediaCache();
    const updated = sanitizeSettingsForClient(await getSettingsMap());
    void warmMenuMediaCache(updated).catch(() => {});
    if (
      typeof body.alwayson_enabled !== "undefined" ||
      typeof body.online_status !== "undefined" ||
      typeof body.online !== "undefined"
    ) {
      const shouldBeOnline =
        (updated.alwayson_enabled === "true" || updated.online === "true") &&
        updated.online_status !== "offline";
      void applyAlwaysOnPresenceToActiveSessions(shouldBeOnline).catch(() => {});
    }
    broadcastRealtimeEvent("settings:updated", { keys: Object.keys(body) });
    res.json({ ok: true, settings: updated });
  });

  // Owner Toggle & Set Connect WhatsApp Access Password (open by default)
  router.get("/admin/wa-connect-lock", requireAdmin, async (_req, res) => {
    const locked = await isWaConnectLocked();
    res.json({ enabled: locked });
  });

  router.put("/admin/wa-connect-lock", requireAdmin, async (req, res) => {
    const schema = z.object({
      enabled: z.boolean(),
      passcode: z.string().max(128).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid Connect WhatsApp lock payload." });
      return;
    }
    if (!parsed.data.enabled) {
      await clearWaConnectPasscode();
      res.json({ ok: true, enabled: false });
      return;
    }
    const result = await setWaConnectPasscode(parsed.data.passcode || "");
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, enabled: true });
  });

  // Live Bot Image Upload / Reset
  router.post("/admin/branding/image", requireAdmin, upload.single("file"), async (req, res) => {
    try {
      if (req.body?.reset === "true" || req.body?.reset === true) {
        await setSetting("menu_image_mode", "default");
        await setSetting("menu_image_url", "");
        await setSetting("bot_image_version", String(Date.now()));
        invalidateSettingsCache();
        invalidateMenuMediaCache();
        const updated = await getSettingsMap();
        void warmMenuMediaCache(updated).catch(() => {});
        res.json({ ok: true, settings: updated });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: "Upload an image file (PNG/JPG/WebP)." });
        return;
      }
      await saveCustomBotImage(req.file.buffer);
      await setSetting("menu_image_mode", "custom_upload");
      await setSetting("bot_image_version", String(Date.now()));
      invalidateSettingsCache();
      invalidateMenuMediaCache();
      const updated = await getSettingsMap();
      void warmMenuMediaCache(updated).catch(() => {});
      res.json({ ok: true, settings: updated });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to update bot image",
      });
    }
  });

  // Live Menu Song Upload / Audius Pick / Reset
  router.post("/admin/branding/song", requireAdmin, upload.single("file"), async (req, res) => {
    try {
      if (req.body?.reset === "true" || req.body?.reset === true) {
        await setSetting("menu_song_mode", "audius");
        await setSetting("menu_song_audius_id", "oRojRZ7");
        await setSetting("menu_song_title", "ATLXS - PASSO BEM SOLTO (Slowed)");
        await setSetting("menu_song_url", "");
        await setSetting("menu_song_path", "");
        invalidateSettingsCache();
        invalidateMenuMediaCache();
        const updated = await getSettingsMap();
        void warmMenuMediaCache(updated).catch(() => {});
        res.json({ ok: true, settings: updated });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: "Upload an audio file (MP3, WAV, OGG, M4A)." });
        return;
      }
      const ext = path.extname(req.file.originalname || ".mp3") || ".mp3";
      const saved = saveCustomMenuSong(req.file.buffer, ext);
      await setSetting("menu_song_mode", "custom_upload");
      await setSetting("menu_song_path", saved.filename);
      await setSetting(
        "menu_song_title",
        String(req.body?.title || req.file.originalname || "Custom Menu Song")
      );
      invalidateSettingsCache();
      invalidateMenuMediaCache();
      const updated = await getSettingsMap();
      void warmMenuMediaCache(updated).catch(() => {});
      res.json({ ok: true, settings: updated });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to upload menu song",
      });
    }
  });

  // Live Audius Menu Song Search
  router.get("/admin/branding/song-search", requireAdmin, async (req, res) => {
    const q = String(req.query.q || "passo bem solto slowed").trim();
    try {
      const r = await fetchWithTimeout(
        `https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&limit=6`,
        { timeoutMs: 8000 }
      );
      if (!r.ok) {
        res.json({ tracks: [] });
        return;
      }
      const j = (await r.json()) as {
        data?: Array<{
          id: string;
          title?: string;
          duration?: number;
          user?: { name?: string };
        }>;
      };
      const tracks = (j.data || []).map((t) => ({
        id: t.id,
        title: t.title || "Track",
        artist: t.user?.name || "Artist",
        duration: t.duration || 0,
      }));
      res.json({ tracks });
    } catch {
      res.json({ tracks: [] });
    }
  });

  // Error Logs & Clear
  router.delete("/admin/logs/errors", requireAdmin, async (_req, res) => {
    await getDb().execute(`DELETE FROM error_logs`);
    res.json({ ok: true });
  });

  // Backup & Restore JSON
  router.get("/admin/backup", requireAdmin, async (_req, res) => {
    const db = getDb();
    const [settings, users, customCommands, autoReplies] = await Promise.all([
      db.execute(`SELECT * FROM settings`),
      db.execute(`SELECT * FROM users`),
      db.execute(`SELECT * FROM custom_commands`),
      db.execute(`SELECT * FROM auto_replies`),
    ]);
    const safeSettings = settings.rows.filter((r) => {
      const k = String(r.key || "");
      return (
        k !== "vapid_private_key" &&
        k !== "admin_passcode_hash" &&
        k !== "wa_connect_passcode_hash"
      );
    });
    res.json({
      exportedAt: new Date().toISOString(),
      bot: "ALADDIN MD𝟽𝟿",
      settings: safeSettings,
      users: users.rows,
      customCommands: customCommands.rows,
      autoReplies: autoReplies.rows,
    });
  });

  router.post("/admin/restore", requireAdmin, async (req, res) => {
    const schema = z.object({
      settings: z.array(z.object({ key: z.string(), value: z.string() })).optional(),
      customCommands: z
        .array(
          z.object({
            trigger: z.string(),
            response: z.string(),
            category: z.string().optional(),
            vip_only: z.number().optional(),
            enabled: z.number().optional(),
          })
        )
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid backup JSON format." });
      return;
    }
    const db = getDb();
    const now = new Date().toISOString();
    for (const s of parsed.data.settings || []) {
      await setSetting(s.key, s.value);
    }
    for (const c of parsed.data.customCommands || []) {
      await db.execute({
        sql: `INSERT INTO custom_commands (trigger, response, category, vip_only, enabled, created_by, usage_count, updated_at)
              VALUES (?, ?, ?, ?, ?, 'Backup Restore', 0, ?)
              ON CONFLICT(trigger) DO UPDATE SET response = excluded.response, updated_at = excluded.updated_at`,
        args: [
          c.trigger.toLowerCase(),
          c.response,
          c.category || "Custom",
          c.vip_only ?? 0,
          c.enabled ?? 1,
          now,
        ],
      });
    }
    invalidateSettingsCache();
    invalidateBotEngineCaches();
    invalidateMenuMediaCache();
    res.json({ ok: true });
  });

  // Official WhatsApp Business Cloud API Test Send
  router.post("/admin/whatsapp/test-send", requireAdmin, async (req, res) => {
    const schema = z.object({
      to: z.string().min(6).max(25),
      message: z.string().min(1).max(1000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid recipient phone number and message are required." });
      return;
    }
    const sent = await sendWhatsAppCloudText(parsed.data.to, parsed.data.message);
    if (!sent.ok) {
      res.status(400).json({ error: sent.error });
      return;
    }
    res.json(sent);
  });

  // Public Health & Uptime Keep-Alive Endpoint (for 24/7 UptimeRobot / Cron monitors)
  router.get("/health", (_req, res) => {
    const wa = getPublicSessionsOverview();
    res.json({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      connectedDevices: wa.connectedCount,
      totalSessions: wa.totalSessions,
      timestamp: new Date().toISOString(),
    });
  });

  async function checkWaConnectAccess(req: express.Request): Promise<{
    allowed: boolean;
    isAdmin: boolean;
  }> {
    const authHeader = req.headers.authorization || "";
    const adminToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const isAdmin = Boolean(await verifySessionToken(adminToken));
    if (isAdmin) return { allowed: true, isAdmin: true };
    const locked = await isWaConnectLocked();
    if (!locked) return { allowed: true, isAdmin: false };
    const unlockToken = String(
      req.headers["x-wa-unlock-token"] || req.query.unlockToken || ""
    );
    const unlocked = await verifyWaUnlockToken(unlockToken);
    return { allowed: unlocked, isAdmin: false };
  }

  // Public Multi-Device WhatsApp Pairing & Session Management (anyone can link their number unless Owner enables lock)
  router.get("/whatsapp-md/sessions", (_req, res) => {
    res.json(getPublicSessionsOverview());
  });

  router.post("/whatsapp-md/connect", simulatorLimiter, async (req, res) => {
    const access = await checkWaConnectAccess(req);
    if (!access.allowed) {
      res.status(423).json({
        error: "Connect WhatsApp is password-protected. Enter the access password first.",
        waConnectLocked: true,
      });
      return;
    }

    const schema = z.object({
      pairingPhone: z.string().max(24).optional(),
      sessionId: z.string().max(48).optional(),
      clientToken: z.string().max(120).optional(),
      resetSession: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid connect parameters." });
      return;
    }

    const isAdmin = access.isAdmin;

    const cleanPhone = parsed.data.pairingPhone
      ? normalizeWaPairingPhone(parsed.data.pairingPhone)
      : "";
    if (parsed.data.pairingPhone && cleanPhone.length < 10) {
      res.status(400).json({
        error: "Enter a valid WhatsApp number (e.g. 03113921794 or 923113921794).",
      });
      return;
    }

    const targetSessionId =
      parsed.data.sessionId || (cleanPhone ? `n_${cleanPhone}` : undefined);

    if (
      targetSessionId &&
      isConnectedSessionLocked(targetSessionId, parsed.data.clientToken, isAdmin)
    ) {
      res.status(409).json({
        error:
          "This WhatsApp number is already connected. If this is your number, unlink the previous device in WhatsApp Linked Devices and try again.",
      });
      return;
    }

    const { state, clientToken } = await startWhatsAppSession({
      sessionId: targetSessionId,
      pairingPhone: cleanPhone || undefined,
      resetSession: parsed.data.resetSession ?? true,
    });
    res.json({ session: state, clientToken });
  });

  router.get("/whatsapp-md/sessions/:id", async (req, res) => {
    const access = await checkWaConnectAccess(req);
    if (!access.allowed) {
      res.status(423).json({
        error: "Connect WhatsApp is password-protected.",
        waConnectLocked: true,
      });
      return;
    }
    const isAdmin = access.isAdmin;
    const clientToken = String(req.headers["x-session-token"] || req.query.token || "");
    const session = getSessionStateForRequester(req.params.id, clientToken, isAdmin);
    if (!session) {
      res.status(404).json({ error: "Session not found." });
      return;
    }
    res.json(session);
  });

  router.post("/whatsapp-md/sessions/:id/disconnect", async (req, res) => {
    const access = await checkWaConnectAccess(req);
    if (!access.allowed) {
      res.status(423).json({
        error: "Connect WhatsApp is password-protected.",
        waConnectLocked: true,
      });
      return;
    }
    const isAdmin = access.isAdmin;
    const clientToken = String(req.headers["x-session-token"] || req.body?.clientToken || "");
    if (!verifySessionAccess(req.params.id, clientToken, isAdmin)) {
      res.status(403).json({ error: "Session authorization required to unlink this device." });
      return;
    }
    const logout = req.body?.logout !== false;
    const state = await stopWhatsAppSession(req.params.id, logout);
    res.json(state);
  });

  router.post("/whatsapp-md/sessions/:id/test-send", async (req, res) => {
    const access = await checkWaConnectAccess(req);
    if (!access.allowed) {
      res.status(423).json({
        error: "Connect WhatsApp is password-protected.",
        waConnectLocked: true,
      });
      return;
    }
    const schema = z.object({
      to: z.string().min(6).max(25),
      message: z.string().min(1).max(1000),
      clientToken: z.string().max(120).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid phone number and message required." });
      return;
    }
    const isAdmin = access.isAdmin;
    const clientToken = String(req.headers["x-session-token"] || parsed.data.clientToken || "");
    if (!verifySessionAccess(req.params.id, clientToken, isAdmin)) {
      res.status(403).json({ error: "Session authorization required." });
      return;
    }
    const sent = await sendWhatsAppMdText(parsed.data.to, parsed.data.message, req.params.id);
    if (!sent.ok) {
      res.status(400).json({ error: sent.error });
      return;
    }
    res.json(sent);
  });

  // Admin Linked Devices WhatsApp Multi-Device (full management across all sessions)
  router.get("/admin/whatsapp-md/status", requireAdmin, (_req, res) => {
    res.json({
      ...getWhatsAppMdStatus(),
      sessions: getAllWhatsAppSessions(),
    });
  });

  router.post("/admin/whatsapp-md/connect", requireAdmin, async (req, res) => {
    const schema = z.object({
      pairingPhone: z.string().max(24).optional(),
      sessionId: z.string().max(48).optional(),
      resetSession: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid connect parameters." });
      return;
    }
    const { state } = await startWhatsAppSession({
      sessionId: parsed.data.sessionId,
      pairingPhone: parsed.data.pairingPhone,
      resetSession: parsed.data.resetSession,
    });
    res.json(state);
  });

  router.post("/admin/whatsapp-md/disconnect", requireAdmin, async (req, res) => {
    const logout = Boolean(req.body?.logout);
    const sessionId = req.body?.sessionId ? String(req.body.sessionId) : undefined;
    const state = sessionId
      ? await stopWhatsAppSession(sessionId, logout)
      : await stopWhatsAppMd(logout);
    res.json(state);
  });

  router.post("/admin/whatsapp-md/test-send", requireAdmin, async (req, res) => {
    const schema = z.object({
      to: z.string().min(6).max(25),
      message: z.string().min(1).max(1000),
      sessionId: z.string().max(48).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid phone number and message required." });
      return;
    }
    const sent = await sendWhatsAppMdText(parsed.data.to, parsed.data.message, parsed.data.sessionId);
    if (!sent.ok) {
      res.status(400).json({ error: sent.error });
      return;
    }
    res.json(sent);
  });

  // Group Protection & Moderation Controls
  router.get("/admin/groups", requireAdmin, async (_req, res) => {
    const db = getDb();
    const [groupsRes, warningsRes] = await Promise.all([
      db.execute(`SELECT * FROM groups ORDER BY updated_at DESC`),
      db.execute(`SELECT group_jid, COUNT(*) AS count FROM warnings GROUP BY group_jid`),
    ]);
    const warnCounts = new Map<string, number>();
    for (const w of warningsRes.rows) {
      warnCounts.set(String(w.group_jid), Number(w.count));
    }
    const groups = groupsRes.rows.map((g) => ({
      ...g,
      warning_count: warnCounts.get(String(g.jid)) || 0,
    }));
    res.json({ groups });
  });

  router.patch("/admin/groups/:jid", requireAdmin, async (req, res) => {
    const schema = z.object({
      welcome_enabled: z.number().int().min(0).max(1).optional(),
      goodbye_enabled: z.number().int().min(0).max(1).optional(),
      antilink: z.number().int().min(0).max(1).optional(),
      antispam: z.number().int().min(0).max(1).optional(),
      antibadword: z.number().int().min(0).max(1).optional(),
      antitag: z.number().int().min(0).max(1).optional(),
      antibot: z.number().int().min(0).max(1).optional(),
      muted: z.number().int().min(0).max(1).optional(),
      antidelete: z.number().int().min(0).max(1).optional(),
      antiedit: z.number().int().min(0).max(1).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid group update payload." });
      return;
    }
    const jid = decodeURIComponent(req.params.jid);
    const db = getDb();
    const existing = await db.execute({ sql: `SELECT * FROM groups WHERE jid = ?`, args: [jid] });
    if (existing.rows.length === 0) {
      res.status(404).json({ error: "Group not found." });
      return;
    }
    const r = existing.rows[0];
    await db.execute({
      sql: `UPDATE groups
            SET welcome_enabled = ?, goodbye_enabled = ?, antilink = ?, antispam = ?,
                antibadword = ?, antitag = ?, antibot = ?, muted = ?,
                antidelete = ?, antiedit = ?, updated_at = ?
            WHERE jid = ?`,
      args: [
        parsed.data.welcome_enabled ?? Number(r.welcome_enabled),
        parsed.data.goodbye_enabled ?? Number(r.goodbye_enabled),
        parsed.data.antilink ?? Number(r.antilink),
        parsed.data.antispam ?? Number(r.antispam),
        parsed.data.antibadword ?? Number(r.antibadword),
        parsed.data.antitag ?? Number(r.antitag),
        parsed.data.antibot ?? Number(r.antibot),
        parsed.data.muted ?? Number(r.muted),
        parsed.data.antidelete ?? Number(r.antidelete),
        parsed.data.antiedit ?? Number(r.antiedit),
        new Date().toISOString(),
        jid,
      ],
    });
    res.json({ ok: true });
  });

  router.delete("/admin/groups/:jid/warnings", requireAdmin, async (req, res) => {
    const jid = decodeURIComponent(req.params.jid);
    await getDb().execute({ sql: `DELETE FROM warnings WHERE group_jid = ?`, args: [jid] });
    res.json({ ok: true });
  });

  // Anti-Delete & Anti-Edit Retention Settings & Logs
  router.get("/admin/antidelete", requireAdmin, async (_req, res) => {
    const db = getDb();
    const [settings, retainedCountRes, logsRes] = await Promise.all([
      getSettingsMap(),
      db.execute(`SELECT COUNT(*) AS c FROM message_history`),
      db.execute(
        `SELECT id, chat_jid, is_group, sender_phone, sender_name, msg_type, body, edit_history_json, deleted_at, created_at
         FROM message_history
         WHERE deleted_at IS NOT NULL OR edit_history_json != '[]'
         ORDER BY id DESC LIMIT 30`
      ),
    ]);
    res.json({
      antideleteGc: settings.antidelete_gc === "true",
      antideletePm: settings.antidelete_pm === "true",
      antieditEnabled: settings.antiedit_enabled === "true",
      viewonceNoticeEnabled: settings.viewonce_notice_enabled === "true",
      retentionHours: Number(settings.message_retention_hours || 24),
      retainedCount: Number(retainedCountRes.rows[0].c),
      events: logsRes.rows,
    });
  });

  router.delete("/admin/antidelete/logs", requireAdmin, async (_req, res) => {
    const { purgeRetainedMessages } = await import("../services/messageRetention.ts");
    const removed = await purgeRetainedMessages();
    res.json({ ok: true, removed });
  });

  // Owner Passcode-Protected Bot Health & WhatsApp Ban Risk Diagnostics
  router.get("/admin/diagnostics", requireAdmin, async (_req, res) => {
    try {
      const db = getDb();
      const execFileAsync = promisify(execFile);
      const tDb0 = performance.now();
      await db.execute("SELECT 1");
      const dbLatencyMs = Math.round((performance.now() - tDb0) * 100) / 100;

      let ffmpegOk = false;
      let ffmpegVersion = "Unavailable";
      try {
        const { stdout } = await execFileAsync("ffmpeg", ["-version"], { timeout: 3000 });
        ffmpegOk = true;
        ffmpegVersion = stdout.split("\n")[0]?.trim().slice(0, 64) || "Installed";
      } catch {
        ffmpegOk = false;
      }

      const [settings, groupedErrorsRes, totalErrorsRes, customCmdsRes, recentFailRes] =
        await Promise.all([
          getSettingsMap(),
          db.execute(
            `SELECT source, message, COUNT(*) AS count, MAX(created_at) AS last_seen
             FROM error_logs
             GROUP BY source, message
             ORDER BY last_seen DESC
             LIMIT 15`
          ),
          db.execute(`SELECT COUNT(*) AS c FROM error_logs`),
          db.execute(
            `SELECT trigger, handler_type, api_url, vip_only, enabled FROM custom_commands WHERE enabled = 1`
          ),
          db.execute(
            `SELECT command, category, latency_ms, created_at FROM command_logs ORDER BY id DESC LIMIT 100`
          ),
        ]);

      const sessions = getAllWhatsAppSessions();
      const connectedSessions = sessions.filter((s) => s.status === "connected");
      const unprotectedSessions: string[] = [];
      let reactstCount = 0;
      let shieldCount = 0;

      for (const sess of connectedSessions) {
        const phoneKey = normalizeWaPairingPhone(sess.connectedPhone || "");
        if (phoneKey) {
          if (settings[`protectionwp_session:${phoneKey}`] === "true") {
            shieldCount++;
          } else {
            unprotectedSessions.push(phoneKey);
          }
          if (settings[`reactst_session:${phoneKey}`] === "true") {
            reactstCount++;
          }
        }
      }

      const risks: Array<{
        id: string;
        command: string;
        severity: "high" | "medium" | "low";
        title: string;
        detail: string;
        recommendation: string;
      }> = [];

      if (unprotectedSessions.length > 0) {
        risks.push({
          id: "unprotected_wp_sessions",
          command: ".protectionwp",
          severity: "high",
          title: `${unprotectedSessions.length} Connected Session(s) Without WP Anti-Ban Shield`,
          detail: `Numbers without active .protectionwp shield: ${unprotectedSessions.map((p) => "+" + p).join(", ")}.`,
          recommendation: "Enable WP Protection Shield so human typing delays & anti-flood throttling guard against temporary WhatsApp restrictions.",
        });
      }

      if (settings.autoreact_enabled === "true") {
        risks.push({
          id: "global_autoreact",
          command: ".autoreact",
          severity: "medium",
          title: "Global Bot Auto-React is ON",
          detail: "Every command reply sends an extra reaction packet. In high-traffic groups this doubles outgoing packets.",
          recommendation: "Keep .protectionwp on or turn .autoreact off in very large spammy groups.",
        });
      }

      if (settings.always_online === "true") {
        risks.push({
          id: "always_online",
          command: ".alwayson",
          severity: "medium",
          title: "24/7 Always-Online Presence Heartbeat Active",
          detail: "Periodic 'available' presence beacons run continuously even when the mobile WhatsApp app is closed.",
          recommendation: "Safe with low heartbeat interval, but avoid combining with rapid mass broadcasting.",
        });
      }

      risks.push({
        id: "broadcast_caution",
        command: ".broadcast",
        severity: "medium",
        title: "Bulk Broadcast Rate Sensitivity",
        detail: "Sending identical messages to many unsolicited WhatsApp contacts simultaneously is the #1 trigger for WhatsApp spam bans.",
        recommendation: "Only broadcast to active/opted-in users and avoid spamming unknown numbers.",
      });

      risks.push({
        id: "sequential_sim",
        command: ".hack / .attack",
        severity: "low",
        title: "Multi-Step Sequential Messaging",
        detail: "Sends sequential timed updates per invocation; guarded by active sequence locks.",
        recommendation: "Already rate-protected by per-user locks (1 run at a time).",
      });

      if (reactstCount > 0) {
        risks.push({
          id: "status_react",
          command: ".reactst",
          severity: "low",
          title: `Status Auto-View + React Active on ${reactstCount} Session(s)`,
          detail: "Automatically marks incoming contact statuses as viewed and sends rotating emoji reactions with anti-ban pacing delays.",
          recommendation: "Human pacing delay (1.15s) automatically applies when .protectionwp is enabled.",
        });
      }

      for (const cmd of customCmdsRes.rows) {
        if (String(cmd.handler_type) === "js_sandbox" || String(cmd.handler_type) === "api") {
          risks.push({
            id: `custom_${String(cmd.trigger)}`,
            command: `.${String(cmd.trigger)}`,
            severity: "low",
            title: `Custom ${String(cmd.handler_type).toUpperCase()} Command Enabled`,
            detail: String(cmd.api_url || "Runs inside isolated VM sandbox"),
            recommendation: "Review external API latency or high-frequency loops if users spam this command.",
          });
        }
      }

      const slowCommands = recentFailRes.rows
        .filter((r) => Number(r.latency_ms) > 4000)
        .slice(0, 8)
        .map((r) => ({
          command: `.${String(r.command)}`,
          category: String(r.category),
          latencyMs: Number(r.latency_ms),
          createdAt: String(r.created_at),
        }));

      res.json({
        checkedAt: new Date().toISOString(),
        health: {
          databaseOk: true,
          dbLatencyMs,
          ffmpegOk,
          ffmpegVersion,
          totalSessions: sessions.length,
          connectedSessions: connectedSessions.length,
          shieldProtectedCount: shieldCount,
          unprotectedSessions,
          totalErrorsLogged: Number(totalErrorsRes.rows[0]?.c || 0),
          uptimeSeconds: Math.round(process.uptime()),
          ramUsedMb: Math.round((os.totalmem() - os.freemem()) / 1048576),
          ramTotalMb: Math.round(os.totalmem() / 1048576),
        },
        groupedErrors: groupedErrorsRes.rows.map((r) => ({
          source: String(r.source),
          message: String(r.message),
          count: Number(r.count),
          lastSeen: String(r.last_seen),
        })),
        slowCommands,
        risks,
      });
    } catch (err) {
      await logError("admin_diagnostics", err);
      res.status(500).json({ error: "Failed to run bot diagnostics." });
    }
  });

  router.post("/admin/diagnostics/enable-all-shields", requireAdmin, async (_req, res) => {
    const sessions = getAllWhatsAppSessions();
    const phones = Array.from(
      new Set(
        sessions
          .map((s) => normalizeWaPairingPhone(s.connectedPhone || ""))
          .filter((p) => p.length >= 7)
      )
    );
    for (const p of phones) {
      await setSetting(`protectionwp_session:${p}`, "true");
    }
    res.json({ ok: true, enabledCount: phones.length, phones });
  });

  router.delete("/admin/diagnostics/errors", requireAdmin, async (_req, res) => {
    const resDel = await getDb().execute("DELETE FROM error_logs");
    res.json({ ok: true, cleared: resDel.rowsAffected || 0 });
  });

  // JARVIS AI 7T9 — Owner Passcode-Locked Personal AI & Live Bot Control Agent
  router.post("/admin/jarvis/chat", requireAdmin, async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      message: z.string().max(100000).default(""),
      modelId: z.string().max(64).optional(),
      history: z
        .array(
          z.object({
            role: z.enum(["user", "assistant"]),
            text: z.string().max(25000),
          })
        )
        .max(60)
        .optional(),
      imageAttachment: z
        .object({
          base64: z.string().min(10).max(12 * 1024 * 1024),
          mimeType: z.string().min(3).max(80),
          fileName: z.string().max(150).optional(),
        })
        .optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid JARVIS request payload." });
      return;
    }
    if (!parsed.data.message.trim() && !parsed.data.imageAttachment) {
      res.status(400).json({ error: "Provide a message or attach an image for JARVIS AI 7T9." });
      return;
    }
    try {
      const result = await runJarvisAiChat({
        message: parsed.data.message,
        modelId: parsed.data.modelId,
        history: parsed.data.history,
        imageAttachment: parsed.data.imageAttachment,
        adminLabel: req.adminSession?.label || "MUSTAFA KING",
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "JARVIS AI processing error";
      await logError("jarvis_ai", err);
      const statusCode = /429|rate limit|quota/i.test(msg)
        ? 429
        : /403|permission|api_key/i.test(msg)
        ? 403
        : /503|high demand|unavailable/i.test(msg)
        ? 503
        : 500;
      res.status(statusCode).json({ error: msg });
    }
  });

  // Full Clean Bot Source ZIP Export (Excludes .env, node_modules, dist, data/, private session keys)
  router.get("/admin/export-bot-zip", requireAdmin, async (_req, res) => {
    try {
      const { buffer, fileCount, fileName } = await buildAladdinBotZipBuffer();
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      res.setHeader("X-Aladdin-File-Count", String(fileCount));
      res.setHeader("Cache-Control", "no-store");
      res.send(buffer);
    } catch (err) {
      await logError("admin_export_bot_zip", err);
      res.status(500).json({ error: "Failed to build bot ZIP archive." });
    }
  });

  router.post("/admin/send-bot-zip-wa", requireAdmin, async (req, res) => {
    const schema = z.object({
      toPhone: z.string().max(32).optional(),
      sessionId: z.string().max(64).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid phone/session parameters." });
      return;
    }
    try {
      const { buffer, fileCount, fileName } = await buildAladdinBotZipBuffer();
      const sizeMb = (buffer.byteLength / (1024 * 1024)).toFixed(2);
      const sent = await sendWhatsAppMdDocument({
        toPhone: parsed.data.toPhone?.trim() || undefined,
        sessionId: parsed.data.sessionId?.trim() || undefined,
        buffer,
        fileName,
        mimetype: "application/zip",
        caption: `👑 *ALADDIN MD𝟽𝟿 — FULL BOT SOURCE (.ZIP)*\n• *Files:* ${fileCount}\n• *Size:* ${sizeMb} MB\n• *Clean Export:* Excludes node_modules, .env & private session keys.\n\nRun \`npm install && npm run build && npm start\``,
      });
      if (!sent.ok) {
        res.status(409).json({ error: sent.error || "WhatsApp send failed." });
        return;
      }
      res.json({ ok: true, sentTo: sent.sentTo, fileCount, sizeMb, fileName });
    } catch (err) {
      await logError("admin_send_bot_zip_wa", err);
      res.status(500).json({ error: "Failed to send bot ZIP to WhatsApp." });
    }
  });

  // Real-Time Notifications, Web Push (VAPID), & Reconnection Telemetry
  router.get("/admin/push/vapid-public-key", requireAdmin, async (_req, res) => {
    try {
      const [publicKey, subscriptionCount] = await Promise.all([
        getVapidPublicKey(),
        getPushSubscriptionCount(),
      ]);
      res.json({
        publicKey,
        subscriptionCount,
        realtimeClients: getRealtimeClientCount(),
      });
    } catch (err) {
      await logError("admin_vapid_key", err);
      res.status(500).json({ error: "Failed to initialize Web Push keys." });
    }
  });

  router.post("/admin/push/subscribe", requireAdmin, async (req, res) => {
    const schema = z.object({
      endpoint: z.string().url().max(2000),
      keys: z.object({
        p256dh: z.string().min(10).max(500),
        auth: z.string().min(6).max(300),
      }),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid push subscription payload." });
      return;
    }
    try {
      if (!isValidPushEndpoint(parsed.data.endpoint)) {
        res.status(400).json({ error: "Push endpoint must be a valid HTTPS URL." });
        return;
      }
      await savePushSubscription({
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
        userAgent: String(req.headers["user-agent"] || ""),
      });
      const subscriptionCount = await getPushSubscriptionCount();
      res.json({ ok: true, subscriptionCount });
    } catch (err) {
      await logError("admin_push_subscribe", err);
      res.status(500).json({ error: "Failed to save push subscription." });
    }
  });

  router.post("/admin/push/unsubscribe", requireAdmin, async (req, res) => {
    const schema = z.object({ endpoint: z.string().min(5).max(2000) });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Subscription endpoint is required." });
      return;
    }
    await removePushSubscription(parsed.data.endpoint);
    const subscriptionCount = await getPushSubscriptionCount();
    res.json({ ok: true, subscriptionCount });
  });

  router.get("/admin/notifications", requireAdmin, async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit || 40), 5), 100);
    const result = await listNotifications(limit);
    res.json({
      notifications: result.items,
      unreadCount: result.unreadCount,
      realtimeClients: getRealtimeClientCount(),
    });
  });

  router.post("/admin/notifications/read", requireAdmin, async (req, res) => {
    const id = typeof req.body?.id === "number" ? req.body.id : undefined;
    await markNotificationsRead(id);
    const result = await listNotifications(40);
    res.json({ ok: true, unreadCount: result.unreadCount });
  });

  router.delete("/admin/notifications", requireAdmin, async (_req, res) => {
    await clearNotifications();
    res.json({ ok: true });
  });

  router.post("/admin/notifications/test", requireAdmin, async (_req, res) => {
    try {
      const [result, totalSubscriptions] = await Promise.all([
        sendTestPushNotification(),
        getPushSubscriptionCount(),
      ]);
      res.json({
        ok: true,
        pushSent: result.sent,
        pushFailed: result.failed,
        totalSubscriptions,
      });
    } catch (err) {
      await logError("admin_push_test", err);
      res.status(500).json({ error: "Failed to send test notification." });
    }
  });

  router.get("/admin/reconnections", requireAdmin, async (_req, res) => {
    try {
      const rows = await getDb().execute(
        `SELECT id, session_id, event_type, status_code, reason, attempt, duration_ms, created_at
         FROM reconnection_events ORDER BY id DESC LIMIT 25`
      );
      res.json({
        events: rows.rows,
        sessions: getAllWhatsAppSessions(),
      });
    } catch (err) {
      await logError("admin_reconnections", err);
      res.status(500).json({ error: "Failed to load reconnection events." });
    }
  });

  return router;
}
