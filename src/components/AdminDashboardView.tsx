import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  BellOff,
  BookOpen,
  CheckCircle2,
  Code2,
  Crown,
  Download,
  Image as ImageIcon,
  Lock,
  Music,
  Play,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  Edit3,
} from "lucide-react";
import type {
  AdminDashboardData,
  AdminDiagnosticsData,
  AntiDeleteStatusData,
  AuthState,
  AutoReplyRow,
  BotUserRow,
  CustomCommandRow,
  GroupPolicyRow,
  NotificationRow,
  ReconnectionEventRow,
  UserRole,
} from "../types/bot";
import { AuthGate } from "./AuthGate";

export type AdminSubTab =
  | "overview"
  | "users"
  | "groups"
  | "custom"
  | "broadcasts"
  | "diagnostics"
  | "settings";

interface AdminDashboardViewProps {
  auth: AuthState;
  subTab: AdminSubTab;
  onAuthenticated: (auth: AuthState) => void;
  onAuthExpired: () => void;
  onOverviewRefresh?: () => void;
}

const DEFAULT_TEAM79_STARTER = `━「 👑 {bot_smallcaps} ━╮
┃ 💎 ᴏᴡɴᴇʀ  : ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ
┃ 🪐 ᴛᴇᴀᴍ   : 𝟳𝗧𝟵 🚩
┃ ⚡ ᴘʀᴇғɪx : {prefix}
┃ 🌐 ʟᴀɴɢ   : {language}
┃ ⏳ ᴜᴘᴛɪᴍᴇ : {uptime}
┃ 👥 ᴜsᴇʀs  : {total_users} | ɢʀᴏᴜᴘs: {total_groups}
┃ 💚 sᴛᴀᴛᴜs : {status}
╰━━━━━━━━━━━━━━━━━━╯

┏━━「 🎧 ᴍᴜsɪᴄ & ᴠɪᴅᴇᴏ 」━━┓
┃ ⬡ 🎵 {prefix}sᴏɴɢ
┃ ⬡ ▶️ {prefix}ᴘʟᴀʏ
┃ ⬡ 🔥 {prefix}ᴘʟᴀʏ𝟸
┃ ⬡ 🎬 {prefix}ᴠɪᴅᴇᴏ
┃ ⬡ 🎶 {prefix}ᴀᴜᴅɪᴏ
┃ ⬡ 🎧 {prefix}ʏᴛᴍᴘ𝟹
┃ ⬡ 📽️ {prefix}ʏᴛᴍᴘ𝟺
┃ ⬡ 🎼 {prefix}ʟʏʀɪᴄs
┃ ⬡ 📻 {prefix}ʀᴀᴅɪᴏ
┗━━━━━━━━━━━━━━━━━━┛

┏━━「 🤖 ᴀɪ ᴛᴏᴏʟs 」━━┓
┃ ⬡ 🖼️ {prefix}ɪɢᴍ
┃ ⬡ 🧠 {prefix}ɢᴇᴍɪɴɪ
┃ ⬡ ⚡ {prefix}ᴀɪ
┃ ⬡ 🎨 {prefix}ɪᴍᴀɢɪɴᴇ
┃ ⬡ 🏷️ {prefix}ʟᴏɢᴏ
┃ ⬡ ✂️ {prefix}ʀᴇᴍᴏᴠᴇʙɢ
┃ ⬡ 🌐 {prefix}ᴛʀᴀɴsʟᴀᴛᴇ
┗━━━━━━━━━━━━━━━━━━┛

┏━━「 📁 ᴍᴇᴅɪᴀ & ᴀᴜᴛᴏᴍᴀᴛɪᴏɴ 」━━┓
┃ ⬡ 📥 {prefix}sᴠ
┃ ⬡ 🟢 {prefix}ᴀʟᴡᴀʏsᴏɴ
┃ ⬡ 👁️ {prefix}ᴀɴᴛɪᴏɴᴄᴇ
┃ ⬡ 🛡️ {prefix}ᴀɴᴛɪᴅᴇʟᴇᴛᴇ
┗━━━━━━━━━━━━━━━━━━┛

┏━━「 ✨ ᴄᴜsᴛᴏᴍ ᴄᴍᴅs 」━━┓
{custom_commands}
┗━━━━━━━━━━━━━━━━━━┛

𝙊𝙁𝙁𝙄𝘾𝙄𝘼𝙇 𝘾𝙃𝘼𝙉𝙉𝙀𝙇💗💫

ᴛᴀᴘ ᴛʜᴇ ʙᴜᴛᴛᴏɴ ʙᴇʟᴏᴡ ᴛᴏ ᴏᴘᴇɴ ᴛᴇᴀᴍ
 7T9 Official WhatsApp Channel.

💀💫
🔗 {channel}

ᴘʀᴏᴠɪᴅᴇ ʙʏ ᴍᴜsᴛᴀғᴀ ᴋɪɴɢ`;

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buf = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buf);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  auth,
  subTab,
  onAuthenticated,
  onAuthExpired,
  onOverviewRefresh,
}) => {
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [users, setUsers] = useState<BotUserRow[]>([]);
  const [groups, setGroups] = useState<GroupPolicyRow[]>([]);
  const [antiDeleteData, setAntiDeleteData] = useState<AntiDeleteStatusData | null>(null);
  const [purgingLogs, setPurgingLogs] = useState(false);
  const [customCmds, setCustomCmds] = useState<CustomCommandRow[]>([]);
  const [autoReplies, setAutoReplies] = useState<AutoReplyRow[]>([]);
  const [broadcasts, setBroadcasts] = useState<
    Array<{
      id: number;
      message: string;
      target_role: string;
      recipient_count: number;
      delivered_count: number;
      status: string;
      created_at: string;
    }>
  >([]);
  const [loading, setLoading] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [banner, setBanner] = useState("");
  const [userSearch, setUserSearch] = useState("");

  // VIP Number Adder State
  const [vipPhoneInput, setVipPhoneInput] = useState("");
  const [vipNameInput, setVipNameInput] = useState("");
  const [vipDaysInput, setVipDaysInput] = useState(30);
  const [vipSubmitting, setVipSubmitting] = useState(false);

  // Diagnostics & WhatsApp Risk Scanner State
  const [diagnostics, setDiagnostics] = useState<AdminDiagnosticsData | null>(null);
  const [enablingShields, setEnablingShields] = useState(false);

  // Custom Command & Live Code Form
  const [cmdTrigger, setCmdTrigger] = useState("");
  const [cmdResponse, setCmdResponse] = useState("");
  const [cmdCategory, setCmdCategory] = useState("Custom");
  const [cmdHandlerType, setCmdHandlerType] = useState<"template" | "api" | "js_sandbox">("js_sandbox");
  const [cmdApiUrl, setCmdApiUrl] = useState("");
  const [cmdHandlerCode, setCmdHandlerCode] = useState(
    `const target = rawArgs || user.name;\nreturn \`🔥 Hello *\${target}* from \${bot.name}!\\nLevel: \${user.level} | Coins: \${user.coins}\`;`
  );
  const [cmdTestArgs, setCmdTestArgs] = useState("Mustafa");
  const [cmdTestOutput, setCmdTestOutput] = useState("");
  const [cmdVipOnly, setCmdVipOnly] = useState(false);

  // Auto Reply Form
  const [arKeyword, setArKeyword] = useState("");
  const [arResponse, setArResponse] = useState("");
  const [arMatch, setArMatch] = useState<"contains" | "exact">("contains");
  const [arLang, setArLang] = useState<"all" | "en" | "ur" | "roman_ur">("all");

  // Broadcast Form
  const [bcMsg, setBcMsg] = useState("");
  const [bcTarget, setBcTarget] = useState<"all" | "vip" | "free">("all");
  const [bcLive, setBcLive] = useState(false);

  // Cloud API Test Send
  const [testTo, setTestTo] = useState("");
  const [testMsg, setTestMsg] = useState("Hello from ALADDIN MD𝟽𝟿 Official Cloud API!");

  // Settings & Live Branding Draft
  const [settingsDraft, setSettingsDraft] = useState<Record<string, string>>({});
  const [songQuery, setSongQuery] = useState("passo bem solto slowed");
  const [songResults, setSongResults] = useState<
    Array<{ id: string; title: string; artist: string; duration: number }>
  >([]);
  const [searchingSong, setSearchingSong] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);

  // Connect WhatsApp Access Password Lock State (open by default)
  const [waLockEnabled, setWaLockEnabled] = useState(false);
  const [waLockPassInput, setWaLockPassInput] = useState("");
  const [waLockSaving, setWaLockSaving] = useState(false);

  // Real-Time Notifications, Web Push & Auto-Reconnect State
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pushCount, setPushCount] = useState(0);
  const [realtimeClients, setRealtimeClients] = useState(0);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushPerm, setPushPerm] = useState<string>(() =>
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported"
  );
  const [reconnections, setReconnections] = useState<ReconnectionEventRow[]>([]);

  const authHeaders = useCallback(
    () => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${auth.token || ""}`,
    }),
    [auth.token]
  );

  const loadNotificationsAndPush = useCallback(async () => {
    if (!auth.token) return;
    const headers = { Authorization: `Bearer ${auth.token}` };
    try {
      const [notifRes, vapidRes, reconRes] = await Promise.all([
        fetch("/api/admin/notifications?limit=30", { headers }),
        fetch("/api/admin/push/vapid-public-key", { headers }),
        fetch("/api/admin/reconnections", { headers }),
      ]);
      if (notifRes.ok) {
        const nj = await notifRes.json();
        setNotifications(nj.notifications || []);
        setUnreadCount(Number(nj.unreadCount || 0));
        setRealtimeClients(Number(nj.realtimeClients || 0));
      }
      if (vapidRes.ok) {
        const vj = await vapidRes.json();
        setPushCount(Number(vj.subscriptionCount || 0));
        setRealtimeClients(Number(vj.realtimeClients || 0));
      }
      if (reconRes.ok) {
        const rj = await reconRes.json();
        setReconnections(rj.events || []);
      }
      if (typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window) {
        const reg = await navigator.serviceWorker.getRegistration("/sw.js").catch(() => undefined);
        const sub = await reg?.pushManager.getSubscription().catch(() => null);
        setPushSubscribed(Boolean(sub));
        if ("Notification" in window) setPushPerm(Notification.permission);
      }
    } catch {
      // Non-fatal notification polling error
    }
  }, [auth.token]);

  const loadAll = useCallback(async () => {
    if (!auth.token) return;
    setLoading(true);
    try {
      const headers = { Authorization: `Bearer ${auth.token}` };
      const [dashRes, usersRes, groupsRes, antiDelRes, cmdRes, arRes, bcRes, diagRes, waLockRes] = await Promise.all([
        fetch("/api/admin/dashboard", { headers }),
        fetch("/api/admin/users", { headers }),
        fetch("/api/admin/groups", { headers }),
        fetch("/api/admin/antidelete", { headers }),
        fetch("/api/admin/commands", { headers }),
        fetch("/api/admin/autoreplies", { headers }),
        fetch("/api/admin/broadcasts", { headers }),
        fetch("/api/admin/diagnostics", { headers }),
        fetch("/api/admin/wa-connect-lock", { headers }),
      ]);

      if (dashRes.status === 401) {
        onAuthExpired();
        return;
      }

      const [dashJson, usersJson, groupsJson, antiDelJson, cmdJson, arJson, bcJson, diagJson, waLockJson] = await Promise.all([
        dashRes.json(),
        usersRes.json(),
        groupsRes.json(),
        antiDelRes.json(),
        cmdRes.json(),
        arRes.json(),
        bcRes.json(),
        diagRes.ok ? diagRes.json() : Promise.resolve(null),
        waLockRes.ok ? waLockRes.json() : Promise.resolve(null),
      ]);

      setData(dashJson);
      setSettingsDraft(dashJson.settings || {});
      setUsers(usersJson.users || []);
      setGroups(groupsJson.groups || []);
      setAntiDeleteData(antiDelJson || null);
      setCustomCmds(cmdJson.commands || []);
      setAutoReplies(arJson.autoReplies || []);
      setBroadcasts(bcJson.broadcasts || []);
      if (diagJson) setDiagnostics(diagJson);
      if (waLockJson && typeof waLockJson.enabled === "boolean") {
        setWaLockEnabled(waLockJson.enabled);
      }
      void loadNotificationsAndPush();
    } catch {
      setBanner("Failed to fetch admin telemetry.");
    } finally {
      setLoading(false);
    }
  }, [auth.token, onAuthExpired, loadNotificationsAndPush]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onRealtime = (e: Event) => {
      const detail = (e as CustomEvent<{ type?: string }>).detail;
      if (
        detail?.type === "notification:created" ||
        detail?.type === "settings:updated" ||
        detail?.type === "wa:session"
      ) {
        void loadNotificationsAndPush();
      }
    };
    window.addEventListener("aladdin:realtime", onRealtime);
    return () => window.removeEventListener("aladdin:realtime", onRealtime);
  }, [loadNotificationsAndPush]);

  if (!auth.token) {
    return <AuthGate onAuthenticated={onAuthenticated} />;
  }

  async function updateUser(
    phone: string,
    payload: {
      role?: UserRole;
      banned?: number;
      blocked?: number;
      vipDays?: number;
      coins?: number;
    }
  ) {
    const res = await fetch(`/api/admin/users/${encodeURIComponent(phone)}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setBanner(`Updated user ${phone}.`);
      loadAll();
    }
  }

  async function handleAddVipNumber(e: React.FormEvent) {
    e.preventDefault();
    if (!vipPhoneInput.trim()) return;
    setVipSubmitting(true);
    try {
      const res = await fetch("/api/admin/vip/add", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          phone: vipPhoneInput.trim(),
          name: vipNameInput.trim() || undefined,
          days: vipDaysInput,
        }),
      });
      const out = await res.json();
      if (res.ok) {
        setBanner(`VIP Access granted to +${out.phone} (${vipDaysInput} days).`);
        setVipPhoneInput("");
        setVipNameInput("");
        loadAll();
      } else {
        setBanner(out.error || "Failed to add VIP number.");
      }
    } finally {
      setVipSubmitting(false);
    }
  }

  async function handleEnableAllShields() {
    setEnablingShields(true);
    try {
      const res = await fetch("/api/admin/diagnostics/enable-all-shields", {
        method: "POST",
        headers: authHeaders(),
      });
      const out = await res.json();
      if (res.ok) {
        setBanner(`WP Protection Shield activated for ${out.enabledCount} session(s).`);
        loadAll();
      }
    } finally {
      setEnablingShields(false);
    }
  }

  async function handleClearDiagnosticErrors() {
    const res = await fetch("/api/admin/diagnostics/errors", {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (res.ok) {
      setBanner("Cleared recorded server error logs.");
      loadAll();
    }
  }

  async function toggleGroupPolicy(
    jid: string,
    field: keyof Pick<
      GroupPolicyRow,
      | "welcome_enabled"
      | "goodbye_enabled"
      | "antilink"
      | "antispam"
      | "antibadword"
      | "antitag"
      | "antibot"
      | "muted"
      | "antidelete"
      | "antiedit"
    >,
    currentVal: number
  ) {
    const res = await fetch(`/api/admin/groups/${encodeURIComponent(jid)}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify({ [field]: currentVal ? 0 : 1 }),
    });
    if (res.ok) {
      setBanner(`Updated ${field.replace("_", " ")} for group.`);
      loadAll();
    } else {
      setBanner("Failed to update group policy.");
    }
  }

  async function clearGroupWarnings(jid: string) {
    const res = await fetch(`/api/admin/groups/${encodeURIComponent(jid)}/warnings`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (res.ok) {
      setBanner("Cleared group member warnings.");
      loadAll();
    }
  }

  async function purgeAntiDeleteLogs() {
    setPurgingLogs(true);
    try {
      const res = await fetch("/api/admin/antidelete/logs", {
        method: "DELETE",
        headers: authHeaders(),
      });
      const out = await res.json();
      if (res.ok) {
        setBanner(`Purged ${out.removed ?? 0} retained message log(s) and media files.`);
        loadAll();
      } else {
        setBanner(out.error || "Failed to purge retained logs.");
      }
    } finally {
      setPurgingLogs(false);
    }
  }

  async function saveCustomCmd(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/commands", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        trigger: cmdTrigger,
        response: cmdResponse,
        category: cmdCategory,
        handlerType: cmdHandlerType,
        handlerCode: cmdHandlerCode,
        apiUrl: cmdApiUrl,
        vipOnly: cmdVipOnly,
        enabled: true,
      }),
    });
    const out = await res.json();
    if (res.ok) {
      setBanner(`Command .${out.trigger} saved and active LIVE now!`);
      loadAll();
      onOverviewRefresh?.();
    } else {
      setBanner(out.error || "Failed to save custom command.");
    }
  }

  async function testCustomCmdLive() {
    setCmdTestOutput("Running command in sandbox...");
    const res = await fetch("/api/admin/commands/test", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        trigger: cmdTrigger || "test",
        response: cmdResponse,
        category: cmdCategory,
        handlerType: cmdHandlerType,
        handlerCode: cmdHandlerCode,
        apiUrl: cmdApiUrl,
        rawArgs: cmdTestArgs,
      }),
    });
    const out = await res.json();
    if (res.ok) {
      setCmdTestOutput(out.result?.reply || "(Empty output)");
    } else {
      setCmdTestOutput(`Error: ${out.error || "Failed to run"}`);
    }
  }

  function loadCmdForEdit(c: CustomCommandRow) {
    setCmdTrigger(c.trigger);
    setCmdResponse(c.response || "");
    setCmdCategory(c.category || "Custom");
    setCmdHandlerType(c.handler_type || "template");
    setCmdHandlerCode(c.handler_code || "");
    setCmdApiUrl(c.api_url || "");
    setCmdVipOnly(Boolean(c.vip_only));
    setCmdTestOutput("");
  }

  async function deleteCustomCmd(trigger: string) {
    await fetch(`/api/admin/commands/${encodeURIComponent(trigger)}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    loadAll();
    onOverviewRefresh?.();
  }

  async function saveAutoReply(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/autoreplies", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        keyword: arKeyword,
        response: arResponse,
        matchType: arMatch,
        language: arLang,
      }),
    });
    if (res.ok) {
      setArKeyword("");
      setArResponse("");
      setBanner("Auto-reply rule saved.");
      loadAll();
    }
  }

  async function deleteAutoReply(id: number) {
    await fetch(`/api/admin/autoreplies/${id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    loadAll();
  }

  async function sendBroadcast(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/broadcasts", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        message: bcMsg,
        targetRole: bcTarget,
        sendLive: bcLive,
      }),
    });
    const out = await res.json();
    if (res.ok) {
      setBcMsg("");
      setBanner(
        `Broadcast logged for ${out.recipientCount} recipients (${out.deliveredCount} delivered via Cloud API).`
      );
      loadAll();
    }
  }

  async function sendCloudTest(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/whatsapp/test-send", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ to: testTo, message: testMsg }),
    });
    const out = await res.json();
    setBanner(
      res.ok
        ? `Sent WhatsApp Cloud API message (ID: ${out.messageId || "ok"})`
        : out.error || "Failed to send"
    );
    loadAll();
  }

  async function saveSettingsPayload(patch: Record<string, string>, notice: string) {
    const res = await fetch("/api/admin/settings", {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify(patch),
    });
    const out = await res.json();
    if (res.ok) {
      setSettingsDraft(out.settings || { ...settingsDraft, ...patch });
      setBanner(notice);
      loadAll();
      onOverviewRefresh?.();
    } else {
      setBanner(out.error || "Failed to save settings.");
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    await saveSettingsPayload(
      settingsDraft,
      "Bot Name, Menu Style & Live Settings applied immediately!"
    );
  }

  async function handleEnablePushNotifications() {
    if (typeof window === "undefined" || !("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      setBanner("Browser does not support Service Worker Web Push notifications.");
      return;
    }
    setPushBusy(true);
    try {
      const permission = await Notification.requestPermission();
      setPushPerm(permission);
      if (permission !== "granted") {
        setBanner("Notification permission was not granted by the browser.");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      const keyRes = await fetch("/api/admin/push/vapid-public-key", {
        headers: { Authorization: `Bearer ${auth.token || ""}` },
      });
      const keyJson = await keyRes.json();
      if (!keyRes.ok || !keyJson.publicKey) {
        setBanner(keyJson.error || "Could not load server VAPID public key.");
        return;
      }
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey),
        });
      }
      const subJson = sub.toJSON();
      const saveRes = await fetch("/api/admin/push/subscribe", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          endpoint: subJson.endpoint,
          keys: subJson.keys,
        }),
      });
      const saveOut = await saveRes.json();
      if (saveRes.ok) {
        setPushSubscribed(true);
        setPushCount(Number(saveOut.subscriptionCount || 1));
        setBanner("Web Push notifications enabled! Background alerts are now active where supported by your browser.");
      } else {
        setBanner(saveOut.error || "Failed to register push subscription.");
      }
    } catch (err) {
      setBanner(err instanceof Error ? err.message : "Failed to enable push notifications.");
    } finally {
      setPushBusy(false);
    }
  }

  async function handleDisablePushNotifications() {
    setPushBusy(true);
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration("/sw.js");
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          await fetch("/api/admin/push/unsubscribe", {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({ endpoint: sub.endpoint }),
          }).catch(() => {});
          await sub.unsubscribe().catch(() => {});
        }
      }
      setPushSubscribed(false);
      await loadNotificationsAndPush();
      setBanner("Web Push notifications disabled for this browser.");
    } finally {
      setPushBusy(false);
    }
  }

  async function handleSendTestPush() {
    setPushBusy(true);
    try {
      const res = await fetch("/api/admin/notifications/test", {
        method: "POST",
        headers: authHeaders(),
      });
      const out = await res.json();
      if (res.ok) {
        setBanner(
          `Test notification emitted (WebSocket + ${out.pushSent || 0}/${out.totalSubscriptions || 0} Web Push subscribers).`
        );
        await loadNotificationsAndPush();
      } else {
        setBanner(out.error || "Failed to send test notification.");
      }
    } finally {
      setPushBusy(false);
    }
  }

  async function handleMarkAllRead() {
    await fetch("/api/admin/notifications/read", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({}),
    }).catch(() => {});
    await loadNotificationsAndPush();
  }

  async function handleClearNotifications() {
    await fetch("/api/admin/notifications", {
      method: "DELETE",
      headers: authHeaders(),
    }).catch(() => {});
    await loadNotificationsAndPush();
  }

  async function handleUploadBotImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingMedia(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/admin/branding/image", {
        method: "POST",
        headers: { Authorization: `Bearer ${auth.token || ""}` },
        body: form,
      });
      const out = await res.json();
      if (res.ok) {
        setSettingsDraft(out.settings);
        setBanner("Bot & Menu Image updated LIVE!");
        onOverviewRefresh?.();
      } else {
        setBanner(out.error || "Failed to upload bot image.");
      }
    } finally {
      setUploadingMedia(false);
    }
  }

  async function handleResetBotImage() {
    setUploadingMedia(true);
    try {
      const res = await fetch("/api/admin/branding/image", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ reset: true }),
      });
      const out = await res.json();
      if (res.ok) {
        setSettingsDraft(out.settings);
        setBanner("Bot Image reset to Default Dark Shadow Banner.");
        onOverviewRefresh?.();
      }
    } finally {
      setUploadingMedia(false);
    }
  }

  async function handleUploadMenuSong(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingMedia(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("title", file.name);
      const res = await fetch("/api/admin/branding/song", {
        method: "POST",
        headers: { Authorization: `Bearer ${auth.token || ""}` },
        body: form,
      });
      const out = await res.json();
      if (res.ok) {
        setSettingsDraft(out.settings);
        setBanner(`Menu Song updated LIVE to "${file.name}"!`);
        onOverviewRefresh?.();
      } else {
        setBanner(out.error || "Failed to upload song.");
      }
    } finally {
      setUploadingMedia(false);
    }
  }

  async function handleResetMenuSong() {
    setUploadingMedia(true);
    try {
      const res = await fetch("/api/admin/branding/song", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ reset: true }),
      });
      const out = await res.json();
      if (res.ok) {
        setSettingsDraft(out.settings);
        setBanner("Menu Song reset to ATLXS - PASSO BEM SOLTO (Slowed)!");
        onOverviewRefresh?.();
      }
    } finally {
      setUploadingMedia(false);
    }
  }

  async function handleSearchMenuSong() {
    if (!songQuery.trim()) return;
    setSearchingSong(true);
    try {
      const res = await fetch(
        `/api/admin/branding/song-search?q=${encodeURIComponent(songQuery.trim())}`,
        { headers: { Authorization: `Bearer ${auth.token || ""}` } }
      );
      const out = await res.json();
      setSongResults(out.tracks || []);
    } finally {
      setSearchingSong(false);
    }
  }

  async function handleEnableWaLock(e: React.FormEvent) {
    e.preventDefault();
    if (!waLockPassInput.trim()) return;
    setWaLockSaving(true);
    try {
      const res = await fetch("/api/admin/wa-connect-lock", {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ enabled: true, passcode: waLockPassInput.trim() }),
      });
      const out = await res.json();
      if (res.ok) {
        setWaLockEnabled(true);
        setWaLockPassInput("");
        setBanner("Connect WhatsApp is now LOCKED with your password!");
        onOverviewRefresh?.();
      } else {
        setBanner(out.error || "Failed to set Connect WhatsApp password.");
      }
    } finally {
      setWaLockSaving(false);
    }
  }

  async function handleDisableWaLock() {
    setWaLockSaving(true);
    try {
      const res = await fetch("/api/admin/wa-connect-lock", {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({ enabled: false }),
      });
      if (res.ok) {
        setWaLockEnabled(false);
        setWaLockPassInput("");
        setBanner("Connect WhatsApp password REMOVED — pairing is open to everyone again!");
        onOverviewRefresh?.();
      } else {
        setBanner("Failed to remove Connect WhatsApp password.");
      }
    } finally {
      setWaLockSaving(false);
    }
  }

  async function downloadBackup() {
    const res = await fetch("/api/admin/backup", { headers: authHeaders() });
    const json = await res.json();
    const blob = new Blob([JSON.stringify(json, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aladdin-md79-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = JSON.parse(text);
    const res = await fetch("/api/admin/restore", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(parsed),
    });
    if (res.ok) {
      setBanner("Backup restored successfully.");
      loadAll();
    } else {
      setBanner("Invalid backup JSON.");
    }
  }

  const maxCatCount = Math.max(
    1,
    ...(data?.categoryStats || []).map((c) => c.count)
  );

  const filteredUsers = users.filter((u) => {
    const q = userSearch.trim().toLowerCase();
    return (
      !q ||
      u.phone.includes(q) ||
      u.name.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {banner && (
        <div className="px-4 py-3 rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-xs text-indigo-200 flex items-center justify-between">
          <span>{banner}</span>
          <button
            type="button"
            onClick={() => setBanner("")}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-slate-400">
          Authenticated as <span className="text-white font-medium">{auth.label}</span>
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              if (!auth.token) return;
              setExportingZip(true);
              try {
                const res = await fetch("/api/admin/export-bot-zip", {
                  headers: { Authorization: `Bearer ${auth.token}` },
                });
                if (!res.ok) {
                  const errBody = await res.json().catch(() => ({}));
                  throw new Error(errBody.error || "Failed to export bot ZIP.");
                }
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "aladdin-md79-bot.zip";
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
                setBanner(
                  `Downloaded clean full bot archive aladdin-md79-bot.zip (${(blob.size / (1024 * 1024)).toFixed(2)} MB).`
                );
              } catch (err) {
                setBanner(err instanceof Error ? err.message : "Failed to download bot ZIP.");
              } finally {
                setExportingZip(false);
              }
            }}
            disabled={exportingZip}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-xs text-emerald-200 hover:text-white cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            {exportingZip ? "Packaging ZIP..." : "Download Bot ZIP"}
          </button>
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111625] border border-white/10 text-xs text-slate-200 hover:text-white cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* OVERVIEW TAB */}
      {subTab === "overview" && data && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-2xl glass-panel">
              <p className="text-xs text-slate-400">Bot Status</p>
              <p className="mt-1.5 text-xl font-semibold text-white">
                {data.settings.maintenance_mode === "true"
                  ? "Maintenance"
                  : data.settings.online_status === "offline"
                  ? "Offline"
                  : "Online"}
              </p>
              <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
                Uptime: {data.metrics.uptimeSeconds}s · {data.metrics.nodeVersion}
              </p>
            </div>
            <div className="p-5 rounded-2xl glass-panel">
              <p className="text-xs text-slate-400">Total Users</p>
              <p className="mt-1.5 text-xl font-semibold text-white tabular-nums">
                {data.metrics.totalUsers}
              </p>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                VIP Members: {data.metrics.vipUsers} · Groups: {data.metrics.totalGroups ?? 0}
              </p>
            </div>
            <div className="p-5 rounded-2xl glass-panel">
              <p className="text-xs text-slate-400">Total Messages</p>
              <p className="mt-1.5 text-xl font-semibold text-white tabular-nums">
                {data.metrics.totalMessages}
              </p>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                Commands Executed: {data.metrics.totalCommands}
              </p>
            </div>
            <div className="p-5 rounded-2xl glass-panel">
              <p className="text-xs text-slate-400">Host Resources</p>
              <p className="mt-1.5 text-xl font-semibold text-white tabular-nums">
                {data.metrics.ramUsedMb} / {data.metrics.ramTotalMb} MB
              </p>
              <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
                {data.metrics.cpuCores} Cores · Load {data.metrics.loadAvg1m}
              </p>
            </div>
          </div>

          {/* Command Category Statistics & Recent Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 p-5 rounded-2xl glass-panel space-y-4">
              <h3 className="text-sm font-semibold text-white">Command Statistics by Category</h3>
              {data.categoryStats.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No commands executed yet. Run commands in the Bot Console to populate real analytics.
                </p>
              ) : (
                <div className="space-y-3">
                  {data.categoryStats.map((c) => (
                    <div key={c.category} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-200">{c.category}</span>
                        <span className="font-mono text-slate-400 tabular-nums">
                          {c.count} runs · {c.avgLatencyMs}ms avg
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-black/50 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-amber-400 to-violet-500"
                          style={{ width: `${Math.max(6, (c.count / maxCatCount) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-7 p-5 rounded-2xl glass-panel space-y-4">
              <h3 className="text-sm font-semibold text-white">Recent Command Execution Log</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400">
                      <th className="py-2 pr-3 font-medium">Phone</th>
                      <th className="py-2 pr-3 font-medium">Command</th>
                      <th className="py-2 pr-3 font-medium">Category</th>
                      <th className="py-2 font-medium text-right">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                    {data.recentCommands.slice(0, 10).map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-3 text-slate-300">{row.phone}</td>
                        <td className="py-2 pr-3 text-indigo-300">.{row.command}</td>
                        <td className="py-2 pr-3 text-slate-400 font-sans">{row.category}</td>
                        <td className="py-2 text-right text-slate-400">{row.latency_ms}ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Feedback & Reports */}
          <div className="p-5 rounded-2xl glass-panel space-y-3">
            <h3 className="text-sm font-semibold text-white">User Feedback, Suggestions &amp; Reports</h3>
            {data.feedback.length === 0 ? (
              <p className="text-xs text-slate-400">
                No user submissions yet. Users can submit via .feedback, .suggest, or .report.
              </p>
            ) : (
              <div className="divide-y divide-white/5">
                {data.feedback.map((f) => (
                  <div key={f.id} className="py-2.5 flex items-start justify-between gap-4 text-xs">
                    <div>
                      <span className="text-indigo-300 font-medium uppercase">{f.type}</span>
                      <span className="text-slate-500 mx-2">·</span>
                      <span className="font-mono text-slate-400">{f.phone}</span>
                      <p className="mt-1 text-slate-200">{f.content}</p>
                    </div>
                    <span className="text-slate-500 font-mono shrink-0">{f.created_at.slice(0, 10)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* USERS, ADMIN & VIP MANAGEMENT TAB */}
      {subTab === "users" && (
        <div className="space-y-6">
          {/* Grant VIP by WhatsApp Number */}
          <form onSubmit={handleAddVipNumber} className="p-5 rounded-2xl glass-panel space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <Crown className="w-4 h-4 text-emerald-300" />
                  Add VIP Access by WhatsApp Number
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Enter any WhatsApp number (local 03xx or international 923xx). VIP privileges unlock immediately across all 12 VIP commands and elevated daily quotas.
                </p>
              </div>
              <span className="text-xs font-mono text-emerald-300 tabular-nums">
                Active VIPs: {users.filter((u) => u.role === "vip").length}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <input
                type="text"
                value={vipPhoneInput}
                onChange={(e) => setVipPhoneInput(e.target.value)}
                required
                placeholder="WhatsApp number (e.g. 03113921794)"
                className="sm:col-span-4 px-3.5 py-2.5 rounded-xl glass-input text-xs text-white font-mono"
              />
              <input
                type="text"
                value={vipNameInput}
                onChange={(e) => setVipNameInput(e.target.value)}
                placeholder="Member Name (optional)"
                className="sm:col-span-3 px-3.5 py-2.5 rounded-xl glass-input text-xs text-white"
              />
              <select
                value={vipDaysInput}
                onChange={(e) => setVipDaysInput(Number(e.target.value))}
                className="sm:col-span-2 px-3 py-2.5 rounded-xl glass-input text-xs text-white"
              >
                <option value={7}>7 Days</option>
                <option value={30}>30 Days</option>
                <option value={90}>90 Days</option>
                <option value={365}>1 Year</option>
              </select>
              <button
                type="submit"
                disabled={vipSubmitting || !vipPhoneInput.trim()}
                className="sm:col-span-3 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {vipSubmitting ? "Saving VIP..." : "Grant VIP Access"}
              </button>
            </div>
          </form>

          <div className="p-5 rounded-2xl glass-panel space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-white">
                  User, VIP &amp; Admin Management
                </h3>
                <p className="text-xs text-slate-400">
                  Server-verified role tiers (Free, VIP, Admin, Owner), coins, and moderation
                </p>
              </div>
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Filter by phone, name, role..."
                className="px-3 py-2 rounded-xl glass-input text-xs text-white focus:outline-none focus:border-emerald-400/60"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-slate-400">
                    <th className="py-2.5 pr-3 font-medium">User / Phone</th>
                    <th className="py-2.5 pr-3 font-medium">Role Tier</th>
                    <th className="py-2.5 pr-3 font-medium">Level / XP</th>
                    <th className="py-2.5 pr-3 font-medium">Coins</th>
                    <th className="py-2.5 pr-3 font-medium">Status</th>
                    <th className="py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredUsers.map((u) => (
                    <tr key={u.phone}>
                      <td className="py-3 pr-3">
                        <div className="font-medium text-white">{u.name}</div>
                        <div className="font-mono text-slate-400">{u.phone}</div>
                      </td>
                      <td className="py-3 pr-3">
                        <select
                          value={u.role}
                          onChange={(e) =>
                            updateUser(u.phone, {
                              role: e.target.value as UserRole,
                              vipDays: e.target.value === "vip" ? 30 : undefined,
                            })
                          }
                          className="px-2 py-1 rounded-lg glass-input text-xs text-white"
                        >
                          <option value="free">FREE</option>
                          <option value="vip">VIP (30d)</option>
                          <option value="admin">ADMIN</option>
                          <option value="owner">OWNER</option>
                        </select>
                      </td>
                      <td className="py-3 pr-3 font-mono tabular-nums text-slate-300">
                        Lvl {u.level} · {u.xp} XP
                      </td>
                      <td className="py-3 pr-3 font-mono tabular-nums text-slate-300">
                        {u.coins}
                      </td>
                      <td className="py-3 pr-3 text-slate-300">
                        {u.banned ? "Banned" : u.blocked ? "Blocked" : "Active"}
                      </td>
                      <td className="py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => updateUser(u.phone, { coins: u.coins + 250 })}
                          className="px-2.5 py-1 rounded-lg btn-3d-obsidian text-slate-200 hover:text-white cursor-pointer"
                        >
                          +250 Coins
                        </button>
                        <button
                          type="button"
                          onClick={() => updateUser(u.phone, { banned: u.banned ? 0 : 1 })}
                          className="px-2.5 py-1 rounded-lg btn-3d-obsidian hover:border-red-500/50 text-slate-200 hover:text-red-200 cursor-pointer"
                        >
                          {u.banned ? "Unban" : "Ban"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* GROUPS & ANTI-DELETE PRIVACY CENTER TAB */}
      {subTab === "groups" && (
        <div className="space-y-6">
          {/* Anti-Delete & Anti-Edit Privacy Center */}
          <div className="p-5 rounded-2xl glass-panel space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-amber-400" />
                  Anti-Delete &amp; Anti-Edit Privacy Center
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  View-Once privacy locks are handled safely with owner self-inbox forwarding when enabled. Regular text and media (&le;5MB) are retained up to the configured TTL and can be purged immediately.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={purgeAntiDeleteLogs}
                  disabled={purgingLogs}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-card-3d hover:border-red-500/50 text-xs text-slate-200 hover:text-white cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {purgingLogs ? "Purging..." : "Purge All Retained Logs"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 p-4 rounded-xl glass-card-3d">
              <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                <span>Group Anti-Delete</span>
                <input
                  type="checkbox"
                  checked={settingsDraft.antidelete_gc === "true"}
                  onChange={(e) =>
                    saveSettingsPayload(
                      { antidelete_gc: e.target.checked ? "true" : "false" },
                      `Group Anti-Delete ${e.target.checked ? "enabled" : "disabled"}.`
                    )
                  }
                  className="accent-amber-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                <span>Private Chat Anti-Delete</span>
                <input
                  type="checkbox"
                  checked={settingsDraft.antidelete_pm === "true"}
                  onChange={(e) =>
                    saveSettingsPayload(
                      { antidelete_pm: e.target.checked ? "true" : "false" },
                      `Private Anti-Delete ${e.target.checked ? "enabled" : "disabled"}.`
                    )
                  }
                  className="accent-amber-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                <span>Anti-Edit Tracking</span>
                <input
                  type="checkbox"
                  checked={settingsDraft.antiedit_enabled === "true"}
                  onChange={(e) =>
                    saveSettingsPayload(
                      { antiedit_enabled: e.target.checked ? "true" : "false" },
                      `Anti-Edit ${e.target.checked ? "enabled" : "disabled"}.`
                    )
                  }
                  className="accent-amber-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                <span>Anti-Once (Self-Inbox)</span>
                <input
                  type="checkbox"
                  checked={
                    settingsDraft.antionce_enabled === "true" ||
                    settingsDraft.viewonce_notice_enabled === "true"
                  }
                  onChange={(e) =>
                    saveSettingsPayload(
                      {
                        antionce_enabled: e.target.checked ? "true" : "false",
                        viewonce_notice_enabled: e.target.checked ? "true" : "false",
                      },
                      `Anti-Once View-Once recovery ${e.target.checked ? "enabled" : "disabled"}.`
                    )
                  }
                  className="accent-amber-500"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                <span>Bot Auto-React</span>
                <input
                  type="checkbox"
                  checked={settingsDraft.autoreact_enabled === "true"}
                  onChange={(e) =>
                    saveSettingsPayload(
                      { autoreact_enabled: e.target.checked ? "true" : "false" },
                      `Bot Auto-React ${e.target.checked ? "enabled" : "disabled"}.`
                    )
                  }
                  className="accent-amber-500"
                />
              </label>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-400 px-1 tabular-nums">
              <span>Retained History ({antiDeleteData?.retentionHours ?? 24}h TTL):</span>
              <span className="font-mono text-white">{antiDeleteData?.retainedCount ?? 0} msgs</span>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-300">
                Recent Deleted &amp; Edited Message Events
              </h4>
              {!antiDeleteData?.events?.length ? (
                <p className="text-xs text-slate-400">
                  No deleted or edited message alerts recorded yet. Enable Anti-Delete or Anti-Edit above to log events within the retention window.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-slate-400">
                        <th className="py-2 pr-3 font-medium">Event</th>
                        <th className="py-2 pr-3 font-medium">Sender</th>
                        <th className="py-2 pr-3 font-medium">Chat</th>
                        <th className="py-2 pr-3 font-medium">Content / Revisions</th>
                        <th className="py-2 font-medium text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {antiDeleteData.events.map((ev) => {
                        let editNote = "";
                        try {
                          const edits = JSON.parse(ev.edit_history_json || "[]") as Array<{
                            previousBody?: string;
                            newBody?: string;
                          }>;
                          if (edits.length > 0) {
                            const last = edits[edits.length - 1];
                            editNote = `Edited: "${last.previousBody || ""}" → "${last.newBody || ""}"`;
                          }
                        } catch {
                          editNote = "";
                        }
                        return (
                          <tr key={ev.id}>
                            <td className="py-2.5 pr-3 font-medium text-amber-300 whitespace-nowrap">
                              {ev.deleted_at ? "Deleted" : "Edited"}
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="text-white">{ev.sender_name || ev.sender_phone}</div>
                              <div className="font-mono text-slate-400">{ev.sender_phone}</div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-slate-400 max-w-[160px] truncate">
                              {ev.is_group ? `Group (${ev.chat_jid})` : "Private Chat"}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-200 max-w-md break-words">
                              {editNote || ev.body || `[${ev.msg_type}]`}
                            </td>
                            <td className="py-2.5 text-right font-mono text-slate-400 whitespace-nowrap tabular-nums">
                              {(ev.deleted_at || ev.created_at).slice(0, 16).replace("T", " ")}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Group Moderation Controls */}
          <div className="p-5 rounded-2xl glass-panel space-y-4">
            <div>
              <h3 className="text-base font-semibold text-white">
                Tracked WhatsApp Groups &amp; Protection Rules
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Configure welcome/goodbye messages, antilink, antispam, bad-word filters, and group mute status. Bot admin permissions in WhatsApp are required for enforcement.
              </p>
            </div>

            {groups.length === 0 ? (
              <p className="text-xs text-slate-400">
                No WhatsApp groups tracked yet. Groups appear automatically once Linked Devices receives a group message or when an admin runs .groupinfo in a group.
              </p>
            ) : (
              <div className="space-y-4">
                {groups.map((g) => {
                  const toggles: Array<{
                    field: keyof Pick<
                      GroupPolicyRow,
                      | "welcome_enabled"
                      | "goodbye_enabled"
                      | "antilink"
                      | "antispam"
                      | "antibadword"
                      | "antitag"
                      | "antibot"
                      | "muted"
                      | "antidelete"
                      | "antiedit"
                    >;
                    label: string;
                  }> = [
                    { field: "welcome_enabled", label: "Welcome" },
                    { field: "goodbye_enabled", label: "Goodbye" },
                    { field: "antilink", label: "Anti-Link" },
                    { field: "antispam", label: "Anti-Spam" },
                    { field: "antibadword", label: "Anti-Badword" },
                    { field: "antitag", label: "Anti-Tag" },
                    { field: "antibot", label: "Anti-Bot" },
                    { field: "antidelete", label: "Anti-Delete" },
                    { field: "antiedit", label: "Anti-Edit" },
                    { field: "muted", label: "Muted" },
                  ];
                  return (
                    <div
                      key={g.jid}
                      className="p-4 rounded-xl glass-card-3d space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white truncate">
                            {g.name || g.jid}
                          </div>
                          <div className="text-xs font-mono text-slate-400 truncate">
                            {g.jid} · Active Warnings:{" "}
                            <span className="text-white tabular-nums">{g.warning_count}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => clearGroupWarnings(g.jid)}
                          className="px-3 py-1.5 rounded-xl glass-card-3d text-xs text-slate-200 hover:text-white shrink-0 cursor-pointer"
                        >
                          Clear Warnings
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {toggles.map((t) => {
                          const enabled = Boolean(g[t.field]);
                          return (
                            <button
                              key={t.field}
                              type="button"
                              onClick={() => toggleGroupPolicy(g.jid, t.field, g[t.field])}
                              className={`px-2.5 py-1.5 rounded-xl border text-xs transition-colors cursor-pointer ${
                                enabled
                                  ? "glass-nav-active text-amber-200"
                                  : "glass-input text-slate-400 hover:text-white"
                              }`}
                            >
                              {t.label}: {enabled ? "ON" : "OFF"}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* CUSTOM COMMANDS, CODE SETUP & AUTO REPLIES TAB */}
      {subTab === "custom" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Dynamic Custom Commands & Live Code Handler */}
          <div className="lg:col-span-7 p-6 rounded-2xl glass-panel space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-emerald-300" />
                  Easy Live Command Builder (Instant Sync)
                </h3>
                <p className="text-xs text-slate-300 mt-1">
                  Create custom commands in seconds. Every saved command activates immediately for all WhatsApp users &amp; auto-appears in <code className="text-emerald-300">.menu</code>.
                </p>
              </div>
            </div>

            {/* Step-by-Step How-To Guide */}
            <div className="p-4 rounded-xl glass-card-3d border-emerald-400/25 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>How to Use This Command Builder (Step-by-Step Guide)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300 leading-relaxed">
                <div>
                  <strong className="text-white">1. Command Name:</strong> Type without dot (e.g.{" "}
                  <code className="text-emerald-300">offer</code> runs as <code className="text-emerald-300">.offer</code>).
                </div>
                <div>
                  <strong className="text-white">2. Pick Mode:</strong>{" "}
                  <span className="text-emerald-200">Text Reply</span> (easiest),{" "}
                  <span className="text-emerald-200">Live JSON API</span>, or{" "}
                  <span className="text-emerald-200">JS Code</span>.
                </div>
                <div>
                  <strong className="text-white">3. Test Live First:</strong> Click{" "}
                  <span className="text-emerald-300">Test Code Live</span> to preview exact WhatsApp output.
                </div>
                <div>
                  <strong className="text-white">4. Save &amp; Sync:</strong> Click{" "}
                  <span className="text-emerald-300">Save &amp; Apply Live</span> — updates all connected numbers instantly!
                </div>
              </div>
            </div>

            <form onSubmit={saveCustomCmd} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={cmdTrigger}
                  onChange={(e) => setCmdTrigger(e.target.value)}
                  placeholder="Command (e.g. offer)"
                  required
                  className="px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                />
                <input
                  type="text"
                  value={cmdCategory}
                  onChange={(e) => setCmdCategory(e.target.value)}
                  placeholder="Category"
                  className="px-3 py-2 rounded-xl glass-input text-xs text-white"
                />
                <select
                  value={cmdHandlerType}
                  onChange={(e) =>
                    setCmdHandlerType(
                      e.target.value as "template" | "api" | "js_sandbox"
                    )
                  }
                  className="px-3 py-2 rounded-xl glass-input text-xs text-white"
                >
                  <option value="template">Text / Variable Reply (Easy)</option>
                  <option value="api">Live JSON API Command</option>
                  <option value="js_sandbox">Live JS Code Handler</option>
                </select>
              </div>

              {cmdHandlerType === "api" && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] text-slate-400">
                    Public HTTPS JSON Endpoint (use {"{args}"} for user query)
                  </label>
                  <input
                    type="url"
                    value={cmdApiUrl}
                    onChange={(e) => setCmdApiUrl(e.target.value)}
                    placeholder="https://api.agify.io/?name={args}"
                    required
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                  />
                </div>
              )}

              {cmdHandlerType === "js_sandbox" ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">
                      Variables: <code className="text-emerald-300">args, rawArgs, user, bot, helpers.fetchJson(), helpers.randomInt()</code>
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCmdHandlerCode(
                            `const target = rawArgs || user.name;\nconst roll = helpers.randomInt(1, 100);\nreturn \`⚡ *\${bot.name}*\n• Player: \${target}\n• Luck Score: *\${roll}%*\`;`
                          )
                        }
                        className="px-2.5 py-1 rounded-lg btn-3d-obsidian text-[11px] text-emerald-200 hover:text-white cursor-pointer"
                      >
                        Preset: Luck Meter
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCmdHandlerCode(
                            `const q = encodeURIComponent(rawArgs || "pakistan");\nconst data = await helpers.fetchJson(\`https://api.agify.io/?name=\${q}\`);\nreturn \`🔮 Predicted age for *\${data.name}*: \${data.age} years\`;`
                          )
                        }
                        className="px-2.5 py-1 rounded-lg btn-3d-obsidian text-[11px] text-emerald-200 hover:text-white cursor-pointer"
                      >
                        Preset: Live API JS
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={6}
                    value={cmdHandlerCode}
                    onChange={(e) => setCmdHandlerCode(e.target.value)}
                    placeholder="return `Hello ${user.name}!`;"
                    required
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs text-emerald-300 font-mono leading-relaxed"
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  {cmdHandlerType === "template" && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-slate-400 mr-1">Insert:</span>
                      {["{user}", "{args}", "{coins}", "{level}", "{botname}", "{owner}", "{channel}"].map(
                        (token) => (
                          <button
                            key={token}
                            type="button"
                            onClick={() =>
                              setCmdResponse((prev) => (prev ? `${prev} ${token}` : token))
                            }
                            className="px-2 py-0.5 rounded-md glass-card-3d text-emerald-300 hover:text-white font-mono cursor-pointer"
                          >
                            {token}
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (!cmdTrigger) setCmdTrigger("welcome79");
                          setCmdResponse(
                            "👑 Welcome *{user}* to *{botname}*!\n• Your Level: {level} | Coins: {coins}\n• Channel: {channel}"
                          );
                        }}
                        className="ml-auto px-2.5 py-0.5 rounded-md btn-3d-obsidian text-emerald-200 hover:text-white cursor-pointer"
                      >
                        Load Starter Reply
                      </button>
                    </div>
                  )}
                  <textarea
                    rows={3}
                    value={cmdResponse}
                    onChange={(e) => setCmdResponse(e.target.value)}
                    placeholder={
                      cmdHandlerType === "api"
                        ? "Format JSON response: Predicted age for {json.name}: {json.age}"
                        : "Write your WhatsApp reply here... Use {user}, {args}, {coins}, {level}, {botname}, {owner}, {channel}"
                    }
                    required
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                  />
                </div>
              )}

              {/* Live Test Row */}
              <div className="p-3 rounded-xl glass-card-3d space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={cmdTestArgs}
                    onChange={(e) => setCmdTestArgs(e.target.value)}
                    placeholder="Test args (optional)"
                    className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg glass-input text-xs text-white font-mono"
                  />
                  <button
                    type="button"
                    onClick={testCustomCmdLive}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg btn-3d-obsidian text-xs text-emerald-200 hover:text-white cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Test Code Live
                  </button>
                </div>
                {cmdTestOutput && (
                  <pre className="text-xs text-slate-200 whitespace-pre-wrap font-mono glass-input p-2.5 rounded-lg">
                    {cmdTestOutput}
                  </pre>
                )}
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={cmdVipOnly}
                    onChange={(e) => setCmdVipOnly(e.target.checked)}
                    className="accent-emerald-400"
                  />
                  VIP Only Command
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Save &amp; Apply Live
                </button>
              </div>
            </form>

            <div className="divide-y divide-white/5">
              {customCmds.map((c) => (
                <div key={c.trigger} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-xs text-emerald-300">
                      .{c.trigger} [{c.handler_type || "template"}] {c.vip_only ? "(VIP)" : ""} · {c.usage_count} uses
                    </div>
                    <p className="mt-1 text-xs text-slate-300 whitespace-pre-wrap break-words font-mono">
                      {c.handler_type === "js_sandbox"
                        ? (c.handler_code || "").slice(0, 180)
                        : c.handler_type === "api"
                        ? `${c.api_url} → ${c.response}`
                        : c.response}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => loadCmdForEdit(c)}
                      className="p-1.5 text-slate-400 hover:text-emerald-300 cursor-pointer"
                      aria-label="Edit custom command"
                      title="Edit command"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCustomCmd(c.trigger)}
                      className="p-1.5 text-slate-400 hover:text-red-400 cursor-pointer"
                      aria-label="Delete custom command"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Auto Replies */}
          <div className="lg:col-span-5 p-5 rounded-2xl glass-panel space-y-5">
            <div>
              <h3 className="text-base font-semibold text-white">Auto-Reply Keyword Rules</h3>
              <p className="text-xs text-slate-400">
                Automatically respond to greetings or FAQ keywords in English, Urdu, and Roman Urdu
              </p>
            </div>
            <form onSubmit={saveAutoReply} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  value={arKeyword}
                  onChange={(e) => setArKeyword(e.target.value)}
                  placeholder="Keyword"
                  required
                  className="px-3 py-2 rounded-xl glass-input text-xs text-white"
                />
                <select
                  value={arMatch}
                  onChange={(e) => setArMatch(e.target.value as "contains" | "exact")}
                  className="px-2 py-2 rounded-xl glass-input text-xs text-white"
                >
                  <option value="contains">Contains</option>
                  <option value="exact">Exact</option>
                </select>
                <select
                  value={arLang}
                  onChange={(e) =>
                    setArLang(e.target.value as "all" | "en" | "ur" | "roman_ur")
                  }
                  className="px-2 py-2 rounded-xl glass-input text-xs text-white"
                >
                  <option value="all">All Langs</option>
                  <option value="en">English</option>
                  <option value="ur">Urdu</option>
                  <option value="roman_ur">Roman Urdu</option>
                </select>
              </div>
              <textarea
                rows={3}
                value={arResponse}
                onChange={(e) => setArResponse(e.target.value)}
                placeholder="Auto-reply message..."
                required
                className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer"
              >
                Save Auto-Reply
              </button>
            </form>

            <div className="divide-y divide-white/5">
              {autoReplies.map((ar) => (
                <div key={ar.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-white">
                      "{ar.keyword}" <span className="text-slate-400">({ar.match_type} · {ar.language})</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-300">{ar.response}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteAutoReply(ar.id)}
                    className="p-1.5 text-slate-400 hover:text-red-400 cursor-pointer"
                    aria-label="Delete auto reply"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* BROADCASTS & ERROR LOGS TAB */}
      {subTab === "broadcasts" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-2xl glass-panel space-y-4">
              <h3 className="text-base font-semibold text-white">Broadcast Manager</h3>
              <p className="text-xs text-slate-400">
                Respects WhatsApp policies: only sends to active non-blocked users within allowed Cloud API rules.
              </p>
              <form onSubmit={sendBroadcast} className="space-y-3">
                <textarea
                  rows={3}
                  value={bcMsg}
                  onChange={(e) => setBcMsg(e.target.value)}
                  required
                  placeholder="Write announcement message..."
                  className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <select
                    value={bcTarget}
                    onChange={(e) => setBcTarget(e.target.value as "all" | "vip" | "free")}
                    className="px-3 py-2 rounded-xl glass-input text-xs text-white"
                  >
                    <option value="all">All Active Users</option>
                    <option value="vip">VIP Users Only</option>
                    <option value="free">Free Users Only</option>
                  </select>
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={bcLive}
                      onChange={(e) => setBcLive(e.target.checked)}
                      className="accent-indigo-500"
                    />
                    Dispatch via Cloud API
                  </label>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send Broadcast
                  </button>
                </div>
              </form>
              <div className="divide-y divide-white/5 text-xs">
                {broadcasts.slice(0, 5).map((b) => (
                  <div key={b.id} className="py-2.5">
                    <div className="text-slate-300">{b.message}</div>
                    <div className="mt-1 text-slate-500 font-mono">
                      Target: {b.target_role} · Recipients: {b.recipient_count} · Delivered: {b.delivered_count}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-5 rounded-2xl glass-panel space-y-4">
              <h3 className="text-base font-semibold text-white">WhatsApp Cloud API Direct Test</h3>
              <p className="text-xs text-slate-400">
                Send a real WhatsApp message using your configured Meta Cloud API credentials.
              </p>
              <form onSubmit={sendCloudTest} className="space-y-3">
                <input
                  type="text"
                  value={testTo}
                  onChange={(e) => setTestTo(e.target.value)}
                  required
                  placeholder="Recipient phone with country code (e.g. 923001234567)"
                  className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                />
                <textarea
                  rows={3}
                  value={testMsg}
                  onChange={(e) => setTestMsg(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer"
                >
                  Send Real Cloud API Message
                </button>
              </form>
            </div>
          </div>

          <div className="p-5 rounded-2xl glass-panel space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Server Error Logs</h3>
              <button
                type="button"
                onClick={async () => {
                  await fetch("/api/admin/logs/errors", {
                    method: "DELETE",
                    headers: authHeaders(),
                  });
                  loadAll();
                }}
                className="px-3 py-1.5 rounded-xl glass-card-3d text-xs text-slate-300 hover:text-white cursor-pointer"
              >
                Clear Logs
              </button>
            </div>
            {!data?.errorLogs?.length ? (
              <p className="text-xs text-slate-400">Zero recorded server errors.</p>
            ) : (
              <div className="divide-y divide-white/5 text-xs font-mono">
                {data.errorLogs.map((e) => (
                  <div key={e.id} className="py-2.5 text-red-300">
                    [{e.created_at}] ({e.source}) {e.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* OWNER BOT HEALTH & WHATSAPP RISK DIAGNOSTICS TAB */}
      {subTab === "diagnostics" && diagnostics && (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl glass-panel flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-emerald-300" />
                Owner Bot Diagnostics &amp; WhatsApp Ban-Risk Scanner
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Inspects command health, FFmpeg video/audio processing, server errors, and risky WhatsApp automation behaviors. Only accessible after Owner Passcode login.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleEnableAllShields}
                disabled={enablingShields}
                className="px-3.5 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {enablingShields ? "Activating..." : "Enable WP Shield (All Sessions)"}
              </button>
              <button
                type="button"
                onClick={handleClearDiagnosticErrors}
                className="px-3.5 py-2 rounded-xl btn-3d-obsidian text-xs font-medium text-slate-200 hover:text-white cursor-pointer"
              >
                Clear Error Logs
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-2xl glass-panel">
              <p className="text-xs text-slate-400">Database Health</p>
              <p className="mt-1.5 text-xl font-semibold text-emerald-300 tabular-nums">
                {diagnostics.health.databaseOk ? "Healthy" : "Degraded"}
              </p>
              <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
                Latency: {diagnostics.health.dbLatencyMs} ms
              </p>
            </div>
            <div className="p-5 rounded-2xl glass-panel">
              <p className="text-xs text-slate-400">Video &amp; Audio Engine</p>
              <p className="mt-1.5 text-xl font-semibold text-white">
                {diagnostics.health.ffmpegOk ? "FFmpeg Ready" : "Missing FFmpeg"}
              </p>
              <p className="mt-1 text-xs text-slate-400 font-mono truncate">
                {diagnostics.health.ffmpegVersion}
              </p>
            </div>
            <div className="p-5 rounded-2xl glass-panel">
              <p className="text-xs text-slate-400">Connected WP Shield</p>
              <p className="mt-1.5 text-xl font-semibold text-white tabular-nums">
                {diagnostics.health.shieldProtectedCount} / {diagnostics.health.connectedSessions}
              </p>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                Total Linked Devices: {diagnostics.health.totalSessions}
              </p>
            </div>
            <div className="p-5 rounded-2xl glass-panel">
              <p className="text-xs text-slate-400">Recorded Errors</p>
              <p className="mt-1.5 text-xl font-semibold text-white tabular-nums">
                {diagnostics.health.totalErrorsLogged}
              </p>
              <p className="mt-1 text-xs text-slate-400 font-mono tabular-nums">
                RAM: {diagnostics.health.ramUsedMb} / {diagnostics.health.ramTotalMb} MB
              </p>
            </div>
          </div>

          <div className="p-5 rounded-2xl glass-panel space-y-4">
            <h4 className="text-sm font-semibold text-white">
              WhatsApp Risky Command &amp; Policy Audit ({diagnostics.risks.length} Checks)
            </h4>
            <div className="divide-y divide-white/10">
              {diagnostics.risks.map((risk) => (
                <div key={risk.id} className="py-3.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-medium text-white">
                      {risk.severity === "high" ? (
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                      ) : risk.severity === "medium" ? (
                        <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      )}
                      <span>{risk.title}</span>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span className="text-emerald-300">{risk.command}</span>
                      <span
                        className={
                          risk.severity === "high"
                            ? "text-red-300 uppercase"
                            : risk.severity === "medium"
                            ? "text-amber-300 uppercase"
                            : "text-emerald-300 uppercase"
                        }
                      >
                        {risk.severity} risk
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300">{risk.detail}</p>
                  <p className="text-xs text-slate-400">
                    Safeguard: {risk.recommendation}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-5 rounded-2xl glass-panel space-y-3">
              <h4 className="text-sm font-semibold text-white">
                Grouped Bot &amp; Session Errors
              </h4>
              {diagnostics.groupedErrors.length === 0 ? (
                <p className="text-xs text-emerald-300">
                  Zero runtime errors found. All commands &amp; WhatsApp handlers are healthy.
                </p>
              ) : (
                <div className="divide-y divide-white/5 text-xs">
                  {diagnostics.groupedErrors.map((err, idx) => (
                    <div key={`${err.source}-${idx}`} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between font-mono text-amber-300">
                        <span>{err.source}</span>
                        <span className="tabular-nums">{err.count}x · {err.lastSeen.slice(0, 16).replace("T", " ")}</span>
                      </div>
                      <p className="text-slate-300 break-words">{err.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-5 rounded-2xl glass-panel space-y-3">
              <h4 className="text-sm font-semibold text-white">
                High-Latency Commands (&gt; 4s)
              </h4>
              {diagnostics.slowCommands.length === 0 ? (
                <p className="text-xs text-slate-400">
                  All recent commands executed fast without timeouts.
                </p>
              ) : (
                <div className="divide-y divide-white/5 text-xs font-mono tabular-nums">
                  {diagnostics.slowCommands.map((c, idx) => (
                    <div key={`${c.command}-${idx}`} className="py-2.5 flex items-center justify-between">
                      <span className="text-emerald-300">{c.command} ({c.category})</span>
                      <span className="text-slate-300">{c.latencyMs} ms</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* BOT SETTINGS, LIVE BRANDING, MENU & SONG EDITOR TAB */}
      {subTab === "settings" && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            {/* Live Bot Name, Menu Style & Core Settings */}
            <form
              onSubmit={saveSettings}
              className="p-6 rounded-2xl glass-panel space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-white">
                  Live Bot Name, Menu &amp; Configuration
                </h3>
                <span className="text-[11px] text-emerald-400 font-mono">
                  Applies Immediately
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Bot Name (Live)</label>
                  <input
                    type="text"
                    value={settingsDraft.bot_name || ""}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({ ...s, bot_name: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Owner Name (Live)</label>
                  <input
                    type="text"
                    value={settingsDraft.owner_name || ""}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({ ...s, owner_name: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Command Prefix</label>
                  <input
                    type="text"
                    maxLength={3}
                    value={settingsDraft.prefix || "."}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({ ...s, prefix: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Menu Style Preset</label>
                  <select
                    value={settingsDraft.menu_style || "team79"}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({ ...s, menu_style: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white"
                  >
                    <option value="team79">TEAM 79 Small-Caps Stacked Style</option>
                    <option value="royal_matrix">Full Extended Matrix (Stacked)</option>
                    <option value="custom">Custom Global Menu Template</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Dashboard Theme Preset</label>
                  <select
                    value={settingsDraft.theme_preset || "sea_green_shadow"}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({ ...s, theme_preset: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white"
                  >
                    <option value="sea_green_shadow">Sea Green &amp; Black Shadow 3D</option>
                    <option value="obsidian_sapphire">Sea Teal &amp; Deep Cyan</option>
                    <option value="midnight_crimson">Deep Emerald Obsidian</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Online Status</label>
                  <select
                    value={settingsDraft.online_status || "online"}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({ ...s, online_status: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white"
                  >
                    <option value="online">Online</option>
                    <option value="offline">Offline</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Free / VIP Daily AI Limit</label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      value={settingsDraft.free_daily_ai_limit || "15"}
                      onChange={(e) =>
                        setSettingsDraft((s) => ({
                          ...s,
                          free_daily_ai_limit: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                      title="Free Daily AI Limit"
                    />
                    <input
                      type="number"
                      value={settingsDraft.vip_daily_ai_limit || "150"}
                      onChange={(e) =>
                        setSettingsDraft((s) => ({
                          ...s,
                          vip_daily_ai_limit: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                      title="VIP Daily AI Limit"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Anti-Delete / Media TTL (Hours)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={1}
                      max={168}
                      value={settingsDraft.message_retention_hours || "24"}
                      onChange={(e) =>
                        setSettingsDraft((s) => ({
                          ...s,
                          message_retention_hours: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                      title="Message Retention Hours (1-168)"
                    />
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={settingsDraft.hosted_media_ttl_hours || "72"}
                      onChange={(e) =>
                        setSettingsDraft((s) => ({
                          ...s,
                          hosted_media_ttl_hours: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                      title="Hosted .tourl Media TTL Hours"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Welcome Message</label>
                <textarea
                  rows={2}
                  value={settingsDraft.welcome_message || ""}
                  onChange={(e) =>
                    setSettingsDraft((s) => ({ ...s, welcome_message: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white"
                />
              </div>

              <div className="flex flex-wrap gap-5 pt-2">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={settingsDraft.maintenance_mode === "true"}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({
                        ...s,
                        maintenance_mode: e.target.checked ? "true" : "false",
                      }))
                    }
                    className="accent-emerald-400"
                  />
                  Maintenance Mode
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={settingsDraft.auto_reply_enabled === "true"}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({
                        ...s,
                        auto_reply_enabled: e.target.checked ? "true" : "false",
                      }))
                    }
                    className="accent-emerald-400"
                  />
                  Auto Reply Enabled
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={settingsDraft.auto_lang_detect === "true"}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({
                        ...s,
                        auto_lang_detect: e.target.checked ? "true" : "false",
                      }))
                    }
                    className="accent-emerald-400"
                  />
                  Auto Language Detection
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={settingsDraft.alwayson_enabled === "true"}
                    onChange={(e) =>
                      setSettingsDraft((s) => ({
                        ...s,
                        alwayson_enabled: e.target.checked ? "true" : "false",
                      }))
                    }
                    className="accent-emerald-400"
                  />
                  Always-On Presence
                </label>
              </div>

              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer"
              >
                Save &amp; Apply Live
              </button>
            </form>

            {/* Always-Visible Live Global Menu Editor */}
            <div className="p-6 rounded-2xl glass-panel space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-white">
                    Live Global Menu Editor (Updates .menu for Everyone)
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    Edit your WhatsApp <code className="text-emerald-300">.menu</code> layout directly and apply it live for all connected numbers and users.
                  </p>
                </div>
                <span className="text-[11px] font-mono text-emerald-300">
                  Active: {settingsDraft.menu_style === "custom" ? "Custom Template" : "Built-in Team 7T9"}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setSettingsDraft((s) => ({
                      ...s,
                      custom_menu_template: DEFAULT_TEAM79_STARTER,
                    }))
                  }
                  className="px-3 py-1.5 rounded-xl btn-3d-obsidian text-xs text-emerald-200 hover:text-white cursor-pointer"
                >
                  Load Full Stacked Template
                </button>
                <button
                  type="button"
                  onClick={() =>
                    saveSettingsPayload(
                      { menu_style: "team79" },
                      "Built-in Team 7T9 Stacked Menu activated live for all users!"
                    )
                  }
                  className="px-3 py-1.5 rounded-xl btn-3d-obsidian text-xs text-slate-200 hover:text-white cursor-pointer"
                >
                  Reset to Default Stacked Menu
                </button>
              </div>

              <textarea
                rows={11}
                value={settingsDraft.custom_menu_template || ""}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    custom_menu_template: e.target.value,
                  }))
                }
                placeholder={DEFAULT_TEAM79_STARTER}
                className="w-full px-3.5 py-3 rounded-xl glass-input text-xs text-white font-mono leading-relaxed"
              />
              <p className="text-[11px] text-slate-400">
                Supported placeholders: {"{bot_name}"}, {"{bot_smallcaps}"}, {"{owner_name}"}, {"{prefix}"}, {"{language}"}, {"{uptime}"}, {"{total_users}"}, {"{total_groups}"}, {"{status}"}, {"{channel}"}, {"{custom_commands}"}
              </p>

              <button
                type="button"
                onClick={() =>
                  saveSettingsPayload(
                    {
                      menu_style: "custom",
                      custom_menu_template:
                        (settingsDraft.custom_menu_template || "").trim() || DEFAULT_TEAM79_STARTER,
                    },
                    "Custom Global .menu updated LIVE for all users!"
                  )
                }
                className="px-5 py-2.5 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer"
              >
                Apply Custom Menu Live for Everyone
              </button>
            </div>

            {/* Live Bot Image & Menu Banner Studio */}
            <div className="p-6 rounded-2xl glass-panel space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <ImageIcon className="w-4 h-4 text-emerald-300" />
                  Live Bot &amp; Menu Image Changer
                </h3>
                <span className="text-[11px] text-slate-400 font-mono">
                  Mode: {settingsDraft.menu_image_mode || "default"}
                </span>
              </div>
              <div className="flex flex-col sm:flex-row gap-4 items-start">
                <img
                  src={`/api/public/bot-image?v=${encodeURIComponent(
                    settingsDraft.bot_image_version || "1"
                  )}`}
                  alt="Live Bot Banner"
                  referrerPolicy="no-referrer"
                  className="w-28 h-28 rounded-xl object-cover border border-white/15 shrink-0 bg-[#05060a]"
                />
                <div className="flex-1 space-y-3 w-full">
                  <div className="flex flex-wrap gap-2">
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingMedia ? "Uploading..." : "Upload New Image"}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadBotImage}
                        disabled={uploadingMedia}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={handleResetBotImage}
                      disabled={uploadingMedia}
                      className="px-3.5 py-2 rounded-xl glass-card-3d text-xs text-slate-200 hover:text-white cursor-pointer"
                    >
                      Reset Default Banner
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={settingsDraft.menu_image_url || ""}
                      onChange={(e) =>
                        setSettingsDraft((s) => ({
                          ...s,
                          menu_image_url: e.target.value,
                        }))
                      }
                      placeholder="Or paste https:// image URL..."
                      className="flex-1 px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        saveSettingsPayload(
                          {
                            menu_image_mode: "url",
                            menu_image_url: settingsDraft.menu_image_url || "",
                          },
                          "Bot Image URL applied LIVE!"
                        )
                      }
                      className="px-3.5 py-2 rounded-xl glass-card-3d text-xs text-white cursor-pointer whitespace-nowrap"
                    >
                      Use URL
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Live Menu Song Changer */}
            <div className="p-6 rounded-2xl glass-panel space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <Music className="w-4 h-4 text-amber-300" />
                  Live Menu Song Changer
                </h3>
                <span className="text-[11px] text-emerald-300 font-mono truncate max-w-[240px]">
                  Active: {settingsDraft.menu_song_title || "ATLXS - PASSO BEM SOLTO (Slowed)"}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Upload MP3 / Audio
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={handleUploadMenuSong}
                    disabled={uploadingMedia}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleResetMenuSong}
                  disabled={uploadingMedia}
                  className="px-3.5 py-2 rounded-xl glass-card-3d text-xs text-slate-200 hover:text-white cursor-pointer"
                >
                  Reset: Passo Bem Solto (Slowed)
                </button>
              </div>

              {/* Search Music Live */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={songQuery}
                  onChange={(e) => setSongQuery(e.target.value)}
                  placeholder="Search song for .menu (e.g. Passo Bem Solto, Phonk, Naat)..."
                  className="flex-1 px-3 py-2 rounded-xl glass-input text-xs text-white"
                />
                <button
                  type="button"
                  onClick={handleSearchMenuSong}
                  disabled={searchingSong}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl glass-card-3d text-xs text-white cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" />
                  {searchingSong ? "Searching..." : "Search Song"}
                </button>
              </div>

              {songResults.length > 0 && (
                <div className="divide-y divide-white/5 rounded-xl glass-card-3d px-3">
                  {songResults.map((t) => (
                    <div
                      key={t.id}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="text-white truncate">{t.title}</div>
                        <div className="text-slate-400 text-[11px] truncate">
                          {t.artist} · {Math.floor(t.duration / 60)}:
                          {String(t.duration % 60).padStart(2, "0")}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          saveSettingsPayload(
                            {
                              menu_song_mode: "audius",
                              menu_song_audius_id: t.id,
                              menu_song_title: `${t.title} (${t.artist})`,
                            },
                            `Menu Song changed LIVE to "${t.title}"!`
                          )
                        }
                        className="px-2.5 py-1 rounded-lg glass-cta-btn text-[11px] text-white shrink-0 cursor-pointer"
                      >
                        Use Song
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Direct Audio URL */}
              <div className="flex gap-2">
                <input
                  type="url"
                  value={settingsDraft.menu_song_url || ""}
                  onChange={(e) =>
                    setSettingsDraft((s) => ({
                      ...s,
                      menu_song_url: e.target.value,
                    }))
                  }
                  placeholder="Or paste direct https:// .mp3 audio URL..."
                  className="flex-1 px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    saveSettingsPayload(
                      {
                        menu_song_mode: "url",
                        menu_song_url: settingsDraft.menu_song_url || "",
                        menu_song_title: "Custom Audio URL",
                      },
                      "Menu Song URL applied LIVE!"
                    )
                  }
                  className="px-3.5 py-2 rounded-xl glass-card-3d text-xs text-white cursor-pointer whitespace-nowrap"
                >
                  Use URL
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-6">
            {/* Connect WhatsApp Access Password Lock Control */}
            <div className="p-6 rounded-2xl glass-panel space-y-4 border-emerald-400/25">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  {waLockEnabled ? (
                    <Lock className="w-4 h-4 text-emerald-300" />
                  ) : (
                    <Unlock className="w-4 h-4 text-emerald-300" />
                  )}
                  Connect WhatsApp Password Lock
                </h3>
                <span
                  className={`text-[11px] font-mono ${
                    waLockEnabled ? "text-amber-300" : "text-emerald-400"
                  }`}
                >
                  {waLockEnabled ? "Locked" : "Open (Default)"}
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Leave <strong className="text-white">Open</strong> so anyone can connect WhatsApp freely, or set a password whenever you want to restrict Connect WhatsApp access. Remove it anytime to re-open.
              </p>

              <form onSubmit={handleEnableWaLock} className="space-y-3">
                <input
                  type="password"
                  value={waLockPassInput}
                  onChange={(e) => setWaLockPassInput(e.target.value)}
                  placeholder={
                    waLockEnabled
                      ? "Enter new password to update lock..."
                      : "Set a password (min 4 chars) to lock..."
                  }
                  minLength={4}
                  required
                  className="w-full px-3 py-2 rounded-xl glass-input text-xs text-white font-mono"
                />
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="submit"
                    disabled={waLockSaving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    {waLockSaving
                      ? "Saving..."
                      : waLockEnabled
                      ? "Update Lock Password"
                      : "Enable Password Lock"}
                  </button>
                  {waLockEnabled && (
                    <button
                      type="button"
                      disabled={waLockSaving}
                      onClick={handleDisableWaLock}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-3d-danger text-xs font-semibold text-red-200 cursor-pointer disabled:opacity-50"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      Remove Password (Open Access)
                    </button>
                  )}
                </div>
              </form>
            </div>

            <div className="p-6 rounded-2xl glass-panel space-y-3">
              <h3 className="text-base font-semibold text-white">API Environment Status</h3>
              <p className="text-xs text-slate-400">
                Secrets live strictly in server environment variables and are never sent to the browser.
              </p>
              <div className="space-y-2 text-xs pt-1">
                {[
                  ["Gemini AI Server Key", data.integrations.geminiConfigured],
                  ["WhatsApp Cloud API", data.integrations.whatsappCloudConfigured],
                  ["WhatsApp Webhook HMAC", data.integrations.whatsappSignatureVerification],
                  ["OMDb Movie API (optional)", data.integrations.omdbConfigured],
                  ["YouTube Data API v3 (optional)", data.integrations.youtubeApiConfigured],
                  ["Remove.bg API (optional)", data.integrations.removeBgConfigured],
                ].map(([label, active]) => (
                  <div
                    key={String(label)}
                    className="flex items-center justify-between py-1.5 border-b border-white/5"
                  >
                    <span className="text-slate-300">{String(label)}</span>
                    <span className={active ? "text-emerald-400" : "text-slate-500"}>
                      {active ? "Configured" : "Not Set (Fallback/Off)"}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between py-1.5">
                  <span className="text-slate-300">Database Engine</span>
                  <span className="text-emerald-300 font-mono">
                    {data.integrations.databaseType}
                  </span>
                </div>
              </div>
            </div>

            {/* Real-Time & Web Push Notifications Panel */}
            <div className="p-6 rounded-2xl glass-panel space-y-4 border-emerald-400/25">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <Bell className="w-4 h-4 text-emerald-300" />
                  Real-Time &amp; Web Push Alerts
                </h3>
                <span className="text-[11px] font-mono text-emerald-300">
                  WS: {realtimeClients} · Push: {pushCount}
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Receive live WebSocket alerts when the dashboard is open, and background Web Push notifications on supported browsers even when closed.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {pushSubscribed ? (
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={handleDisablePushNotifications}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-3d-danger text-xs font-semibold text-red-200 cursor-pointer disabled:opacity-50"
                  >
                    <BellOff className="w-3.5 h-3.5" />
                    Disable Browser Push
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={handleEnablePushNotifications}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl glass-cta-btn text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    {pushBusy ? "Enabling..." : "Enable Browser Push"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleSendTestPush}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl glass-card-3d text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5 text-emerald-300" />
                  Test Alert
                </button>
                <span className="text-[11px] font-mono text-slate-400">
                  Permission: <strong className="text-slate-200">{pushPerm}</strong>
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                {[
                  ["push_notify_connection", "Connect / Reconnect"],
                  ["push_notify_errors", "Bot & Socket Errors"],
                  ["push_notify_commands", "Command Alerts"],
                  ["push_notify_messages", "Incoming Messages"],
                ].map(([key, label]) => {
                  const checked = settingsDraft[key] === "true";
                  return (
                    <label
                      key={key}
                      className="flex items-center gap-2 p-2 rounded-xl glass-card-3d cursor-pointer text-slate-200"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const nextVal = e.target.checked ? "true" : "false";
                          setSettingsDraft((s) => ({ ...s, [key]: nextVal }));
                          void saveSettingsPayload(
                            { [key]: nextVal },
                            `${label} push preference updated.`
                          );
                        }}
                        className="accent-emerald-400"
                      />
                      <span className="truncate">{label}</span>
                    </label>
                  );
                })}
              </div>

              <div className="space-y-2 pt-2 border-t border-white/10">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">
                    Notification History ({unreadCount} unread)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="text-[11px] text-emerald-300 hover:text-emerald-200 cursor-pointer"
                    >
                      Mark Read
                    </button>
                    <button
                      type="button"
                      onClick={handleClearNotifications}
                      className="text-[11px] text-slate-400 hover:text-red-300 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                  {notifications.length === 0 ? (
                    <div className="text-[11px] text-slate-500 py-2">
                      No notifications recorded yet.
                    </div>
                  ) : (
                    notifications.slice(0, 12).map((n) => (
                      <div
                        key={n.id}
                        className={`p-2.5 rounded-xl glass-card-3d text-xs border ${
                          n.read ? "border-white/5 opacity-75" : "border-emerald-400/25"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white truncate">{n.title}</span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {n.createdAt.slice(11, 19)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-300 mt-0.5 line-clamp-2">
                          {n.body}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Auto-Reconnect Health & Events */}
            <div className="p-6 rounded-2xl glass-panel space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-white">Auto-Reconnect History</h3>
                <button
                  type="button"
                  onClick={() => void loadNotificationsAndPush()}
                  className="text-xs text-emerald-300 hover:text-emerald-200 cursor-pointer"
                >
                  Refresh
                </button>
              </div>
              <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                {reconnections.length === 0 ? (
                  <div className="text-xs text-slate-500">
                    No disconnect or reconnect events logged yet.
                  </div>
                ) : (
                  reconnections.slice(0, 10).map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-center justify-between gap-2 p-2 rounded-xl glass-card-3d text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-emerald-300">
                          {ev.event_type}
                        </span>{" "}
                        <span className="text-slate-300 truncate">{ev.reason || ev.session_id}</span>
                      </div>
                      <span className="font-mono text-slate-400 shrink-0">
                        #{ev.attempt} · {ev.created_at.slice(11, 19)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="p-6 rounded-2xl glass-panel space-y-3">
              <h3 className="text-base font-semibold text-white">Backup &amp; Restore</h3>
              <p className="text-xs text-slate-400">
                Export or restore users, custom commands, auto-replies, and bot settings as JSON.
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={downloadBackup}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl glass-card-3d text-xs font-medium text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download JSON Backup
                </button>
                <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl glass-card-3d text-xs font-medium text-white cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Restore JSON
                  <input
                    type="file"
                    accept="application/json"
                    onChange={handleRestoreFile}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
