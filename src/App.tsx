import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  Bell,
  BookOpen,
  Command,
  Cpu,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Megaphone,
  Radio,
  Settings,
  Shield,
  ShieldAlert,
  Smartphone,
  Terminal,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { AdminDashboardView, type AdminSubTab } from "./components/AdminDashboardView";
import { AuthGate } from "./components/AuthGate";
import { BotConsoleView } from "./components/BotConsoleView";
import { CommandCatalogView } from "./components/CommandCatalogView";
import { JarvisAiView } from "./components/JarvisAiView";
import { MediaStudioView } from "./components/MediaStudioView";
import {
  MobileAlertButton,
  OfflineIndicator,
  PWAInstallButton,
} from "./components/PWAControls";
import { SetupDeployView } from "./components/SetupDeployView";
import { WhatsAppLinkView } from "./components/WhatsAppLinkView";
import { showSystemBarNotification, usePWA } from "./hooks/usePWA";
import { useGlobalScroll3D } from "./utils/scroll3d";
import type { AuthState, PublicOverview } from "./types/bot";
import ownerCrest from "./assets/images/mustafa_owner_crest_1796843966129.jpg";

type ActiveView =
  | "wa_link"
  | "console"
  | "media"
  | "catalog"
  | "deploy"
  | "admin_overview"
  | "admin_users"
  | "admin_groups"
  | "admin_custom"
  | "admin_broadcasts"
  | "admin_diagnostics"
  | "admin_jarvis"
  | "admin_settings";

