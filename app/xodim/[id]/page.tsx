import { checkAdminSession } from "@/lib/adminAuth";
import React from "react";
import Link from "next/link";
import { EmployeeProfileView } from "@/components/employee/EmployeeProfileView";
import { getEmployeeById, getArchivedEmployeeById, getPositions, getBranches, ensureStoreSyncedFromSupabase } from "@/lib/dataStore";
import { UserX, ArrowLeft, Archive } from "lucide-react";

interface PageProps {
  params: {
    id: string;
  };
}

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

function checkIsAdmin(): boolean {
  return checkAdminSession();
}

export default async function EmployeePage({ params }: PageProps) {
  await ensureStoreSyncedFromSupabase(false);
  const isAdmin = checkIsAdmin();
  // Arxivdagi (ishdan bo'shagan) xodim profili faqat adminga, faqat ko'rish rejimida ochiladi
  const archivedEmp = isAdmin && !getEmployeeById(params.id) ? getArchivedEmployeeById(params.id) : null;
  const employeeData = archivedEmp
    ? (() => {
        const pos = getPositions().find((p) => p.id === archivedEmp.position_id);
        const branch = getBranches().find((b) => b.id === archivedEmp.branch_id) || null;
        return { ...archivedEmp, position: pos, branch };
      })()
    : getEmployeeById(params.id);
  const allPositions = getPositions();
  const allBranches = getBranches();

  // If employee not found, render custom beautiful 404 screen
  if (!employeeData) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center px-4 py-16 bg-brand-bg">
        <div className="max-w-md w-full text-center bg-white rounded-3xl border border-emerald-900/10 p-8 sm:p-10 shadow-lg space-y-5">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-50 text-brand-accent">
            <UserX className="h-8 w-8 stroke-[1.5]" />
          </div>

          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full bg-rose-50 border border-rose-100 text-rose-700 text-xs font-bold uppercase tracking-wider">
              404 — Xodim topilmadi
            </span>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-brand-dark">
              Bunday xodim mavjud emas
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
              Siz qidirayotgan xodim profili o&apos;chirilgan yoki identifikator (ID) noto&apos;g&apos;ri kiritilgan bo&apos;lishi mumkin.
            </p>
          </div>

          <div className="pt-2">
            <Link
              href="/"
              className="inline-flex items-center justify-center gap-2 w-full px-5 py-3 rounded-2xl bg-brand-dark hover:bg-[#002824] text-white text-xs font-bold shadow-md transition active:scale-95 border border-brand-accent/30"
            >
              <ArrowLeft className="w-4 h-4 text-brand-accent" />
              Bosh sahifaga qaytish
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-gradient-to-b from-brand-bg via-[#f0f6f4] to-brand-bg pb-20">
      {archivedEmp && (
        <div className="mx-auto max-w-5xl px-4 pt-6">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
            <Archive className="h-5 w-5 shrink-0 text-amber-600" />
            <div className="text-sm">
              <span className="font-bold">Arxivdagi xodim.</span>{" "}
              {archivedEmp.archived_position_title ? `Oxirgi lavozimi: ${archivedEmp.archived_position_title}. ` : ""}
              Arxivga o&apos;tkazilgan: {new Date(archivedEmp.archived_at || "").toLocaleDateString("uz-UZ")}. Profil faqat ko&apos;rish
              rejimida — qayta tiklash uchun Boshqaruv paneli → Xodimlar → Arxiv.
            </div>
          </div>
        </div>
      )}
      <EmployeeProfileView
        employee={employeeData as any}
        positions={allPositions}
        branches={allBranches}
        isAdmin={isAdmin && !archivedEmp}
      />
    </main>
  );
}
