import React, { useEffect, useRef, useState } from "react";
import { Send, Paperclip, X, Download, Terminal, Volume2, VolumeX, ExternalLink } from "lucide-react";
import type { AuthState } from "../types/bot";

interface ConsoleMessage {
  id: string;
  sender: "user" | "bot";
  text: string;
  category?: string;
  latencyMs?: number;
  language?: string;
  imageDataUrl?: string;
  stickerWebpBase64?: string;
  audioDataUrl?: string;
  videoDataUrl?: string;
  fileDataUrl?: string;
  fileName?: string;
  ctaButton?: { label: string; url: string };
  ctaButtons?: Array<{ label: string; url: string }>;
  isVoiceNote?: boolean;
  stickerHasAudioToggle?: boolean;
  singleStickerAudioMode?: boolean;
  timestamp: string;
}

const StickerAudioCard: React.FC<{
  webpBase64: string;
  audioDataUrl?: string;
  showToggle?: boolean;
}> = ({ webpBase64, audioDataUrl, showToggle }) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [muted, setMuted] = useState(true);

  const toggleSound = () => {
    const el = audioRef.current;
    if (!el) return;
    if (muted) {
      el.muted = false;
      void el.play().catch(() => {});
      setMuted(false);
    } else {
      el.pause();
      el.muted = true;
      setMuted(true);
    }
  };

  return (
    <div className="relative inline-flex items-center justify-center w-44 h-44 rounded-2xl bg-black/55 border border-emerald-400/35 p-2 shadow-xl">
      <img
        src={`data:image/webp;base64,${webpBase64}`}
        alt="Animated Audio Sticker"
        className="w-full h-full object-contain rounded-xl"
      />
      {audioDataUrl && showToggle && (
        <>
          <audio ref={audioRef} src={audioDataUrl} loop muted={muted} className="hidden" />
          <button
            type="button"
            onClick={toggleSound}
            title={muted ? "Unmute sticker sound" : "Mute sticker sound"}
            className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-xl glass-cta-btn text-[11px] font-semibold text-white cursor-pointer shadow-lg"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            <span>{muted ? "Unmute" : "Mute"}</span>
          </button>
        </>
      )}
    </div>
  );
};

interface BotConsoleViewProps {
  auth: AuthState;
  initialCommand?: string;
  onConsumeInitialCommand?: () => void;
}

const QUICK_COMMANDS = [
  { label: "Menu + Phonk", cmd: ".menu" },
  { label: "MD79 Phonk Voice", cmd: ".md7t9" },
  { label: "APK2 Pro", cmd: ".apk2 WhatsApp" },
  { label: "GameAPK <500MB", cmd: ".gameapk Subway Surfers" },
  { label: "StickerAudio2", cmd: ".explain stickeraudio2" },
  { label: "Aura Scanner", cmd: ".aura Mustafa" },
  { label: "Savage Drop", cmd: ".savage King" },
  { label: "King Mode Card", cmd: ".kingmode Mustafa" },
  { label: "MiNi Reactor", cmd: ".chreact status" },
  { label: "View-Once (.vv)", cmd: ".explain vv" },
  { label: "Neon 3D Image", cmd: ".imgneon Zohaib 7T9" },
  { label: "Sound Voice FX", cmd: ".sound5" },
  { label: "Font #42 Style", cmd: ".font42 Aladdin 7T9" },
  { label: "Dragonfire RPG", cmd: ".dragonfire Mustafa" },
  { label: "Game Hub 7T9", cmd: ".gamehub" },
  { label: "Logon Zohaib", cmd: ".logon Zohaib" },
];

