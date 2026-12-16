import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  Globe2,
  KeyRound,
  Link2Off,
  Lock,
  Music,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Wifi,
} from "lucide-react";
import { handle3DTiltLeave, handle3DTiltMove } from "../utils/scroll3d";
import type { AuthState } from "../types/bot";

type WaStatus =
  | "disconnected"
  | "connecting"
  | "qr_ready"
  | "pairing_ready"
  | "connected"
  | "logged_out"
  | "error";

interface WaMdSessionState {
  sessionId: string;
  status: WaStatus;
  qrDataUrl: string | null;
  pairingCode: string | null;
  connectedPhone: string | null;
  connectedName: string | null;
  lastError: string | null;
  messagesHandled?: number;
  uptimeStartedAt?: string | null;
  updatedAt: string;
}

interface PublicSessionsOverview {
  totalSessions: number;
  connectedCount: number;
}

interface StoredBrowserSession {
  sessionId: string;
  clientToken: string;
  phoneLabel: string;
}

interface WhatsAppLinkViewProps {
  auth: AuthState;
  waConnectLocked?: boolean;
  onRefreshOverview?: () => void;
  onAuthenticated: (auth: AuthState) => void;
  onAuthExpired: () => void;
}

const COUNTRY_CODES: Array<{ code: string; label: string; example: string }> = [
  { code: "92", label: "Pakistan (+92)", example: "3113921794" },
  { code: "91", label: "India (+91)", example: "9876543210" },
  { code: "971", label: "UAE (+971)", example: "501234567" },
  { code: "966", label: "Saudi Arabia (+966)", example: "501234567" },
  { code: "44", label: "UK (+44)", example: "7700900123" },
  { code: "1", label: "USA / Canada (+1)", example: "4155550132" },
  { code: "880", label: "Bangladesh (+880)", example: "1712345678" },
  { code: "62", label: "Indonesia (+62)", example: "81234567890" },
  { code: "60", label: "Malaysia (+60)", example: "123456789" },
  { code: "90", label: "Turkey (+90)", example: "5012345678" },
  { code: "49", label: "Germany (+49)", example: "15123456789" },
  { code: "33", label: "France (+33)", example: "612345678" },
  { code: "234", label: "Nigeria (+234)", example: "8012345678" },
  { code: "20", label: "Egypt (+20)", example: "1001234567" },
  { code: "27", label: "South Africa (+27)", example: "821234567" },
  { code: "974", label: "Qatar (+974)", example: "33123456" },
  { code: "965", label: "Kuwait (+965)", example: "50123456" },
  { code: "968", label: "Oman (+968)", example: "92123456" },
  { code: "973", label: "Bahrain (+973)", example: "36123456" },
  { code: "61", label: "Australia (+61)", example: "412345678" },
  { code: "custom", label: "Other / Full Intl", example: "923113921794" },
];

const STORAGE_KEY = "aladdin_wa_sessions_v2";
const WA_UNLOCK_STORAGE_KEY = "aladdin_wa_unlock_token";

function loadStoredSessions(): StoredBrowserSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredBrowserSession =>
        Boolean(item && typeof item.sessionId === "string" && typeof item.clientToken === "string")
    );
  } catch {
    return [];
  }
}

function saveStoredSessions(list: StoredBrowserSession[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    // Ignore storage quota errors
  }
}

function buildFullWhatsAppDigits(countryCode: string, rawInput: string): string {
  const digits = rawInput.replace(/\D/g, "");
  if (!digits) return "";
  if (countryCode === "custom") {
    return digits.startsWith("00") ? digits.slice(2) : digits;
  }
  const strippedLeading = digits.replace(/^0+/, "");
  if (!strippedLeading) return "";
  if (strippedLeading.startsWith(countryCode) && strippedLeading.length >= countryCode.length + 7) {
    return strippedLeading;
  }
  return `${countryCode}${strippedLeading}`;
}

function formatStatusText(s: WaMdSessionState): string {
  switch (s.status) {
    case "connected":
      return `Connected (${s.connectedName || "WhatsApp"} · +${s.connectedPhone || ""})`;
    case "pairing_ready":
      return "ALADDIN Pairing Code Ready — Enter on Phone";
    case "qr_ready":
      return "QR Code Ready — Scan in Linked Devices";
    case "connecting":
      return "Connecting & Generating ALADDIN Code...";
    case "logged_out":
      return "Logged Out";
    case "error":
      return "Connection Error";
    default:
      return "Waiting / Disconnected";
  }
}

