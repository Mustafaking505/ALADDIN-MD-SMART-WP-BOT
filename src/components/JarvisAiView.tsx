import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  Copy,
  Cpu,
  ImagePlus,
  Loader2,
  Send,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import type { AuthState } from "../types/bot";
import { AuthGate } from "./AuthGate";

interface JarvisActionLog {
  tool: string;
  summary: string;
  ok: boolean;
}

interface JarvisMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  imagePreviewUrl?: string;
  actions?: JarvisActionLog[];
  modelUsed?: string;
  modelLabel?: string;
  timestamp: string;
}

interface JarvisModelOption {
  id: string;
  label: string;
  tag: string;
  hint: string;
}

const JARVIS_MODELS: JarvisModelOption[] = [
  {
    id: "auto",
    label: "1. Auto Smart 5x",
    tag: "Auto Switch",
    hint: "Automatically picks the best engine & fails over across all 5 models",
  },
  {
    id: "hydrogen_architect",
    label: "2. Code Architect 4.0",
    tag: "Deep Code",
    hint: "Deep multi-step JS command coding, API logic & error repair",
  },
  {
    id: "hydrogen_turbo",
    label: "3. Hydrogen Turbo",
    tag: "Fast Coder",
    hint: "Fast custom command coding & immediate upgrades",
  },
  {
    id: "helium_pro",
    label: "4. Helium Precision",
    tag: "Debug Pro",
    hint: "Strict syntax & bug diagnostics in one shot",
  },
  {
    id: "flash_lite_sprint",
    label: "5. Flash-Lite Instant",
    tag: "Zero Wait",
    hint: "Instant settings toggles, sudo updates & quick commands",
  },
];

interface JarvisAiViewProps {
  auth: AuthState;
  onAuthenticated: (auth: AuthState) => void;
  onAuthExpired: () => void;
  onOverviewRefresh?: () => void;
}

const STORAGE_KEY = "aladdin_jarvis_thread_v2";
const MODEL_STORAGE_KEY = "aladdin_jarvis_model_v2";

const WELCOME_MSG: JarvisMessage = {
  id: "jarvis-welcome",
  role: "assistant",
  modelLabel: "Auto Smart 5x",
  text:
    "Assalam-o-Alaikum *MUSTAFA KING*! Main **JARVIS AI 7T9** hoon — aapka Unlimited Live Bot Coder & Full Control Agent.\n\n" +
    "• *5 AI Coding Models* upar bar mein ready hain — jo chaho select karo (koi limit nahi).\n" +
    "• *Full Bot Control*: Mujhe bolo add command, edit command, delete command, sudo admin, ya live settings ON/OFF — main turant live update karke khud test bhi kar doon ga.\n" +
    "• *One-Shot Error Fix*: Bot ke kisi bhi command me error ho to bas naam ya screenshot bhejo (`Ctrl+V`), ek hi bar me fix kar doon ga.",
  timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
};

const QUICK_PROMPTS = [
  "Poore bot ke errors aur commands check karo (Full Diagnostics)",
  "Nayi JS command .quote79 banao aur live test karke dikhao",
  "Saari custom commands aur sudo admins ki list dikhao",
  "Bot me autoreact, antidelete aur antivv sab ON kardo",
];

function loadSavedMessages(): JarvisMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [WELCOME_MSG];
    const parsed = JSON.parse(raw) as JarvisMessage[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [WELCOME_MSG];
}

function loadSavedModel(): string {
  try {
    const saved = localStorage.getItem(MODEL_STORAGE_KEY);
    if (saved && JARVIS_MODELS.some((m) => m.id === saved)) return saved;
  } catch {
    // ignore
  }
  return "auto";
}

