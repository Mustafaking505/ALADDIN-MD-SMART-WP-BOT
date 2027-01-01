import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import { ENV, fetchWithTimeout } from "../config/env.ts";
import {
  freeTranslateEnglishToRomanEnglish,
  freeTranslateRomanToEnglish,
} from "./freeTranslate.ts";

let aiClient: GoogleGenAI | null = null;
let ttsClient: GoogleGenAI | null = null;

function getAi(): GoogleGenAI {
  if (!ENV.GEMINI_API_KEY) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it in Settings -> Secrets."
    );
  }
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey: ENV.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return aiClient;
}

function getTtsAi(): GoogleGenAI {
  if (!ENV.GEMINI_API_KEY) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Add it in Settings -> Secrets."
    );
  }
  if (!ttsClient) {
    ttsClient = new GoogleGenAI({
      apiKey: ENV.GEMINI_API_KEY,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return ttsClient;
}

// Used when no GEMINI_API_KEY is set (text only, no image input)
async function generateKeylessText(prompt: string, system: string): Promise<string> {
  // The free server limits bursts, so wait and try again before giving up
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, attempt * 4000));
    const res = await fetchWithTimeout("https://text.pollinations.ai/openai", {
      method: "POST",
      timeoutMs: 25000,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai",
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!res.ok) continue;
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = json.choices?.[0]?.message?.content?.trim();
    if (text) return text;
  }
  throw new Error("Free AI server is busy. Please try again in a minute.");
}

// Google Translate voice, used when no GEMINI_API_KEY is set. Max ~200 chars per request.
async function generateKeylessSpeech(text: string) {
  const lang = /[\u0600-\u06FF]/.test(text) ? "ur" : "hi";
  const chunks = text.match(/[\s\S]{1,190}(\s|$)|[\s\S]{1,190}/g) || [];
  const parts: Buffer[] = [];
  for (const chunk of chunks) {
    const res = await fetchWithTimeout(
      `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang}&q=${encodeURIComponent(chunk.trim())}`,
      { timeoutMs: 10000 }
    );
    if (!res.ok) throw new Error("Free voice server is busy. Please try again in a minute.");
    parts.push(Buffer.from(await res.arrayBuffer()));
  }
  return {
    audioDataUrl: `data:audio/mpeg;base64,${Buffer.concat(parts).toString("base64")}`,
    mimeType: "audio/mpeg",
  };
}

export async function generateAiText(
  prompt: string,
  systemInstruction: string,
  lowLatency = false,
  imageAttachment?: { base64: string; mimeType: string }
): Promise<string> {
  if (!ENV.GEMINI_API_KEY && !imageAttachment) {
    return generateKeylessText(prompt, systemInstruction);
  }
  const ai = getAi();
  const contents = imageAttachment
    ? {
        parts: [
          {
            inlineData: {
              mimeType: imageAttachment.mimeType || "image/jpeg",
              data: imageAttachment.base64,
            },
          },
          { text: prompt },
        ],
      }
    : prompt;

  const modelsToTry: Array<{ model: string; level: ThinkingLevel }> = [
    {
      model: "gemini-3.5-flash-lite",
      level: lowLatency ? ThinkingLevel.MINIMAL : ThinkingLevel.HIGH,
    },
    {
      model: "gemini-4-hydrogen",
      level: lowLatency ? ThinkingLevel.LOW : ThinkingLevel.HIGH,
    },
  ];

  let lastErr: unknown;
  for (const cfg of modelsToTry) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response: GenerateContentResponse = await ai.models.generateContent({
          model: cfg.model,
          contents,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: cfg.level },
          },
        });
        const text = (response.text ?? "").trim();
        if (text) return text;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient = msg.includes("503") || msg.includes("UNAVAILABLE");
        if (isTransient && attempt === 0) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        break;
      }
    }
  }

  if (lastErr) throw lastErr;
  return "No response generated.";
}

export async function generateAiImage(
  prompt: string,
  aspectRatio: "1:1" | "16:9" | "9:16" | "4:3" = "1:1"
): Promise<{ dataUrl: string; caption?: string }> {
  const ai = getAi();
  const response = await ai.models.generateContent({
    model: "gemini-3.1-flash-lite-image",
    contents: {
      parts: [{ text: prompt }],
    },
    config: {
      imageConfig: {
        aspectRatio,
      },
    },
  });

  let dataUrl = "";
  let caption = "";
  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.thought) continue;
    if (part.inlineData?.data) {
      const mime = part.inlineData.mimeType ?? "image/png";
      dataUrl = `data:${mime};base64,${part.inlineData.data}`;
    } else if (part.text) {
      caption += part.text;
    }
  }

  if (!dataUrl) {
    throw new Error(
      "Image generation returned no image data. Ensure a billing-enabled Gemini API key is active for image models."
    );
  }

  return { dataUrl, caption: caption.trim() || undefined };
}

