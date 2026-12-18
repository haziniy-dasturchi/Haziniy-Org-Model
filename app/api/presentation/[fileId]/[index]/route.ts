import { NextResponse } from "next/server";
import { ensureStoreSyncedFromSupabase, readStore } from "@/lib/dataStore";
import { checkAdminSession } from "@/lib/adminAuth";
import { findPresentationOwner, getChunk, isValidFileId } from "@/lib/presentationFiles";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Taqdimot faylining bitta bo'lagini (<= 2MB) qaytaradi. Brauzer bo'laklarni yig'ib,
// faylni o'zi ko'rsatadi. file_id lar qayta ishlatilmaydi, shuning uchun kesh "immutable".
export async function GET(_request: Request, { params }: { params: { fileId: string; index: string } }) {
  const { fileId } = params;
  const index = Number(params.index);
  if (!isValidFileId(fileId) || !Number.isInteger(index) || index < 0) {
    return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  await ensureStoreSyncedFromSupabase(false);
  let owner = findPresentationOwner(readStore(), fileId);
  if (!owner) {
    // Bu instansiyadagi store eskirgan bo'lishi mumkin (fayl hozirgina yuklangan) — bir marta yangilaymiz
    await ensureStoreSyncedFromSupabase(true);
    owner = findPresentationOwner(readStore(), fileId);
  }
  if (!owner || (owner.scope === "archived" && !checkAdminSession()) || index >= owner.chunks) {
    return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const buf = await getChunk(fileId, index);
    if (!buf) return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(buf.length),
        // Arxivdagi xodim fayli faqat adminga — CDN'da umumiy keshlanmasin
        "Cache-Control":
          owner.scope === "public" ? "public, max-age=31536000, s-maxage=31536000, immutable" : "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err: any) {
    return new NextResponse("Error: " + err.message, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
