import { createClient } from "@supabase/supabase-js";

const VALID_FALLBACK_URL = "https://ctkkyqokpfspejvwkxtq.supabase.co";
const VALID_FALLBACK_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0a2t5cW9rcGZzcGVqdndreHRxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk3OTIwMzksImV4cCI6MjEwNTM2ODAzOX0.ObXuP-ewibpcJg_rlmseod6cIBIGizbuJo7_FbIo12E";

export let lastSupabaseSyncError: string | null = null;
export function getLastSupabaseSyncError(): string | null {
  return lastSupabaseSyncError;
}
let isPushing = false;
let pendingStoreToPush: any = null;

export function getSyncSupabaseClient(forceFallback = false) {
  // Local testing without touching the production database
  if (process.env.DISABLE_SUPABASE_SYNC === "1") return null;
  const url = forceFallback
    ? VALID_FALLBACK_URL
    : process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || VALID_FALLBACK_URL;

  const key = forceFallback
    ? VALID_FALLBACK_KEY
    : process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      VALID_FALLBACK_KEY;

  if (!url || !key) return null;

  try {
    return createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          return fetch(input, {
            ...init,
            signal: init?.signal ?? AbortSignal.timeout(20000),
            cache: "no-store",
            next: { revalidate: 0 },
          } as RequestInit).catch((err: any) => {
            // undici hides the real reason (size limit, reset, DNS...) in err.cause
            const cause = err?.cause ? ` (cause: ${err.cause.code || ""} ${err.cause.message || err.cause})` : "";
            const size = typeof init?.body === "string" ? ` [body ${(init.body.length / 1048576).toFixed(2)}MB]` : "";
            throw new TypeError(`${err?.message || "fetch failed"}${cause}${size}`);
          });
        },
      },
    });
  } catch (err: any) {
    lastSupabaseSyncError = "Client creation failed: " + err.message;
    console.error("Failed to initialize Supabase client for sync:", err);
    return null;
  }
}

/**
 * Fast snapshot fetch: queries only the top 2 rows, saving 80-90% bandwidth.
 */
function parseSnapshotRow(row: any): any | null {
  if (row && row.recommendation_text && typeof row.recommendation_text === "string") {
    try {
      const parsed = JSON.parse(row.recommendation_text);
      if (parsed && parsed.__haziniy_store_sync__ && parsed.data && Array.isArray(parsed.data.departments)) {
        return parsed.data;
      }
      if (parsed && Array.isArray(parsed.departments) && parsed.departments.length > 0) {
        return parsed;
      }
    } catch {
      // ignore corrupted row
    }
  }
  return null;
}

function sameAsFallback(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || VALID_FALLBACK_URL;
  return url === VALID_FALLBACK_URL;
}

async function withFallback<T>(run: (client: any) => Promise<{ data: T; error: any }>): Promise<{ data: T | null; error: any }> {
  const sb = getSyncSupabaseClient();
  if (!sb) return { data: null, error: new Error("No client") };
  let res = await run(sb);
  if (res.error && !sameAsFallback()) {
    const fb = getSyncSupabaseClient(true);
    if (fb) res = await run(fb);
  }
  return res;
}

/**
 * Very cheap query (no payload): returns the id of the newest snapshot row.
 * Used on every request to detect whether this instance's in-memory copy is stale.
 */
export async function fetchLatestSnapshotId(): Promise<string | null> {
  try {
    const { data, error } = await withFallback<any[]>((c) =>
      c.from("ai_recommendations").select("id").order("created_at", { ascending: false }).limit(1)
    );
    if (error || !data || data.length === 0) {
      lastSupabaseSyncError = error ? error.message : "Empty data returned";
      return null;
    }
    return String(data[0].id);
  } catch (err: any) {
    lastSupabaseSyncError = "Exception: " + err.message;
    return null;
  }
}

/**
 * Downloads the newest valid snapshot (one ~2MB row; older rows only if the newest is invalid).
 */
