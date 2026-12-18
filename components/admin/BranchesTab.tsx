"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Plus,
  Building2,
  Pencil,
  Trash2,
  Users,
  DoorClosed,
  Armchair,
  Crown,
  UserCog,
  GraduationCap,
  AlertTriangle,
} from "lucide-react";
import { Branch, Employee, Position, getEmployeeAssignments, isManagerTitle, isTeachingOrSupportRole } from "@/types";
import { BranchModal } from "./BranchModal";
import { DeleteConfirmModal } from "./DeleteConfirmModal";
import { useToast } from "./ToastContext";

interface BranchesTabProps {
  branches: Branch[];
  employees: Employee[];
  positions: Position[];
  onRefresh: () => Promise<void>;
  onBranchSaved?: (branch: Branch) => void;
  onBranchDeleted?: (id: string) => void;
}

const fmt = (n: number) => n.toLocaleString("ru-RU");

export function BranchesTab({
  branches,
  employees,
  positions,
  onRefresh,
  onBranchSaved,
  onBranchDeleted,
}: BranchesTabProps) {
  const { showToast } = useToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Branch | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const posTitle = (id: string | null) => positions.find((p) => p.id === id)?.title;

  /** Filial bo'yicha shtat: menejer(lar), ustozlar va jami xodimlar */
  const staffOf = (branchId: string) => {
    const managers: Employee[] = [];
    const teachers = new Set<string>();
    const all = new Set<string>();
    for (const e of employees) {
      for (const a of getEmployeeAssignments(e)) {
        if (a.branch_id !== branchId) continue;
        all.add(e.id);
        const title = posTitle(a.position_id);
        if (isManagerTitle(title) && !managers.some((m) => m.id === e.id)) managers.push(e);
        if (isTeachingOrSupportRole(title) && (title || "").toLowerCase().includes("ustoz")) teachers.add(e.id);
      }
    }
    return { managers, teachers: teachers.size, total: all.size };
  };

  const totalCapacity = branches.reduce((sum, b) => sum + (Number(b.capacity_estimate) || 0), 0);
  const totalRooms = branches.reduce((sum, b) => sum + (Number(b.room_count) || 0), 0);
  const branchIds = new Set(branches.map((b) => b.id));
  const totalStaff = employees.filter((e) => getEmployeeAssignments(e).some((a) => branchIds.has(a.branch_id))).length;
  const withoutManager = branches.filter((b) => staffOf(b.id).managers.length === 0);

  const handleSave = async (data: Partial<Branch>) => {
    const isEdit = Boolean(data.id);
    const res = await fetch("/api/branches", {
      method: isEdit ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const resData = await res.json();
    if (!res.ok || resData.error) throw new Error(resData.error || "Filialni saqlashda xatolik");
    if (resData.branch && onBranchSaved) onBranchSaved(resData.branch);
    showToast(isEdit ? "Filial yangilandi" : "Yangi filial qo'shildi");
    onRefresh().catch(console.error);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      setIsDeleting(true);
      const res = await fetch(`/api/branches?id=${encodeURIComponent(deleteTarget.id)}`, { method: "DELETE" });
      const resData = await res.json();
      if (!res.ok || resData.error) throw new Error(resData.error || "Filialni o'chirishda xatolik");
      onBranchDeleted?.(deleteTarget.id);
      showToast(`"${deleteTarget.name}" o'chirildi`);
      setDeleteTarget(null);
      onRefresh().catch(console.error);
    } catch (err: any) {
      showToast(err.message || "O'chirishda xatolik yuz berdi", "error");
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-3xl border border-slate-200/90 shadow-sm">
        <div>
          <h2 className="text-lg sm:text-xl font-extrabold text-brand-dark flex items-center gap-2">
            <Building2 className="w-5 h-5 text-cyan-600" />
            <span>Filiallar ({branches.length})</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">Har bir filialning menejeri, shtati va maksimal sig&apos;imi</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingBranch(null);
            setIsModalOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-brand-dark hover:bg-emerald-950 text-white text-xs font-bold shadow-md transition active:scale-95 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Yangi filial qo&apos;shish</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { label: "Jami maksimal sig'im", value: `${fmt(totalCapacity)} o'rin`, icon: Armchair, cls: "text-indigo-600" },
          { label: "Jami xonalar", value: `${fmt(totalRooms)} ta`, icon: DoorClosed, cls: "text-amber-600" },
          { label: "Filiallardagi xodimlar", value: `${totalStaff} nafar`, icon: Users, cls: "text-emerald-600" },
        ].map((c) => (
          <div key={c.label} className="bg-white p-5 rounded-3xl border border-slate-200/90 shadow-sm">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{c.label}</span>
            <div className={`mt-2 flex items-center gap-2 text-2xl font-black ${c.cls}`}>
              <c.icon className="w-5 h-5" />
              {c.value}
            </div>
          </div>
        ))}
      </div>

      {withoutManager.length > 0 && (
        <div className="flex items-start gap-2.5 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
          <span>
            <strong>Menejeri yo&apos;q filial:</strong> {withoutManager.map((b) => b.name).join(", ")}. Xodimlar bo&apos;limida
            xodimni shu filialga &quot;Menejer&quot; lavozimida biriktiring.
          </span>
        </div>
      )}

      <div className="space-y-3">
        {branches.length === 0 && (
          <div className="p-8 text-center text-xs text-slate-400 bg-white rounded-3xl border border-slate-200/90">
            Filiallar mavjud emas. Yangi filial qo&apos;shing.
          </div>
        )}
        {branches.map((branch) => {
          const staff = staffOf(branch.id);
          const founder = employees.find((e) => e.id === branch.founder_employee_id);
          const cap = Number(branch.capacity_estimate) || 0;
          const formula =
            branch.seats_per_room && branch.shifts_per_day
              ? `${branch.room_count} xona × ${branch.seats_per_room} o'rin × ${branch.shifts_per_day} smena × ${branch.day_groups || 1} oqim`
              : null;
          return (
            <div key={branch.id} className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base sm:text-lg font-extrabold text-brand-dark">{branch.name}</h3>
                    {founder && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-900">
                        <Crown className="w-3 h-3 text-amber-600" />
                        Asoschi: {founder.full_name}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <UserCog className="w-3.5 h-3.5 text-brand-accent" />
                    <span className="font-semibold text-slate-500">Menejer:</span>
                    {staff.managers.length > 0 ? (
                      staff.managers.map((m, i) => (
                        <Link key={m.id} href={`/xodim/${m.id}`} target="_blank" className="font-bold text-brand-dark hover:underline">
                          {m.full_name}
                          {i < staff.managers.length - 1 ? "," : ""}
                        </Link>
                      ))
                    ) : (
                      <span className="font-bold text-amber-700">Vakant</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingBranch(branch);
                      setIsModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Tahrirlash
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(branch)}
                    title="O'chirish"
                    className="p-2 rounded-xl border border-rose-200 bg-rose-50/50 hover:bg-rose-100 text-rose-600 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-2xl bg-indigo-50/60 border border-indigo-100 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700/80">Maksimal sig&apos;im</div>
                  <div className="text-lg font-black text-indigo-700">{cap > 0 ? `${fmt(cap)} o'rin` : "—"}</div>
                  {formula && <div className="text-[10px] text-indigo-700/70 mt-0.5">{formula}</div>}
                </div>
                <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Xonalar</div>
                  <div className="text-lg font-black text-slate-800">{branch.room_count || 0} ta</div>
                </div>
                <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Xodimlar</div>
                  <div className="text-lg font-black text-slate-800">{staff.total} nafar</div>
                </div>
                <div className="rounded-2xl bg-emerald-50/60 border border-emerald-100 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800/80 flex items-center gap-1">
                    <GraduationCap className="w-3 h-3" />
                    Ustozlar
                  </div>
                  <div className="text-lg font-black text-emerald-800">{staff.teachers} nafar</div>
                  {staff.teachers > 0 && cap > 0 && (
                    <div className="text-[10px] text-emerald-800/70 mt-0.5">1 ustozga ≈ {Math.round(cap / staff.teachers)} o&apos;rin</div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <BranchModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingBranch(null);
        }}
        initialData={editingBranch}
        onSave={handleSave}
        employees={employees}
      />

      <DeleteConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title={deleteTarget ? `"${deleteTarget.name}" filiali o'chirilsinmi?` : ""}
        description="Filialda xodimlar bo'lsa, o'chirishdan oldin ularni boshqa filialga o'tkazish so'raladi."
        isDeleting={isDeleting}
      />
    </div>
  );
}
