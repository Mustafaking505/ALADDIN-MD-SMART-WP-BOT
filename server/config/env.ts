import "dotenv/config";

export const ENV = {
  PORT: Number(process.env.PORT || 3000),
  NODE_ENV: process.env.NODE_ENV || "development",
  APP_URL: process.env.APP_URL || "",
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
  DATABASE_URL:
    process.env.TURSO_DATABASE_URL ||
    process.env.DATABASE_URL ||
    "file:./data/aladdin.db",
  TURSO_AUTH_TOKEN: process.env.TURSO_AUTH_TOKEN || "",
  ADMIN_PASSCODE: process.env.ADMIN_PASSCODE || "",
  OWNER_PHONE: (process.env.OWNER_PHONE || "923113921794").replace(/\D/g, ""),
  OWNER_DISPLAY_PHONE: process.env.OWNER_DISPLAY_PHONE || "03113921794",
  WHATSAPP_VERIFY_TOKEN: process.env.WHATSAPP_VERIFY_TOKEN || "",
  WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN || "",
  WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
  WHATSAPP_APP_SECRET: process.env.WHATSAPP_APP_SECRET || "",
  OMDB_API_KEY: process.env.OMDB_API_KEY || "",
  YOUTUBE_API_KEY: process.env.YOUTUBE_API_KEY || "",
  OPENWEATHER_API_KEY: process.env.OPENWEATHER_API_KEY || "",
  REMOVEBG_API_KEY: process.env.REMOVEBG_API_KEY || "",
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY || "",
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY || "",
  VAPID_SUBJECT: process.env.VAPID_SUBJECT || "mailto:admin@aladdin-md79.local",
};

export function getPublicIntegrationStatus() {
  return {
    geminiConfigured: Boolean(ENV.GEMINI_API_KEY),
    whatsappCloudConfigured: Boolean(
      ENV.WHATSAPP_ACCESS_TOKEN &&
        ENV.WHATSAPP_PHONE_NUMBER_ID &&
        ENV.WHATSAPP_VERIFY_TOKEN
    ),
    whatsappSignatureVerification: Boolean(ENV.WHATSAPP_APP_SECRET),
    databaseType: ENV.DATABASE_URL.startsWith("libsql://")
      ? "Turso Cloud (libSQL)"
      : "Local SQLite (libSQL)",
    omdbConfigured: Boolean(ENV.OMDB_API_KEY),
    youtubeApiConfigured: Boolean(ENV.YOUTUBE_API_KEY),
    openWeatherConfigured: Boolean(ENV.OPENWEATHER_API_KEY),
    removeBgConfigured: Boolean(ENV.REMOVEBG_API_KEY),
  };
}

export async function fetchWithTimeout(
  url: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const { timeoutMs = 10000, signal: userSignal, ...rest } = options;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = userSignal ? AbortSignal.any([userSignal, timeoutSignal]) : timeoutSignal;
  return await fetch(url, {
    ...rest,
    signal,
  });
}
