import vm from "node:vm";
import sharp from "sharp";
import { toSmallCaps, OFFICIAL_CHANNEL_URL } from "../config/constants.ts";
import { fetchWithTimeout } from "../config/env.ts";
import { isSafePublicUrl } from "../security/auth.ts";
import { getSettingsMap } from "../db/client.ts";
import { generateAiText } from "./gemini.ts";
import type { CommandContext, CommandResult } from "../bot/types.ts";

export type CustomHandlerType = "template" | "api" | "js_sandbox";

export interface CustomCommandRecord {
  trigger: string;
  response: string;
  category: string;
  handler_type?: string;
  handler_code?: string;
  api_url?: string;
}

function isAllowedOutputMediaUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^data:(image|audio|video|application)\/[a-z0-9.+-]+;base64,/i.test(trimmed)) {
    return trimmed.length <= 12 * 1024 * 1024;
  }
  return isSafePublicUrl(trimmed);
}

function resolveJsonPath(obj: unknown, pathStr: string): string {
  const parts = pathStr.split(".").filter(Boolean);
  let cur: unknown = obj;
  for (const key of parts) {
    if (cur && typeof cur === "object" && key in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[key];
    } else {
      return "";
    }
  }
  if (cur === null || cur === undefined) return "";
  if (typeof cur === "object") return JSON.stringify(cur);
  return String(cur);
}

export function applyTemplatePlaceholders(
  template: string,
  ctx: CommandContext,
  jsonData?: unknown
): string {
  let out = template
    .replace(/\{user\}/g, ctx.user.name)
    .replace(/\{phone\}/g, ctx.user.phone)
    .replace(/\{role\}/g, ctx.user.role.toUpperCase())
    .replace(/\{coins\}/g, String(ctx.user.coins))
    .replace(/\{level\}/g, String(ctx.user.level))
    .replace(/\{args\}/g, ctx.rawArgs)
    .replace(/\{prefix\}/g, ctx.settings.prefix || ".")
    .replace(/\{botname\}/g, ctx.settings.bot_name || "ALADDIN MD𝟽𝟿")
    .replace(/\{owner\}/g, ctx.settings.owner_name || "MUSTAFA KING")
    .replace(/\{channel\}/g, OFFICIAL_CHANNEL_URL)
    .replace(/\{date\}/g, new Date().toISOString().slice(0, 10))
    .replace(/\{time\}/g, new Date().toISOString().slice(11, 16) + " UTC");

  if (jsonData !== undefined) {
    out = out.replace(/\{json\.([a-zA-Z0-9_.]+)\}/g, (_m, pathExpr) =>
      resolveJsonPath(jsonData, String(pathExpr))
    );
  }
  return out;
}

