// Bir martalik ma'lumot ko'chirish (idempotent — qayta ishga tushirsa ham xavfsiz):
//  1. "ASOSCHI" lavozimi olib tashlanadi; uni egallagan xodim arxivga o'tadi (ma'lumotlari saqlanadi).
//     Har bir filial tepasida endi faqat Menejer turadi.
//  2. Xoldarov Azizbek — Haziniy filial va Safar Academy menejeri hamda asoschisi.
//  3. Kamolov Abdulloh — Safar Academy | Qaroqchitol filiali menejeri (oldingi ish joylari saqlanadi).
//  4. Barcha xodimlarda `assignments` (filial + lavozim) maydoni to'ldiriladi.
// Usage: node scripts/migrate_branch_managers.mjs <in.json> [out.json]
import fs from "fs";

const [, , inFile, outFile = inFile] = process.argv;
if (!inFile) throw new Error("Usage: node scripts/migrate_branch_managers.mjs <in.json> [out.json]");
const store = JSON.parse(fs.readFileSync(inFile, "utf8"));

const norm = (s) => String(s || "").toLowerCase().replace(/[‘’`ʻʼ]/g, "'").replace(/\s+/g, " ").trim();
const log = (...a) => console.log("•", ...a);

function assignmentsOf(e) {
  if (Array.isArray(e.assignments) && e.assignments.length) return e.assignments;
  const ids = e.branch_ids?.length ? e.branch_ids : e.branch_id ? [e.branch_id] : [];
  if (!ids.length) return e.position_id ? [{ branch_id: "all", position_id: e.position_id }] : [];
  return ids.map((b) => ({ branch_id: b, position_id: e.position_id ?? null }));
}
function setAssignments(e, list) {
  const seen = new Set();
  const clean = [];
  for (const a of list) {
    const k = a.branch_id + "|" + (a.position_id || "");
    if (!a.branch_id || seen.has(k)) continue;
    seen.add(k);
    clean.push({ branch_id: a.branch_id, position_id: a.position_id || null });
  }
  e.assignments = clean;
  e.position_id = clean[0]?.position_id ?? null;
  e.branch_id = clean[0]?.branch_id ?? null;
  e.branch_ids = [...new Set(clean.map((a) => a.branch_id))];
}

// --- Filiallar
const branchByName = (re) => store.branches.find((b) => re.test(norm(b.name)));
const haziniy = branchByName(/^haziniy/);
const qaroqchitol = branchByName(/qaroqchitol/);
const safar = store.branches.find((b) => /safar academy/.test(norm(b.name)) && !/qaroqchitol/.test(norm(b.name)));
if (!haziniy || !qaroqchitol || !safar) throw new Error("Filiallar topilmadi: " + store.branches.map((b) => b.name).join(" | "));

// --- Lavozimlar
const menejer = store.positions.find((p) => /menejer|direktor/i.test(p.title) && p.department_id === "dept-boshqaruv")
  || store.positions.find((p) => /^menejer$/i.test(p.title.trim()));
if (!menejer) throw new Error("MENEJER lavozimi topilmadi");
const asoschiPositions = store.positions.filter((p) => /asoschi/i.test(p.title));

// --- 1. Asoschi lavozimini olib tashlash
store.archivedEmployees = store.archivedEmployees || [];
for (const pos of asoschiPositions) {
  for (const e of [...store.employees]) {
    const list = assignmentsOf(e);
    if (!list.some((a) => a.position_id === pos.id)) continue;
    const rest = list.filter((a) => a.position_id !== pos.id);
    if (rest.length) {
      setAssignments(e, rest);
      log(`${e.full_name}: "${pos.title}" ish joyi olib tashlandi`);
    } else {
      store.employees = store.employees.filter((x) => x.id !== e.id);
      store.archivedEmployees = [
        { ...e, archived_at: new Date().toISOString(), archived_position_title: pos.title },
        ...store.archivedEmployees.filter((x) => x.id !== e.id),
      ];
      log(`${e.full_name} arxivga o'tkazildi (yagona lavozimi "${pos.title}" edi)`);
    }
  }
  store.positions = store.positions.filter((p) => p.id !== pos.id);
  log(`"${pos.title}" lavozimi olib tashlandi`);
}

// --- 2-3. Menejerlar
const findEmp = (re) => store.employees.find((e) => re.test(norm(e.full_name)));
const azizbek = findEmp(/xold[ao]rov azizbek|azizbek xold[ao]rov/);
const abdulloh = findEmp(/kam[ao]lov abdulloh|abdulloh kam[ao]lov/);
if (!azizbek) throw new Error("Xoldarov Azizbek topilmadi");
if (!abdulloh) throw new Error("Kamolov Abdulloh topilmadi");

// Boshqa xodimlardagi menejerlik shu uch filialdan olinadi (har filialda bitta menejer)
const managed = new Map([
  [haziniy.id, azizbek.id],
  [safar.id, azizbek.id],
  [qaroqchitol.id, abdulloh.id],
]);
for (const e of store.employees) {
  const list = assignmentsOf(e);
  const kept = list.filter(
    (a) => !(a.position_id === menejer.id && managed.has(a.branch_id) && managed.get(a.branch_id) !== e.id)
  );
  if (kept.length !== list.length) {
    log(`${e.full_name}: ${list.length - kept.length} ta menejerlik o'rni boshqa xodimga berildi`);
    if (kept.length) setAssignments(e, kept);
  }
}
const aziz = assignmentsOf(azizbek).filter((a) => a.position_id !== menejer.id);
setAssignments(azizbek, [
  { branch_id: haziniy.id, position_id: menejer.id },
  { branch_id: safar.id, position_id: menejer.id },
  ...aziz,
]);
log(`${azizbek.full_name}: Menejer — ${haziniy.name}, ${safar.name}`);

setAssignments(abdulloh, [{ branch_id: qaroqchitol.id, position_id: menejer.id }, ...assignmentsOf(abdulloh)]);
log(`${abdulloh.full_name}: Menejer — ${qaroqchitol.name} (+ oldingi ish joylari: ${abdulloh.assignments.length - 1})`);

// Asoschi — filial ma'lumoti sifatida
haziniy.founder_employee_id = azizbek.id;
safar.founder_employee_id = azizbek.id;
log(`Asoschi: ${azizbek.full_name} — ${haziniy.name}, ${safar.name}`);

// --- 4. Barcha xodimlarda assignments
for (const e of store.employees) setAssignments(e, assignmentsOf(e));

fs.writeFileSync(outFile, JSON.stringify(store));
console.log(`\nTayyor: ${store.employees.length} faol xodim, ${store.archivedEmployees.length} arxivda, ${store.positions.length} lavozim`);
for (const e of store.employees) {
  const t = e.assignments
    .map((a) => `${store.positions.find((p) => p.id === a.position_id)?.title || "-"}@${store.branches.find((b) => b.id === a.branch_id)?.name || a.branch_id}`)
    .join(", ");
  console.log(`  ${e.full_name}: ${t}`);
}
