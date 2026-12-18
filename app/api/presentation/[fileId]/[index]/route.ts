import { NextResponse } from "next/server";
import { ensureStoreSyncedFromSupabase, readStore } from "@/lib/dataStore";
import { checkAdminSession } from "@/lib/adminAuth";
import { getChunk, isValidFileId } from "@/lib/presentationFiles";

export const dynamic = "force-dynamic";

// Taqdimot faylining bitta bo'lagini (<= 2MB) qaytaradi. Brauzer bo'laklarni yig'ib,
// faylni o'zi ko'rsatadi. file_id lar qayta ishlatilmaydi, shuning uchun kesh "immutable".
export async function GET(_request: Request, { params }: { params: { fileId: string; index: string } }) {
  const { fileId } = params;
  const index = Number(params.index);
  if (!isValidFileId(fileId) || !Number.isInteger(index) || index < 0) {
    return new NextResponse("Not found", { status: 404 });
  }

  await ensureStoreSyncedFromSupabase(false);
  const store = readStore();
  const activeOwner = store.employees.find((e) => e.presentation?.file_id === fileId);
  const owner =
    activeOwner ||
    (checkAdminSession() ? store.archivedEmployees?.find((e) => e.presentation?.file_id === fileId) : undefined);
  if (!owner || !owner.presentation || index >= owner.presentation.chunks) {
    return new NextResponse("Not found", { status: 404 });
  }

  try {
    const buf = await getChunk(fileId, index);
    if (!buf) return new NextResponse("Not found", { status: 404 });
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(buf.length),
        // Arxivdagi xodim fayli faqat adminga — CDN'da umumiy keshlanmasin
        "Cache-Control": activeOwner
          ? "public, max-age=31536000, s-maxage=31536000, immutable"
          : "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err: any) {
    return new NextResponse("Error: " + err.message, { status: 500 });
  }
}
