"use client";

import React from "react";
import { Building2, Plus, Trash2, Briefcase, ArrowRightLeft } from "lucide-react";
import { Branch, Department, EmployeeAssignment, Position, isPositionInBranch } from "@/types";

interface Props {
  value: EmployeeAssignment[];
  onChange: (next: EmployeeAssignment[]) => void;
  positions: (Position & { department?: Department })[];
  branches: Branch[];
}

/** Lavozimlarni bo'limlar bo'yicha guruhlaydi (select ichida optgroup). */
function groupByDepartment(positions: (Position & { department?: Department })[]) {
  const groups = new Map<string, { name: string; order: number; items: (Position & { department?: Department })[] }>();
  for (const p of positions) {
    const key = p.department?.id || "none";
    if (!groups.has(key)) {
      groups.set(key, { name: p.department?.name || "Boshqa", order: p.department?.sort_order ?? 99, items: [] });
    }
    groups.get(key)!.items.push(p);
  }
  return Array.from(groups.values())
    .sort((a, b) => a.order - b.order)
    .map((g) => ({ ...g, items: g.items.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)) }));
}

/**
 * Xodimning ish joylari: har bir qator = filial + shu filialdagi lavozim.
 * Boshqa filialga o'tkazish — qatordagi filialni almashtirish; qo'shimcha filialga biriktirish —
 * yangi qator qo'shish. Xodimning boshqa ma'lumotlari qayta kiritilmaydi.
 */
export function AssignmentsEditor({ value, onChange, positions, branches }: Props) {
  const rows = value.length > 0 ? value : [{ branch_id: "", position_id: null }];
  const usedBranches = new Set(rows.map((r) => r.branch_id));

  const update = (i: number, patch: Partial<EmployeeAssignment>) => {
    const next = rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r));
    // Filial almashganda, lavozim yangi filialda bo'lmasa — tozalanadi
    if (patch.branch_id) {
      const row = next[i];
      const pos = positions.find((p) => p.id === row.position_id);
      if (pos && !isPositionInBranch(pos, patch.branch_id)) next[i] = { ...row, position_id: null };
    }
    onChange(next);
  };

  const add = () => {
    const free = branches.find((b) => !usedBranches.has(b.id));
    const last = rows[rows.length - 1];
    onChange([...rows, { branch_id: free?.id || "", position_id: last?.position_id ?? null }]);
  };

  const remove = (i: number) => onChange(rows.filter((_, idx) => idx !== i));

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
          <Building2 className="w-3.5 h-3.5 text-emerald-600" />
          Filial va lavozim <span className="text-rose-500">*</span>
        </label>
        <span className="text-[10px] font-semibold text-slate-500">
          {(() => {
            const n = new Set(rows.map((r) => r.branch_id).filter((b) => b && b !== "all")).size;
            const hasAll = rows.some((r) => r.branch_id === "all");
            return [n > 0 ? `${n} ta filialda` : null, hasAll ? "umumiy boshqaruvda" : null].filter(Boolean).join(" + ");
          })()}
        </span>
      </div>

      <div className="space-y-2">
        {rows.map((row, i) => {
          const available = row.branch_id
            ? positions.filter((p) => isPositionInBranch(p, row.branch_id) || p.id === row.position_id)
            : positions;
          return (
            <div
              key={i}
              className="grid grid-cols-[1fr_auto] sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_auto] gap-2 p-2.5 rounded-2xl bg-slate-50 border border-slate-200/80"
            >
              <select
                aria-label="Filial"
                value={row.branch_id}
                onChange={(e) => update(i, { branch_id: e.target.value })}
                className="col-span-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 outline-none focus:border-brand-accent"
              >
                <option value="" disabled>
                  Filialni tanlang
                </option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
                <option value="all">Umumiy boshqaruv (barcha filiallar)</option>
              </select>

              <button
                type="button"
                onClick={() => remove(i)}
                disabled={rows.length === 1}
                title={rows.length === 1 ? "Kamida bitta ish joyi bo'lishi kerak" : "Bu filialdan olib tashlash"}
                className="sm:order-last p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-slate-400 cursor-pointer disabled:cursor-not-allowed"
              >
                <Trash2 className="w-4 h-4" />
              </button>

              <div className="col-span-2 sm:col-span-1 relative">
                <Briefcase className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  aria-label="Lavozim"
                  value={row.position_id || ""}
                  onChange={(e) => update(i, { position_id: e.target.value || null })}
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 outline-none focus:border-brand-accent"
                >
                  <option value="">Lavozim tanlanmagan</option>
                  {groupByDepartment(available).map((g) => (
                    <optgroup key={g.name} label={g.name}>
                      {g.items.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                          {p.status === "rejalashtirilgan" ? " (vakansiya)" : ""}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={add}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-xs font-bold text-emerald-800 transition cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Boshqa filialga ham biriktirish
        </button>
        <span className="flex items-center gap-1 text-[11px] text-slate-500">
          <ArrowRightLeft className="w-3 h-3" />
          Boshqa filialga o&apos;tkazish uchun filialni almashtiring
        </span>
      </div>
    </div>
  );
}

/** Formadagi ish joylarini tekshiradi; xato bo'lsa matn qaytaradi. */
export function validateAssignments(rows: EmployeeAssignment[]): string | null {
  if (rows.length === 0 || rows.some((r) => !r.branch_id)) return "Har bir qatorda filial tanlanishi shart";
  const keys = rows.map((r) => r.branch_id + "|" + (r.position_id || ""));
  if (new Set(keys).size !== keys.length) return "Bir xil filial va lavozim ikki marta tanlangan";
  return null;
}
