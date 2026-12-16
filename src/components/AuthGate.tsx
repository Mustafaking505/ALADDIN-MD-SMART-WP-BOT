import React, { useEffect, useState } from "react";
import { KeyRound, Lock, ShieldCheck } from "lucide-react";
import type { AuthState } from "../types/bot";

interface AuthGateProps {
  onAuthenticated: (auth: AuthState) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [envConfigured, setEnvConfigured] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [ownerLabel, setOwnerLabel] = useState("MUSTAFA KING");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch("/api/auth/status")
      .then((r) => r.json())
      .then((data) => {
        setNeedsSetup(Boolean(data.needsSetup));
        setEnvConfigured(Boolean(data.envConfigured));
      })
      .catch(() => setError("Unable to reach authentication server."))
      .finally(() => setLoading(false));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const endpoint = needsSetup ? "/api/auth/setup" : "/api/auth/login";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          needsSetup ? { passcode, ownerLabel } : { passcode }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Authentication failed.");
        return;
      }
      onAuthenticated({
        token: data.token,
        role: data.role,
        label: data.label,
      });
    } catch {
      setError("Network error while authenticating.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="max-w-md mx-auto mt-12 p-8 rounded-2xl glass-panel text-center text-sm text-slate-300">
        Verifying security configuration...
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto mt-10 p-8 rounded-2xl glass-panel">
      <div className="flex items-center gap-3.5 mb-6">
        <div className="w-12 h-12 rounded-xl glass-card-3d flex items-center justify-center text-emerald-300 shrink-0">
          {needsSetup ? <KeyRound className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
        </div>
        <div>
          <h2 className="text-lg font-semibold text-white">
            {needsSetup ? "Initialize ALADDIN MD 7T9 Access" : "ALADDIN MD 7T9 — Passcode Required"}
          </h2>
          <p className="text-xs text-slate-400">
            {needsSetup
              ? "Claim your one-time owner passcode to unlock workspace & admin tabs"
              : envConfigured
              ? "Secured by server environment passcode — only Connect WhatsApp is public"
              : "Enter your owner passcode to unlock workspace & control panels"}
          </p>
        </div>
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-300">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {needsSetup && (
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Owner Display Name
            </label>
            <input
              type="text"
              value={ownerLabel}
              onChange={(e) => setOwnerLabel(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 rounded-xl glass-input text-sm text-white focus:outline-none focus:border-emerald-400/60"
            />
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            {needsSetup ? "Create Admin Passcode (min 8 chars)" : "Admin Passcode"}
          </label>
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            required
            minLength={needsSetup ? 8 : 1}
            placeholder="••••••••••••"
            className="w-full px-3.5 py-2.5 rounded-xl glass-input text-sm text-white focus:outline-none focus:border-emerald-400/60 font-mono"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-2.5 px-4 rounded-xl glass-cta-btn text-white text-sm font-semibold transition-opacity hover:opacity-95 disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4" />
          {submitting
            ? "Verifying..."
            : needsSetup
            ? "Claim Owner Access"
            : "Unlock ALADDIN MD 7T9"}
        </button>
      </form>
    </div>
  );
};
