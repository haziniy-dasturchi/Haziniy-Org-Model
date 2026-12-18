import { NextResponse, type NextRequest } from "next/server";

// Imzo kaliti faqat muhit o'zgaruvchisidan (lib/session.ts bilan bir xil qoida)
const SESSION_SECRET = process.env.SESSION_SECRET || "";

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>;
}

async function verifyAdminCookie(value: string): Promise<boolean> {
  if (SESSION_SECRET.length < 32) return false;
  try {
    let raw = value;
    try {
      raw = decodeURIComponent(raw);
    } catch {}
    const dot = raw.lastIndexOf(".");
    if (dot <= 0) return false;
    const payload = raw.slice(0, dot);
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(SESSION_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const ok = await crypto.subtle.verify("HMAC", key, b64urlToBytes(raw.slice(dot + 1)), new TextEncoder().encode(payload));
    if (!ok) return false;
    const session = JSON.parse(new TextDecoder().decode(b64urlToBytes(payload)));
    if (session.exp && Date.now() > session.exp) return false;
    return session.role === "admin" || session.role === "superadmin";
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  // Faqat /admin va uning ichki sahifalari himoyalangan
  const isAdminRoute = pathname.startsWith("/admin");

  if (!isAdminRoute) {
    return NextResponse.next();
  }

  // 1. Imzolangan admin sessiya cookie'sini tekshirish
  const sessionCookie = request.cookies.get("haziniy_admin_session");
  if (sessionCookie?.value && (await verifyAdminCookie(sessionCookie.value))) {
    return NextResponse.next();
  }

  // Agar admin sessiyasi bo'lmasa -> /login ga yo'naltirish
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("redirect", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    "/admin/:path*",
  ],
};
