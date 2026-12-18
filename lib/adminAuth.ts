import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { SESSION_COOKIE, decodeSession, isAdminSession } from "./session";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export function getAdminSession() {
  try {
    const session = decodeSession(cookies().get(SESSION_COOKIE)?.value);
    return isAdminSession(session) ? session : null;
  } catch {
    return null;
  }
}

export function checkAdminSession(): boolean {
  return getAdminSession() !== null;
}

export function getSupabaseAdmin() {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
