import crypto from "crypto";

export const SESSION_COOKIE = "haziniy_admin_session";

// Set SESSION_SECRET in Vercel env for real security; fallback keeps the app working.
export const SESSION_SECRET =
  process.env.SESSION_SECRET || "haziniy-org-model::fallback-session-secret::v1";

export interface AdminSession {
  id: string;
  phone?: string;
  full_name?: string | null;
  role: string;
  createdAt?: string;
  exp?: number;
}

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function sign(payload: string): string {
  return b64url(crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest());
}

/** Cookie value = base64url(JSON) + "." + HMAC-SHA256 signature */
export function encodeSession(session: AdminSession): string {
  const payload = b64url(Buffer.from(JSON.stringify(session), "utf8"));
  return `${payload}.${sign(payload)}`;
}

export function decodeSession(value: string | undefined | null): AdminSession | null {
  if (!value) return null;
  let raw = value;
  try {
    raw = decodeURIComponent(raw);
  } catch {}
  const dot = raw.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = sign(payload);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const json = Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const session = JSON.parse(json) as AdminSession;
    if (session.exp && Date.now() > session.exp) return null;
    return session;
  } catch {
    return null;
  }
}

export function isAdminSession(s: AdminSession | null): boolean {
  return !!s && (s.role === "admin" || s.role === "superadmin");
}