export default function App() {
  const [view, setView] = useState<ActiveView>("wa_link");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [overview, setOverview] = useState<PublicOverview | null>(null);
  const [pendingCmd, setPendingCmd] = useState<string | undefined>(undefined);
  const [auth, setAuth] = useState<AuthState>({
    token: null,
    role: null,
    label: null,
  });
  const [liveToast, setLiveToast] = useState<{
    title: string;
    body: string;
    severity: string;
  } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshOverview = () => {
    fetch("/api/public/overview")
      .then((r) => r.json())
      .then((d) => setOverview(d))
      .catch(() => {});
  };

  useGlobalScroll3D(view);
  const pwa = usePWA(auth.token);

  useEffect(() => {
    refreshOverview();
    const timer = setInterval(refreshOverview, 15000);
    const onFocus = () => refreshOverview();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [view]);

  useEffect(() => {
    if (!auth.token) return;
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(auth.token || "")}`;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data || "{}")) as {
            type?: string;
            data?: { id?: number; type?: string; title?: string; body?: string; severity?: string };
          };
          window.dispatchEvent(new CustomEvent("aladdin:realtime", { detail: parsed }));
          if (parsed.type === "settings:updated") {
            refreshOverview();
          }
          if (parsed.type === "notification:created" && parsed.data?.title) {
            refreshOverview();
            setLiveToast({
              title: parsed.data.title,
              body: parsed.data.body || "",
              severity: parsed.data.severity || "info",
            });
            void showSystemBarNotification({
              title: parsed.data.title,
              body: parsed.data.body || "Live ALADDIN MD 7T9 update",
              tag: `aladdin-${parsed.data.id || parsed.data.type || "event"}`,
              type: parsed.data.type || "info",
            });
            if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
            toastTimerRef.current = setTimeout(() => setLiveToast(null), 5000);
          }
        } catch {
          // Ignore malformed WS message
        }
      };
      ws.onclose = () => {
        if (!closed) {
          reconnectTimer = setTimeout(connect, 4000);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      try {
        ws?.close();
      } catch {
        // Ignore WS close error
      }
    };
  }, [auth.token]);

  async function handleLogout() {
    if (auth.token) {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { Authorization: `Bearer ${auth.token}` },
      }).catch(() => {});
    }
    setAuth({ token: null, role: null, label: null });
    setView("wa_link");
  }

  function handleRunFromCatalog(cmd: string) {
    setPendingCmd(cmd);
    setView("console");
  }

  const navItems: Array<{
    id: ActiveView;
    label: string;
    icon: React.ReactNode;
    group: "WhatsApp Access" | "Protected Workspace" | "Owner Control Panel";
    requiresAuth: boolean;
  }> = [
    {
      id: "wa_link",
      label: "Connect WhatsApp",
      icon: <Smartphone className="w-4 h-4" />,
      group: "WhatsApp Access",
      requiresAuth: false,
    },
    {
      id: "console",
      label: "Bot Console",
      icon: <Terminal className="w-4 h-4" />,
      group: "Protected Workspace",
      requiresAuth: true,
    },
    {
      id: "media",
      label: "Media Studio",
      icon: <Wand2 className="w-4 h-4" />,
      group: "Protected Workspace",
      requiresAuth: true,
    },
    {
      id: "catalog",
      label: "Command Matrix",
      icon: <Command className="w-4 h-4" />,
      group: "Protected Workspace",
      requiresAuth: true,
    },
    {
      id: "deploy",
      label: "WhatsApp & Deploy",
      icon: <BookOpen className="w-4 h-4" />,
      group: "Protected Workspace",
      requiresAuth: true,
    },
    {
      id: "admin_overview",
      label: "Overview & Stats",
      icon: <LayoutDashboard className="w-4 h-4" />,
      group: "Owner Control Panel",
      requiresAuth: true,
    },
    {
      id: "admin_users",
      label: "Users & VIP",
      icon: <Users className="w-4 h-4" />,
      group: "Owner Control Panel",
      requiresAuth: true,
    },
    {
      id: "admin_groups",
      label: "Groups & Privacy",
      icon: <Shield className="w-4 h-4" />,
      group: "Owner Control Panel",
      requiresAuth: true,
    },
    {
      id: "admin_custom",
      label: "Custom Commands",
      icon: <Activity className="w-4 h-4" />,
      group: "Owner Control Panel",
      requiresAuth: true,
    },
    {
      id: "admin_broadcasts",
      label: "Broadcasts & Logs",
      icon: <Megaphone className="w-4 h-4" />,
      group: "Owner Control Panel",
      requiresAuth: true,
    },
    {
      id: "admin_diagnostics",
      label: "Bot Health & Risk Audit",
      icon: <ShieldAlert className="w-4 h-4" />,
      group: "Owner Control Panel",
      requiresAuth: true,
    },
    {
      id: "admin_jarvis",
      label: "JARVIS AI 7T9",
      icon: <Cpu className="w-4 h-4" />,
      group: "Owner Control Panel",
      requiresAuth: true,
    },
    {
      id: "admin_settings",
      label: "Bot Settings",
      icon: <Settings className="w-4 h-4" />,
      group: "Owner Control Panel",
      requiresAuth: true,
    },
  ];

  const adminSubTabMap: Partial<Record<ActiveView, AdminSubTab>> = {
    admin_overview: "overview",
    admin_users: "users",
    admin_groups: "groups",
    admin_custom: "custom",
    admin_broadcasts: "broadcasts",
    admin_diagnostics: "diagnostics",
    admin_settings: "settings",
  };

  const activeItem = navItems.find((n) => n.id === view);
  const activeTitle = activeItem?.label || "Connect WhatsApp";
  const isLockedView = view !== "wa_link" && !auth.token;

  return (
    <div
      data-theme={overview?.themePreset || "sea_green_shadow"}
      className="sea-ambient-stage min-h-screen text-[#ecfdf5] flex relative"
    >
      <div className="scroll-depth-bar" aria-hidden="true" />
      <div className="sea-ambient-aura" aria-hidden="true" />
      {/* Desktop Sidebar */}
      <aside className="relative z-10 hidden lg:flex lg:w-64 lg:flex-col glass-shell border-r border-emerald-400/15 shrink-0">
        <div className="p-5 border-b border-white/10 flex items-center gap-3">
          <img
            src={`/api/public/bot-image?avatar=1&v=${encodeURIComponent(overview?.botImageVersion || "1")}`}
            alt="ALADDIN MD 7T9"
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded-xl object-cover border border-white/15 shrink-0 shadow-lg"
          />
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight text-white truncate">
              {overview?.botName || "ALADDIN MD 7T9"}
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {overview?.ownerName || "MUSTAFA KING"}
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-5 overflow-y-auto">
          {(["WhatsApp Access", "Protected Workspace", "Owner Control Panel"] as const).map(
            (group) => (
              <div key={group} className="space-y-1">
                <div className="px-3 py-1.5 text-[11px] font-medium text-slate-500">
                  {group}
                </div>
                {navItems
                  .filter((i) => i.group === group)
                  .map((item) => {
                    const active = view === item.id;
                    const locked = item.requiresAuth && !auth.token;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setView(item.id)}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                          active
                            ? "glass-nav-active text-white"
                            : "text-slate-300 hover:bg-white/5 hover:text-white border border-transparent"
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <span
                            className={
                              active ? "glass-nav-active-icon shrink-0" : "text-slate-400 shrink-0"
                            }
                          >
                            {item.icon}
                          </span>
                          <span className="truncate">{item.label}</span>
                        </span>
                        {locked && (
                          <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        )}
                      </button>
                    );
                  })}
              </div>
            )
          )}
        </nav>

        <div className="p-4 border-t border-white/10 flex items-center gap-3">
          <img
            src={ownerCrest}
            alt="Team 7T9 Owners"
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-xl object-cover border border-white/15 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-white truncate">
              TEAM 7T9 OWNERS
            </div>
            <div className="text-[11px] text-slate-400 truncate font-mono tabular-nums">
              {overview?.ownerPhone || "03113921794"} · {overview?.onlineStatus || "online"}
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-68 max-w-[82vw] glass-shell border-r border-white/10 p-4 flex flex-col z-10">
            <div className="flex items-center justify-between pb-4 border-b border-white/10">
              <span className="text-sm font-bold text-white">
                {overview?.botName || "ALADDIN MD 7T9"}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="mt-4 space-y-1 flex-1 overflow-y-auto">
              {navItems.map((item) => {
                const locked = item.requiresAuth && !auth.token;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setView(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-medium cursor-pointer ${
                      view === item.id
                        ? "glass-nav-active text-white"
                        : "text-slate-300 hover:bg-white/5"
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      {item.icon}
                      <span className="truncate">{item.label}</span>
                    </span>
                    {locked && <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        <OfflineIndicator isOffline={pwa.isOffline} />
        {/* Heavy-Duty 3D Sea-Green & Black Shadow Header (3-Zone Layout) */}
        <header className="min-h-[4.5rem] py-2 px-4 sm:px-6 glass-topbar-3d flex items-center justify-between gap-3 sm:gap-5 shrink-0 z-20">
          {/* Zone 1: Mobile Menu + 3D Floating Crest + Dynamic Bot Name & View Title */}
          <div className="relative z-10 flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl btn-3d-obsidian text-emerald-200 hover:text-white cursor-pointer shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <img
              src={`/api/public/bot-image?avatar=1&v=${encodeURIComponent(overview?.botImageVersion || "1")}`}
              alt={overview?.botName || "ALADDIN MD 7T9"}
              referrerPolicy="no-referrer"
              className="hidden sm:block w-10 h-10 rounded-xl object-cover header-crest-3d shrink-0"
            />
            <div className="min-w-0">
              <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-emerald-300/90 truncate">
                {overview?.botName || "ALADDIN MD 7T9"} · TEAM 7T9
              </div>
              <h1 className="text-sm sm:text-base font-bold text-white whitespace-nowrap truncate drop-shadow-[0_2px_8px_rgba(16,185,129,0.35)]">
                {activeTitle}
              </h1>
            </div>
          </div>

          {/* Zone 2: Sculpted 3D Live Telemetry Pods */}
          <div className="relative z-10 hidden md:flex items-center gap-2.5 text-xs text-slate-200 tabular-nums whitespace-nowrap">
            <div className="header-telemetry-pod px-3 py-1.5 rounded-xl flex items-center gap-1.5">
              <span className="text-slate-400">Devices</span>
              <span className="font-mono font-bold text-emerald-300">
                {overview?.connectedDevicesCount ?? 0}
              </span>
            </div>
            <div className="header-telemetry-pod px-3 py-1.5 rounded-xl flex items-center gap-1.5">
              <span className="text-slate-400">Users</span>
              <span className="font-mono font-bold text-white">
                {overview?.totalUsers ?? 0}
              </span>
            </div>
            <div className="header-telemetry-pod px-3 py-1.5 rounded-xl flex items-center gap-1.5">
              <span className="text-slate-400">Cmds</span>
              <span className="font-mono font-bold text-teal-300">
                {overview?.totalCommandsExecuted ?? 0}
              </span>
            </div>
            <div className="header-telemetry-pod px-3 py-1.5 rounded-xl flex items-center gap-2">
              <Radio
                className={`w-3.5 h-3.5 ${
                  overview?.maintenanceMode || overview?.onlineStatus === "offline"
                    ? "text-red-400"
                    : "text-emerald-400"
                }`}
              />
              <span className="font-semibold text-emerald-200 capitalize">
                {overview?.maintenanceMode
                  ? "Maintenance"
                  : overview?.onlineStatus || "online"}
              </span>
            </div>
          </div>

          {/* Zone 3: Mobile Bar Alerts + PWA Install + Owner Auth Action */}
          <div className="relative z-10 flex items-center gap-2 shrink-0">
            <MobileAlertButton
              notifPerm={pwa.notifPerm}
              alertsBusy={pwa.alertsBusy}
              onEnable={pwa.enableMobileAlerts}
              compact
            />
            <PWAInstallButton
              canInstall={pwa.canInstall}
              showIosHint={pwa.showIosHint}
              onInstall={pwa.promptInstall}
            />
            {auth.token ? (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl btn-3d-obsidian text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 text-emerald-300" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setView("admin_overview")}
                className="glass-cta-btn px-4 py-2 rounded-xl text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                Owner Login
              </button>
            )}
          </div>
        </header>

        {/* Viewport: Only Connect WhatsApp is public; everything else requires Owner Passcode */}
        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto flex flex-col items-center">
          <div className="w-full max-w-5xl mx-auto">
          {view === "wa_link" ? (
            <WhatsAppLinkView
              auth={auth}
              waConnectLocked={Boolean(overview?.waConnectLocked)}
              onRefreshOverview={refreshOverview}
              onAuthenticated={(nextAuth) => setAuth(nextAuth)}
              onAuthExpired={() =>
                setAuth({ token: null, role: null, label: null })
              }
              mobileAlerts={{
                notifPerm: pwa.notifPerm,
                alertsBusy: pwa.alertsBusy,
                onEnable: pwa.enableMobileAlerts,
              }}
            />
          ) : isLockedView ? (
            <AuthGate onAuthenticated={(nextAuth) => setAuth(nextAuth)} />
          ) : (
            <>
              {view === "console" && (
                <BotConsoleView
                  auth={auth}
                  initialCommand={pendingCmd}
                  onConsumeInitialCommand={() => setPendingCmd(undefined)}
                />
              )}
              {view === "media" && <MediaStudioView />}
              {view === "catalog" && (
                <CommandCatalogView onRunCommand={handleRunFromCatalog} />
              )}
              {view === "deploy" && <SetupDeployView auth={auth} />}
              {view === "admin_jarvis" && (
                <JarvisAiView
                  auth={auth}
                  onAuthenticated={(nextAuth) => setAuth(nextAuth)}
                  onAuthExpired={() =>
                    setAuth({ token: null, role: null, label: null })
                  }
                  onOverviewRefresh={refreshOverview}
                />
              )}
              {adminSubTabMap[view] && (
                <AdminDashboardView
                  auth={auth}
                  subTab={adminSubTabMap[view]!}
                  onAuthenticated={(nextAuth) => setAuth(nextAuth)}
                  onAuthExpired={() =>
                    setAuth({ token: null, role: null, label: null })
                  }
                  onOverviewRefresh={refreshOverview}
                />
              )}
            </>
          )}
          </div>
        </main>
        {/* Live Notification Toast (when Admin is signed in) */}
        {liveToast && (
          <div className="fixed bottom-4 right-4 z-50 max-w-sm p-3.5 rounded-2xl glass-panel border border-emerald-400/35 shadow-2xl flex items-start gap-3">
            <Bell
              className={`w-4 h-4 mt-0.5 shrink-0 ${
                liveToast.severity === "error"
                  ? "text-red-400"
                  : liveToast.severity === "warning"
                  ? "text-amber-300"
                  : "text-emerald-300"
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-white truncate">{liveToast.title}</div>
              {liveToast.body && (
                <div className="text-[11px] text-slate-300 line-clamp-2 mt-0.5">{liveToast.body}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setLiveToast(null)}
              className="text-slate-400 hover:text-white cursor-pointer shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
