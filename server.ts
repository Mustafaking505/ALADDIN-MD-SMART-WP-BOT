import "dotenv/config";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { ENV } from "./server/config/env.ts";

const app = express();
app.set("trust proxy", 1);

// Immediate health check endpoints for Cloud Run container startup
app.get("/healthz", (_req, res) => {
  res.status(200).json({ ok: true, uptimeSec: Math.round(process.uptime()) });
});

app.get("/api/health", (_req, res) => {
  res.status(200).json({ ok: true, uptimeSec: Math.round(process.uptime()), status: "running" });
});

// Bind PORT immediately so Cloud Run health check passes instantly
const httpServer = app.listen(ENV.PORT, "0.0.0.0", () => {
  console.log(`ALADDIN MD79 server listening on http://0.0.0.0:${ENV.PORT}`);
});

// Background bootstrap (database init, API routes, Vite middleware, WhatsApp auto-resume)
async function bootstrap() {
  const { initDatabase, logError, setErrorNotifier } = await import("./server/db/client.ts");
  try {
    await initDatabase();
  } catch (err) {
    console.error("Database init error:", err);
  }

  const { warmMenuMediaCache } = await import("./server/services/phonkMenu.ts");
  const { startReminderScheduler } = await import("./server/services/whatsappCloud.ts");
  const { cleanupExpiredMediaAndHistory } = await import("./server/services/messageRetention.ts");
  const {
    autoResumeWhatsAppMdIfLinked,
    shutdownWhatsAppSessionsGracefully,
  } = await import("./server/services/whatsappMd.ts");
  const { attachRealtimeWebSocketServer, closeRealtimeServer } = await import(
    "./server/services/realtimeHub.ts"
  );
  const { notifyEvent } = await import("./server/services/notificationService.ts");
  const { createApiRouter } = await import("./server/routes/api.ts");
  const { verifyWhatsAppSignature } = await import("./server/security/auth.ts");
  const { sendWhatsAppCloudInteractiveCta, sendWhatsAppCloudText } = await import("./server/services/whatsappCloud.ts");
  const { processBotMessage } = await import("./server/bot/engine.ts");
  const { createServer: createViteServer } = await import("vite");

  attachRealtimeWebSocketServer(httpServer);
  setErrorNotifier((source, message) => {
    void notifyEvent({
      type: "bot_error",
      title: `Bot Error (${source})`,
      body: message.slice(0, 220),
      severity: "error",
      meta: { source },
    });
  });

  warmMenuMediaCache().catch(() => {});
  startReminderScheduler();
  cleanupExpiredMediaAndHistory().catch(() => {});
  setInterval(() => {
    cleanupExpiredMediaAndHistory().catch(() => {});
  }, 60 * 60 * 1000);
  autoResumeWhatsAppMdIfLinked().catch((err) =>
    logError("wa_md_autoresume", err)
  );
  void notifyEvent({
    type: "bot_started",
    title: "ALADDIN MD79 Online",
    body: "Bot server initialized cleanly with real-time WebSocket & Push support.",
    severity: "success",
  });

  let shuttingDown = false;
  const handleShutdownSignal = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down ALADDIN MD79 cleanly...`);
    void (async () => {
      try {
        await notifyEvent({
          type: "bot_stopped",
          title: "Bot Server Stopping",
          body: `Server received ${signal} and saved WhatsApp sessions before exiting.`,
          severity: "warning",
        });
      } catch {
        // Ignore shutdown notification errors
      }
      await Promise.allSettled([
        shutdownWhatsAppSessionsGracefully(),
        closeRealtimeServer(),
      ]);
      httpServer.close(() => {
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 4000).unref();
    })();
  };
  process.once("SIGTERM", () => handleShutdownSignal("SIGTERM"));
  process.once("SIGINT", () => handleShutdownSignal("SIGINT"));

  let learnedPublicOrigin =
    ENV.APP_URL && /^https?:\/\//i.test(ENV.APP_URL)
      ? ENV.APP_URL.replace(/\/$/, "")
      : "";

  app.use((req, res, next) => {
    const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    if (/^[a-z0-9-]+\.([a-z0-9.-]+\.run\.app|ai\.studio)$/.test(rawHost)) {
      learnedPublicOrigin = `https://${rawHost}`;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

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

        res.status(200).send("EVENT_RECEIVED");

        const { getDb } = await import("./server/db/client.ts");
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

  app.use("/api", express.json({ limit: "15mb" }));
  app.use("/api", createApiRouter());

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

  setInterval(() => {
    if (!learnedPublicOrigin) return;
    const pingUrl = `${learnedPublicOrigin}/api/health`;
    fetch(pingUrl, { signal: AbortSignal.timeout(8000) }).catch(() => {});
  }, 3 * 60 * 1000);
}

bootstrap().catch((err) => {
  console.error("Background bootstrap error:", err);
});
