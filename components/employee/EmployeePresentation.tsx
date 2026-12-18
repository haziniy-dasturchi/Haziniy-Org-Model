"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Presentation,
  Upload,
  Trash2,
  Maximize2,
  Download,
  Loader2,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";
import { PresentationFile } from "@/types";

interface Props {
  employeeId: string;
  presentation: PresentationFile | null | undefined;
  isAdmin: boolean;
  readOnly?: boolean;
  onChange: (p: PresentationFile | null) => void;
}

const ACCEPT =
  ".pdf,.html,.htm,.pptx,application/pdf,text/html,application/vnd.openxmlformats-officedocument.presentationml.presentation";
const MAX_SIZE = 40 * 1024 * 1024;

const KIND_LABEL: Record<PresentationFile["kind"], string> = {
  pdf: "PDF",
  html: "HTML",
  pptx: "PowerPoint",
};

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function fetchPresentationBytes(p: PresentationFile): Promise<Uint8Array> {
  const parts = await Promise.all(
    Array.from({ length: p.chunks }, async (_, i) => {
      const res = await fetch(`/api/presentation/${p.file_id}/${i}`);
      if (!res.ok) throw new Error(`Taqdimotni yuklab bo'lmadi (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    })
  );
  const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
  let off = 0;
  for (const part of parts) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

export function EmployeePresentation({ employeeId, presentation, isAdmin, readOnly, onChange }: Props) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const pptxRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Saytda (localhost emas) PPTX Microsoft Office Online ko'ruvchisida ochiladi — asl ko'rinishda.
  // null = hali aniqlanmagan (SSR), true/false = brauzerda aniqlangan
  const [publicHost, setPublicHost] = useState<boolean | null>(null);
  useEffect(() => {
    setPublicHost(!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname));
  }, []);

  const fileUrl = presentation
    ? `/api/presentation/${presentation.file_id}/file/${encodeURIComponent(presentation.name)}`
    : null;
  const useOffice = presentation?.kind === "pptx" && publicHost === true;
  const officeSrc =
    useOffice && fileUrl
      ? `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(window.location.origin + fileUrl)}`
      : null;

  // Taqdimot faylini yuklab olish (Office ko'ruvchisi o'zi yuklaydi)
  useEffect(() => {
    setBytes(null);
    setError(null);
    if (!presentation || publicHost === null || useOffice) return;
    let cancelled = false;
    setLoading(true);
    fetchPresentationBytes(presentation)
      .then((b) => {
        if (!cancelled) setBytes(b);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [presentation?.file_id, publicHost, useOffice]); // eslint-disable-line react-hooks/exhaustive-deps

  // Yuklab olish / PDF uchun blob URL
  useEffect(() => {
    if (!bytes || !presentation) {
      setBlobUrl(null);
      return;
    }
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: presentation.mime }));
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [bytes, presentation]);

  // PPTX ni brauzerda chizish
  useEffect(() => {
    if (!bytes || presentation?.kind !== "pptx" || !pptxRef.current) return;
    const host = pptxRef.current;
    let previewer: any = null;
    let cancelled = false;
    host.innerHTML = "";
    import("pptx-preview")
      .then(({ init }) => {
        if (cancelled) return;
        const width = host.clientWidth || 800;
        previewer = init(host, { width, height: Math.round((width * 9) / 16), mode: "slide" });
        const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        return previewer.preview(buf);
      })
      .catch((err) => {
        console.error("pptx-preview:", err);
        if (!cancelled) setError("PowerPoint faylini ko'rsatib bo'lmadi. Uni yuklab olib oching yoki PDF qilib yuklang.");
      });
    return () => {
      cancelled = true;
      try {
        previewer?.destroy?.();
      } catch {}
      host.innerHTML = "";
    };
  }, [bytes, presentation?.kind]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = frameRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  }, []);

  async function handleUpload(file: File) {
    setError(null);
    const ext = file.name.toLowerCase().split(".").pop();
    if (ext === "ppt") {
      setError("Eski .ppt formatini brauzer ochmaydi. PowerPoint'da \"Save As → .pptx\" yoki PDF qilib saqlab, qayta yuklang.");
      return;
    }
    if (!["pdf", "html", "htm", "pptx"].includes(ext || "")) {
      setError("Faqat PDF, HTML yoki PPTX fayl yuklash mumkin.");
      return;
    }
    if (file.size > MAX_SIZE) {
      setError(`Fayl juda katta (${formatSize(file.size)}). Ko'pi bilan 40 MB.`);
      return;
    }
    setUploadPct(0);
    try {
      const startRes = await fetch(`/api/employees/${employeeId}/presentation?start=1`, { method: "POST" });
      const start = await startRes.json();
      if (!startRes.ok) throw new Error(start.error || "Yuklashni boshlab bo'lmadi");
      const chunkSize: number = start.chunk_size;
      const chunks = Math.ceil(file.size / chunkSize);

      for (let i = 0; i < chunks; i++) {
        const blob = file.slice(i * chunkSize, Math.min(file.size, (i + 1) * chunkSize));
        let ok = false;
        let lastErr = "";
        for (let attempt = 0; attempt < 3 && !ok; attempt++) {
          const res = await fetch(`/api/employees/${employeeId}/presentation?file=${start.file_id}&index=${i}`, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: blob,
          });
          ok = res.ok;
          if (!ok) lastErr = (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`;
        }
        if (!ok) throw new Error(lastErr);
        setUploadPct(Math.round(((i + 1) / chunks) * 100));
      }

      const doneRes = await fetch(`/api/employees/${employeeId}/presentation`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_id: start.file_id, name: file.name, mime: file.type, size: file.size, chunks }),
      });
      const done = await doneRes.json();
      if (!doneRes.ok) throw new Error(done.error || "Saqlab bo'lmadi");
      onChange(done.presentation);
    } catch (e: any) {
      setError("Yuklashda xatolik: " + e.message);
    } finally {
      setUploadPct(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleDelete() {
    if (!confirm("Taqdimotni o'chirasizmi?")) return;
    setError(null);
    const res = await fetch(`/api/employees/${employeeId}/presentation`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "O'chirib bo'lmadi");
      return;
    }
    onChange(null);
  }

  const canEdit = isAdmin && !readOnly;
  if (!presentation && !canEdit) return null;

  const htmlText = bytes && presentation?.kind === "html" ? new TextDecoder().decode(bytes) : null;

  return (
    <div className="mt-6 pt-6 border-t border-emerald-900/10 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-900/60">
          <Presentation className="w-4 h-4 text-brand-accent" />
          <span>Taqdimot</span>
          {presentation && (
            <span className="normal-case tracking-normal font-semibold text-slate-400">
              · {KIND_LABEL[presentation.kind]} · {formatSize(presentation.size)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {presentation && (bytes || useOffice) && (
            <>
              <button
                type="button"
                onClick={toggleFullscreen}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-emerald-900/10 hover:border-brand-accent/50 text-xs font-bold text-brand-dark transition cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5 text-brand-accent" />
                To&apos;liq ekran
              </button>
              {(blobUrl || fileUrl) && (
                <a
                  href={blobUrl || fileUrl || undefined}
                  download={presentation.name}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-emerald-900/10 hover:border-brand-accent/50 text-xs font-bold text-brand-dark transition"
                >
                  <Download className="w-3.5 h-3.5 text-brand-accent" />
                  Yuklab olish
                </a>
              )}
            </>
          )}
          {canEdit && (
            <>
              <button
                type="button"
                disabled={uploadPct !== null}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-brand-dark hover:bg-[#002824] text-white text-xs font-bold transition cursor-pointer disabled:opacity-60"
              >
                {presentation ? <RefreshCw className="w-3.5 h-3.5 text-brand-accent" /> : <Upload className="w-3.5 h-3.5 text-brand-accent" />}
                {presentation ? "Almashtirish" : "Taqdimot yuklash"}
              </button>
              {presentation && (
                <button
                  type="button"
                  disabled={uploadPct !== null}
                  onClick={handleDelete}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-rose-200 hover:bg-rose-50 text-xs font-bold text-rose-700 transition cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  O&apos;chirish
                </button>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPT}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUpload(f);
                }}
              />
            </>
          )}
        </div>
      </div>

      {uploadPct !== null && (
        <div className="rounded-2xl border border-emerald-900/10 bg-emerald-50/40 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-brand-dark">
            <Loader2 className="w-4 h-4 animate-spin text-brand-accent" />
            Yuklanmoqda... {uploadPct}%
          </div>
          <div className="h-2 rounded-full bg-emerald-900/10 overflow-hidden">
            <div className="h-full bg-brand-accent transition-all" style={{ width: `${uploadPct}%` }} />
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>{error}</span>
        </div>
      )}

      {!presentation && canEdit && uploadPct === null && (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) handleUpload(f);
          }}
          className="w-full p-6 rounded-2xl border-2 border-dashed border-emerald-900/15 hover:border-brand-accent/50 bg-slate-50/60 hover:bg-emerald-50/40 text-center transition cursor-pointer"
        >
          <Upload className="w-6 h-6 mx-auto text-brand-accent mb-2" />
          <div className="text-xs sm:text-sm font-bold text-brand-dark">Taqdimot faylini tanlang yoki shu yerga tashlang</div>
          <div className="text-[11px] text-slate-500 mt-1">PDF, HTML yoki PowerPoint (.pptx) · 40 MB gacha</div>
        </button>
      )}

      {presentation && (
        <div
          ref={frameRef}
          className={`relative w-full overflow-hidden bg-slate-900 ${
            isFullscreen ? "h-screen" : "rounded-2xl border border-emerald-900/10 shadow-sm"
          } ${!isFullscreen && (presentation.kind !== "pptx" || useOffice) ? "aspect-[16/10]" : ""}`}
        >
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs font-bold text-white/80 min-h-[240px]">
              <Loader2 className="w-5 h-5 animate-spin text-brand-accent" />
              Taqdimot yuklanmoqda...
            </div>
          )}

          {presentation.kind === "html" && htmlText !== null && (
            // sandbox (allow-same-origin YO'Q): HTML ichidagi skriptlar saytga, cookie'larga tegolmaydi
            <iframe
              title={presentation.name}
              srcDoc={htmlText}
              sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
              allow="fullscreen"
              className="absolute inset-0 w-full h-full border-0 bg-white"
            />
          )}

          {presentation.kind === "pdf" && blobUrl && (
            <iframe title={presentation.name} src={blobUrl} className="absolute inset-0 w-full h-full border-0 bg-white" />
          )}

          {officeSrc && (
            <iframe
              title={presentation.name}
              src={officeSrc}
              allow="fullscreen"
              allowFullScreen
              className="absolute inset-0 w-full h-full border-0 bg-white"
            />
          )}

          {presentation.kind === "pptx" && publicHost === false && (
            <div
              ref={pptxRef}
              className={`w-full bg-white ${isFullscreen ? "h-full flex items-center justify-center" : "min-h-[240px]"}`}
            />
          )}
        </div>
      )}
    </div>
  );
}
