// Bir martalik ma'lumot ko'chirish (idempotent):
//  1. Boshqaruv bo'limida "BOSH MENEJER" lavozimi (umumiy ko'rinishda eng yuqorida turadi).
//  2. Xoldarov Azizbek — Bosh menejer (umumiy boshqaruv); filiallardagi menejerligi saqlanadi.
//  3. Filiallardagi "asoschi" belgisi olib tashlanadi.
// Usage: node scripts/migrate_head_manager.mjs <in.json> [out.json]
import fs from "fs";

const [, , inFile, outFile = inFile] = process.argv;
if (!inFile) throw new Error("Usage: node scripts/migrate_head_manager.mjs <in.json> [out.json]");
const store = JSON.parse(fs.readFileSync(inFile, "utf8"));
const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();

// 1. Lavozim
const HEAD_ID = "pos-bosh-0";
let head = store.positions.find((p) => /bosh\s+(menejer|direktor)/i.test(p.title));
if (!head) {
  head = {
    id: HEAD_ID,
    department_id: "dept-boshqaruv",
    title: "BOSH MENEJER",
    yqm_text:
      "BARCHA FILIALLAR FAOLIYATINI KORXONA MAQSADI SARI MUVOFIQLASHTIRISH VA FILIAL MENEJERLARINI SAMIMIY BOSHQARISH",
    status: "mavjud",
    sort_order: 0,
    created_at: new Date().toISOString(),
  };
  store.positions.unshift(head);
  console.log("• BOSH MENEJER lavozimi yaratildi");
}

// 2. Azizbek
const az = store.employees.find((e) => /xold[ao]rov azizbek|azizbek xold[ao]rov/.test(norm(e.full_name)));
if (!az) throw new Error("Xoldarov Azizbek topilmadi");
const list = (az.assignments || []).filter((a) => !(a.position_id === head.id));
az.assignments = [{ branch_id: "all", position_id: head.id }, ...list];
az.position_id = head.id;
az.branch_id = "all";
az.branch_ids = [...new Set(az.assignments.map((a) => a.branch_id))];
console.log("• " + az.full_name + ": Bosh menejer + " + list.length + " ta filial menejerligi");

// Boshqa xodimlarda Bosh menejer bo'lsa — olib tashlanmaydi, faqat ogohlantiriladi
for (const e of store.employees) {
  if (e.id !== az.id && (e.assignments || []).some((a) => a.position_id === head.id)) {
    console.log("  ! " + e.full_name + " ham Bosh menejer sifatida belgilangan");
  }
}

// 3. Asoschi belgisi
for (const b of store.branches) {
  if (b.founder_employee_id) {
    b.founder_employee_id = null;
    console.log("• " + b.name + ": asoschi belgisi olib tashlandi");
  }
}

fs.writeFileSync(outFile, JSON.stringify(store));
console.log("Tayyor.");
