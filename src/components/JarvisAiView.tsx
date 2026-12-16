import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Send,
  Terminal,
  Trash2,
  X,
  Zap,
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
  timestamp: string;
}

interface JarvisAiViewProps {
  auth: AuthState;
  onAuthenticated: (auth: AuthState) => void;
  onAuthExpired: () => void;
  onOverviewRefresh?: () => void;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const STORAGE_KEY = "aladdin_jarvis_thread_v1";

const WELCOME_MSG: JarvisMessage = {
  id: "jarvis-welcome",
  role: "assistant",
  text:
    "Assalam-o-Alaikum Owners! Main **JARVIS AI 7T9** hoon — aapka Heavy Coding & Live Bot Control Agent.\n\n" +
    "Neeche WhatsApp-style input mein kuch bhi likhein ya voice/image bhejein:\n" +
    "• **Nayi Commands Banana**: Koi bhi command bolen — JS logic, API fetcher, ya HD SVG card command — main live bana kar test kar doon ga.\n" +
    "• **Disconnect & Diagnostics Check**: WhatsApp sessions, server latency, recent WA messages, aur error logs sab check kar sakta hoon.\n" +
    "• **Precise Live Control**: Sirf wohi change karoon ga jo aap explicitly bolen ge — bina faltu changes ke.",
  timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
};

const QUICK_PROMPTS = [
  "WhatsApp sessions, server speed aur disconnect issues check karo",
  "Bot me koi error ya bug to nhi? Full diagnostics chalao",
  "Recent WhatsApp inbound/outbound messages check karo",
  "Nai heavy JS command .luckydraw banao aur test karo",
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

export const JarvisAiView: React.FC<JarvisAiViewProps> = ({
  auth,
  onAuthenticated,
  onAuthExpired,
  onOverviewRefresh,
}) => {
  const [messages, setMessages] = useState<JarvisMessage[]>(loadSavedMessages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showQuickPrompts, setShowQuickPrompts] = useState(false);
  const [expandedActions, setExpandedActions] = useState<Record<string, boolean>>({});
  const [isListening, setIsListening] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [selectedModel, setSelectedModel] = useState("gemini-3.5-flash-lite");
  const [imageAttachment, setImageAttachment] = useState<{
    base64: string;
    mimeType: string;
    previewUrl: string;
    fileName: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);

  const SpeechRecognitionCtor =
    typeof window !== "undefined"
      ? ((
          window as unknown as {
            SpeechRecognition?: new () => BrowserSpeechRecognition;
            webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
          }
        ).SpeechRecognition ??
        (
          window as unknown as {
            webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
          }
        ).webkitSpeechRecognition)
      : undefined;

  useEffect(() => {
    chatScrollRef.current?.scrollTo({
      top: chatScrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, sending]);

  useEffect(() => {
    try {
      const compact = messages.slice(-40).map((m) => ({
        ...m,
        imagePreviewUrl: undefined,
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // ignore quota errors
    }
  }, [messages]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 36), 148)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore cleanup
      }
    };
  }, []);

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

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) attachImageFile(file);
  }

