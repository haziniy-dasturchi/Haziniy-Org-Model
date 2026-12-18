import { NextResponse } from "next/server";
import { ensureStoreSyncedFromSupabase, readStore } from "@/lib/dataStore";

export const dynamic = "force-dynamic";

// Serves employee photos stored as base64 data URLs as real, browser-cacheable images.
// URLs are versioned (?v=<hash>), so they can be cached "immutable" for a year.
export async function GET(request: Request, { params }: { params: { id: string } }) {
  await ensureStoreSyncedFromSupabase(false);
  const store = readStore();
  const emp = store.employees.find((e) => e.id === params.id);
  const dataUrl = emp?.photo_url;

  if (!dataUrl) {
    return new NextResponse("Not found", { status: 404 });
  }
  if (!dataUrl.startsWith("data:")) {
    return NextResponse.redirect(new URL(dataUrl, request.url));
  }

  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(dataUrl);
  if (!match) {
    return new NextResponse("Invalid image", { status: 500 });
  }
  const mime = match[1] || "image/jpeg";
  const body = match[2] ? Buffer.from(match[3], "base64") : Buffer.from(decodeURIComponent(match[3]));

  const versioned = new URL(request.url).searchParams.has("v");
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Length": String(body.length),
      "Cache-Control": versioned
        ? "public, max-age=31536000, s-maxage=31536000, immutable"
        : "public, max-age=300, s-maxage=300",
    },
  });
}
