import { ensureStoreSyncedFromSupabase, readStore } from "@/lib/dataStore";
import { getChunk, isValidFileId } from "@/lib/presentationFiles";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Butun faylni bo'laklarni ketma-ket uzatib (stream) beradi. PowerPoint fayllarini
// Microsoft Office Online ko'ruvchisi shu manzildan o'qiydi. Faqat faol xodimlar fayli.
export async function GET(_request: Request, { params }: { params: { fileId: string; name: string } }) {
  const { fileId } = params;
  if (!isValidFileId(fileId)) return new Response("Not found", { status: 404 });

  await ensureStoreSyncedFromSupabase(false);
  const find = () => readStore().employees.find((e) => e.presentation?.file_id === fileId)?.presentation;
  let found = find();
  if (!found) {
    // Eskirgan store — bir marta yangilab ko'ramiz
    await ensureStoreSyncedFromSupabase(true);
    found = find();
  }
  if (!found) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const p = found;

  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (i >= p.chunks) {
        controller.close();
        return;
      }
      try {
        const buf = await getChunk(fileId, i++);
        if (!buf) throw new Error("missing chunk");
        controller.enqueue(new Uint8Array(buf));
      } catch (err) {
        controller.error(err);
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": p.mime,
      "Content-Length": String(p.size),
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(p.name)}`,
      "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      // HTML bo'lsa ham to'g'ridan-to'g'ri ochilganda sayt nomidan ishlay olmasin
      "Content-Security-Policy": "sandbox allow-scripts allow-popups",
    },
  });
}
