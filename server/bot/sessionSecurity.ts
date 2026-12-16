export function normalizeSessionPhoneKey(phone?: string | null): string {
  if (!phone) return "";
  let digits = String(phone).split(":")[0].split("@")[0].replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) {
    digits = `92${digits.slice(1)}`;
  }
  return digits;
}

export function isSessionPublicModeEnabled(
  settings: Record<string, string>,
  sessionPhone?: string | null
): boolean {
  const key = normalizeSessionPhoneKey(sessionPhone);
  if (key) {
    const val = settings[`public_session:${key}`];
    if (val === "false") return false;
    if (val === "true") return true;
  }
  return settings.public_mode !== "false";
}

export function isSessionAutoReactEnabled(
  settings: Record<string, string>,
  sessionPhone?: string | null
): boolean {
  const key = normalizeSessionPhoneKey(sessionPhone);
  if (key) {
    const val = settings[`autoreact_session:${key}`];
    if (val === "true") return true;
    if (val === "false") return false;
  }
  return settings.autoreact_enabled === "true";
}

export function isSessionAutoReadEnabled(
  settings: Record<string, string>,
  sessionPhone?: string | null
): boolean {
  const key = normalizeSessionPhoneKey(sessionPhone);
  if (key) {
    const val = settings[`autoread_session:${key}`];
    if (val === "true") return true;
    if (val === "false") return false;
  }
  return settings.autoread_enabled === "true";
}

export function isSessionAutoTypingEnabled(
  settings: Record<string, string>,
  sessionPhone?: string | null
): boolean {
  const key = normalizeSessionPhoneKey(sessionPhone);
  if (key) {
    const val = settings[`autotyping_session:${key}`];
    if (val === "true") return true;
    if (val === "false") return false;
  }
  return settings.autotyping_enabled === "true";
}
