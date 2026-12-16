export type UserRole = "free" | "vip" | "admin" | "owner";
export type BotLanguage = "en" | "ur" | "roman_ur";

export interface BotUser {
  phone: string;
  name: string;
  role: UserRole;
  level: number;
  xp: number;
  coins: number;
  vip_until: string | null;
  banned: number;
  blocked: number;
  daily_last_claim: string | null;
  command_count: number;
  ai_calls_today: number;
  ai_calls_date: string | null;
  language: BotLanguage;
  created_at: string;
  updated_at: string;
}

export interface CommandAttachment {
  type: "image" | "audio" | "pdf" | "file";
  mimeType: string;
  base64: string;
  filename?: string;
}

export interface CommandContext {
  user: BotUser;
  command: string;
  args: string[];
  rawArgs: string;
  settings: Record<string, string>;
  language: BotLanguage;
  isAdminSession: boolean;
  attachment?: CommandAttachment;
  quotedText?: string;
  chatJid?: string;
  altChatJid?: string;
  isGroup?: boolean;
  isGroupAdmin?: boolean;
  isSessionHost?: boolean;
  sessionOwnerPhone?: string;
  channel?: "whatsapp_cloud" | "whatsapp_md" | "simulator";
  mentionedPhones?: string[];
  sendStep?: (text: string) => Promise<void>;
  stepDelayMs?: number;
}

export interface CommandResult {
  reply: string;
  category: string;
  imageDataUrl?: string;
  stickerWebpBase64?: string;
  setProfilePictureBase64?: string;
  audioDataUrl?: string;
  videoDataUrl?: string;
  fallbackVideoUrls?: string[];
  fileDataUrl?: string;
  fileName?: string;
  ctaButton?: {
    label: string;
    url: string;
  };
  ctaButtons?: Array<{
    label: string;
    url: string;
  }>;
  isVoiceNote?: boolean;
  stickerHasAudioToggle?: boolean;
  singleStickerAudioMode?: boolean;
  isAiChatReply?: boolean;
  skipEnvelope?: boolean;
  status?: "complete" | "error";
  responseTitle?: string;
  meta?: Record<string, unknown>;
}