export const BotConsoleView: React.FC<BotConsoleViewProps> = ({
  auth,
  initialCommand,
  onConsumeInitialCommand,
}) => {
  const [phone, setPhone] = useState("923001112233");
  const [senderName, setSenderName] = useState("Public Tester");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [attachment, setAttachment] = useState<{
    type: "image" | "audio" | "pdf" | "file";
    mimeType: string;
    base64: string;
    filename: string;
  } | null>(null);

  const [messages, setMessages] = useState<ConsoleMessage[]>([
    {
      id: "welcome-1",
      sender: "bot",
      category: "System",
      text: "Welcome! ALADDIN MD𝟽𝟿 Interactive Command Console is ready.\nType .menu to explore all AI, Music, Islamic, Media, Internet, Game, and Admin commands—or click any quick command on the right.",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    },
  ]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialCommand) {
      setInput(initialCommand);
      onConsumeInitialCommand?.();
    }
  }, [initialCommand, onConsumeInitialCommand]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const base64 = result.includes(",") ? result.split(",")[1] : result;
      let type: "image" | "audio" | "pdf" | "file" = "file";
      if (file.type.startsWith("image/")) type = "image";
      else if (file.type.startsWith("audio/")) type = "audio";
      else if (file.type === "application/pdf") type = "pdf";
      setAttachment({
        type,
        mimeType: file.type || "application/octet-stream",
        base64,
        filename: file.name,
      });
    };
    reader.readAsDataURL(file);
  }

  async function sendMessage(textToSend?: string) {
    const text = (textToSend ?? input).trim();
    if (!text || sending) return;
    if (!textToSend) setInput("");

    const userMsg: ConsoleMessage = {
      id: `u-${Date.now()}`,
      sender: "user",
      text: attachment ? `${text}  [Attached: ${attachment.filename}]` : text,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (auth.token) {
        headers.Authorization = `Bearer ${auth.token}`;
      }
      const res = await fetch("/api/bot/simulate/stream", {
        method: "POST",
        headers,
        body: JSON.stringify({
          phone,
          senderName,
          text,
          attachment: attachment || undefined,
        }),
      });
      setAttachment(null);
      if (fileRef.current) fileRef.current.value = "";

      if (!res.ok || !res.body) {
        const errJson = await res.json().catch(() => ({ error: "Command execution failed." }));
        setMessages((prev) => [
          ...prev,
          {
            id: `b-${Date.now()}`,
            sender: "bot",
            category: "Error",
            text: errJson.error || errJson.reply || "No response returned.",
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ]);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let receivedDone = false;

      const handleSseChunk = (rawEvent: string) => {
        const lines = rawEvent.split(/\r?\n/);
        let eventName = "message";
        const dataLines: string[] = [];
        for (const line of lines) {
          if (line.startsWith("event:")) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trim());
          }
        }
        if (dataLines.length === 0) return;
        const payload = JSON.parse(dataLines.join("\n"));

        if (eventName === "step" && payload?.text) {
          setMessages((prev) => [
            ...prev,
            {
              id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              sender: "bot",
              category: "Live Step",
              text: String(payload.text),
              timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            },
          ]);
        } else if (eventName === "done") {
          receivedDone = true;
          setMessages((prev) => [
            ...prev,
            {
              id: `b-${Date.now()}`,
              sender: "bot",
              text: payload.singleStickerAudioMode
                ? String(payload.reply || "")
                : payload.reply || payload.error || "No response returned.",
              category: payload.category,
              latencyMs: payload.latencyMs,
              language: payload.language,
              imageDataUrl: payload.imageDataUrl,
              stickerWebpBase64: payload.stickerWebpBase64,
              audioDataUrl: payload.audioDataUrl,
              videoDataUrl: payload.videoDataUrl,
              fileDataUrl: payload.fileDataUrl,
              fileName: payload.fileName,
              ctaButton: payload.ctaButton,
              ctaButtons: payload.ctaButtons,
              isVoiceNote: payload.isVoiceNote,
              stickerHasAudioToggle: payload.stickerHasAudioToggle,
              singleStickerAudioMode: payload.singleStickerAudioMode,
              timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            },
          ]);
        } else if (eventName === "error") {
          receivedDone = true;
          setMessages((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              sender: "bot",
              category: "Error",
              text: payload?.error || "Command execution error.",
              timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            },
          ]);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        let sepIdx = sseBuffer.indexOf("\n\n");
        while (sepIdx !== -1) {
          const rawEv = sseBuffer.slice(0, sepIdx).trim();
          sseBuffer = sseBuffer.slice(sepIdx + 2);
          if (rawEv) handleSseChunk(rawEv);
          sepIdx = sseBuffer.indexOf("\n\n");
        }
      }
      if (sseBuffer.trim()) {
        handleSseChunk(sseBuffer.trim());
      }
      if (!receivedDone) {
        setMessages((prev) => [
          ...prev,
          {
            id: `b-${Date.now()}`,
            sender: "bot",
            category: "System",
            text: "Stream ended cleanly.",
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: "bot",
          category: "Error",
          text: "Network error reaching ALADDIN MD𝟽𝟿 backend.",
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
      {/* Main Chat Terminal */}
      <div className="xl:col-span-8 flex flex-col h-[720px] rounded-2xl glass-panel overflow-hidden">
        {/* Console Header */}
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between glass-topbar">
          <div className="flex items-center gap-3">
            <img
              src="/api/public/bot-image?avatar=1"
              alt="ALADDIN MD79"
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-lg object-cover border border-white/15"
            />
            <div>
              <h2 className="text-sm font-semibold text-white">ALADDIN MD𝟽𝟿 Live Terminal</h2>
              <p className="text-xs text-slate-400">
                Real server execution · Multilingual bot support
              </p>
            </div>
          </div>
          <div className="text-xs text-slate-400 font-mono tabular-nums">
            {auth.token ? "Owner Session Active" : "Public User Mode"}
          </div>
        </div>

        {/* Message Feed */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.sender === "user" ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                  m.sender === "user"
                    ? "glass-cta-btn text-white"
                    : "glass-card-3d text-slate-100"
                }`}
              >
                {m.text.trim() ? <div>{m.text}</div> : null}

                {m.stickerWebpBase64 && (
                  <div className={m.text.trim() ? "mt-3" : ""}>
                    <StickerAudioCard
                      webpBase64={m.stickerWebpBase64}
                      audioDataUrl={m.audioDataUrl}
                      showToggle={Boolean(m.stickerHasAudioToggle || m.singleStickerAudioMode)}
                    />
                  </div>
                )}

                {m.imageDataUrl && (
                  <div className="mt-3">
                    <img
                      src={m.imageDataUrl}
                      alt="Bot generated output"
                      referrerPolicy="no-referrer"
                      className="max-h-72 rounded-lg border border-white/10"
                    />
                  </div>
                )}

                {m.audioDataUrl && !m.singleStickerAudioMode && (
                  <div className="mt-3 p-2.5 rounded-xl bg-black/50 border border-emerald-400/20">
                    <div className="flex items-center gap-2 text-xs text-emerald-300 mb-1.5">
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>{m.isVoiceNote ? "Voice Note (OGG Opus PTT)" : "Audio Output"}</span>
                    </div>
                    <audio controls src={m.audioDataUrl} className="w-full h-8" />
                  </div>
                )}

                {m.videoDataUrl && (
                  <div className="mt-3 space-y-2">
                    <video
                      controls
                      src={m.videoDataUrl}
                      className="max-h-72 w-full rounded-xl border border-emerald-400/25 bg-black"
                    />
                    <a
                      href={m.videoDataUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      download="aladdin-video.mp4"
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download MP4
                    </a>
                  </div>
                )}

                {m.fileDataUrl && (
                  <a
                    href={m.fileDataUrl}
                    download={m.fileName || "aladdin-output"}
                    target={m.fileDataUrl.startsWith("data:") ? undefined : "_blank"}
                    rel={m.fileDataUrl.startsWith("data:") ? undefined : "noopener noreferrer"}
                    className="mt-3 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download {m.fileName || "File"}
                  </a>
                )}
              </div>

              {m.ctaButtons && m.ctaButtons.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {m.ctaButtons.map((btn) => (
                    <a
                      key={`${btn.label}-${btn.url}`}
                      href={btn.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl glass-cta-btn text-white font-semibold text-xs whitespace-nowrap"
                    >
                      <span>{btn.label}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  ))}
                </div>
              ) : (
                m.ctaButton && (
                  <a
                    href={m.ctaButton.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-xl glass-cta-btn text-white font-semibold text-xs whitespace-nowrap"
                  >
                    <span>{m.ctaButton.label}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )
              )}

              <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
                <span>{m.timestamp}</span>
                {m.category && (
                  <>
                    <span>·</span>
                    <span>{m.category}</span>
                  </>
                )}
                {typeof m.latencyMs === "number" && (
                  <>
                    <span>·</span>
                    <span>{m.latencyMs}ms</span>
                  </>
                )}
                {m.language && (
                  <>
                    <span>·</span>
                    <span>{m.language}</span>
                  </>
                )}
              </div>
            </div>
          ))}
          {sending && (
            <div className="text-xs text-indigo-400 font-mono">
              Executing command on server...
            </div>
          )}
        </div>

        {/* Attachment Preview */}
        {attachment && (
          <div className="px-4 py-2 bg-[#0d1220] border-t border-white/10 flex items-center justify-between text-xs text-slate-300">
            <span className="truncate">
              Attached ({attachment.type}): {attachment.filename}
            </span>
            <button
              onClick={() => setAttachment(null)}
              className="text-slate-400 hover:text-white p-1 cursor-pointer"
              aria-label="Remove attachment"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="p-3.5 border-t border-white/10 glass-topbar flex items-center gap-2.5"
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*,audio/*,application/pdf"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            title="Attach image, video, audio, or PDF for .sticker, .stickerv, .setdp, .removebg, .stt"
            className="p-2.5 rounded-xl btn-3d-obsidian text-slate-300 hover:text-white cursor-pointer"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Try .md7t9, .apk WhatsApp, .imgneon Zohaib, .chreact on, .explain vv..."
            className="flex-1 px-3.5 py-2.5 rounded-xl glass-input text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/60 font-mono"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="px-4 py-2.5 rounded-xl glass-cta-btn text-white text-sm font-semibold disabled:opacity-40 flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            Send
          </button>
        </form>
      </div>

      {/* Right Identity & Quick-Test Panel */}
      <div className="xl:col-span-4 flex flex-col gap-5">
        <div className="scroll-3d-section p-5 rounded-2xl glass-panel space-y-4">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-white">
            <Terminal className="w-4 h-4 text-emerald-300" />
            <span>Simulated Sender Identity</span>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">WhatsApp Phone</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 rounded-xl glass-input text-sm text-white font-mono focus:outline-none focus:border-emerald-400/60"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Display Name</label>
            <input
              type="text"
              value={senderName}
              onChange={(e) => setSenderName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl glass-input text-sm text-white focus:outline-none focus:border-emerald-400/60"
            />
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Privileged owner/admin commands require an active Owner session in the top bar—names or phone edits alone cannot bypass server authorization.
          </p>
        </div>

        <div className="scroll-3d-section p-5 rounded-2xl glass-panel flex-1">
          <h3 className="text-sm font-semibold text-white mb-3">Quick-Fire Commands</h3>
          <div className="grid grid-cols-2 gap-2.5">
            {QUICK_COMMANDS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => sendMessage(q.cmd)}
                className="px-3 py-2 rounded-xl btn-3d-obsidian text-left text-xs font-medium text-emerald-100 hover:text-white truncate cursor-pointer"
                title={q.cmd}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
