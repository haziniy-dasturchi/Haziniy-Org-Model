import { NextResponse } from "next/server";
import { checkAdminSession } from "@/lib/adminAuth";
import { ensureStoreSyncedFromSupabase, getArchivedEmployees } from "@/lib/dataStore";

export const dynamic = "force-dynamic";

const NO_CACHE_HEADERS = { "Cache-Control": "no-store, max-age=0" };

// Arxivdagi (ishdan bo'shagan) xodimlar ro'yxati — faqat admin uchun
export async function GET() {
  try {
    if (!checkAdminSession()) {
      return NextResponse.json({ error: "Faqat admin uchun ruxsat berilgan" }, { status: 403, headers: NO_CACHE_HEADERS });
    }
    await ensureStoreSyncedFromSupabase(false);
    return NextResponse.json({ employees: getArchivedEmployees() }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