export async function fetchStoreSnapshotFromSupabase(): Promise<{ id: string; data: any } | null> {
  try {
    const { data, error } = await withFallback<any[]>((c) =>
      c
        .from("ai_recommendations")
        .select("id, recommendation_text, created_at")
        .order("created_at", { ascending: false })
        .limit(1)
    );
    if (error || !data || data.length === 0) {
      lastSupabaseSyncError = error ? error.message : "Empty data returned";
      return null;
    }

    let rows: any[] = data;
    let parsed = parseSnapshotRow(rows[0]);
    if (!parsed) {
      const older = await withFallback<any[]>((c) =>
        c
          .from("ai_recommendations")
          .select("id, recommendation_text, created_at")
          .order("created_at", { ascending: false })
          .range(1, 5)
      );
      rows = older.data || [];
      for (const row of rows) {
        parsed = parseSnapshotRow(row);
        if (parsed) {
          lastSupabaseSyncError = null;
          return { id: String(data[0].id), data: parsed };
        }
      }
      lastSupabaseSyncError = "No valid store sync record found";
      return null;
    }

    lastSupabaseSyncError = null;
    return { id: String(rows[0].id), data: parsed };
  } catch (err: any) {
    lastSupabaseSyncError = "Exception: " + err.message;
    console.warn("fetchStoreSnapshotFromSupabase exception:", err.message);
    return null;
  }
}

/**
 * Pushes the store snapshot to Supabase and ensures data is saved.
 */
export async function pushStoreSnapshotToSupabase(store: any): Promise<string | false> {
  let sb = getSyncSupabaseClient();
  if (!sb) {
    return false;
  }

  try {
    const payload = {
      __haziniy_store_sync__: true,
      version: Date.now(),
      updated_at: new Date().toISOString(),
      departmentsCount: store.departments ? store.departments.length : 0,
      positionsCount: store.positions ? store.positions.length : 0,
      employeesCount: store.employees ? store.employees.length : 0,
      data: store,
    };

    const body = JSON.stringify(payload);
    let { data: inserted, error } = await (sb as any)
      .from("ai_recommendations")
      .insert({ recommendation_text: body })
      .select("id")
      .single();

    if (error && !sameAsFallback()) {
      const fallbackSb = getSyncSupabaseClient(true);
      if (fallbackSb) {
        const retry = await (fallbackSb as any)
          .from("ai_recommendations")
          .insert({ recommendation_text: body })
          .select("id")
          .single();
        inserted = retry.data;
        error = retry.error;
      }
    }

    if (error) {
      lastSupabaseSyncError = "Push error: " + error.message;
      console.error("pushStoreSnapshotToSupabase error:", error.message);
      return false;
    }

    lastSupabaseSyncError = null;
    const insertedId = inserted && inserted.id != null ? String(inserted.id) : "unknown";

    // Asynchronous lightweight cleanup: keep latest 10 snapshots
    try {
      const client = getSyncSupabaseClient() || getSyncSupabaseClient(true);
      if (client) {
        const { data: allRows } = await (client as any)
          .from("ai_recommendations")
          .select("id, created_at")
          // Taqdimot fayl bo'laklari 1990-2010 sanalari bilan saqlanadi — ularga tegmaymiz
          .gte("created_at", "2015-01-01T00:00:00Z")
          .order("created_at", { ascending: false })
          .limit(40);

        // Keep the latest 10 snapshots (~25MB) so accidental changes can be recovered
        if (allRows && (allRows as any[]).length > 10) {
          const idsToDelete = (allRows as any[]).slice(10).map((r: any) => r.id);
          await (client as any).from("ai_recommendations").delete().in("id", idsToDelete);
        }
      }
    } catch {
      // cleanup is non-critical
    }

    return insertedId;
  } catch (err: any) {
    lastSupabaseSyncError = "Push exception: " + err.message;
    console.error("pushStoreSnapshotToSupabase exception:", err.message);
    return false;
  }
}
