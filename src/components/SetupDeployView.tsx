import React, { useState } from "react";
import { AlertTriangle, Cloud, Download, Globe, Package, Send, Shield } from "lucide-react";
import type { AuthState } from "../types/bot";

interface SetupDeployViewProps {
  auth?: AuthState;
}

export const SetupDeployView: React.FC<SetupDeployViewProps> = ({ auth }) => {
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [sendingWaZip, setSendingWaZip] = useState(false);
  const [waPhoneInput, setWaPhoneInput] = useState("");
  const [zipStatus, setZipStatus] = useState<string | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);

  async function handleDownloadZip() {
    if (!auth?.token) {
      setZipError("Owner authentication required to download full bot source ZIP.");
      return;
    }
    setDownloadingZip(true);
    setZipError(null);
    setZipStatus(null);
    try {
      const res = await fetch("/api/admin/export-bot-zip", {
        headers: { Authorization: `Bearer ${auth.token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to export bot ZIP.");
      }
      const blob = await res.blob();
      const fileCount = res.headers.get("X-Aladdin-File-Count") || "all";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "aladdin-md79-bot.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setZipStatus(
        `Downloaded aladdin-md79-bot.zip (${fileCount} clean source files, ${(blob.size / (1024 * 1024)).toFixed(2)} MB).`
      );
    } catch (err) {
      setZipError(err instanceof Error ? err.message : "ZIP export failed.");
    } finally {
      setDownloadingZip(false);
    }
  }

  async function handleSendZipToWhatsApp() {
    if (!auth?.token) {
      setZipError("Owner authentication required.");
      return;
    }
    setSendingWaZip(true);
    setZipError(null);
    setZipStatus(null);
    try {
      const res = await fetch("/api/admin/send-bot-zip-wa", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ toPhone: waPhoneInput.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to send ZIP on WhatsApp.");
      }
      setZipStatus(
        `Sent ${data.fileName || "aladdin-md79-bot.zip"} (${data.sizeMb} MB, ${data.fileCount} files) to +${data.sentTo} on WhatsApp!`
      );
    } catch (err) {
      setZipError(err instanceof Error ? err.message : "Failed to send ZIP via WhatsApp.");
    } finally {
      setSendingWaZip(false);
    }
  }

  return (
    <div className="space-y-6 max-w-5xl w-full mx-auto panel-enter">
      {/* Full Bot ZIP Package Export */}
      <div className="scroll-3d-section p-6 rounded-2xl glass-panel space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shadow-[0_0_20px_rgba(16,185,129,0.2)]">
              <Package className="w-5 h-5 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">
                Download Full ALADDIN MD𝟽𝟿 Bot (.ZIP)
              </h2>
              <p className="text-xs text-slate-400">
                Clean full source archive (excludes node_modules, .env secrets &amp; private session keys).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={downloadingZip}
            className="glass-cta-btn px-4 py-2.5 rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            {downloadingZip ? "Packaging ZIP..." : "Download Bot (.ZIP)"}
          </button>
        </div>

        <div className="pt-2 border-t border-white/10 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
          <input
            type="text"
            value={waPhoneInput}
            onChange={(e) => setWaPhoneInput(e.target.value)}
            placeholder="Optional WhatsApp number (blank = connected bot number)"
            className="flex-1 px-3.5 py-2 rounded-xl bg-black/40 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/50"
          />
          <button
            type="button"
            onClick={handleSendZipToWhatsApp}
            disabled={sendingWaZip}
            className="btn-3d-obsidian px-4 py-2 rounded-xl text-xs font-semibold text-emerald-200 hover:text-white inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5 text-emerald-300" />
            {sendingWaZip ? "Sending to WhatsApp..." : "Send ZIP to WhatsApp"}
          </button>
        </div>

        {zipStatus && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-xs text-emerald-200">
            {zipStatus}
          </div>
        )}
        {zipError && (
          <div className="p-3 rounded-xl bg-red-500/15 border border-red-400/30 text-xs text-red-200">
            {zipError}
          </div>
        )}
      </div>

      {/* Architecture & Session Safety */}
      <div className="scroll-3d-section p-6 rounded-2xl glass-panel space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shadow-[0_0_20px_rgba(16,185,129,0.2)]">
            <Shield className="w-5 h-5 text-emerald-300" />
          </div>
          <h2 className="text-lg font-semibold text-white">
            WhatsApp Connection Architecture &amp; Multi-Device Isolation
          </h2>
        </div>

        <p className="text-sm text-slate-300 leading-relaxed">
          ALADDIN MD𝟽𝟿 supports unlimited independent WhatsApp Multi-Device user sessions alongside the{" "}
          <strong className="text-emerald-200">Official WhatsApp Business Cloud API</strong> webhook at{" "}
          <code className="px-1.5 py-0.5 rounded bg-black/50 border border-emerald-400/20 text-emerald-300 font-mono text-xs">
            /api/whatsapp/webhook
          </code>{" "}
          with HMAC-SHA256 signature verification.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div className="p-4 rounded-xl glass-card-3d space-y-2">
            <h3 className="text-sm font-semibold text-emerald-200">
              Unlimited Multi-User Sessions
            </h3>
            <ul className="text-xs text-slate-300 space-y-1.5 list-disc pl-4">
              <li>Every linked phone number creates an isolated session folder and encrypted SQLite/Turso backup row.</li>
              <li>Active sessions automatically restore on server startup with zero cross-account overlap.</li>
              <li>24/7 health keep-alive endpoint at <code className="text-emerald-300 font-mono">/api/health</code> keeps uptime monitors happy.</li>
              <li>Owners can also enable <code className="text-emerald-300 font-mono">.alwayson on</code> to maintain continuous online presence.</li>
            </ul>
          </div>

          <div className="p-4 rounded-xl glass-card-3d border-amber-400/25 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
              <AlertTriangle className="w-4 h-4" />
              <span>Linked Device Best Practices</span>
            </div>
            <ul className="text-xs text-slate-300 space-y-1.5 list-disc pl-4">
              <li>Use the 8-character <strong className="text-white">ALD Pairing Code</strong> option under Linked Devices &rarr; Link with phone number.</li>
              <li>Avoid spamming identical mass unsolicited messages in public groups to keep numbers in good standing.</li>
              <li>Pair with Turso persistent storage if hosting on ephemeral serverless containers.</li>
            </ul>
          </div>
        </div>

        <div className="p-4 rounded-xl glass-card-3d space-y-2">
          <h3 className="text-sm font-semibold text-white">
            Official Cloud API Webhook Setup (Optional)
          </h3>
          <ol className="text-xs text-slate-300 space-y-1.5 list-decimal pl-4">
            <li>Create a Business App in Meta for Developers and add the <strong>WhatsApp</strong> product.</li>
            <li>Set environment secrets: <code className="font-mono text-emerald-300">WHATSAPP_VERIFY_TOKEN</code>, <code className="font-mono text-emerald-300">WHATSAPP_ACCESS_TOKEN</code>, <code className="font-mono text-emerald-300">WHATSAPP_PHONE_NUMBER_ID</code>, and <code className="font-mono text-emerald-300">WHATSAPP_APP_SECRET</code>.</li>
            <li>In Meta App Dashboard &rarr; WhatsApp &rarr; Configuration, set Callback URL to <code className="font-mono text-emerald-300">https://your-domain/api/whatsapp/webhook</code> and subscribe to <code className="font-mono text-emerald-300">messages</code>.</li>
          </ol>
        </div>
      </div>

      {/* Free No-Card Hosting Comparison */}
      <div className="scroll-3d-section p-6 rounded-2xl glass-panel space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shadow-[0_0_20px_rgba(16,185,129,0.2)]">
            <Cloud className="w-5 h-5 text-emerald-300" />
          </div>
          <h2 className="text-lg font-semibold text-white">
            Hosting &amp; Database Compatibility
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-emerald-400/15 text-emerald-200/70">
                <th className="py-2.5 pr-4 font-medium">Platform</th>
                <th className="py-2.5 pr-4 font-medium">Card Required?</th>
                <th className="py-2.5 pr-4 font-medium">Runtime</th>
                <th className="py-2.5 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-emerald-400/10 text-slate-300">
              <tr>
                <td className="py-3 pr-4 font-medium text-white">Render (Web Service)</td>
                <td className="py-3 pr-4 text-emerald-400 font-semibold">No</td>
                <td className="py-3 pr-4">Native Node.js + HTTPS</td>
                <td className="py-3">750 hrs/mo; ping <code className="text-emerald-300">/api/health</code> every 5m &amp; pair with Turso.</td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-white">Turso (libSQL Cloud)</td>
                <td className="py-3 pr-4 text-emerald-400 font-semibold">No</td>
                <td className="py-3 pr-4">Distributed SQLite</td>
                <td className="py-3">5 GB free storage; persists WhatsApp session keys &amp; bot settings across restarts.</td>
              </tr>
              <tr>
                <td className="py-3 pr-4 font-medium text-white">Railway</td>
                <td className="py-3 pr-4 text-amber-300">Limited Trial</td>
                <td className="py-3 pr-4">Native Node.js + HTTPS</td>
                <td className="py-3">Persistent container runtime until trial credits finish.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="p-4 rounded-xl glass-card-3d space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Globe className="w-4 h-4 text-emerald-300" />
            <span>Production Commands &amp; Env Vars</span>
          </div>
          <div className="text-xs text-slate-300 space-y-1 font-mono">
            <div>Build Command: npm install &amp;&amp; npm run build</div>
            <div>Start Command: npm start</div>
            <div>Env Vars: NODE_ENV=production, TURSO_DATABASE_URL=libsql://..., TURSO_AUTH_TOKEN=..., GEMINI_API_KEY=..., ADMIN_PASSCODE=...</div>
          </div>
        </div>
      </div>
    </div>
  );
};