  function toggleVoiceDictation() {
    if (!SpeechRecognitionCtor) return;
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore stop failure
      }
      setIsListening(false);
      return;
    }

    try {
      const rec = new SpeechRecognitionCtor();
      rec.lang = "en-US";
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (evt) => {
        const lastIdx = evt.results.length - 1;
        const transcript = evt.results[lastIdx]?.[0]?.transcript?.trim();
        if (transcript) {
          setInput((prev) => (prev ? `${prev.trimEnd()} ${transcript}` : transcript));
        }
      };
      rec.onerror = () => setIsListening(false);
      rec.onend = () => setIsListening(false);
      recognitionRef.current = rec;
      rec.start();
      setIsListening(true);
      setError("");
    } catch {
      setIsListening(false);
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
    setShowQuickPrompts(false);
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
          history: historyPayload,
          model: selectedModel,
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
      textareaRef.current?.focus();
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
    <div className="max-w-5xl w-full mx-auto space-y-3">
      {error && (
        <div className="p-3 rounded-xl bg-red-950/60 border border-red-500/45 text-xs sm:text-sm text-red-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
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

      {/* WhatsApp-Style Chat Window */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={`relative rounded-2xl border ${
          dragActive ? "border-emerald-400 ring-2 ring-emerald-400/40" : "border-emerald-400/25"
        } bg-[#0b141a]/95 flex flex-col min-h-[640px] h-[78vh] max-h-[900px] overflow-hidden shadow-2xl`}
      >
        {/* Clean WhatsApp Chat Top Bar */}
        <div className="px-4 py-3 bg-[#1f2c34]/95 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300 shrink-0">
              <Cpu className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                JARVIS AI 7T9
              </h2>
              <p className="text-[11px] text-emerald-300/85 truncate">
                Owner Coding, Diagnostics &amp; Live Bot Control
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              className="px-3 py-1.5 rounded-full bg-[#202c33] text-emerald-300 border border-emerald-400/30 text-xs font-semibold cursor-pointer focus:outline-none"
              title="Select AI Model"
            >
              <option value="gemini-3.5-flash-lite">⚡ Jarvis Ultra (Flash)</option>
              <option value="gemini-4-hydrogen">🧠 DeepCoder (Hydrogen)</option>
              <option value="gemini-2.5-pro">💎 Aladdin Master (Pro)</option>
            </select>

            <button
              type="button"
              onClick={() => setShowQuickPrompts((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                showQuickPrompts
                  ? "bg-emerald-500/25 text-emerald-200 border border-emerald-400/45"
                  : "bg-white/5 text-slate-300 hover:text-white border border-white/10"
              }`}
              title="Toggle quick commands"
            >
              <Zap className="w-3.5 h-3.5 text-emerald-300" />
              <span className="hidden sm:inline">Quick Prompts</span>
            </button>

            <button
              type="button"
              onClick={clearChat}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
              title="Clear chat thread"
            >
              <Trash2 className="w-3.5 h-3.5 text-emerald-300" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          </div>
        </div>

        {/* Chat Messages Feed */}
        <div
          ref={chatScrollRef}
          className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-3 bg-[radial-gradient(circle_at_top_right,rgba(16,185,129,0.08),transparent_45%),radial-gradient(circle_at_bottom_left,rgba(6,95,70,0.12),transparent_50%)]"
        >
          {messages.map((m) => {
            const isUser = m.role === "user";
            const actionsExpanded = Boolean(expandedActions[m.id]);

            return (
              <div
                key={m.id}
                className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[90%] sm:max-w-[78%] rounded-2xl px-3.5 sm:px-4 py-2.5 shadow-md space-y-2 ${
                    isUser
                      ? "bg-[#005c4b] text-[#e9edef] rounded-tr-sm border border-emerald-400/25"
                      : "bg-[#202c33]/95 text-[#e9edef] rounded-tl-sm border border-white/10"
                  }`}
                >
                  {!isUser && (
                    <div className="flex items-center justify-between gap-4 text-[11px] text-emerald-300 font-semibold">
                      <span className="inline-flex items-center gap-1.5">
                        <Bot className="w-3.5 h-3.5" />
                        <span>JARVIS AI 7T9</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyReply(m.id, m.text)}
                        className="inline-flex items-center gap-1 text-slate-400 hover:text-emerald-300 cursor-pointer"
                        title="Copy reply"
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
                    <div className="rounded-xl overflow-hidden border border-white/15 bg-black/40 max-w-xs">
                      <img
                        src={m.imagePreviewUrl}
                        alt="Uploaded attachment"
                        className="max-h-60 w-auto object-contain"
                      />
                    </div>
                  )}

                  <div className="whitespace-pre-wrap break-words text-sm sm:text-[14.5px] leading-relaxed">
                    {m.text}
                  </div>

                  {m.actions && m.actions.length > 0 && (
                    <div className="pt-1.5 border-t border-white/10">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedActions((prev) => ({
                            ...prev,
                            [m.id]: !prev[m.id],
                          }))
                        }
                        className="w-full flex items-center justify-between gap-2 text-[11px] font-medium text-emerald-300 hover:text-emerald-200 cursor-pointer py-0.5"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Terminal className="w-3.5 h-3.5" />
                          <span>Live Tools Used ({m.actions.length})</span>
                        </span>
                        {actionsExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {actionsExpanded && (
                        <div className="mt-2 space-y-1.5">
                          {m.actions.map((act, idx) => (
                            <div
                              key={`${m.id}-act-${idx}`}
                              className="flex items-start gap-2 text-xs text-slate-200 bg-black/35 px-2.5 py-1.5 rounded-lg border border-emerald-500/20"
                            >
                              <CheckCircle2
                                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                  act.ok ? "text-emerald-400" : "text-amber-400"
                                }`}
                              />
                              <div className="min-w-0">
                                <span className="font-mono text-[11px] text-emerald-300 mr-1.5">
                                  {act.tool}:
                                </span>
                                <span className="text-slate-200 break-words">{act.summary}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-1 text-[10px] text-slate-300/75 tabular-nums pt-0.5">
                    <span>{m.timestamp}</span>
                    {isUser && <CheckCheck className="w-3.5 h-3.5 text-sky-300" />}
                  </div>
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex items-start">
              <div className="bg-[#202c33]/95 rounded-2xl rounded-tl-sm px-4 py-2.5 text-xs sm:text-sm text-emerald-300 flex items-center gap-2 border border-white/10 shadow-md">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>JARVIS is typing &amp; checking live bot...</span>
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Quick Prompt Chips Tray */}
        {showQuickPrompts && (
          <div className="px-3 sm:px-4 py-2.5 bg-[#111b21]/95 border-t border-white/10 flex flex-wrap gap-2">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={sending}
                onClick={() => void sendToJarvis(q)}
                className="px-3 py-1.5 rounded-full bg-[#202c33] hover:bg-emerald-500/20 border border-emerald-400/25 text-xs text-emerald-200 hover:text-white transition-colors cursor-pointer disabled:opacity-50 text-left"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {/* WhatsApp-Style Bottom Input Bar */}
        <div className="px-3 sm:px-4 py-2.5 bg-[#111b21] border-t border-white/10 space-y-2 shrink-0">
          {imageAttachment && (
            <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-2xl bg-[#202c33] border border-emerald-400/35">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={imageAttachment.previewUrl}
                  alt={imageAttachment.fileName}
                  className="w-10 h-10 rounded-lg object-cover border border-emerald-400/35 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {imageAttachment.fileName}
                  </div>
                  <div className="text-[11px] text-emerald-300">
                    Image attached — ready to send
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setImageAttachment(null)}
                className="p-1.5 rounded-full hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Remove image"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />

            {/* Pill Input Capsule */}
            <div className="flex-1 flex items-end gap-1 rounded-[26px] bg-[#2a3942] border border-white/10 focus-within:border-emerald-400/60 px-2 py-1 shadow-inner transition-colors">
              <button
                type="button"
                onClick={() => setShowQuickPrompts((v) => !v)}
                disabled={sending}
                title="Quick prompts"
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                  showQuickPrompts
                    ? "text-emerald-300 bg-emerald-500/15"
                    : "text-slate-300 hover:text-white hover:bg-white/5"
                }`}
              >
                <Zap className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={sending}
                title="Attach screenshot or photo"
                className="w-9 h-9 rounded-full flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/5 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Paperclip className="w-4 h-4" />
              </button>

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
                placeholder="Message JARVIS AI 7T9..."
                className="flex-1 min-h-[36px] max-h-[148px] py-2 px-1.5 bg-transparent text-sm sm:text-[15px] leading-5 text-white placeholder-slate-400 resize-none focus:outline-none overflow-y-auto"
              />

              {SpeechRecognitionCtor && (
                <button
                  type="button"
                  onClick={toggleVoiceDictation}
                  disabled={sending}
                  title={isListening ? "Stop voice dictation" : "Speak to JARVIS"}
                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                    isListening
                      ? "bg-red-500/25 text-red-300 animate-pulse"
                      : "text-slate-300 hover:text-white hover:bg-white/5"
                  }`}
                >
                  {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}
            </div>

            {/* Iconic Green Round WhatsApp Send Button */}
            <button
              type="button"
              disabled={sending || (!input.trim() && !imageAttachment)}
              onClick={() => void sendToJarvis()}
              aria-label="Send message to JARVIS"
              className="w-11 h-11 rounded-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 flex items-center justify-center shadow-[0_4px_14px_rgba(16,185,129,0.45)] transition-all shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {sending ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Send className="w-5 h-5 translate-x-[1px]" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
