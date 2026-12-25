export type UserRole = "free" | "vip" | "admin" | "owner";

export interface PublicOverview {
  botName: string;
  ownerName: string;
  ownerPhone?: string;
  prefix: string;
  bio: string;
  onlineStatus: string;
  maintenanceMode: boolean;
  totalUsers: number;
  totalGroups?: number;
  totalCommandsExecuted: number;
  activeCustomCommands: number;
  uptimeSeconds: number;
  whatsappMdStatus?: string;
  connectedDevicesCount?: number;
  menuStyle?: string;
  themePreset?: string;
  menuSongTitle?: string;
  menuImageMode?: string;
  menuImageUrl?: string;
  botImageVersion?: string;
  waConnectLocked?: boolean;
  integrations: {
    geminiConfigured: boolean;
    whatsappCloudConfigured: boolean;
    whatsappSignatureVerification: boolean;
    databaseType: string;
    omdbConfigured: boolean;
    youtubeApiConfigured: boolean;
    openWeatherConfigured: boolean;
    removeBgConfigured: boolean;
  };
}

export interface AuthState {
  token: string | null;
  role: "owner" | "admin" | null;
  label: string | null;
}

export interface BotUserRow {
  phone: string;
  name: string;
  role: UserRole;
  level: number;
  xp: number;
  coins: number;
  vip_until: string | null;
  banned: number;
  blocked: number;
  command_count: number;
  language: string;
  updated_at: string;
}

export interface CustomCommandRow {
  trigger: string;
  response: string;
  category: string;
  handler_type?: "template" | "api" | "js_sandbox";
  handler_code?: string;
  api_url?: string;
  vip_only: number;
  enabled: number;
  created_by: string;
  usage_count: number;
  updated_at: string;
}

export interface AutoReplyRow {
  id: number;
  keyword: string;
  response: string;
  match_type: string;
  language: string;
  enabled: number;
}

export interface GroupPolicyRow {
  jid: string;
  name: string;
  welcome_enabled: number;
  goodbye_enabled: number;
  antilink: number;
  antispam: number;
  antibadword: number;
  antitag: number;
  antibot: number;
  muted: number;
  antidelete: number;
  antiedit: number;
  warning_count: number;
  updated_at: string;
}

export interface AntiDeleteStatusData {
  antideleteGc: boolean;
  antideletePm: boolean;
  antieditEnabled: boolean;
  viewonceNoticeEnabled?: boolean;
  retentionHours: number;
  retainedCount: number;
  events: Array<{
    id: number;
    chat_jid: string;
    is_group: number;
    sender_phone: string;
    sender_name: string;
    msg_type: string;
    body: string;
    edit_history_json: string;
    deleted_at: string | null;
    created_at: string;
  }>;
}

export interface AdminDashboardData {
  settings: Record<string, string>;
  metrics: {
    totalUsers: number;
    vipUsers: number;
    totalGroups?: number;
    totalMessages: number;
    totalCommands: number;
    uptimeSeconds: number;
    ramUsedMb: number;
    ramTotalMb: number;
    cpuCores: number;
    loadAvg1m: number;
    nodeVersion: string;
  };
  integrations: PublicOverview["integrations"];
  categoryStats: Array<{
    category: string;
    count: number;
    avgLatencyMs: number;
  }>;
  recentCommands: Array<{
    id: number;
    phone: string;
    command: string;
    args: string;
    category: string;
    latency_ms: number;
    language: string;
    created_at: string;
  }>;
  recentMessages: Array<{
    id: number;
    direction: string;
    phone: string;
    body: string;
    msg_type: string;
    status: string;
    created_at: string;
  }>;
  errorLogs: Array<{
    id: number;
    source: string;
    message: string;
    created_at: string;
  }>;
  feedback: Array<{
    id: number;
    phone: string;
    type: string;
    content: string;
    status: string;
    created_at: string;
  }>;
  reminders: Array<{
    id: number;
    phone: string;
    message: string;
    trigger_at: string;
    status: string;
  }>;
}

export interface AdminDiagnosticsData {
  checkedAt: string;
  health: {
    databaseOk: boolean;
    dbLatencyMs: number;
    ffmpegOk: boolean;
    ffmpegVersion: string;
    totalSessions: number;
    connectedSessions: number;
    shieldProtectedCount: number;
    unprotectedSessions: string[];
    totalErrorsLogged: number;
    uptimeSeconds: number;
    ramUsedMb: number;
    ramTotalMb: number;
  };
  groupedErrors: Array<{
    source: string;
    message: string;
    count: number;
    lastSeen: string;
  }>;
  slowCommands: Array<{
    command: string;
    category: string;
    latencyMs: number;
    createdAt: string;
  }>;
  risks: Array<{
    id: string;
    command: string;
    severity: "high" | "medium" | "low";
    title: string;
    detail: string;
    recommendation: string;
  }>;
}

export interface NotificationRow {
  id: number;
  type: string;
  title: string;
  body: string;
  severity: "info" | "success" | "warning" | "error";
  read: boolean;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface ReconnectionEventRow {
  id: number;
  session_id: string;
  event_type: string;
  status_code: number | null;
  reason: string;
  attempt: number;
  duration_ms: number;
  created_at: string;
}

