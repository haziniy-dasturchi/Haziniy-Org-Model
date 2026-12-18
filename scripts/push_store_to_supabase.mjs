// Uploads data/org_store.json to Supabase as the newest store snapshot
// (same format the app writes in lib/supabaseSync.ts).
// Usage: node scripts/push_store_to_supabase.mjs [--dry-run]
import fs from "fs";
import path from "path";
import { createClient } from "@supabase/supabase-js";

const root = process.cwd();
const envFile = path.join(root, ".env.local");
const env = {};
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i > 0 && !line.trim().startsWith("#")) {
      env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
    }
  }
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) throw new Error("Supabase URL/key not found");

const store = JSON.parse(fs.readFileSync(path.join(root, "data", "org_store.json"), "utf8"));
const payload = {
  __haziniy_store_sync__: true,
  version: Date.now(),
  updated_at: new Date().toISOString(),
  departmentsCount: store.departments.length,
  positionsCount: store.positions.length,
  employeesCount: store.employees.length,
  data: store,
};
const body = JSON.stringify(payload);
console.log(`Store: ${store.departments.length} departments, ${store.positions.length} positions, ${store.employees.length} employees, ${(body.length / 1048576).toFixed(2)} MB`);

const sb = createClient(url, key, { auth: { persistSession: false } });

const before = await sb.from("ai_recommendations").select("id, created_at").order("created_at", { ascending: false }).limit(3);
if (before.error) throw new Error("Read failed: " + before.error.message);
console.log("Latest rows before:", before.data);

if (process.argv.includes("--dry-run")) {
  console.log("Dry run — nothing written.");
  process.exit(0);
}

const ins = await sb.from("ai_recommendations").insert({ recommendation_text: body }).select("id, created_at").single();
if (ins.error) throw new Error("Insert failed: " + ins.error.message);
console.log("Inserted snapshot:", ins.data);

const check = await sb.from("ai_recommendations").select("id, recommendation_text").order("created_at", { ascending: false }).limit(1);
const latest = JSON.parse(check.data[0].recommendation_text);
const certs = latest.data.employees
  .filter((e) => /Dilnoza|Kamolova/.test(e.full_name))
  .map((e) => [e.full_name, (e.certificates || []).map((c) => c.title)]);
console.log("Latest snapshot id:", check.data[0].id, certs);
