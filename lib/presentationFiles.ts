import fs from "fs";
import os from "os";
import path from "path";
import { getSyncSupabaseClient } from "./supabaseSync";

/**
 * Taqdimot fayllari (PDF / HTML / PPTX) store JSON'iga qo'shilmaydi — aks holda har bir
 * so'rovda bir necha MB ortiqcha yuklanardi. Ular 2MB lik bo'laklarga bo'linib, mavjud
 * `ai_recommendations` jadvalida alohida qatorlar sifatida saqlanadi.
 *
 * Kalit: created_at = 1990-01-01 + (fileNo * 1000 + index) soniya. Bu sanalar har doim
 * 2015 dan oldin bo'ladi, shuning uchun "eng so'nggi snapshot" so'rovlari va tozalash
 * (faqat 2015+ qatorlar) ularga hech qachon tegmaydi.
 */
export const CHUNK_SIZE = 2 * 1024 * 1024; // xom bayt; Vercel 4.5MB limitidan ancha past
export const MAX_PRESENTATION_SIZE = 40 * 1024 * 1024;
export const MAX_CHUNKS = Math.ceil(MAX_PRESENTATION_SIZE / CHUNK_SIZE);
const BASE_MS = Date.UTC(1990, 0, 1);
const MAX_FILE_NO = 400000; // 400000*1000s ≈ 12.7 yil -> 2002 dan oshmaydi

export function newPresentationFileId(): string {
  return String(1 + Math.floor(Math.random() * (MAX_FILE_NO - 1)));
}

export function isValidFileId(fileId: string): boolean {
  if (!/^\d{1,6}$/.test(fileId)) return false;
  const n = Number(fileId);
  return n >= 1 && n < MAX_FILE_NO;
}

function chunkTimestamp(fileId: string, index: number): string {
  return new Date(BASE_MS + (Number(fileId) * 1000 + index) * 1000).toISOString();
}

// ---------- Lokal (Supabase o'chirilgan) rejim uchun disk ----------
const localDir = path.join(os.tmpdir(), "haziniy-presentations");
function localPath(fileId: string, index: number) {
  return path.join(localDir, `${fileId}_${index}.bin`);
}

// Bir instansiya ichida qayta yuklamaslik uchun kichik kesh
const chunkCache = new Map<string, Buffer>();
const CACHE_LIMIT_BYTES = 60 * 1024 * 1024;
let cacheBytes = 0;
function cachePut(key: string, buf: Buffer) {
  if (chunkCache.has(key)) return;
  chunkCache.set(key, buf);
  cacheBytes += buf.length;
  while (cacheBytes > CACHE_LIMIT_BYTES && chunkCache.size > 0) {
    const first = chunkCache.keys().next().value as string;
    cacheBytes -= chunkCache.get(first)!.length;
    chunkCache.delete(first);
  }
}

export async function saveChunk(fileId: string, index: number, data: Buffer): Promise<void> {
  const sb = getSyncSupabaseClient();
  if (!sb) {
    fs.mkdirSync(localDir, { recursive: true });
    fs.writeFileSync(localPath(fileId, index), data);
    return;
  }
  const created_at = chunkTimestamp(fileId, index);
  // Qayta urinishda (retry) dublikat bo'lmasligi uchun avval eskisini o'chiramiz
  await (sb as any).from("ai_recommendations").delete().eq("created_at", created_at);
  const { data: row, error } = await (sb as any)
    .from("ai_recommendations")
    .insert({ recommendation_text: data.toString("base64"), created_at })
    .select("id, created_at")
    .single();
  if (error) throw new Error("Bo'lakni saqlab bo'lmadi: " + error.message);
  // Xavfsizlik: agar baza created_at ni e'tiborsiz qoldirsa, bu qator "eng so'nggi snapshot"
  // bo'lib qolardi — darhol o'chirib, xato qaytaramiz.
  if (!row || new Date(row.created_at).getTime() >= Date.UTC(2015, 0, 1)) {
    if (row?.id) await (sb as any).from("ai_recommendations").delete().eq("id", row.id);
    throw new Error("Baza fayl bo'lagi sanasini qabul qilmadi");
  }
}

export async function getChunk(fileId: string, index: number): Promise<Buffer | null> {
  const key = `${fileId}:${index}`;
  const cached = chunkCache.get(key);
  if (cached) return cached;

  const sb = getSyncSupabaseClient();
  let buf: Buffer | null = null;
  if (!sb) {
    const p = localPath(fileId, index);
    buf = fs.existsSync(p) ? fs.readFileSync(p) : null;
  } else {
    const { data, error } = await (sb as any)
      .from("ai_recommendations")
      .select("recommendation_text")
      .eq("created_at", chunkTimestamp(fileId, index))
      .limit(1);
    if (error) throw new Error(error.message);
    if (data && data[0]?.recommendation_text) {
      buf = Buffer.from(data[0].recommendation_text, "base64");
    }
  }
  if (buf) cachePut(key, buf);
  return buf;
}

