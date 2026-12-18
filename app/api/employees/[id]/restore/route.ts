import { NextResponse } from "next/server";
import { checkAdminSession } from "@/lib/adminAuth";
import { ensureStoreSyncedFromSupabase, restoreEmployee, commitToCloud } from "@/lib/dataStore";

export const dynamic = "force-dynamic";

const NO_CACHE_HEADERS = { "Cache-Control": "no-store, max-age=0" };

// Xodimni arxivdan qaytarish — faqat admin uchun
export async function POST(_request: Request, { params }: { params: { id: string } }) {
  try {
    if (!checkAdminSession()) {
      return NextResponse.json({ error: "Faqat admin uchun ruxsat berilgan" }, { status: 403, headers: NO_CACHE_HEADERS });
    }
    await ensureStoreSyncedFromSupabase(true);
    const emp = restoreEmployee(params.id);
    if (!emp) {
      return NextResponse.json({ error: "Arxivda bunday xodim topilmadi" }, { status: 404, headers: NO_CACHE_HEADERS });
    }
    await commitToCloud();
    return NextResponse.json({ success: true, employee: emp }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
