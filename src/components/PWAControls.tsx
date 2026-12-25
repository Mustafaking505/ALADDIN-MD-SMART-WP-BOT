import React, { useState } from "react";
import { Bell, BellRing, Download, Share, WifiOff, X } from "lucide-react";

export const OfflineIndicator: React.FC<{ isOffline: boolean }> = ({ isOffline }) => {
  if (!isOffline) return null;
  return (
    <div
      role="status"
      className="px-4 py-2 bg-amber-950/90 border-b border-amber-500/40 text-amber-200 text-xs font-medium flex items-center justify-center gap-2"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>You are offline — waiting for connection to sync live bot telemetry.</span>
    </div>
  );
};

export const MobileAlertButton: React.FC<{
  notifPerm: NotificationPermission;
  alertsBusy: boolean;
  onEnable: () => Promise<{ ok: boolean; message: string }>;
  compact?: boolean;
}> = ({ notifPerm, alertsBusy, onEnable, compact = false }) => {
  const [feedback, setFeedback] = useState<string | null>(null);
  const granted = notifPerm === "granted";

  async function handleClick() {
    const res = await onEnable();
    setFeedback(res.message);
    setTimeout(() => setFeedback(null), 4000);
  }

  return (
    <div className="relative inline-flex items-center">
      <button
        type="button"
        disabled={alertsBusy}
        onClick={handleClick}
        title={
          granted
            ? "Mobile notification bar alerts active — tap to send test bar alert"
            : "Enable mobile notification bar alerts"
        }
        className={`inline-flex items-center gap-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
          granted
            ? "btn-3d-obsidian px-3 py-2 text-emerald-300 border-emerald-400/45"
            : "btn-3d-obsidian px-3 py-2 text-slate-200 hover:text-white"
        }`}
      >
        {granted ? (
          <BellRing className="w-3.5 h-3.5 text-emerald-400" />
        ) : (
          <Bell className="w-3.5 h-3.5 text-emerald-300" />
        )}
        <span className={compact ? "hidden sm:inline" : ""}>
          {alertsBusy ? "Enabling..." : granted ? "Bar Alerts ON" : "Bar Alerts"}
        </span>
      </button>
      {feedback && (
        <div className="absolute right-0 top-full mt-2 z-50 w-64 p-2.5 rounded-xl bg-[#04110c] border border-emerald-400/40 shadow-2xl text-[11px] text-emerald-200">
          {feedback}
        </div>
      )}
    </div>
  );
};

export const PWAInstallButton: React.FC<{
  canInstall: boolean;
  showIosHint: boolean;
  onInstall: () => Promise<"accepted" | "dismissed" | "ios" | "unavailable">;
}> = ({ canInstall, showIosHint, onInstall }) => {
  const [iosModalOpen, setIosModalOpen] = useState(false);

  if (!canInstall && !showIosHint) return null;

  async function handleClick() {
    const res = await onInstall();
    if (res === "ios") {
      setIosModalOpen(true);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl btn-3d-obsidian text-xs font-semibold text-emerald-200 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 text-emerald-400" />
        <span className="hidden sm:inline">Install App</span>
      </button>

      {iosModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-sm p-5 rounded-2xl glass-panel space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Share className="w-4 h-4 text-emerald-400" />
                Install ALADDIN MD 7T9 on iOS
              </h3>
              <button
                type="button"
                onClick={() => setIosModalOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Tap the Safari <strong>Share</strong> button below, then select{" "}
              <strong>Add to Home Screen</strong> to install ALADDIN MD 7T9 as an app and receive Home Screen notifications.
            </p>
          </div>
        </div>
      )}
    </>
  );
};