/** Barcha bo'laklar yuklanganini tekshiradi (ma'lumotni yuklab olmasdan). */
export async function countChunks(fileId: string, chunks: number): Promise<number> {
  const sb = getSyncSupabaseClient();
  if (!sb) {
    let n = 0;
    for (let i = 0; i < chunks; i++) if (fs.existsSync(localPath(fileId, i))) n++;
    return n;
  }
  const { count, error } = await (sb as any)
    .from("ai_recommendations")
    .select("id", { count: "exact", head: true })
    .gte("created_at", chunkTimestamp(fileId, 0))
    .lte("created_at", chunkTimestamp(fileId, chunks - 1));
  if (error) throw new Error(error.message);
  return count || 0;
}

export async function deletePresentationFile(fileId: string, chunks: number): Promise<void> {
  if (!isValidFileId(fileId)) return;
  const count = Math.min(Math.max(chunks, 1), MAX_CHUNKS);
  for (let i = 0; i < count; i++) chunkCache.delete(`${fileId}:${i}`);
  const sb = getSyncSupabaseClient();
  if (!sb) {
    for (let i = 0; i < count; i++) {
      try {
        fs.unlinkSync(localPath(fileId, i));
      } catch {}
    }
    return;
  }
  try {
    await (sb as any)
      .from("ai_recommendations")
      .delete()
      .gte("created_at", chunkTimestamp(fileId, 0))
      .lte("created_at", chunkTimestamp(fileId, count - 1));
  } catch {
    // tozalash muhim emas
  }
}

export function detectPresentationKind(name: string, mime: string): { kind: "pdf" | "html" | "pptx"; mime: string } | null {
  const ext = name.toLowerCase().split(".").pop() || "";
  if (ext === "pdf" || mime === "application/pdf") return { kind: "pdf", mime: "application/pdf" };
  if (ext === "html" || ext === "htm" || mime === "text/html") return { kind: "html", mime: "text/html" };
  if (ext === "pptx" || mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation") {
    return { kind: "pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
  }
  return null;
}

// ---------- Almashtirilgan fayllar uchun kechiktirilgan o'chirish ----------
export const RETIRE_GRACE_MS = 6 * 60 * 60 * 1000; // 6 soat

type RetiredList = { file_id: string; chunks: number; retired_at: string }[];

/** Eski faylni darhol o'chirmasdan "iste'fodagi" ro'yxatga qo'shadi. */
export function retirePresentation(list: RetiredList | undefined, fileId: string, chunks: number): RetiredList {
  const rest = (list || []).filter((r) => r.file_id !== fileId);
  return [...rest, { file_id: fileId, chunks, retired_at: new Date().toISOString() }];
}

/** Muddati o'tgan iste'fodagi fayllarni ajratib beradi: [qoladiganlar, o'chiriladiganlar]. */
export function splitExpiredRetired(list: RetiredList | undefined): [RetiredList, RetiredList] {
  const now = Date.now();
  const keep: RetiredList = [];
  const expired: RetiredList = [];
  for (const r of list || []) {
    (now - new Date(r.retired_at).getTime() > RETIRE_GRACE_MS ? expired : keep).push(r);
  }
  return [keep, expired];
}

export function isRetiredActive(list: RetiredList | undefined, fileId: string): { chunks: number } | null {
  const r = (list || []).find((x) => x.file_id === fileId);
  if (!r || Date.now() - new Date(r.retired_at).getTime() > RETIRE_GRACE_MS) return null;
  return { chunks: r.chunks };
}

type OwnerStore = {
  employees: { presentation?: { file_id: string; chunks: number } | null }[];
  archivedEmployees?: { presentation?: { file_id: string; chunks: number } | null }[];
  retiredPresentations?: RetiredList;
};

/**
 * Fayl kimga tegishli ekanini aniqlaydi. "public" = faol xodim fayli yoki yaqinda
 * almashtirilgan fayl (hamma ko'ra oladi); "archived" = arxivdagi xodim fayli (faqat admin).
 */
export function findPresentationOwner(
  store: OwnerStore,
  fileId: string
): { chunks: number; scope: "public" | "archived" } | null {
  const active = store.employees.find((e) => e.presentation?.file_id === fileId)?.presentation;
  if (active) return { chunks: active.chunks, scope: "public" };
  const retired = isRetiredActive(store.retiredPresentations, fileId);
  if (retired) return { chunks: retired.chunks, scope: "public" };
  const archived = store.archivedEmployees?.find((e) => e.presentation?.file_id === fileId)?.presentation;
  if (archived) return { chunks: archived.chunks, scope: "archived" };
  return null;
}
