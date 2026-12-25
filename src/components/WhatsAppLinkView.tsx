import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  KeyRound,
  Link2Off,
  Lock,
  Music,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wifi,
} from "lucide-react";
import { MobileAlertButton } from "./PWAControls";
import { showSystemBarNotification } from "../hooks/usePWA";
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
  mobileAlerts?: {
    notifPerm: NotificationPermission;
    alertsBusy: boolean;
    onEnable: () => Promise<{ ok: boolean; message: string }>;
  };
}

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

function formatStatusText(s: WaMdSessionState): string {
  switch (s.status) {
    case "connected":
      return `Connected (${s.connectedName || "WhatsApp"} · +${s.connectedPhone || ""})`;
    case "pairing_ready":
      return "Pairing Code Ready — Enter on Phone";
    case "qr_ready":
      return "QR Code Ready — Scan in Linked Devices";
    case "connecting":
      return "Connecting & Generating Code...";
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
  mobileAlerts,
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

  const [pairingPhone, setPairingPhone] = useState("");
  const [busy, setBusy] = useState(false);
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

  useEffect(() => {
    setServerWaLocked(waConnectLockedProp);
  }, [waConnectLockedProp]);

  const needsWaUnlock = serverWaLocked && !auth.token && !waUnlockToken;

  const upsertStoredSession = useCallback((entry: StoredBrowserSession) => {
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
            setAdminSessions(admData.sessions);
            const map: Record<string, WaMdSessionState> = {};
            for (const s of admData.sessions) map[s.sessionId] = s;
            setTrackedStates((prev) => ({ ...prev, ...map }));
          }
        }
      } else {
        setAdminSessions([]);
      }

      if (storedSessions.length > 0 && !needsWaUnlock) {
        const results = await Promise.all(
          storedSessions.map(async (item) => {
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
              if (!r.ok) return null;
              return (await r.json()) as WaMdSessionState;
            } catch {
              return null;
            }
          })
        );
        setTrackedStates((prev) => {
          const next = { ...prev };
          for (const st of results) {
            if (st) next[st.sessionId] = st;
          }
          return next;
        });
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [auth.token, needsWaUnlock, onAuthExpired, storedSessions, waUnlockToken]);

  const hasPendingPairing = useMemo(
    () =>
      Object.values(trackedStates).some(
        (s) => s.status === "connecting" || s.status === "pairing_ready" || s.status === "qr_ready"
      ),
    [trackedStates]
  );

  const prevStatusMapRef = useRef<Record<string, WaStatus>>({});

  useEffect(() => {
    const prev = prevStatusMapRef.current;
    const nextMap: Record<string, WaStatus> = {};
    for (const s of Object.values(trackedStates)) {
      nextMap[s.sessionId] = s.status;
      const before = prev[s.sessionId];
      if (before && before !== s.status) {
        if (s.status === "connected") {
          void showSystemBarNotification({
            title: "ALADDIN MD 7T9 · WhatsApp Online",
            body: `Device +${s.connectedPhone || s.sessionId.replace(/^n_/, "")} is connected 24/7.`,
            tag: `wa-state-${s.sessionId}`,
            type: "wa_connected",
          });
        } else if (s.status === "logged_out" || s.status === "error") {
          void showSystemBarNotification({
            title: `ALADDIN MD 7T9 · ${s.status === "logged_out" ? "Device Unlinked" : "Session Alert"}`,
            body: s.lastError || `Session ${s.sessionId.replace(/^n_/, "+")} status: ${s.status}.`,
            tag: `wa-state-${s.sessionId}`,
            type: "wa_disconnected",
          });
        }
      }
    }
    prevStatusMapRef.current = nextMap;
  }, [trackedStates]);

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
        byId.set(s.sessionId, s);
      }
    }
    for (const item of storedSessions) {
      const state = trackedStates[item.sessionId];
      if (state) {
        byId.set(item.sessionId, state);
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
  }, [adminSessions, auth.token, storedSessions, trackedStates]);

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
    const digits = pairingPhone.replace(/\D/g, "");
    if (digits.length < 10) {
      setNotice("Enter a valid WhatsApp number (e.g. 03113921794 or 923113921794).");
      return;
    }

    const normalized = digits.startsWith("0") && digits.length >= 10 ? `92${digits.slice(1)}` : digits;
    const expectedId = `n_${normalized}`;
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
        phoneLabel: normalized,
      });
      setTrackedStates((prev) => ({ ...prev, [session.sessionId]: session }));
      setActiveSessionId(session.sessionId);
      setPairingPhone("");

      if (session.lastError) {
        setNotice(session.lastError);
      } else if (!session.pairingCode && session.status !== "connected") {
        setNotice("Generating your ALD pairing code — it will appear below in a couple of seconds.");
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
    setBusy(true);
    setNotice("");
    const creds = storedSessions.find((s) => s.sessionId === sessionId);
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
      const data = await res.json();
      if (res.status === 423) {
        setServerWaLocked(true);
        setWaUnlockToken("");
        setNotice(data.error || "Connect WhatsApp requires the access password.");
        return;
      }
      if (!res.ok) {
        setNotice(data.error || "Failed to unlink session.");
        return;
      }
      if (logout) {
        removeStoredSession(sessionId);
        setTrackedStates((prev) => {
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
      } else {
        setTrackedStates((prev) => ({ ...prev, [sessionId]: data }));
      }
      setNotice(logout ? "Device unlinked & session cleared." : "Session paused.");
      fetchAllStatus();
    } finally {
      setBusy(false);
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
      {/* 3D Sea Green + Black Shadow Hero */}
      <div
        onMouseMove={handle3DTiltMove}
        onMouseLeave={handle3DTiltLeave}
        className="scroll-3d-section tilt-3d-surface rounded-2xl glass-panel glass-hero-sheen overflow-hidden grid grid-cols-1 md:grid-cols-12"
      >
        <div className="md:col-span-5 relative min-h-[200px] bg-[#010403] overflow-hidden">
          <img
            src={`/api/public/bot-image?v=${encodeURIComponent(botImgVersion)}`}
            alt="ALADDIN MD 7T9 Royal Emblem"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover float-3d-gentle"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#020605] via-transparent to-transparent md:bg-gradient-to-r md:from-transparent md:to-[#040e0b]" />
        </div>

        <div className="md:col-span-7 p-6 flex flex-col items-center justify-center text-center gap-4">
          <div className="flex flex-col items-center gap-2 max-w-xl mx-auto">
            <div className="flex items-center justify-center gap-2 text-xs font-semibold text-emerald-300">
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>ALADDIN MD 7T9 · Multi-Device 24/7 Cloud Engine</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-white leading-snug">
              Connect Unlimited WhatsApp Numbers — Fast ALD Pairing
            </h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Unlimited users can each link their own WhatsApp number independently and keep 24/7 automated replies, stacked .menu + Theme Song + Official Channel link, .down universal video downloader, .reactst status auto-react, free .igm AI art, and .sv status saver running 24/7.
            </p>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={fetchAllStatus}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-3d-obsidian text-xs font-semibold text-emerald-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Status
              </button>
              {mobileAlerts && (
                <MobileAlertButton
                  notifPerm={mobileAlerts.notifPerm}
                  alertsBusy={mobileAlerts.alertsBusy}
                  onEnable={mobileAlerts.onEnable}
                />
              )}
            </div>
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
            <span>Owner: MUSTAFA KING</span>
          </div>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-400/35 text-xs text-emerald-200 shadow-lg">
          {notice}
        </div>
      )}

      {/* Primary Workflow: Open Unlimited Multi-User ALD Number Pairing (or Lock Gate if Owner enables it) */}
      {needsWaUnlock ? (
        <div className="scroll-3d-section p-6 rounded-2xl glass-panel space-y-4 border-emerald-400/35">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl glass-card-3d flex items-center justify-center text-emerald-300 shrink-0 emerald-halo-pulse">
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
      <div className="scroll-3d-section p-6 rounded-2xl glass-panel space-y-4">
        <div className="flex flex-col items-center text-center gap-3">
          <div className="w-11 h-11 rounded-xl glass-card-3d flex items-center justify-center text-emerald-300 shrink-0 emerald-halo-pulse">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-semibold text-white">
              Add New WhatsApp Number (ALD Pairing Code)
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              Enter any WhatsApp number with country code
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

        <form onSubmit={startPairingCode} className="flex flex-col sm:flex-row gap-3 max-w-2xl mx-auto w-full">
          <input
            type="text"
            value={pairingPhone}
            onChange={(e) => setPairingPhone(e.target.value)}
            placeholder="03113921794 or 923113921794"
            className="flex-1 px-4 py-3 rounded-xl glass-input text-sm text-white font-mono text-center sm:text-left focus:outline-none focus:border-emerald-400/70"
          />
          <button
            type="submit"
            disabled={busy}
            className="px-6 py-3 rounded-xl glass-cta-btn text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {busy ? "Generating ALD Code..." : "Generate ALD Code"}
          </button>
        </form>

        <p className="text-[10px] text-slate-400 text-center leading-tight">
          unlimited users supported — your custom ALD code generates automatically below.
        </p>

        {activeSession?.status === "connecting" && !activeSession?.pairingCode && (
          <div className="p-5 rounded-2xl glass-card-3d border-emerald-400/35 text-center space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Connecting to WhatsApp Multi-Device &amp; generating ALD Pairing Code...</span>
            </div>
            <p className="text-xs text-slate-400">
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
          <div className="p-6 rounded-2xl glass-card-3d border-emerald-400/50 text-center space-y-3 emerald-halo-pulse">
            <div className="text-xs text-emerald-300 font-medium">
              ALADDIN MD 7T9 Pairing Code ({activeSession.sessionId.replace(/^n_/, "+")})
            </div>
            <div className="text-3xl sm:text-4xl font-mono font-bold tracking-[0.2em] text-white select-all tabular-nums">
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
          <div className="pt-4 border-t border-emerald-400/15 space-y-3">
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

      {/* Your Own Browser-Linked Devices (or All Sessions for Logged-In Owner Only) */}
      {visibleSessions.length > 0 && (
        <div className="scroll-3d-section p-6 rounded-2xl glass-panel space-y-4">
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
                            disabled={busy}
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
                        disabled={busy}
                        onClick={() => handleDisconnect(sess.sessionId, true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-3d-danger text-xs font-semibold text-red-200 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Link2Off className="w-3.5 h-3.5" />
                        Unlink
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
                        placeholder="Recipient phone (e.g. 03113921794)"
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

      {/* 3D Sea Green + Black Shadow About ALADDIN MD 7T9 Showcase */}
      <section className="scroll-3d-section p-6 rounded-2xl glass-about-3d space-y-5">
        <div className="flex flex-col items-center text-center gap-3 border-b border-emerald-400/15 pb-5 max-w-3xl mx-auto">
          <div className="text-xs font-semibold text-emerald-300 flex items-center justify-center gap-2">
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>About ALADDIN MD 7T9 · Team 7T9</span>
          </div>
          <h3 className="text-lg font-bold text-white">
            24/7 Cloud Multi-Device WhatsApp Automation
          </h3>
          <p className="text-xs text-slate-300 leading-relaxed">
            Built and maintained by Owner <strong className="text-white">MUSTAFA KING</strong>{" "}
            (Owner Contact:{" "}
            <span className="font-mono text-emerald-300">03113921794</span>). Unlimited WhatsApp numbers can link independently—sessions remain persisted on the server and keep replying 24/7 even when your browser is closed.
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
      <div className="scroll-3d-section p-5 rounded-2xl glass-panel border-emerald-400/25 space-y-2.5 text-center">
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
