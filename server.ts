import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import { processBotMessage } from "./server/bot/engine.ts";
import { ENV } from "./server/config/env.ts";
import { getDb, getSettingsMap, initDatabase, logError, setSetting } from "./server/db/client.ts";
import { createApiRouter } from "./server/routes/api.ts";
import { verifyWhatsAppSignature } from "./server/security/auth.ts";
import {
  sendWhatsAppCloudInteractiveCta,
  sendWhatsAppCloudText,
  startReminderScheduler,
} from "./server/services/whatsappCloud.ts";
import { autoResumeWhatsAppMdIfLinked } from "./server/services/whatsappMd.ts";
import { cleanupExpiredMediaAndHistory } from "./server/services/messageRetention.ts";
import { warmMenuMediaCache } from "./server/services/phonkMenu.ts";

async function bootstrap() {
  process.on("unhandledRejection", (reason) => {
    void logError("process_unhandled_rejection", reason);
  });
  process.on("uncaughtException", (err) => {
    void logError("process_uncaught_exception", err);
  });

  await initDatabase();
  warmMenuMediaCache().catch(() => {});
  startReminderScheduler();
  cleanupExpiredMediaAndHistory().catch(() => {});
  setInterval(() => {
    cleanupExpiredMediaAndHistory().catch(() => {});
  }, 60 * 60 * 1000);
  autoResumeWhatsAppMdIfLinked().catch((err) =>
    logError("wa_md_autoresume", err)
  );

  const app = express();
  app.set("trust proxy", 1);

  const bootSettings = await getSettingsMap().catch(() => ({} as Record<string, string>));
  let learnedPublicOrigin =
    ENV.APP_URL && /^https?:\/\//i.test(ENV.APP_URL)
      ? ENV.APP_URL.replace(/\/$/, "")
      : bootSettings.learned_public_origin || "";

  // Security headers compatible with AI Studio iframe preview + persistent public origin capture
  app.use((req, res, next) => {
    const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    if (
      rawHost &&
      !rawHost.startsWith("127.0.0.1") &&
      !rawHost.startsWith("localhost") &&
      /^[a-z0-9.-]+(?::\d+)?$/.test(rawHost)
    ) {
      const proto = String(req.headers["x-forwarded-proto"] || "https")
        .split(",")[0]
        .trim();
      const candidate = `${proto === "http" ? "http" : "https"}://${rawHost}`;
      if (candidate !== learnedPublicOrigin && !rawHost.includes("ais-dev-")) {
        learnedPublicOrigin = candidate;
        void setSetting("learned_public_origin", candidate).catch(() => {});
      }
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  // Official WhatsApp Business Cloud API Webhook (raw body needed for HMAC signature verification)
  app.get("/api/whatsapp/webhook", (req, res) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];

    if (
      mode === "subscribe" &&
      ENV.WHATSAPP_VERIFY_TOKEN &&
      token === ENV.WHATSAPP_VERIFY_TOKEN
    ) {
      res.status(200).send(String(challenge || ""));
      return;
    }
    res.status(403).send("Verification failed");
  });

  app.post(
    "/api/whatsapp/webhook",
    express.raw({ type: "application/json", limit: "2mb" }),
    async (req, res) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(JSON.stringify(req.body || {}));

        const sig = req.headers["x-hub-signature-256"] as string | undefined;
        if (!verifyWhatsAppSignature(rawBody, sig)) {
          res.status(401).json({ error: "Invalid webhook signature" });
          return;
        }

        const payload = JSON.parse(rawBody.toString("utf8")) as {
          entry?: Array<{
            changes?: Array<{
              value?: {
                contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
                messages?: Array<{
                  from?: string;
                  id?: string;
                  type?: string;
                  text?: { body?: string };
                }>;
              };
            }>;
          }>;
        };

        // Acknowledge Meta webhook immediately so Meta never retries unnecessarily
        res.status(200).send("EVENT_RECEIVED");

        const db = getDb();
        for (const entry of payload.entry || []) {
          for (const change of entry.changes || []) {
            const value = change.value;
            if (!value?.messages) continue;
            const contactName = value.contacts?.[0]?.profile?.name;

            for (const msg of value.messages) {
              const from = msg.from || "";
              const bodyText = msg.text?.body || "";
              if (!from || !bodyText) continue;

              await db.execute({
                sql: `INSERT INTO wa_messages (direction, phone, wa_message_id, body, msg_type, status, created_at)
                      VALUES ('inbound', ?, ?, ?, ?, 'received', ?)`,
                args: [
                  from,
                  msg.id || null,
                  bodyText.slice(0, 1500),
                  msg.type || "text",
                  new Date().toISOString(),
                ],
              });

              const botOutput = await processBotMessage({
                phone: from,
                senderName: contactName,
                text: bodyText,
                channel: "whatsapp_cloud",
                onIntermediateMessage: async (stepText) => {
                  await sendWhatsAppCloudText(from, stepText);
                },
              });

              if (botOutput.handled && botOutput.reply) {
                await sendWhatsAppCloudText(from, botOutput.reply);
                if (botOutput.ctaButton) {
                  await sendWhatsAppCloudInteractiveCta(
                    from,
                    "💠 Official Updates, Releases & Announcements — ALADDIN MD𝟽𝟿",
                    botOutput.ctaButton.label,
                    botOutput.ctaButton.url
                  );
                }
              }
            }
          }
        }
      } catch (err) {
        await logError("whatsapp_webhook", err);
        if (!res.headersSent) {
          res.status(500).json({ error: "Webhook processing error" });
        }
      }
    }
  );

  // Keep-alive health check endpoint
  app.get("/healthz", (_req, res) => {
    res.status(200).json({ ok: true, uptimeSec: Math.round(process.uptime()) });
  });

  // JSON parser for all standard API endpoints
  app.use("/api", express.json({ limit: "15mb" }));
  app.use("/api", createApiRouter());

  // Frontend serving (Vite dev middleware in development, static dist in production)
  const distDir = path.resolve(process.cwd(), "dist");
  if (ENV.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(ENV.PORT, "0.0.0.0", () => {
    console.log(`ALADDIN MD79 server listening on http://0.0.0.0:${ENV.PORT}`);
  });

  // Background 25s self-heartbeat to keep deployed container ingress & WhatsApp sockets awake
  setInterval(() => {
    fetch(`http://127.0.0.1:${ENV.PORT}/healthz`, { signal: AbortSignal.timeout(5000) }).catch(
      () => {}
    );
    if (!learnedPublicOrigin) return;
    fetch(`${learnedPublicOrigin}/healthz`, {
      signal: AbortSignal.timeout(7000),
      redirect: "manual",
    }).catch(() => {});
  }, 25 * 1000);
}

bootstrap().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