function renderFormattedText(text: string): React.ReactNode {
  const blocks = text.split(/(```[\s\S]*?```)/g);
  return blocks.map((block, idx) => {
    if (block.startsWith("```") && block.endsWith("```")) {
      const inner = block.replace(/^```[a-zA-Z0-9_-]*\n?/, "").replace(/```$/, "");
      return (
        <pre
          key={idx}
          className="my-2 p-3 rounded-xl bg-black/70 border border-emerald-500/30 text-xs font-mono text-emerald-200 overflow-x-auto whitespace-pre"
        >
          <code>{inner}</code>
        </pre>
      );
    }

    const lines = block.split("\n");
    return (
      <span key={idx} className="whitespace-pre-wrap break-words">
        {lines.map((line, lIdx) => {
          const segments = line.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
          return (
            <React.Fragment key={lIdx}>
              {segments.map((seg, sIdx) => {
                if (seg.startsWith("`") && seg.endsWith("`") && seg.length > 2) {
                  return (
                    <code
                      key={sIdx}
                      className="px-1.5 py-0.5 rounded bg-black/45 border border-emerald-400/25 font-mono text-[12px] text-emerald-200"
                    >
                      {seg.slice(1, -1)}
                    </code>
                  );
                }
                if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
                  return (
                    <strong key={sIdx} className="font-semibold text-white">
                      {seg.slice(2, -2)}
                    </strong>
                  );
                }
                if (seg.startsWith("*") && seg.endsWith("*") && seg.length > 2) {
                  return (
                    <strong key={sIdx} className="font-semibold text-emerald-200">
                      {seg.slice(1, -1)}
                    </strong>
                  );
                }
                return <React.Fragment key={sIdx}>{seg}</React.Fragment>;
              })}
              {lIdx < lines.length - 1 ? "\n" : null}
            </React.Fragment>
          );
        })}
      </span>
    );
  });
}

