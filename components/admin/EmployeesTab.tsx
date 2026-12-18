"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { Plus, Edit, Trash2, Users, Search, ExternalLink, Phone, Calendar, Building2, Check, Archive, RotateCcw } from "lucide-react";
import { Employee, Position, Department, Branch, isEmployeeInBranch } from "@/types";
import { EmployeeModal } from "./EmployeeModal";
import { DeleteConfirmModal } from "./DeleteConfirmModal";
import { useToast } from "./ToastContext";

interface EmployeesTabProps {
  employees: (Employee & { position?: Position & { department?: Department }; branch?: Branch | null })[];
  positions: (Position & { department?: Department })[];
  branches?: Branch[];
  selectedBranchId?: string;
  onBranchChange?: (branchId: string) => void;
  onRefresh: () => Promise<void>;
  onEmployeeSaved?: (emp: Employee) => void;
  onEmployeeDeleted?: (id: string) => void;
}

function getInitials(name: string): string {
  if (!name) return "X";
  const parts = name.trim().split(" ");
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function EmployeesTab({
  employees,
  positions,
  branches = [],
  selectedBranchId = "all",
  onBranchChange,
  onRefresh,
  onEmployeeSaved,
  onEmployeeDeleted,
}: EmployeesTabProps) {
  const { showToast } = useToast();
  const [searchTerm, setSearchTerm] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedEmp, setSelectedEmp] = useState<Employee | null>(null);

  const [activeBranch, setActiveBranch] = useState<string>(selectedBranchId);

  useEffect(() => {
    setActiveBranch(selectedBranchId);
  }, [selectedBranchId]);

  const handleBranchSelect = (branchId: string) => {
    setActiveBranch(branchId);
    try {
      localStorage.setItem("haziniy_admin_selected_branch", branchId);
      localStorage.setItem("haziniy_selected_branch", branchId);
    } catch {}
    if (onBranchChange) {
      onBranchChange(branchId);
    }
  };

  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Arxiv (ishdan bo'shagan xodimlar)
  const [view, setView] = useState<"active" | "archive">("active");
  const [archived, setArchived] = useState<Employee[]>([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveBusyId, setArchiveBusyId] = useState<string | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<Employee | null>(null);

  const loadArchive = async () => {
    try {
      setArchiveLoading(true);
      const res = await fetch("/api/employees/archive", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Arxivni yuklab bo'lmadi");
      setArchived(data.employees || []);
    } catch (err: any) {
      showToast(err.message, "error");
    } finally {
      setArchiveLoading(false);
    }
  };

  useEffect(() => {
    loadArchive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRestore = async (emp: Employee) => {
    try {
      setArchiveBusyId(emp.id);
      const res = await fetch(`/api/employees/${emp.id}/restore`, { method: "POST" });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Qaytarib bo'lmadi");
      setArchived((prev) => prev.filter((e) => e.id !== emp.id));
      if (data.employee && onEmployeeSaved) onEmployeeSaved(data.employee);
      showToast(
        data.employee?.position_id
          ? `${emp.full_name} xodimlar ro'yxatiga qaytarildi`
          : `${emp.full_name} qaytarildi — avvalgi lavozimi mavjud emas, lavozim belgilang`
      );
      onRefresh().catch(console.error);
    } catch (err: any) {
      showToast(err.message, "error");
    } finally {
      setArchiveBusyId(null);
    }
  };

  const handlePurge = async () => {
    if (!purgeTarget) return;
    try {
      setIsDeleting(true);
      const res = await fetch(`/api/employees/${purgeTarget.id}?permanent=1`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "O'chirib bo'lmadi");
      setArchived((prev) => prev.filter((e) => e.id !== purgeTarget.id));
      showToast(`${purgeTarget.full_name} arxivdan butunlay o'chirildi`);
      setPurgeTarget(null);
    } catch (err: any) {
      showToast(err.message, "error");
    } finally {
      setIsDeleting(false);
    }
  };

  // Filial bo'yicha saralash
  const branchFiltered = activeBranch === "all"
    ? employees
    : employees.filter((emp) => isEmployeeInBranch(emp, activeBranch));

  const filtered = branchFiltered.filter((emp) =>
    emp.full_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (emp.phone && emp.phone.includes(searchTerm)) ||
    (emp.position?.title && emp.position.title.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const handleOpenAdd = () => {
    setSelectedEmp(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (emp: Employee) => {
    setSelectedEmp(emp);
    setIsModalOpen(true);
  };

  const handleSave = async (data: Partial<Employee>) => {
    const isEdit = !!data.id;
    const url = isEdit ? `/api/employees/${data.id}` : "/api/employees";
    const method = isEdit ? "PUT" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

    const resData = await res.json();
    if (!res.ok || resData.error) {
      throw new Error(resData.error || "Xodimni saqlashda xatolik");
    }

    if (resData.employee && onEmployeeSaved) {
      onEmployeeSaved(resData.employee);
    } else if (onEmployeeSaved && data.id) {
      onEmployeeSaved(data as Employee);
    }

    showToast(isEdit ? "Xodim ma'lumotlari muvaffaqiyatli yangilandi!" : "Yangi xodim muvaffaqiyatli qo'shildi!");
    setTimeout(() => {
      onRefresh().catch(console.error);
    }, 1500);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;

    try {
      setIsDeleting(true);
      const res = await fetch(`/api/employees/${deleteTarget.id}`, {
        method: "DELETE",
      });

      const resData = await res.json();
      if (!res.ok || resData.error) {
        throw new Error(resData.error || "Xodimni o'chirib bo'lmadi");
      }

      if (onEmployeeDeleted) {
        onEmployeeDeleted(deleteTarget.id);
      }
      if (resData.employee) {
        setArchived((prev) => [resData.employee, ...prev.filter((e) => e.id !== deleteTarget.id)]);
      }

      showToast(`${deleteTarget.full_name} arxivga o'tkazildi. Ma'lumotlari saqlanib qoldi.`);
      setDeleteTarget(null);
      onRefresh().catch(console.error);
    } catch (err: any) {
      showToast(err.message, "error");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-3xl border border-slate-200/90 shadow-sm">
        <div>
          <h2 className="text-lg sm:text-xl font-extrabold text-brand-dark flex items-center gap-2">
            <Users className="w-5 h-5 text-amber-600" />
            <span>Xodimlar ({employees.length})</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Barcha xodimlarning shaxsiy profillari, fotosuratlari va YQMlari
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-brand-dark hover:bg-emerald-950 text-white text-xs font-bold shadow-md transition active:scale-95 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Xodim qo&apos;shish</span>
        </button>
      </div>

      {/* Faol / Arxiv almashtirgich */}
      <div className="flex items-center gap-2 bg-white p-2 rounded-2xl border border-slate-200/90 shadow-2xs w-fit">
        <button
          type="button"
          onClick={() => setView("active")}
          className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
            view === "active" ? "bg-brand-dark text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          Faol xodimlar ({employees.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setView("archive");
            loadArchive();
          }}
          className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
            view === "archive" ? "bg-amber-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          Arxiv ({archived.length})
        </button>
      </div>

      {view === "archive" ? (
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 bg-amber-50/60">
            <p className="text-sm font-bold text-amber-900">Ishdan bo&apos;shagan xodimlar arxivi</p>
            <p className="text-xs text-amber-800/80 mt-0.5">
              O&apos;chirilgan xodimlarning barcha ma&apos;lumotlari (rasm, sertifikatlar, rezyume) shu yerda saqlanadi. Ular org
              strukturada ko&apos;rinmaydi.
            </p>
          </div>
          {archiveLoading && archived.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">Yuklanmoqda...</div>
          ) : archived.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">Arxiv bo&apos;sh</div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {archived.map((emp) => (
                <li key={emp.id} className="flex flex-col sm:flex-row sm:items-center gap-3 px-5 py-4">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    {emp.photo_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={emp.photo_url}
                        alt={emp.full_name}
                        loading="lazy"
                        className="w-11 h-11 rounded-2xl object-cover grayscale border border-slate-200"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center text-xs font-bold">
                        {getInitials(emp.full_name)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-800 truncate">{emp.full_name}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {emp.archived_position_title || "Lavozim ko'rsatilmagan"}
                        {emp.subject ? ` · ${emp.subject}` : ""}
                        {emp.archived_at ? ` · Arxivga: ${new Date(emp.archived_at).toLocaleDateString("uz-UZ")}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Link
                      href={`/xodim/${emp.id}`}
                      target="_blank"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Profil
                    </Link>
                    <button
                      type="button"
                      disabled={archiveBusyId === emp.id}
                      onClick={() => handleRestore(emp)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {archiveBusyId === emp.id ? "Qaytarilmoqda..." : "Qaytarish"}
                    </button>
                    <button
                      type="button"
                      title="Arxivdan butunlay o'chirish"
                      onClick={() => setPurgeTarget(emp)}
                      className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
      <>
      {/* Branch Filter Pills */}
      <div className="flex flex-wrap items-center gap-2 bg-white p-2.5 sm:p-3 rounded-2xl border border-slate-200/90 shadow-2xs">
        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider pl-2 pr-1 flex items-center gap-1.5">
          <Building2 className="w-3.5 h-3.5 text-emerald-600" />
          Filial:
        </span>
        <button
          type="button"
          onClick={() => handleBranchSelect("all")}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeBranch === "all"
              ? "bg-brand-dark text-white shadow-xs"
              : "bg-slate-100 hover:bg-slate-200/80 text-slate-600"
          }`}
        >
          Umumiy ({employees.length})
        </button>
        {branches.map((b) => {
          const count = employees.filter((e) => isEmployeeInBranch(e, b.id)).length;
          const isActive = activeBranch === b.id;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => handleBranchSelect(b.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                isActive
                  ? "bg-brand-dark text-white shadow-xs"
                  : "bg-slate-100 hover:bg-slate-200/80 text-slate-600"
              }`}
            >
              {b.name} ({count})
            </button>
          );
        })}
      </div>

      {/* Search Filter */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Xodim F.I.Sh, lavozimi yoki telefoni bo'yicha qidirish..."
          className="w-full pl-11 pr-4 py-3 rounded-2xl bg-white border border-slate-200 text-xs sm:text-sm font-medium text-slate-800 outline-none focus:border-brand-accent shadow-2xs transition"
        />
      </div>

      {/* Employees Table */}
      <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-slate-50 border-b border-slate-200/80 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-3.5 px-4 sm:px-6">Xodim F.I.Sh</th>
                <th className="py-3.5 px-4 sm:px-6">Lavozim & Bo&apos;lim</th>
                <th className="py-3.5 px-4 sm:px-6">Telefon</th>
                <th className="py-3.5 px-4 sm:px-6">Shaxsiy YQM</th>
                <th className="py-3.5 px-4 sm:px-6 text-right w-36">Amallar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
              {filtered.length > 0 ? (
                filtered.map((emp) => {
                  const pos = emp.position || positions.find((p) => p.id === emp.position_id);
                  const dept = pos?.department;

                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/80 transition">
                      <td className="py-4 px-4 sm:px-6">
                        <div className="flex items-center gap-3">
                          <div className="relative shrink-0">
                            {emp.photo_url ? (
                              <img
                                src={emp.photo_url}
                                alt={emp.full_name}
                                className="w-9 h-9 rounded-full object-cover border border-slate-200 shadow-2xs"
                              />
                            ) : (
                              <div className="w-9 h-9 rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-[10px] font-black flex items-center justify-center shadow-2xs">
                                {getInitials(emp.full_name)}
                              </div>
                            )}
                          </div>
                          <div>
                            <span className="font-bold text-brand-dark block leading-tight">
                              {emp.full_name}
                            </span>
                            {emp.hired_at && (
                              <span className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5">
                                <Calendar className="w-3 h-3" />
                                {emp.hired_at}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-4 px-4 sm:px-6">
                        {pos ? (
                          <div>
                            <span className="font-bold text-slate-800 text-xs block">
                              {pos.title}
                            </span>
                            <div className="flex flex-wrap items-center gap-1 mt-0.5">
                              {dept && (
                                <span
                                  className="inline-block text-[10px] font-bold text-white px-2 py-0.5 rounded-full"
                                  style={{ backgroundColor: dept.color_hex || "#1D4ED8" }}
                                >
                                  {dept.name}
                                </span>
                              )}
                              {emp.branch_id === "all" ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-900 bg-emerald-100/90 border border-emerald-300 px-2 py-0.5 rounded-full">
                                  <Building2 className="w-2.5 h-2.5 text-emerald-700" />
                                  Umumiy boshqaruv
                                </span>
                              ) : emp.branch_ids && emp.branch_ids.length > 0 ? (
                                emp.branch_ids.map((bId) => {
                                  const br = branches.find((b) => b.id === bId);
                                  if (!br) return null;
                                  return (
                                    <span
                                      key={bId}
                                      className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-800 bg-teal-50 border border-teal-200/80 px-2 py-0.5 rounded-full"
                                    >
                                      <Building2 className="w-2.5 h-2.5 text-teal-600" />
                                      {br.name}
                                    </span>
                                  );
                                })
                              ) : (emp.branch || branches.find((b) => b.id === emp.branch_id)) ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-800 bg-teal-50 border border-teal-200/80 px-2 py-0.5 rounded-full">
                                  <Building2 className="w-2.5 h-2.5 text-teal-600" />
                                  {(emp.branch || branches.find((b) => b.id === emp.branch_id))?.name}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        ) : (
                          <div>
                            <span className="text-xs text-slate-400 block">Lavozimsiz</span>
                            <div className="flex flex-wrap items-center gap-1 mt-1">
                              {emp.branch_id === "all" ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-900 bg-emerald-100/90 border border-emerald-300 px-2 py-0.5 rounded-full">
                                  <Building2 className="w-2.5 h-2.5 text-emerald-700" />
                                  Umumiy boshqaruv
                                </span>
                              ) : emp.branch_ids && emp.branch_ids.length > 0 ? (
                                emp.branch_ids.map((bId) => {
                                  const br = branches.find((b) => b.id === bId);
                                  if (!br) return null;
                                  return (
                                    <span
                                      key={bId}
                                      className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-800 bg-teal-50 border border-teal-200/80 px-2 py-0.5 rounded-full"
                                    >
                                      <Building2 className="w-2.5 h-2.5 text-teal-600" />
                                      {br.name}
                                    </span>
                                  );
                                })
                              ) : (emp.branch || branches.find((b) => b.id === emp.branch_id)) ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-800 bg-teal-50 border border-teal-200/80 px-2 py-0.5 rounded-full">
                                  <Building2 className="w-2.5 h-2.5 text-teal-600" />
                                  {(emp.branch || branches.find((b) => b.id === emp.branch_id))?.name}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="py-4 px-4 sm:px-6">
                        {emp.phone ? (
                          <span className="font-mono text-xs text-slate-600 flex items-center gap-1.5">
                            <Phone className="w-3.5 h-3.5 text-slate-400" />
                            {emp.phone}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-4 px-4 sm:px-6 max-w-xs">
                        {emp.personal_yqm ? (
                          <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                            {emp.personal_yqm}
                          </p>
                        ) : (
                          <span className="text-xs text-slate-400 italic">—</span>
                        )}
                      </td>

                      <td className="py-4 px-4 sm:px-6 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            href={`/xodim/${emp.id}`}
                            target="_blank"
                            title="Profilni ko'rish"
                            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-brand-accent transition cursor-pointer"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(emp)}
                            title="Tahrirlash"
                            className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 hover:text-amber-600 transition cursor-pointer"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(emp)}
                            title="Arxivga o'tkazish"
                            className="p-2 rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-400">
                    Hech qanday xodim topilmadi
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      </>
      )}

      {/* Add / Edit Modal */}
      <EmployeeModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={handleSave}
        employee={selectedEmp}
        positions={positions}
        branches={branches}
      />

      {/* Delete Modal */}
      <DeleteConfirmModal
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title={deleteTarget ? `"${deleteTarget.full_name}" arxivga o'tkazilsinmi?` : ""}
        description="Xodim org strukturadan olib tashlanadi, lekin barcha ma'lumotlari (rasm, sertifikatlar, rezyume) arxivda saqlanib qoladi. Istalgan vaqtda qaytarish mumkin."
        isDeleting={isDeleting}
        heading="Arxivga o'tkazish"
        confirmLabel="Ha, arxivga o'tkazilsin"
        busyLabel="Arxivlanmoqda..."
        tone="warning"
      />

      {/* Permanent delete from archive */}
      <DeleteConfirmModal
        isOpen={!!purgeTarget}
        onClose={() => setPurgeTarget(null)}
        onConfirm={handlePurge}
        title={purgeTarget ? `"${purgeTarget.full_name}" arxivdan butunlay o'chirilsinmi?` : ""}
        description="Bu xodimning barcha ma'lumotlari butunlay yo'q qilinadi. Bu amalni ortga qaytarib bo'lmaydi."
        isDeleting={isDeleting}
      />
    </div>
  );
}
