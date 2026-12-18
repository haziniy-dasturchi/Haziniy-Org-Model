import { NextRequest, NextResponse } from "next/server";
import { checkAdminSession } from "@/lib/adminAuth";
import { getEmployeeById, saveEmployee, archiveEmployee, purgeArchivedEmployee, ensureStoreSyncedFromSupabase, commitToCloud } from "@/lib/dataStore";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
  "Pragma": "no-cache",
  "Expires": "0",
};

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    await ensureStoreSyncedFromSupabase(false);
    const emp = getEmployeeById(params.id);
    if (!emp) {
      return NextResponse.json({ error: "Xodim topilmadi" }, { status: 404, headers: NO_CACHE_HEADERS });
    }
    return NextResponse.json({ employee: emp }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: err?.status === 400 ? 400 : 500, headers: NO_CACHE_HEADERS });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    if (!checkAdminSession()) {
      return NextResponse.json({ error: "Faqat admin uchun ruxsat berilgan" }, { status: 403, headers: NO_CACHE_HEADERS });
    }

    const body = await request.json();
    const {
      full_name,
      position_id,
      branch_id,
      branch_ids,
      assignments,
      phone,
      photo_url,
      hired_at,
      personal_yqm,
      resume,
      subject,
      portfolio_links,
      certificates,
    } = body;

    await ensureStoreSyncedFromSupabase(false);

    const emp = saveEmployee({
      id: params.id,
      full_name,
      position_id,
      branch_id: branch_id !== undefined ? (branch_id || null) : undefined,
      branch_ids: Array.isArray(branch_ids) ? branch_ids : undefined,
      phone,
      photo_url,
      hired_at,
      personal_yqm,
      resume,
      subject,
      portfolio_links,
      certificates,
      assignments: Array.isArray(assignments) ? assignments : undefined,
    });

    await commitToCloud();

    return NextResponse.json({ success: true, employee: emp }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: err?.status === 400 ? 400 : 500, headers: NO_CACHE_HEADERS });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    if (!checkAdminSession()) {
      return NextResponse.json({ error: "Faqat admin uchun ruxsat berilgan" }, { status: 403, headers: NO_CACHE_HEADERS });
    }

    await ensureStoreSyncedFromSupabase(true);
    const permanent = new URL(request.url).searchParams.get("permanent") === "1";

    if (permanent) {
      // Butunlay o'chirish faqat arxivdagi xodim uchun ruxsat etiladi
      if (!purgeArchivedEmployee(params.id)) {
        return NextResponse.json({ error: "Arxivda bunday xodim topilmadi" }, { status: 404, headers: NO_CACHE_HEADERS });
      }
      await commitToCloud();
      return NextResponse.json({ success: true, purged: true }, { headers: NO_CACHE_HEADERS });
    }

    const archived = archiveEmployee(params.id);
    if (!archived) {
      return NextResponse.json({ error: "Xodim topilmadi" }, { status: 404, headers: NO_CACHE_HEADERS });
    }
    await commitToCloud();
    return NextResponse.json({ success: true, archived: true, employee: archived }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: err?.status === 400 ? 400 : 500, headers: NO_CACHE_HEADERS });
  }
}