export const JarvisAiView: React.FC<JarvisAiViewProps> = ({
  auth,
  onAuthenticated,
  onAuthExpired,
  onOverviewRefresh,
}) => {
  const [messages, setMessages] = useState<JarvisMessage[]>(loadSavedMessages);
  const [selectedModel, setSelectedModel] = useState<string>(loadSavedModel);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [imageAttachment, setImageAttachment] = useState<{
    base64: string;
    mimeType: string;
    previewUrl: string;
    fileName: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const activeModelObj =
    JARVIS_MODELS.find((m) => m.id === selectedModel) || JARVIS_MODELS[0];

  useEffect(() => {
    chatScrollRef.current?.scrollTo({
      top: chatScrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, sending]);

  useEffect(() => {
    try {
      const compact = messages.slice(-50).map((m) => ({
        ...m,
        imagePreviewUrl: undefined,
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // ignore quota errors
    }
  }, [messages]);

  useEffect(() => {
    try {
      localStorage.setItem(MODEL_STORAGE_KEY, selectedModel);
    } catch {
      // ignore
    }
  }, [selectedModel]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), 160)}px`;
  }, [input]);

  if (!auth.token) {
    return <AuthGate onAuthenticated={onAuthenticated} />;
  }

  function attachImageFile(file: File) {
    if (!file.type.startsWith("image/")) {
      setError("Please select a valid image file (PNG, JPG, WebP, GIF).");
      return;
    }
    if (file.size > 9 * 1024 * 1024) {
      setError("Image size must be under 9 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      setImageAttachment({
        base64,
        mimeType: file.type || "image/jpeg",
        previewUrl: dataUrl,
        fileName: file.name || "image.png",
      });
      setError("");
    };
    reader.readAsDataURL(file);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) attachImageFile(file);
    e.target.value = "";
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          attachImageFile(file);
          break;
        }
      }
    }
  }

  async function sendToJarvis(customText?: string) {
    const text = (customText ?? input).trim();
    if ((!text && !imageAttachment) || sending) return;

    const activeImg = imageAttachment;
    const userMsg: JarvisMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: text || "Analyze this attached image.",
      imagePreviewUrl: activeImg?.previewUrl,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    const historyPayload = messages
      .filter((m) => m.id !== "jarvis-welcome")
      .slice(-24)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    if (!customText) setInput("");
    setImageAttachment(null);
    setError("");
    setSending(true);

    try {
      const res = await fetch("/api/admin/jarvis/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          message: text,
          modelId: selectedModel,
          history: historyPayload,
          imageAttachment: activeImg
            ? {
                base64: activeImg.base64,
                mimeType: activeImg.mimeType,
                fileName: activeImg.fileName,
              }
            : undefined,
        }),
      });

      if (res.status === 401) {
        onAuthExpired();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "JARVIS AI request failed.");
        return;
      }

      const botMsg: JarvisMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        text: String(data.reply || "Done."),
        actions: Array.isArray(data.actionsExecuted) ? data.actionsExecuted : [],
        modelUsed: typeof data.modelUsed === "string" ? data.modelUsed : undefined,
        modelLabel: typeof data.modelLabel === "string" ? data.modelLabel : activeModelObj.label,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setMessages((prev) => [...prev, botMsg]);
      if (Array.isArray(data.actionsExecuted) && data.actionsExecuted.length > 0) {
        onOverviewRefresh?.();
      }
    } catch {
      setError("Network error communicating with JARVIS AI 7T9.");
    } finally {
      setSending(false);
    }
  }

  function clearChat() {
    setMessages([WELCOME_MSG]);
    localStorage.removeItem(STORAGE_KEY);
    setError("");
  }

  async function copyReply(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard denial
    }
  }

  return (
    <div className="space-y-3 max-w-6xl w-full mx-auto">
      {/* 5 AI Coding Models Switcher */}
      <div className="p-3 sm:p-4 rounded-2xl glass-panel border border-emerald-400/25 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>Select Coding AI Model (5 Active · Unlimited Control)</span>
          </div>
          <span className="text-[11px] text-slate-300 truncate">{activeModelObj.hint}</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {JARVIS_MODELS.map((m) => {
            const isSelected = selectedModel === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelectedModel(m.id)}
                className={`px-3 py-2 rounded-xl text-left transition-all cursor-pointer border ${
                  isSelected
                    ? "bg-emerald-600/30 border-emerald-400 text-white shadow-lg shadow-emerald-500/10"
                    : "bg-black/40 border-white/10 text-slate-300 hover:border-emerald-400/40 hover:text-white"
                }`}
              >
                <div className="text-xs font-semibold truncate">{m.label}</div>
                <div
                  className={`text-[10px] mt-0.5 font-medium ${
                    isSelected ? "text-emerald-300" : "text-slate-400"
                  }`}
                >
                  {m.tag}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Quick Control Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={sending}
            onClick={() => void sendToJarvis(q)}
            className="px-3 py-1.5 rounded-xl btn-3d-obsidian text-xs text-emerald-200 hover:text-white transition-colors cursor-pointer disabled:opacity-50 text-left"
          >
            {q}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-500/45 text-xs sm:text-sm text-red-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError("")}
            className="p-1 rounded-lg hover:bg-white/10 text-red-200 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* WhatsApp-Style Professional Chat Window */}
      <div className="rounded-2xl border border-emerald-500/30 bg-[#0b141a] flex flex-col min-h-[620px] h-[74vh] max-h-[860px] overflow-hidden shadow-2xl">
        {/* WhatsApp Top Contact Bar */}
        <div className="px-4 py-3 bg-[#1f2c34] border-b border-emerald-500/20 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <div className="w-10 h-10 rounded-full bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center text-white shadow-md">
                <Cpu className="w-5 h-5" />
              </div>
              <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#1f2c34]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-semibold text-white truncate">
                  JARVIS AI 7T9 — Bot Coder
                </h2>
                <span className="hidden sm:inline-block px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/30 text-[10px] font-medium text-emerald-300">
                  {activeModelObj.tag}
                </span>
              </div>
              <p className="text-[11px] text-emerald-300 truncate">
                {sending
                  ? "typing & executing live bot tools..."
                  : "online · full access to add/edit commands, settings & fixes"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={clearChat}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/30 hover:bg-black/50 border border-white/10 text-xs font-medium text-slate-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 text-emerald-300" />
            <span>Clear Chat</span>
          </button>
        </div>

        {/* WhatsApp Message Stream */}
        <div
          ref={chatScrollRef}
          className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-3 bg-[radial-gradient(circle_at_20%_20%,rgba(16,185,129,0.06),transparent_40%),radial-gradient(circle_at_80%_75%,rgba(20,184,166,0.05),transparent_45%)] bg-[#0b141a]"
        >
          {/* WhatsApp Encryption / Session Divider */}
          <div className="flex justify-center pb-1">
            <span className="px-3 py-1 rounded-lg bg-[#182229] border border-white/5 text-[11px] text-slate-300 shadow-sm">
              Owner Session Active · {auth.label || "MUSTAFA KING"} · Zero Limits
            </span>
          </div>

          {messages.map((m) => {
            const isUser = m.role === "user";
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
              >
                <div
                  className={`relative max-w-[90%] sm:max-w-[78%] px-3.5 sm:px-4 py-2.5 text-sm leading-relaxed shadow-md ${
                    isUser
                      ? "bg-[#005c4b] text-white rounded-2xl rounded-tr-sm border border-emerald-400/25"
                      : "bg-[#202c33] text-slate-100 rounded-2xl rounded-tl-sm border border-white/10"
                  }`}
                >
                  {!isUser && (
                    <div className="flex items-center justify-between gap-3 mb-1 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                        <Bot className="w-3.5 h-3.5 shrink-0" />
                        <span>JARVIS 7T9</span>
                        {(m.modelLabel || m.modelUsed) && (
                          <span className="px-1.5 py-0.5 rounded bg-black/35 text-[10px] font-mono text-emerald-200/90">
                            {m.modelLabel || m.modelUsed}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyReply(m.id, m.text)}
                        className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-emerald-300 cursor-pointer"
                        title="Copy message"
                      >
                        {copiedId === m.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  )}

                  {m.imagePreviewUrl && (
                    <div className="mb-2 rounded-xl overflow-hidden border border-black/30 bg-black/40 max-w-xs">
                      <img
                        src={m.imagePreviewUrl}
                        alt="Uploaded screenshot"
                        className="max-h-60 w-auto object-contain"
                      />
                    </div>
                  )}

                  <div className="text-[13.5px] sm:text-[14.5px] leading-relaxed text-slate-100">
                    {renderFormattedText(m.text)}
                  </div>

                  {m.actions && m.actions.length > 0 && (
                    <div className="mt-2.5 pt-2 border-t border-white/10 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-emerald-300">
                        <Terminal className="w-3 h-3" />
                        <span>Executed Live Actions ({m.actions.length})</span>
                      </div>
                      <div className="space-y-1">
                        {m.actions.map((act, idx) => (
                          <div
                            key={`${m.id}-act-${idx}`}
                            className="flex items-center gap-2 text-[11px] bg-black/35 px-2.5 py-1.5 rounded-lg border border-emerald-500/20"
                          >
                            <CheckCircle2
                              className={`w-3.5 h-3.5 shrink-0 ${
                                act.ok ? "text-emerald-400" : "text-amber-400"
                              }`}
                            />
                            <span className="font-mono text-emerald-300 shrink-0">
                              {act.tool}
                            </span>
                            <span className="text-slate-200 break-words">{act.summary}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* WhatsApp Timestamp + Double Read Tick */}
                  <div
                    className={`mt-1 flex items-center justify-end gap-1 text-[10px] tabular-nums ${
                      isUser ? "text-emerald-100/80" : "text-slate-400"
                    }`}
                  >
                    <span>{m.timestamp}</span>
                    {isUser && <CheckCheck className="w-3.5 h-3.5 text-sky-300" />}
                  </div>
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex items-start">
              <div className="bg-[#202c33] border border-emerald-500/25 rounded-2xl rounded-tl-sm px-4 py-2.5 text-xs sm:text-sm text-emerald-300 flex items-center gap-2.5 shadow">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>JARVIS is coding, testing &amp; applying live updates...</span>
              </div>
            </div>
          )}
        </div>

        {/* WhatsApp Bottom Input Bar */}
        <div className="px-3 sm:px-4 py-2.5 bg-[#1f2c34] border-t border-white/10 space-y-2 shrink-0">
          {imageAttachment && (
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#111b21] border border-emerald-500/35">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={imageAttachment.previewUrl}
                  alt={imageAttachment.fileName}
                  className="w-11 h-11 rounded-lg object-cover border border-emerald-400/35 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {imageAttachment.fileName}
                  </div>
                  <div className="text-[11px] text-emerald-300">
                    Image ready — JARVIS will analyze &amp; act on it
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setImageAttachment(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Remove image"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="flex items-end gap-2 sm:gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={sending}
              title="Attach screenshot or image"
              className="w-11 h-11 rounded-full bg-[#2a3942] hover:bg-[#344650] text-emerald-300 hover:text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
            >
              <ImagePlus className="w-5 h-5" />
            </button>

            <div className="flex-1 rounded-2xl bg-[#2a3942] border border-white/10 focus-within:border-emerald-400/60 px-3.5 py-2 transition-colors">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendToJarvis();
                  }
                }}
                placeholder="Type a message (add command, fix error, change settings, or Ctrl+V image)..."
                className="w-full min-h-[26px] max-h-[160px] bg-transparent text-sm text-white placeholder-slate-400 resize-none focus:outline-none leading-relaxed"
              />
            </div>

            <button
              type="button"
              disabled={sending || (!input.trim() && !imageAttachment)}
              onClick={() => void sendToJarvis()}
              title="Send message"
              className="w-11 h-11 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45 transition-colors shadow-lg shadow-emerald-500/20"
            >
              {sending ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Send className="w-5 h-5 translate-x-[-1px]" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