export async function runCustomCommandRecord(
  record: CustomCommandRecord,
  ctx: CommandContext
): Promise<CommandResult> {
  const handlerType = (record.handler_type || "template") as CustomHandlerType;
  const category = record.category || "Custom";

  if (handlerType === "api") {
    const rawUrl = (record.api_url || "")
      .trim()
      .replace(/\{args\}/g, encodeURIComponent(ctx.rawArgs));
    if (!rawUrl || !isSafePublicUrl(rawUrl)) {
      return {
        category,
        reply:
          "⚠️ Custom API command has an invalid or restricted URL. Update it in Admin Panel.",
      };
    }
    const res = await fetchWithTimeout(rawUrl, {
      timeoutMs: 12000,
      headers: { "User-Agent": "ALADDIN-MD79/2.4" },
    });
    if (!res.ok) {
      return {
        category,
        reply: `⚠️ Custom API returned HTTP ${res.status}.`,
      };
    }
    const textBody = await res.text();
    let parsedJson: unknown = {};
    try {
      parsedJson = JSON.parse(textBody);
    } catch {
      parsedJson = { raw: textBody.slice(0, 4000) };
    }
    const reply = applyTemplatePlaceholders(
      record.response || "{json.raw}",
      ctx,
      parsedJson
    );
    return { category, reply };
  }

  if (handlerType === "js_sandbox") {
    const code = (record.handler_code || "").trim();
    if (!code) {
      return {
        category,
        reply: applyTemplatePlaceholders(record.response, ctx),
      };
    }

    const sandboxData = {
      args: [...ctx.args],
      rawArgs: ctx.rawArgs,
      quotedText: ctx.quotedText || "",
      isGroup: Boolean(ctx.isGroup),
      hasAttachment: Boolean(ctx.attachment?.base64),
      attachmentMime: ctx.attachment?.mimeType || "",
      user: {
        name: ctx.user.name,
        phone: ctx.user.phone,
        role: ctx.user.role,
        level: ctx.user.level,
        coins: ctx.user.coins,
      },
      bot: {
        name: ctx.settings.bot_name || "ALADDIN MD𝟽𝟿",
        owner: ctx.settings.owner_name || "MUSTAFA KING",
        prefix: ctx.settings.prefix || ".",
        channel: OFFICIAL_CHANNEL_URL,
      },
      helpers: {
        upper: (s: string) => String(s ?? "").toUpperCase(),
        lower: (s: string) => String(s ?? "").toLowerCase(),
        toSmallCaps: (s: string) => toSmallCaps(String(s ?? "")),
        escXml: (s: string) =>
          String(s ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&apos;"),
        random: () => Math.random(),
        randomInt: (min: number, max: number) =>
          Math.floor(Math.random() * (max - min + 1)) + min,
        pick: <T>(arr: T[]): T | undefined =>
          Array.isArray(arr) && arr.length > 0
            ? arr[Math.floor(Math.random() * arr.length)]
            : undefined,
        fetchJson: async (
          url: string,
          opts?: { method?: string; headers?: Record<string, string>; body?: string }
        ): Promise<unknown> => {
          if (!isSafePublicUrl(String(url))) {
            throw new Error("Blocked non-public URL");
          }
          const r = await fetchWithTimeout(String(url), {
            timeoutMs: 10000,
            method: opts?.method || "GET",
            headers: opts?.headers,
            body: opts?.body,
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        },
        fetchText: async (url: string): Promise<string> => {
          if (!isSafePublicUrl(String(url))) {
            throw new Error("Blocked non-public URL");
          }
          const r = await fetchWithTimeout(String(url), { timeoutMs: 10000 });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.text();
        },
        aiText: async (prompt: string, systemPrompt?: string): Promise<string> => {
          return generateAiText(
            String(prompt || ""),
            String(
              systemPrompt ||
                "You are ALADDIN MD79, a helpful bilingual WhatsApp bot assistant. Be concise and clear."
            ),
            true
          );
        },
        svgToImage: async (svgMarkup: string): Promise<string> => {
          const buf = await sharp(Buffer.from(String(svgMarkup || "")))
            .jpeg({ quality: 92 })
            .toBuffer();
          return `data:image/jpeg;base64,${buf.toString("base64")}`;
        },
        getPublicSettings: async (): Promise<Record<string, string>> => {
          const all = await getSettingsMap();
          const safe: Record<string, string> = {};
          for (const [k, v] of Object.entries(all)) {
            if (k.includes("passcode") || k.includes("hash") || k.includes("salt")) continue;
            safe[k] = v;
          }
          return safe;
        },
      },
      Math,
      JSON,
      Date,
      URLSearchParams,
    };

    const vmContext = vm.createContext(sandboxData, {
      codeGeneration: { strings: false, wasm: false },
    });

    const wrapped = `(async () => {\n${code}\n})()`;
    const script = new vm.Script(wrapped);
    const maybePromise = script.runInContext(vmContext, { timeout: 2000 });
    const output = await Promise.race([
      Promise.resolve(maybePromise),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Custom command execution timed out")), 20000)
      ),
    ]);

    if (typeof output === "string") {
      return { category, reply: output || "(Empty output)" };
    }
    if (output && typeof output === "object") {
      const obj = output as Record<string, unknown>;
      const imageUrl = isAllowedOutputMediaUrl(obj.imageDataUrl)
        ? obj.imageDataUrl
        : isAllowedOutputMediaUrl(obj.imageUrl)
        ? obj.imageUrl
        : undefined;
      return {
        category,
        reply: typeof obj.reply === "string" ? obj.reply : JSON.stringify(obj, null, 2),
        imageDataUrl: imageUrl,
        audioDataUrl: isAllowedOutputMediaUrl(obj.audioDataUrl)
          ? obj.audioDataUrl
          : undefined,
        videoDataUrl: isAllowedOutputMediaUrl(obj.videoDataUrl)
          ? obj.videoDataUrl
          : undefined,
        stickerWebpBase64:
          typeof obj.stickerWebpBase64 === "string" && obj.stickerWebpBase64.length > 20
            ? obj.stickerWebpBase64
            : undefined,
        fileDataUrl: isAllowedOutputMediaUrl(obj.fileDataUrl)
          ? obj.fileDataUrl
          : undefined,
        fileName: typeof obj.fileName === "string" ? obj.fileName : undefined,
      };
    }
    return {
      category,
      reply:
        output === undefined
          ? applyTemplatePlaceholders(record.response, ctx)
          : String(output),
    };
  }

  // Default template mode
  return {
    category,
    reply: applyTemplatePlaceholders(record.response, ctx),
  };
}