export async function generateSpeechTts(
  text: string,
  voiceName: "Puck" | "Charon" | "Kore" | "Fenrir" | "Zephyr" = "Kore",
  style = "Clear, warm, natural assistant voice"
): Promise<{ audioDataUrl: string; mimeType: string }> {
  if (!ENV.GEMINI_API_KEY) return generateKeylessSpeech(text);
  const ttsAi = getTtsAi();
  const response = await ttsAi.models.generateContent({
    model: "gemini-3.8-flash-lite-tts",
    contents: [
      {
        role: "user",
        parts: [
          {
            text,
            speechMetadata: {
              style,
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  const base64Audio =
    response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error("TTS generation produced no audio output.");
  }
  return {
    audioDataUrl: `data:audio/wav;base64,${base64Audio}`,
    mimeType: "audio/wav",
  };
}

export async function transcribeAudioStt(
  base64Audio: string,
  mimeType: string
): Promise<string> {
  const promptText =
    "Transcribe all spoken words in this audio accurately. Support English, Urdu, and Roman Urdu. If there is no speech, state briefly what sound is present.";
  const audioPart = {
    inlineData: {
      mimeType,
      data: base64Audio,
    },
  };

  try {
    const betaAi = getTtsAi();
    const response = await betaAi.models.generateContent({
      model: "gemini-3.5-transcribe",
      contents: {
        parts: [audioPart, { text: promptText }],
      },
    });
    const text = (response.text ?? "").trim();
    if (text) return text;
  } catch {
    // Fall back to multimodal Gemini 4 model below
  }

  const ai = getAi();
  for (const cfg of [
    { model: "gemini-4-hydrogen", level: ThinkingLevel.LOW },
    { model: "gemini-3.5-flash-lite", level: ThinkingLevel.MINIMAL },
  ]) {
    try {
      const fallbackRes = await ai.models.generateContent({
        model: cfg.model,
        contents: {
          parts: [audioPart, { text: promptText }],
        },
        config: {
          thinkingConfig: { thinkingLevel: cfg.level },
        },
      });
      const text = (fallbackRes.text ?? "").trim();
      if (text) return text;
    } catch {
      // try next valid Gemini model
    }
  }
  return "No speech detected in audio.";
}

export async function translateRomanToEnglish(text: string): Promise<string> {
  const clean = text.trim().slice(0, 2000);
  if (!ENV.GEMINI_API_KEY) return freeTranslateRomanToEnglish(clean);
  return generateAiText(
    `Convert the following Roman English / Roman Urdu text into clean, natural, fluent English. Preserve the exact meaning, emotion, and tone.\n\nInput:\n${clean}`,
    "You are an expert bilingual translator specializing in Roman Urdu / Roman English to natural modern English. Output ONLY the clean English translation (plus 1 short alternative phrasing only if the input is ambiguous). Do not add lecturing or extra filler.",
    true
  );
}

export async function translateEnglishToRomanEnglish(text: string): Promise<string | null> {
  const clean = text.trim().slice(0, 1800);
  if (!clean) return null;
  if (!ENV.GEMINI_API_KEY) return freeTranslateEnglishToRomanEnglish(clean);
  const out = await generateAiText(
    `Message:\n"""\n${clean}\n"""`,
    [
      "You are an automatic English -> Roman English (Roman Urdu) chat translator for WhatsApp users in Pakistan/India.",
      "Rules:",
      "1. First inspect whether the message is genuinely written in English.",
      "2. If the message is ALREADY in Roman Urdu / Roman Hindi, Urdu script, another language, gibberish, emoji-only, or a bot command, reply strictly with ONLY the exact token: NOT_ENGLISH",
      "3. If the message IS in English, translate it into very clear, natural, everyday Roman English (Roman Urdu) using Latin script (for example: 'Aap kaise ho? Mujhe kal 5 baje se pehle report bhej dein'). Keep it concise and easy to read. Output ONLY the Roman English translation.",
    ].join("\n"),
    true
  );
  const trimmed = out.trim();
  if (!trimmed || /^NOT_ENGLISH$/i.test(trimmed) || trimmed.includes("NOT_ENGLISH")) {
    return null;
  }
  return trimmed;
}

export function formatGeminiError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("403") || msg.includes("PERMISSION_DENIED") || msg.includes("API_KEY_INVALID")) {
    return "Gemini API permission/key issue. Check your GEMINI_API_KEY in Settings -> Secrets.";
  }
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
    return "Gemini API rate limit or paid-tier quota reached. Check Settings -> Secrets to attach a billing-enabled key.";
  }
  if (msg.includes("503") || msg.includes("UNAVAILABLE")) {
    return "AI model is temporarily experiencing high demand. Please retry in a few seconds.";
  }
  return msg;
}
