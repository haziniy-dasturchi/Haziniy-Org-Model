import { NextRequest, NextResponse } from "next/server";
import { checkAdminSession } from "@/lib/adminAuth";
import { ensureStoreSyncedFromSupabase, readStore, writeStore, commitToCloud } from "@/lib/dataStore";
import {
  CHUNK_SIZE,
  MAX_CHUNKS,
  MAX_PRESENTATION_SIZE,
  countChunks,
  deletePresentationFile,
  detectPresentationKind,
  isValidFileId,
  newPresentationFileId,
  retirePresentation,
  saveChunk,
  splitExpiredRetired,
} from "@/lib/presentationFiles";
import { PresentationFile } from "@/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NO_CACHE = { "Cache-Control": "no-store" };

function deny() {
  return NextResponse.json({ error: "Faqat admin uchun ruxsat berilgan" }, { status: 403, headers: NO_CACHE });
}

function employeeExists(id: string): boolean {
  return readStore().employees.some((e) => e.id === id);
}

/** Eski faylni iste'fodagi ro'yxatga qo'shadi va muddati o'tganlarini qaytaradi (o'chirish uchun). */
function rotateRetired(store: ReturnType<typeof readStore>, old: PresentationFile | null) {
  let list = store.retiredPresentations;
  if (old) list = retirePresentation(list, old.file_id, old.chunks);
  const [keep, expired] = splitExpiredRetired(list);
  store.retiredPresentations = keep;
  return expired;
}

/**
 * POST ?start=1          -> yangi file_id beradi
 * POST ?file=..&index=.. -> xom (binary) bo'lakni saqlaydi (<= 2MB)
 */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  if (!checkAdminSession()) return deny();
  try {
    await ensureStoreSyncedFromSupabase(false);
    if (!employeeExists(params.id)) {
      return NextResponse.json({ error: "Xodim topilmadi" }, { status: 404, headers: NO_CACHE });
    }
    const sp = new URL(request.url).searchParams;

    if (sp.get("start") === "1") {
      return NextResponse.json({ file_id: newPresentationFileId(), chunk_size: CHUNK_SIZE }, { headers: NO_CACHE });
    }

    const fileId = sp.get("file") || "";
    const index = Number(sp.get("index"));
    if (!isValidFileId(fileId) || !Number.isInteger(index) || index < 0 || index >= MAX_CHUNKS) {
      return NextResponse.json({ error: "Noto'g'ri parametrlar" }, { status: 400, headers: NO_CACHE });
    }
    const buf = Buffer.from(await request.arrayBuffer());
    if (buf.length === 0 || buf.length > CHUNK_SIZE) {
      return NextResponse.json({ error: "Bo'lak hajmi noto'g'ri" }, { status: 400, headers: NO_CACHE });
    }
    await saveChunk(fileId, index, buf);
    return NextResponse.json({ success: true }, { headers: NO_CACHE });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: NO_CACHE });
  }
}

/** PUT {file_id, name, mime, size, chunks} -> yuklashni yakunlaydi va xodimga biriktiradi */
export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  if (!checkAdminSession()) return deny();
  try {
    const body = await request.json();
    const fileId = String(body.file_id || "");
    const name = String(body.name || "taqdimot").slice(0, 200);
    const size = Number(body.size);
    const chunks = Number(body.chunks);
    const detected = detectPresentationKind(name, String(body.mime || ""));

    if (!detected) {
      return NextResponse.json({ error: "Faqat PDF, HTML yoki PPTX fayl yuklash mumkin" }, { status: 400, headers: NO_CACHE });
    }
    if (
      !isValidFileId(fileId) ||
      !Number.isFinite(size) || size <= 0 || size > MAX_PRESENTATION_SIZE ||
      chunks !== Math.ceil(size / CHUNK_SIZE)
    ) {
      return NextResponse.json({ error: "Noto'g'ri fayl ma'lumotlari" }, { status: 400, headers: NO_CACHE });
    }
    if ((await countChunks(fileId, chunks)) !== chunks) {
      return NextResponse.json({ error: "Fayl to'liq yuklanmadi, qaytadan urinib ko'ring" }, { status: 400, headers: NO_CACHE });
    }

    await ensureStoreSyncedFromSupabase(true);
    const store = readStore();
    const idx = store.employees.findIndex((e) => e.id === params.id);
    if (idx < 0) {
      return NextResponse.json({ error: "Xodim topilmadi" }, { status: 404, headers: NO_CACHE });
    }
    const old = store.employees[idx].presentation;
    const presentation: PresentationFile = {
      file_id: fileId,
      name,
      kind: detected.kind,
      mime: detected.mime,
      size,
      chunks,
      uploaded_at: new Date().toISOString(),
    };
    store.employees[idx] = { ...store.employees[idx], presentation };
    // Yangi fayl to'liq yozilgan va tekshirilgan — endi havolani almashtiramiz. Eski fayl
    // darhol o'chirilmaydi: sahifani oldin ochganlar uni yana bir necha soat ola oladi.
    const expired = rotateRetired(store, old && old.file_id !== fileId ? old : null);
    writeStore(store);
    await commitToCloud();
    for (const r of expired) await deletePresentationFile(r.file_id, r.chunks);
    return NextResponse.json({ success: true, presentation }, { headers: NO_CACHE });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: NO_CACHE });
  }
}

/** DELETE -> taqdimotni olib tashlaydi */
export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  if (!checkAdminSession()) return deny();
  try {
    await ensureStoreSyncedFromSupabase(true);
    const store = readStore();
    const idx = store.employees.findIndex((e) => e.id === params.id);
    if (idx < 0) {
      return NextResponse.json({ error: "Xodim topilmadi" }, { status: 404, headers: NO_CACHE });
    }
    const old = store.employees[idx].presentation;
    store.employees[idx] = { ...store.employees[idx], presentation: null };
    const expired = rotateRetired(store, null);
    writeStore(store);
    await commitToCloud();
    // O'chirish so'ralgan fayl darhol o'chadi (u endi hech kimga ko'rsatilmasligi kerak)
    if (old) await deletePresentationFile(old.file_id, old.chunks);
    for (const r of expired) await deletePresentationFile(r.file_id, r.chunks);
    return NextResponse.json({ success: true }, { headers: NO_CACHE });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500, headers: NO_CACHE });
  }
}
