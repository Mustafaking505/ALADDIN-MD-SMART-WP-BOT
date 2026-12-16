import { ENV, fetchWithTimeout } from "../config/env.ts";
import { getDb, logError } from "../db/client.ts";
import { sendWhatsAppMdText } from "./whatsappMd.ts";

export async function sendWhatsAppCloudText(
  toPhone: string,
  text: string
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  if (!ENV.WHATSAPP_ACCESS_TOKEN || !ENV.WHATSAPP_PHONE_NUMBER_ID) {
    return {
      ok: false,
      error: "WhatsApp Cloud API credentials are not configured.",
    };
  }
  const cleanTo = toPhone.replace(/\D/g, "");
  const endpoint = `https://graph.facebook.com/v21.0/${ENV.WHATSAPP_PHONE_NUMBER_ID}/messages`;

  try {
    const res = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ENV.WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanTo,
        type: "text",
        text: {
          preview_url: true,
          body: text.slice(0, 4096),
        },
      }),
      timeoutMs: 10000,
    });

    const data = (await res.json()) as {
      messages?: Array<{ id: string }>;
      error?: { message?: string };
    };

    const db = getDb();
    const now = new Date().toISOString();

    if (!res.ok) {
      const errMsg = data.error?.message || `Graph API HTTP ${res.status}`;
      await db.execute({
        sql: `INSERT INTO wa_messages (direction, phone, wa_message_id, body, msg_type, status, created_at)
              VALUES ('outbound', ?, NULL, ?, 'text', 'failed', ?)`,
        args: [cleanTo, text.slice(0, 1000), now],
      });
      return { ok: false, error: errMsg };
    }

    const msgId = data.messages?.[0]?.id;
    await db.execute({
      sql: `INSERT INTO wa_messages (direction, phone, wa_message_id, body, msg_type, status, created_at)
            VALUES ('outbound', ?, ?, ?, 'text', 'sent', ?)`,
      args: [cleanTo, msgId || null, text.slice(0, 1000), now],
    });
    return { ok: true, messageId: msgId };
  } catch (err) {
    await logError("whatsapp_cloud_send", err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

export async function sendWhatsAppCloudInteractiveCta(
  toPhone: string,
  bodyText: string,
  buttonLabel: string,
  buttonUrl: string
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  if (!ENV.WHATSAPP_ACCESS_TOKEN || !ENV.WHATSAPP_PHONE_NUMBER_ID) {
    return { ok: false, error: "WhatsApp Cloud API credentials are not configured." };
  }
  const cleanTo = toPhone.replace(/\D/g, "");
  const endpoint = `https://graph.facebook.com/v21.0/${ENV.WHATSAPP_PHONE_NUMBER_ID}/messages`;

  try {
    const res = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${ENV.WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: cleanTo,
        type: "interactive",
        interactive: {
          type: "cta_url",
          body: { text: bodyText.slice(0, 1024) },
          footer: { text: "⚡ ᴘᴏᴡᴇʀᴇᴅ ʙʏ ᴀʟᴀᴅᴅɪɴ ᴍᴅ𝟽𝟿 👑" },
          action: {
            name: "cta_url",
            parameters: {
              display_text: buttonLabel.slice(0, 20),
              url: buttonUrl,
            },
          },
        },
      }),
      timeoutMs: 10000,
    });
    const data = (await res.json()) as {
      messages?: Array<{ id: string }>;
      error?: { message?: string };
    };
    if (!res.ok) {
      return { ok: false, error: data.error?.message || `Graph API HTTP ${res.status}` };
    }
    return { ok: true, messageId: data.messages?.[0]?.id };
  } catch (err) {
    await logError("whatsapp_cloud_cta", err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

let schedulerStarted = false;

export function startReminderScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  setInterval(async () => {
    try {
      const db = getDb();
      const now = new Date().toISOString();
      const due = await db.execute({
        sql: `SELECT id, phone, message FROM reminders WHERE status = 'pending' AND trigger_at <= ? LIMIT 20`,
        args: [now],
      });

      for (const row of due.rows) {
        const id = Number(row.id);
        const phone = String(row.phone);
        const message = String(row.message);
        const reminderText = `⏰ *ALADDIN MD𝟽𝟿 Reminder*\n${message}`;

        let finalStatus = "triggered";
        if (ENV.WHATSAPP_ACCESS_TOKEN && ENV.WHATSAPP_PHONE_NUMBER_ID) {
          const sent = await sendWhatsAppCloudText(phone, reminderText);
          finalStatus = sent.ok ? "delivered_wa" : "triggered";
        } else {
          const mdSent = await sendWhatsAppMdText(phone, reminderText);
          if (mdSent.ok) {
            finalStatus = "delivered_wa_md";
          } else {
            await db.execute({
              sql: `INSERT INTO wa_messages (direction, phone, wa_message_id, body, msg_type, status, created_at)
                    VALUES ('outbound', ?, NULL, ?, 'reminder', 'scheduled_fired', ?)`,
              args: [phone, reminderText, now],
            });
          }
        }

        await db.execute({
          sql: `UPDATE reminders SET status = ? WHERE id = ?`,
          args: [finalStatus, id],
        });
      }
    } catch (err) {
      await logError("reminder_scheduler", err);
    }
  }, 15000);
}
