import crypto from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE, encodeSession, getSessionSecret } from "@/lib/session";

// Admin ma'lumotlari faqat muhit o'zgaruvchilaridan olinadi (Vercel → Settings → Environment Variables):
//   ADMIN_LOGIN    — oddiy login, masalan "admin" (katta-kichik harf farqi yo'q)
//   ADMIN_PASSWORD — admin paroli (kamida 8 belgi)
//   SESSION_SECRET — kamida 32 belgili tasodifiy matn
//   ADMIN_PHONE    — ixtiyoriy: login o'rniga telefon raqam bilan ham kirish uchun
function adminConfig() {
  const login = (process.env.ADMIN_LOGIN || "").trim().toLowerCase();
  const phone = (process.env.ADMIN_PHONE || "").replace(/\D/g, "");
  const password = process.env.ADMIN_PASSWORD || "";
  if ((!login && !phone) || password.length < 8 || !getSessionSecret()) return null;
  return { login, phone, password };
}

/** Vaqtga bog'liq hujumlarga chidamli taqqoslash */
function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const login = String(body.login ?? body.phone ?? "").trim();
    const password = body.password;

    if (!login || !password) {
      return NextResponse.json(
        { error: "Login va parolni kiriting" },
        { status: 400 }
      );
    }

    const config = adminConfig();
    if (!config) {
      return NextResponse.json(
        { error: "Admin kirishi serverda sozlanmagan (ADMIN_LOGIN, ADMIN_PASSWORD, SESSION_SECRET)" },
        { status: 503 }
      );
    }

    // Login bo'yicha (katta-kichik harf farqsiz) yoki telefon raqam bo'yicha
    const loginOk = config.login ? safeEqual(login.toLowerCase(), config.login) : false;
    const digits = login.replace(/\D/g, "");
    const phoneOk = config.phone && digits.length >= 9 ? safeEqual(digits, config.phone) : false;
    const passOk = safeEqual(String(password), config.password);

    if ((loginOk || phoneOk) && passOk) {
      const sessionData = {
        id: "admin",
        full_name: "Admin",
        role: "admin",
        createdAt: new Date().toISOString(),
        exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
      };

      const cookieStore = cookies();
      cookieStore.set(SESSION_COOKIE, encodeSession(sessionData), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 7, // 7 kun
      });

      return NextResponse.json({
        success: true,
        user: sessionData,
      });
    }

    return NextResponse.json(
      { error: "Login yoki parol noto'g'ri kiritildi" },
      { status: 401 }
    );
  } catch {
    return NextResponse.json(
      { error: "Serverda xatolik yuz berdi" },
      { status: 500 }
    );
  }
}