function formatUptime(startedAt?: string | null): string {
  if (!startedAt) return "0m";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export const WhatsAppLinkView: React.FC<WhatsAppLinkViewProps> = ({
  auth,
  waConnectLocked: waConnectLockedProp = false,
  onRefreshOverview,
  onAuthExpired,
}) => {
  const [storedSessions, setStoredSessions] = useState<StoredBrowserSession[]>(() =>
    loadStoredSessions()
  );
  const [trackedStates, setTrackedStates] = useState<Record<string, WaMdSessionState>>({});
  const [adminSessions, setAdminSessions] = useState<WaMdSessionState[]>([]);
  const [publicOverview, setPublicOverview] = useState<PublicSessionsOverview>({
    totalSessions: 0,
    connectedCount: 0,
  });
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    () => loadStoredSessions()[0]?.sessionId || null
  );

  const [countryCode, setCountryCode] = useState("92");
  const [pairingPhone, setPairingPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showQrFallback, setShowQrFallback] = useState(false);
  const [notice, setNotice] = useState("");
  const [botImgVersion, setBotImgVersion] = useState(() => String(Date.now()));
  const [serverWaLocked, setServerWaLocked] = useState<boolean>(waConnectLockedProp);
  const [waUnlockToken, setWaUnlockToken] = useState<string>(() => {
    try {
      return sessionStorage.getItem(WA_UNLOCK_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [waLockPasswordInput, setWaLockPasswordInput] = useState("");
  const [waLockBusy, setWaLockBusy] = useState(false);

  const [testTargetSessionId, setTestTargetSessionId] = useState<string | null>(null);
  const [testTo, setTestTo] = useState("");
  const [testMsg, setTestMsg] = useState(
    "Hello! ALADDIN MD 7T9 is live on your WhatsApp. Send .menu or .owner to test!"
  );

  const unlinkedBlockRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    setServerWaLocked(waConnectLockedProp);
  }, [waConnectLockedProp]);

  const needsWaUnlock = serverWaLocked && !auth.token && !waUnlockToken;
  const selectedCountry = useMemo(
    () => COUNTRY_CODES.find((c) => c.code === countryCode) || COUNTRY_CODES[0],
    [countryCode]
  );
  const fullNormalizedNumber = useMemo(
    () => buildFullWhatsAppDigits(countryCode, pairingPhone),
    [countryCode, pairingPhone]
  );

  const upsertStoredSession = useCallback((entry: StoredBrowserSession) => {
    unlinkedBlockRef.current.delete(entry.sessionId);
    setStoredSessions((prev) => {
      const filtered = prev.filter((s) => s.sessionId !== entry.sessionId);
      const next = [entry, ...filtered];
      saveStoredSessions(next);
      return next;
    });
  }, []);

  const removeStoredSession = useCallback((sessionId: string) => {
    setStoredSessions((prev) => {
      const next = prev.filter((s) => s.sessionId !== sessionId);
      saveStoredSessions(next);
      return next;
    });
  }, []);

  const isRecentlyUnlinked = useCallback((sessionId: string): boolean => {
    const until = unlinkedBlockRef.current.get(sessionId);
    if (!until) return false;
    if (Date.now() > until) {
      unlinkedBlockRef.current.delete(sessionId);
      return false;
    }
    return true;
  }, []);

  const fetchAllStatus = useCallback(async () => {
    try {
      const ovRes = await fetch("/api/whatsapp-md/sessions");
      if (ovRes.ok) {
        const ovData = (await ovRes.json()) as PublicSessionsOverview;
        setPublicOverview({
          totalSessions: Number(ovData.totalSessions || 0),
          connectedCount: Number(ovData.connectedCount || 0),
        });
      }

      if (auth.token) {
        const admRes = await fetch("/api/admin/whatsapp-md/status", {
          headers: { Authorization: `Bearer ${auth.token}` },
        });
        if (admRes.status === 401) {
          onAuthExpired();
        } else if (admRes.ok) {
          const admData = (await admRes.json()) as { sessions?: WaMdSessionState[] };
          if (Array.isArray(admData.sessions)) {
            const freshAdmin = admData.sessions.filter((s) => !isRecentlyUnlinked(s.sessionId));
            setAdminSessions(freshAdmin);
            const map: Record<string, WaMdSessionState> = {};
            for (const s of freshAdmin) map[s.sessionId] = s;
            setTrackedStates((prev) => {
              const next: Record<string, WaMdSessionState> = {};
              const adminIds = new Set(freshAdmin.map((s) => s.sessionId));
              for (const [k, v] of Object.entries(prev)) {
                if (!isRecentlyUnlinked(k) && (adminIds.has(k) || storedSessions.some((st) => st.sessionId === k))) {
                  next[k] = v;
                }
              }
              return { ...next, ...map };
            });
          }
        }
      } else {
        setAdminSessions([]);
      }

      if (storedSessions.length > 0 && !needsWaUnlock) {
        const staleIds: string[] = [];
        const results = await Promise.all(
          storedSessions.map(async (item) => {
            if (isRecentlyUnlinked(item.sessionId)) return null;
            try {
              const r = await fetch(`/api/whatsapp-md/sessions/${encodeURIComponent(item.sessionId)}`, {
                headers: {
                  "x-session-token": item.clientToken,
                  ...(waUnlockToken ? { "x-wa-unlock-token": waUnlockToken } : {}),
                  ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
                },
              });
              if (r.status === 423) {
                setServerWaLocked(true);
                setWaUnlockToken("");
                try {
                  sessionStorage.removeItem(WA_UNLOCK_STORAGE_KEY);
                } catch {
                  // ignore
                }
                return null;
              }
              if (r.status === 404) {
                staleIds.push(item.sessionId);
                return null;
              }
              if (!r.ok) return null;
              const parsed = (await r.json()) as WaMdSessionState;
              if (parsed.status === "logged_out") {
                staleIds.push(item.sessionId);
                return null;
              }
              return parsed;
            } catch {
              return null;
            }
          })
        );

        if (staleIds.length > 0) {
          setStoredSessions((prev) => {
            const next = prev.filter((s) => !staleIds.includes(s.sessionId));
            saveStoredSessions(next);
            return next;
          });
        }

        setTrackedStates((prev) => {
          const next = { ...prev };
          for (const deadId of staleIds) {
            delete next[deadId];
          }
          for (const st of results) {
            if (st && !isRecentlyUnlinked(st.sessionId)) {
              next[st.sessionId] = st;
            }
          }
          return next;
        });
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [auth.token, isRecentlyUnlinked, needsWaUnlock, onAuthExpired, storedSessions, waUnlockToken]);

  const hasPendingPairing = useMemo(
    () =>
      Object.values(trackedStates).some(
        (s) => s.status === "connecting" || s.status === "pairing_ready" || s.status === "qr_ready"
      ),
    [trackedStates]
  );

  useEffect(() => {
    fetchAllStatus();
    const timer = setInterval(fetchAllStatus, hasPendingPairing ? 1000 : 2500);
    return () => clearInterval(timer);
  }, [fetchAllStatus, hasPendingPairing]);

  useEffect(() => {
    fetch("/api/public/overview")
      .then((r) => r.json())
      .then((d) => {
        if (d?.botImageVersion) setBotImgVersion(String(d.botImageVersion));
        if (typeof d?.waConnectLocked === "boolean") {
          setServerWaLocked(d.waConnectLocked);
        }
      })
      .catch(() => {});
  }, []);

  async function handleUnlockWaConnect(e: React.FormEvent) {
    e.preventDefault();
    if (!waLockPasswordInput.trim()) return;
    setWaLockBusy(true);
    setNotice("");
    try {
      const res = await fetch("/api/public/wa-connect/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: waLockPasswordInput.trim() }),
      });
      const out = await res.json();
      if (!res.ok || !out.unlockToken) {
        setNotice(out.error || "Incorrect Connect WhatsApp password.");
        return;
      }
      setWaUnlockToken(out.unlockToken);
      try {
        sessionStorage.setItem(WA_UNLOCK_STORAGE_KEY, out.unlockToken);
      } catch {
        // ignore
      }
      setWaLockPasswordInput("");
      setNotice("Connect WhatsApp unlocked! You can now pair your number.");
      onRefreshOverview?.();
      fetchAllStatus();
    } catch {
      setNotice("Failed to verify Connect WhatsApp password.");
    } finally {
      setWaLockBusy(false);
    }
  }

  const visibleSessions = useMemo(() => {
    const byId = new Map<string, WaMdSessionState>();
    if (auth.token) {
      for (const s of adminSessions) {
        if (!isRecentlyUnlinked(s.sessionId) && s.status !== "logged_out") {
          byId.set(s.sessionId, s);
        }
      }
    }
    for (const item of storedSessions) {
      if (isRecentlyUnlinked(item.sessionId)) continue;
      const state = trackedStates[item.sessionId];
      if (state) {
        if (state.status !== "logged_out") {
          byId.set(item.sessionId, state);
        }
      } else {
        byId.set(item.sessionId, {
          sessionId: item.sessionId,
          status: "disconnected",
          qrDataUrl: null,
          pairingCode: null,
          connectedPhone: item.phoneLabel || null,
          connectedName: null,
          lastError: null,
          updatedAt: new Date().toISOString(),
        });
      }
    }
    return Array.from(byId.values());
  }, [adminSessions, auth.token, isRecentlyUnlinked, storedSessions, trackedStates]);

  const activeSession = useMemo(() => {
    if (activeSessionId) {
      const found = visibleSessions.find((s) => s.sessionId === activeSessionId);
      if (found) return found;
    }
    return (
      visibleSessions.find((s) => s.pairingCode || s.qrDataUrl) ||
      visibleSessions[0] ||
      null
    );
  }, [activeSessionId, visibleSessions]);

  async function startPairingCode(e: React.FormEvent) {
    e.preventDefault();
    const digits = fullNormalizedNumber;
    if (digits.length < 10 || digits.length > 15) {
      setNotice("Select your country code and enter a valid WhatsApp number.");
      return;
    }

    const expectedId = `n_${digits}`;
    const existingCreds = storedSessions.find((s) => s.sessionId === expectedId);

    setBusy(true);
    setNotice("");
    setShowQrFallback(false);
    try {
      const res = await fetch("/api/whatsapp-md/connect", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(waUnlockToken ? { "x-wa-unlock-token": waUnlockToken } : {}),
          ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        },
        body: JSON.stringify({
          pairingPhone: digits,
          sessionId: expectedId,
          clientToken: existingCreds?.clientToken,
          resetSession: true,
        }),
      });
      const data = await res.json();
      if (res.status === 423) {
        setServerWaLocked(true);
        setWaUnlockToken("");
        try {
          sessionStorage.removeItem(WA_UNLOCK_STORAGE_KEY);
        } catch {
          // ignore
        }
        setNotice(data.error || "Connect WhatsApp requires the access password.");
        return;
      }
      if (!res.ok) {
        setNotice(data.error || "Pairing code request failed.");
        return;
      }

      const session = data.session as WaMdSessionState;
      const clientToken = String(data.clientToken || existingCreds?.clientToken || "");
      upsertStoredSession({
        sessionId: session.sessionId,
        clientToken,
        phoneLabel: digits,
      });
      setTrackedStates((prev) => ({ ...prev, [session.sessionId]: session }));
      setActiveSessionId(session.sessionId);
      setPairingPhone("");

      if (session.lastError) {
        setNotice(session.lastError);
      } else if (!session.pairingCode && session.status !== "connected") {
        setNotice("Generating your ALADDIN pairing code — it will appear below in a couple of seconds.");
      }
    } catch {
      setNotice("Error connecting to the server for pairing code generation.");
    } finally {
      setBusy(false);
    }
  }

  async function startQrLink() {
    setBusy(true);
    setNotice("");
    try {
      const res = await fetch("/api/whatsapp-md/connect", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(waUnlockToken ? { "x-wa-unlock-token": waUnlockToken } : {}),
          ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        },
        body: JSON.stringify({ resetSession: true }),
      });
      const data = await res.json();
      if (res.status === 423) {
        setServerWaLocked(true);
        setWaUnlockToken("");
        setNotice(data.error || "Connect WhatsApp requires the access password.");
        return;
      }
      if (!res.ok) {
        setNotice(data.error || "Failed to generate QR code.");
        return;
      }
      const session = data.session as WaMdSessionState;
      const clientToken = String(data.clientToken || "");
      upsertStoredSession({
        sessionId: session.sessionId,
        clientToken,
        phoneLabel: "QR Device",
      });
      setTrackedStates((prev) => ({ ...prev, [session.sessionId]: session }));
      setActiveSessionId(session.sessionId);
    } catch {
      setNotice("Failed to start QR pairing.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect(sessionId: string, logout = true) {
    setUnlinkingId(sessionId);
    setNotice("");
    const creds = storedSessions.find((s) => s.sessionId === sessionId);

    if (logout) {
      unlinkedBlockRef.current.set(sessionId, Date.now() + 8000);
      removeStoredSession(sessionId);
      setAdminSessions((prev) => prev.filter((s) => s.sessionId !== sessionId));
      setTrackedStates((prev) => {
        const next = { ...prev };
        delete next[sessionId];
        return next;
      });
      if (activeSessionId === sessionId) {
        setActiveSessionId(null);
      }
      if (testTargetSessionId === sessionId) {
        setTestTargetSessionId(null);
      }
    }

    try {
      const res = await fetch(`/api/whatsapp-md/sessions/${encodeURIComponent(sessionId)}/disconnect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(creds?.clientToken ? { "x-session-token": creds.clientToken } : {}),
          ...(waUnlockToken ? { "x-wa-unlock-token": waUnlockToken } : {}),
          ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        },
        body: JSON.stringify({ logout, clientToken: creds?.clientToken }),
      });
      if (res.status === 423) {
        setServerWaLocked(true);
        setWaUnlockToken("");
        setNotice("Connect WhatsApp requires the access password.");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 404) {
        setNotice(data.error || "Session removed from your device list.");
      } else {
        setNotice(logout ? "Number unlinked & removed cleanly." : "Session paused.");
      }
      onRefreshOverview?.();
      void fetchAllStatus();
    } catch {
      setNotice("Number removed from your device list.");
    } finally {
      setUnlinkingId(null);
    }
  }

  async function handleReconnect(sessionId: string) {
    setBusy(true);
    setNotice("");
    const creds = storedSessions.find((s) => s.sessionId === sessionId);
    try {
      const res = await fetch("/api/whatsapp-md/connect", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(waUnlockToken ? { "x-wa-unlock-token": waUnlockToken } : {}),
          ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        },
        body: JSON.stringify({
          sessionId,
          clientToken: creds?.clientToken,
          resetSession: false,
        }),
      });
      const data = await res.json();
      if (res.status === 423) {
        setServerWaLocked(true);
        setWaUnlockToken("");
        setNotice(data.error || "Connect WhatsApp requires the access password.");
        return;
      }
      if (!res.ok) {
        setNotice(data.error || "Failed to reconnect session.");
        return;
      }
      if (data.session) {
        setTrackedStates((prev) => ({ ...prev, [sessionId]: data.session }));
      }
      setNotice("Reconnecting your saved WhatsApp session in the background...");
      fetchAllStatus();
    } catch {
      setNotice("Network error while trying to reconnect.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTestSend(e: React.FormEvent, sessionId: string) {
    e.preventDefault();
    setNotice("");
    const creds = storedSessions.find((s) => s.sessionId === sessionId);
    const res = await fetch(`/api/whatsapp-md/sessions/${encodeURIComponent(sessionId)}/test-send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(creds?.clientToken ? { "x-session-token": creds.clientToken } : {}),
        ...(waUnlockToken ? { "x-wa-unlock-token": waUnlockToken } : {}),
        ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
      },
      body: JSON.stringify({
        to: testTo,
        message: testMsg,
        clientToken: creds?.clientToken,
      }),
    });
    const out = await res.json();
    setNotice(res.ok ? "Test message sent directly to WhatsApp!" : out.error || "Send failed.");
  }

  function copyCode(sessionId: string, code: string) {
    navigator.clipboard.writeText(code.replace(/-/g, ""));
    setCopiedId(sessionId);
    setTimeout(() => setCopiedId(null), 2000);
  }

  return (
    <div className="space-y-6 max-w-5xl w-full mx-auto">
      {/* Heavy-Duty Armored Hero */}
      <div
        onMouseMove={handle3DTiltMove}
        onMouseLeave={handle3DTiltLeave}
        className="scroll-3d-section is-in-view tilt-3d-surface rounded-2xl glass-panel glass-hero-sheen overflow-hidden grid grid-cols-1 md:grid-cols-12"
      >
        <div className="md:col-span-5 relative min-h-[210px] bg-[#020504]/60 overflow-hidden">
          <img
            src={`/api/public/bot-image?v=${encodeURIComponent(botImgVersion)}`}
            alt="ALADDIN MD 7T9 Royal Emblem"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover float-3d-gentle"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#030a07]/85 via-transparent to-transparent md:bg-gradient-to-r md:from-transparent md:to-[#06120d]/85 pointer-events-none" />
        </div>

        <div className="md:col-span-7 p-6 flex flex-col items-center justify-center text-center gap-4">
          <div className="flex flex-col items-center gap-2 max-w-xl mx-auto">
            <div className="text-xs font-semibold text-emerald-300">
              ALADDIN MD 7T9 · Multi-Device Cloud Engine
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-white leading-snug">
              Connect Unlimited WhatsApp Numbers — Fast ALADDIN Pairing
            </h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Unlimited users can each link their own WhatsApp number independently and keep 24/7 automated replies, stacked .menu + Theme Song + Official Channel link, .down universal video downloader, .reactst status auto-react, free .igm AI art, and .sv status saver running 24/7.
            </p>
            <button
              type="button"
              onClick={fetchAllStatus}
              className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-3d-obsidian text-xs font-semibold text-emerald-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Status
            </button>
          </div>

          <div className="w-full pt-3 border-t border-emerald-400/15 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-300 tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
              <Wifi className="w-3.5 h-3.5" />
              Connected Devices: {publicOverview.connectedCount}
            </span>
            <span>Total Sessions: {publicOverview.totalSessions}</span>
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <ShieldCheck className="w-3.5 h-3.5 text-teal-300" />
              Unlimited Users · Private Numbers
            </span>
            <span>Owners: LAIBA QUEEN · MUSTAFA KING</span>
          </div>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-400/35 text-xs text-emerald-200 shadow-lg">
          {notice}
        </div>
      )}

      {/* Primary Workflow: Country Code + ALADDIN Pairing */}
      {needsWaUnlock ? (
        <div className="scroll-3d-section is-in-view p-6 rounded-2xl glass-panel space-y-4 border-emerald-400/35">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl glass-card-3d flex items-center justify-center text-emerald-300 shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                Connect WhatsApp is Password Protected
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">
                Enter the Connect WhatsApp access password set by the Owner to pair your number.
              </p>
            </div>
          </div>
          <form onSubmit={handleUnlockWaConnect} className="flex flex-col sm:flex-row gap-3">
            <input
              type="password"
              value={waLockPasswordInput}
              onChange={(e) => setWaLockPasswordInput(e.target.value)}
              placeholder="Enter Connect WhatsApp password..."
              required
              className="flex-1 px-4 py-3 rounded-xl glass-input text-sm text-white font-mono focus:outline-none focus:border-emerald-400/70"
            />
            <button
              type="submit"
              disabled={waLockBusy}
              className="px-6 py-3 rounded-xl glass-cta-btn text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {waLockBusy ? "Unlocking..." : "Unlock Connect WhatsApp"}
            </button>
          </form>
        </div>
      ) : (
        <div className="scroll-3d-section is-in-view p-6 rounded-2xl glass-panel space-y-4">
          <div className="flex flex-col items-center text-center gap-3">
            <div className="w-11 h-11 rounded-xl glass-card-3d flex items-center justify-center text-emerald-300 shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-semibold text-white">
                Add New WhatsApp Number (ALADDIN Pairing Code)
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">
                Select your country code and enter your WhatsApp phone number
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowQrFallback((s) => !s)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl btn-3d-obsidian text-xs font-medium text-emerald-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              {showQrFallback ? "Hide QR Option" : "QR Option"}
            </button>
          </div>

          <form onSubmit={startPairingCode} className="space-y-2.5 max-w-3xl mx-auto w-full">
            <div className="flex flex-col sm:flex-row gap-2.5 w-full">
              <div className="relative sm:w-56 shrink-0">
                <Globe2 className="w-4 h-4 text-emerald-300 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  aria-label="Select country code"
                  className="w-full h-full pl-9 pr-3 py-3 rounded-xl glass-input text-xs sm:text-sm text-white font-medium focus:outline-none focus:border-emerald-400/70 cursor-pointer"
                >
                  {COUNTRY_CODES.map((c) => (
                    <option key={c.code} value={c.code} className="bg-[#04100c] text-white">
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <input
                type="tel"
                value={pairingPhone}
                onChange={(e) => setPairingPhone(e.target.value)}
                placeholder={`e.g. ${selectedCountry.example}`}
                className="flex-1 px-4 py-3 rounded-xl glass-input text-sm text-white font-mono text-center sm:text-left focus:outline-none focus:border-emerald-400/70"
              />

              <button
                type="submit"
                disabled={busy}
                className="px-6 py-3 rounded-xl glass-cta-btn text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {busy ? "Generating ALADDIN Code..." : "Generate ALADDIN Code"}
              </button>
            </div>

            {fullNormalizedNumber.length >= 6 && (
              <div className="text-center text-xs text-emerald-300/90 font-mono tabular-nums">
                Target Number: +{fullNormalizedNumber}
              </div>
            )}
          </form>

          <p className="text-[11px] text-slate-400 text-center leading-tight">
            Unlimited users supported — your custom ALADDIN pairing code appears automatically below.
          </p>

          {activeSession?.status === "connecting" && !activeSession?.pairingCode && (
            <div className="p-5 rounded-2xl glass-card-3d border-emerald-400/35 text-center space-y-2">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>Connecting to WhatsApp Multi-Device &amp; generating ALADDIN Pairing Code...</span>
              </div>
              <p className="text-xs text-slate-400 tabular-nums">
                Session {activeSession.sessionId.replace(/^n_/, "+")} — code will appear automatically within a few seconds.
              </p>
            </div>
          )}

          {activeSession?.status === "error" && !activeSession?.pairingCode && activeSession?.lastError && (
            <div className="p-4 rounded-2xl bg-red-950/40 border border-red-500/35 text-xs text-red-200 space-y-2">
              <div className="font-semibold text-red-300">Pairing Notice</div>
              <p>{activeSession.lastError}</p>
            </div>
          )}

          {activeSession?.pairingCode && (
            <div className="p-6 rounded-2xl glass-card-3d border-emerald-400/50 text-center space-y-3">
              <div className="text-xs text-emerald-300 font-medium">
                ALADDIN MD 7T9 Pairing Code ({activeSession.sessionId.replace(/^n_/, "+")})
              </div>
              <div className="text-3xl sm:text-4xl font-mono font-bold tracking-[0.18em] text-white select-all tabular-nums">
                {activeSession.pairingCode}
              </div>
              <button
                type="button"
                onClick={() => copyCode(activeSession.sessionId, activeSession.pairingCode!)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl glass-cta-btn text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedId === activeSession.sessionId ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === activeSession.sessionId ? "Copied!" : "Copy Code"}
              </button>
              <div className="pt-2 text-xs text-slate-300 space-y-1">
                <p>
                  1. Open WhatsApp on your phone &rarr; <strong>Linked Devices</strong> &rarr;{" "}
                  <strong>Link a Device</strong>
                </p>
                <p>
                  2. Tap <strong>&ldquo;Link with phone number instead&rdquo;</strong> at the bottom
                  and enter this pairing code
                </p>
              </div>
            </div>
          )}

          {showQrFallback && (
            <div className="pt-4 border-t border-emerald-400/15 space-y-3 text-center">
              <button
                type="button"
                disabled={busy}
                onClick={startQrLink}
                className="px-4 py-2 rounded-xl btn-3d-obsidian text-xs font-semibold text-slate-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                Generate QR Code Session
              </button>
              {activeSession?.qrDataUrl && (
                <div className="p-3 rounded-xl bg-white inline-block shadow-xl">
                  <img
                    src={activeSession.qrDataUrl}
                    alt="WhatsApp QR Code"
                    className="w-52 h-52"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Linked Devices List — Instant Unlink Removal */}
      {visibleSessions.length > 0 && (
        <div className="scroll-3d-section is-in-view p-6 rounded-2xl glass-panel space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-sm font-semibold text-white">
              {auth.token ? "All Active Multi-Device Sessions (Owner View)" : "Your Linked WhatsApp Devices"}
            </h3>
            <span className="text-xs text-slate-400 tabular-nums">
              {visibleSessions.length} session(s)
            </span>
          </div>

          <div className="space-y-3">
            {visibleSessions.map((sess) => {
              const isConnected = sess.status === "connected";
              const isTesting = testTargetSessionId === sess.sessionId;
              const isUnlinking = unlinkingId === sess.sessionId;
              return (
                <div
                  key={sess.sessionId}
                  className="p-4 rounded-xl glass-card-3d space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl glass-input flex items-center justify-center text-emerald-300 shrink-0">
                        <Smartphone className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">
                          {sess.connectedName || sess.sessionId.replace(/^n_/, "+")}
                        </div>
                        <div className="text-xs text-slate-300 font-mono truncate">
                          {formatStatusText(sess)}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-1 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
                          <span>Messages: {sess.messagesHandled ?? 0}</span>
                          {sess.uptimeStartedAt && (
                            <span>Uptime: {formatUptime(sess.uptimeStartedAt)}</span>
                          )}
                          <span>Session: {sess.sessionId}</span>
                        </div>
                        {sess.lastError && (
                          <div className="text-xs text-emerald-300 mt-1">{sess.lastError}</div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {sess.pairingCode && (
                        <button
                          type="button"
                          onClick={() => setActiveSessionId(sess.sessionId)}
                          className="px-3.5 py-2 rounded-xl btn-3d-obsidian text-xs font-semibold text-emerald-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Show Code
                        </button>
                      )}
                      {!isConnected &&
                        sess.status !== "connecting" &&
                        sess.status !== "logged_out" &&
                        !sess.pairingCode && (
                          <button
                            type="button"
                            disabled={busy || isUnlinking}
                            onClick={() => handleReconnect(sess.sessionId)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-3d-obsidian text-xs font-semibold text-emerald-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Reconnect
                          </button>
                        )}
                      {isConnected && (
                        <button
                          type="button"
                          onClick={() =>
                            setTestTargetSessionId(isTesting ? null : sess.sessionId)
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-3d-obsidian text-xs font-semibold text-slate-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Test Send
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy || isUnlinking}
                        onClick={() => handleDisconnect(sess.sessionId, true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-3d-danger text-xs font-semibold text-red-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <Link2Off className="w-3.5 h-3.5" />
                        {isUnlinking ? "Removing..." : "Unlink"}
                      </button>
                    </div>
                  </div>

                  {isConnected && isTesting && (
                    <form
                      onSubmit={(e) => handleTestSend(e, sess.sessionId)}
                      className="pt-3 border-t border-white/10 grid grid-cols-1 md:grid-cols-3 gap-2.5"
                    >
                      <input
                        type="text"
                        value={testTo}
                        onChange={(e) => setTestTo(e.target.value)}
                        required
                        placeholder="Recipient phone (e.g. 923113921794)"
                        className="px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                      />
                      <input
                        type="text"
                        value={testMsg}
                        onChange={(e) => setTestMsg(e.target.value)}
                        required
                        className="px-3 py-2 rounded-xl glass-input text-xs text-white"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Send Now
                      </button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* About ALADDIN MD 7T9 Showcase */}
      <section className="scroll-3d-section is-in-view p-6 rounded-2xl glass-about-3d space-y-5">
        <div className="flex flex-col items-center text-center gap-3 border-b border-emerald-400/15 pb-5 max-w-3xl mx-auto">
          <div className="text-xs font-semibold text-emerald-300">
            About ALADDIN MD 7T9 · Team 7T9
          </div>
          <h3 className="text-lg font-bold text-white">
            24/7 Cloud Multi-Device WhatsApp Automation
          </h3>
          <p className="text-xs text-slate-300 leading-relaxed">
            Built and maintained by Owners <strong className="text-white">LAIBA QUEEN</strong> &amp;{" "}
            <strong className="text-white">MUSTAFA KING</strong> (Owner Contact:{" "}
            <span className="font-mono text-emerald-300">03113921794</span>). Unlimited WhatsApp numbers can link independently—sessions remain persisted on the server and keep replying 24/7.
          </p>
          <a
            href="https://whatsapp.com/channel/0029Vb9N5UCKwqSWWvDP393X"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl glass-cta-btn text-xs font-semibold text-white whitespace-nowrap shrink-0"
          >
            <span>Official Channel</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div
            onMouseMove={handle3DTiltMove}
            onMouseLeave={handle3DTiltLeave}
            className="p-4 rounded-xl glass-card-3d tilt-3d-surface space-y-2"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <Clock className="w-4 h-4 shrink-0" />
              <span>Always-On 24/7 Engine</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              WhatsApp Linked Device credentials persist on disk and auto-reconnect with a watchdog
              loop—including <code>.reactst on</code> auto status reactions &amp; <code>.alwayson on</code>.
            </p>
          </div>

          <div
            onMouseMove={handle3DTiltMove}
            onMouseLeave={handle3DTiltLeave}
            className="p-4 rounded-xl glass-card-3d tilt-3d-surface space-y-2"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <Lock className="w-4 h-4 shrink-0" />
              <span>Unlimited Private Users</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Every user links their own device in isolation. Connected phone numbers stay hidden,
              and command code, menu editing, and logs require the Owner Passcode.
            </p>
          </div>

          <div
            onMouseMove={handle3DTiltMove}
            onMouseLeave={handle3DTiltLeave}
            className="p-4 rounded-xl glass-card-3d tilt-3d-surface space-y-2"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <Music className="w-4 h-4 shrink-0" />
              <span>Music, Video &amp; 130+ Tools</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Download any video via <code>.down &lt;url&gt;</code> (TikTok/YT/IG/FB), stream songs via{" "}
              <code>.song</code> &amp; <code>.menu</code>, generate free <code>.igm</code> AI art, and save statuses via <code>.sv</code>.
            </p>
          </div>

          <div
            onMouseMove={handle3DTiltMove}
            onMouseLeave={handle3DTiltLeave}
            className="p-4 rounded-xl glass-card-3d tilt-3d-surface space-y-2"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <Cpu className="w-4 h-4 shrink-0" />
              <span>Live Code &amp; Menu Control</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Owners can write live custom JavaScript commands (auto-added to <code>.menu</code>) and
              update the global WhatsApp menu layout instantaneously without restarts.
            </p>
          </div>
        </div>
      </section>

      {/* Usage & 24/7 Guide */}
      <div className="scroll-3d-section is-in-view p-5 rounded-2xl glass-panel border-emerald-400/25 space-y-2.5 text-center">
        <div className="flex items-center justify-center gap-2 text-sm font-semibold text-emerald-300">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>ALADDIN MD 7T9 · Multi-Device 24/7 Mode &amp; Owner Support (03113921794)</span>
        </div>
        <div className="text-xs text-slate-300 space-y-1.5 leading-relaxed max-w-3xl mx-auto">
          <p>
            <strong>Privacy Protected:</strong> Connected users&apos; phone numbers are never shown
            publicly — only total active device counts are displayed, and the control panel is
            protected by the Owner Passcode.
          </p>
          <p>
            <strong>Active Features 24/7:</strong> <code>.menu</code> delivers the stacked command
            menu with banner image, theme Phonk song, and Official Channel button, alongside{" "}
            <code>.down</code>, <code>.reactst on</code>, <code>.igm</code>, <code>.sv</code>,{" "}
            <code>.alwayson on</code>, <code>.antilink on</code>, <code>.antidelete on</code>, and{" "}
            <code>.antionce on</code>.
          </p>
        </div>
      </div>
    </div>
  );
};
