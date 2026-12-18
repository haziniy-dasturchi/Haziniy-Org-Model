import crypto from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE, encodeSession, getSessionSecret } from "@/lib/session";

// Admin ma'lumotlari faqat muhit o'zgaruvchilaridan olinadi (Vercel → Settings → Environment Variables):
//   ADMIN_PHONE    — masalan 998901234567 (faqat raqamlar)
//   ADMIN_PASSWORD — admin paroli
//   SESSION_SECRET — kamida 32 belgili tasodifiy matn
function adminConfig() {
  const phone = (process.env.ADMIN_PHONE || "").replace(/\D/g, "");
  const password = process.env.ADMIN_PASSWORD || "";
  if (!phone || password.length < 8 || !getSessionSecret()) return null;
  return { phone, password };
}

/** Vaqtga bog'liq hujumlarga chidamli taqqoslash */
function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export async function POST(request: Request) {
  try {
    const { phone, password } = await request.json();

    if (!phone || !password) {
      return NextResponse.json(
        { error: "Telefon raqam va parolni kiriting" },
        { status: 400 }
      );
    }

    const config = adminConfig();
    if (!config) {
      return NextResponse.json(
        { error: "Admin kirishi serverda sozlanmagan (ADMIN_PHONE, ADMIN_PASSWORD, SESSION_SECRET)" },
        { status: 503 }
      );
    }

    const digitsOnly = String(phone).replace(/\D/g, "");
    const phoneOk = safeEqual(digitsOnly, config.phone);
    const passOk = safeEqual(String(password), config.password);

    if (phoneOk && passOk) {
      const sessionData = {
        id: "admin",
        phone: "+" + config.phone,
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
      { error: "Telefon raqam yoki parol noto'g'ri kiritildi" },
      { status: 401 }
    );
  } catch {
    return NextResponse.json(
      { error: "Serverda xatolik yuz berdi" },
      { status: 500 }
    );
  }
}
