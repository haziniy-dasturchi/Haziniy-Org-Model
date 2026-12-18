import { checkAdminSession } from "@/lib/adminAuth";
import React from "react";
import { redirect } from "next/navigation";
import { AdminDashboardClient } from "@/components/admin/AdminDashboardClient";
import { ToastProvider } from "@/components/admin/ToastContext";
import {
  getDepartments,
  getPositions,
  getEmployees,
  getBranches,
  getMission,
  ensureStoreSyncedFromSupabase,
} from "@/lib/dataStore";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

function checkAdmin(): boolean {
  return checkAdminSession();
}

export default async function AdminPage() {
  if (!checkAdmin()) {
    redirect("/login?redirect=/admin");
  }

  await ensureStoreSyncedFromSupabase(false);
  const departments = getDepartments();
  const positions = getPositions();
  const employees = getEmployees();
  const branches = getBranches();
  const mission = getMission();

  return (
    <ToastProvider>
      <AdminDashboardClient
        initialDepartments={departments}
        initialPositions={positions}
        initialEmployees={employees}
        initialBranches={branches}
        initialMission={mission}
      />
    </ToastProvider>
  );
}

