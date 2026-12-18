import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  Department,
  Position,
  Employee,
  Branch,
  EmployeeAssignment,
  OrgStructureAnalysis,
  OrgStructureRecommendationItem,
  getEmployeeAssignments,
  normalizeAssignments,
  employeePositionIds,
} from "@/types";
import {
  DEFAULT_SHEETS_DEPARTMENTS,
  DEFAULT_TEST_EMPLOYEES,
  HAZINIY_MAIN_MISSION,
} from "./defaultOrgData";
import { analyzeOrgStructureWithGemini } from "./geminiOrgAgent";
import {
  getLastSupabaseSyncError,
  fetchLatestSnapshotId,
  fetchStoreSnapshotFromSupabase,
  pushStoreSnapshotToSupabase,
} from "./supabaseSync";

/** Foydalanuvchi tuzatishi mumkin bo'lgan xato (API 400 qaytaradi) */
export class ValidationError extends Error {
  status = 400;
}

let memoryStoreCache: OrgStoreSchema | null = null;
let lastSyncTimestamp = 0;
// Id of the Supabase snapshot row that memoryStoreCache corresponds to.
let syncedSnapshotId: string | null = null;
// Within this window repeated calls (e.g. page + its API calls) skip even the cheap version check.
const VERSION_CHECK_DEBOUNCE_MS = 1500;
let lastVersionCheck = 0;
let lastDownloadFailure = 0;

const isVercel = Boolean(process.env.VERCEL);
const localDataDir = path.join(process.cwd(), "data");
const localStoreFilePath = path.join(localDataDir, "org_store.json");

const vercelDataDir = "/tmp";
const vercelStoreFilePath = path.join(vercelDataDir, "org_store.json");

const dataDir = isVercel ? vercelDataDir : localDataDir;
const storeFilePath = isVercel ? vercelStoreFilePath : localStoreFilePath;

export const DEFAULT_BRANCHES: Branch[] = [
  {
    id: "branch-1",
    name: "Haziniy filial",
    student_count: 358,
    room_count: 6,
    capacity_estimate: 960,
    created_at: new Date().toISOString(),
  },
  {
    id: "branch-2",
    name: "Xazina filial",
    student_count: 88,
    room_count: 0,
    capacity_estimate: 0,
    created_at: new Date().toISOString(),
  },
];

interface OrgStoreSchema {
  departments: Department[];
  positions: (Position & { department_id?: string })[];
  employees: Employee[];
  // Ishdan bo'shagan / o'chirilgan xodimlar. Alohida ro'yxatda turadi, shuning uchun
  // org struktura, hisoblar va AI tahlil ularni avtomatik ravishda hisobga olmaydi.
  archivedEmployees?: Employee[];
  // Almashtirilgan taqdimot fayllari: eski sahifani ochib turganlar 404 olmasligi uchun
  // bir muddat saqlanadi, keyin o'chiriladi (lib/presentationFiles.ts)
  retiredPresentations?: { file_id: string; chunks: number; retired_at: string }[];
  branches: Branch[];
  mission: string;
  orgAnalysis?: OrgStructureAnalysis;
}

function ensureDataDir() {
  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  } catch (err) {
    console.error("Error creating data directory:", err);
  }
}

function getInitialStore(): OrgStoreSchema {
  const departments: Department[] = DEFAULT_SHEETS_DEPARTMENTS.map((d) => ({
    id: d.id,
    name: d.name,
    color_hex: d.color_hex,
    sort_order: d.sort_order,
    yqm_text: d.yqm_text,
    created_at: d.created_at || new Date().toISOString(),
  }));

  const positions: (Position & { department_id?: string })[] = DEFAULT_SHEETS_DEPARTMENTS.flatMap((d) =>
    d.positions.map((p) => ({
      id: p.id,
      department_id: d.id,
      title: p.title,
      yqm_text: p.yqm_text,
      status: p.status,
      sort_order: p.sort_order,
      created_at: p.created_at || new Date().toISOString(),
    }))
  );

  const employees: Employee[] = [
    ...DEFAULT_TEST_EMPLOYEES.map((e) => ({
      id: e.id,
      position_id: e.position_id,
      branch_id: DEFAULT_BRANCHES[0].id,
      full_name: e.full_name,
      phone: e.phone,
      photo_url: e.photo_url,
      hired_at: e.hired_at,
      personal_yqm: e.personal_yqm,
      resume: e.resume,
      portfolio_links: e.portfolio_links || [],
      created_at: e.created_at || new Date().toISOString(),
    })),
  ];

  return {
    departments,
    positions,
    employees,
    branches: DEFAULT_BRANCHES,
    mission: HAZINIY_MAIN_MISSION,
  };
}

let inflightSync: Promise<OrgStoreSchema | null> | null = null;

function persistToDiskAsync(store: OrgStoreSchema) {
  // Non-blocking, compact write (pretty-printing 2MB JSON synchronously blocked every request)
  try {
    ensureDataDir();
    fs.promises.writeFile(storeFilePath, JSON.stringify(store), "utf8").catch(() => {});
  } catch {}
}

async function downloadSnapshot(): Promise<OrgStoreSchema | null> {
  if (inflightSync) return inflightSync;
  inflightSync = (async () => {
    try {
      const snap = await fetchStoreSnapshotFromSupabase();
      if (snap && Array.isArray(snap.data.departments) && snap.data.departments.length > 0) {
        memoryStoreCache = snap.data;
        syncedSnapshotId = snap.id;
        lastSyncTimestamp = Date.now();
        persistToDiskAsync(snap.data);
        return snap.data as OrgStoreSchema;
      }
    } catch (err) {
      console.warn("Could not sync store from Supabase:", err);
    }
    return null;
  })().finally(() => {
    inflightSync = null;
  });
  return inflightSync;
}

/**
 * Makes sure this server instance has the newest data.
 * Every call does a tiny "latest snapshot id" query; the ~2MB snapshot itself is downloaded
 * only when another instance has saved something newer. This keeps pages fast while
 * guaranteeing that a save is visible on the very next refresh on any Vercel instance
 * (previously a 60s per-instance cache served — and re-saved — stale data, which is how
 * freshly uploaded certificates disappeared).
 */
export async function ensureStoreSyncedFromSupabase(force = false): Promise<OrgStoreSchema> {
  const now = Date.now();
  if (!force && memoryStoreCache && syncedSnapshotId && now - lastVersionCheck < VERSION_CHECK_DEBOUNCE_MS) {
    return memoryStoreCache;
  }
  lastVersionCheck = now;

  if (memoryStoreCache && syncedSnapshotId) {
    const latestId = await fetchLatestSnapshotId();
    if (latestId === null) {
      // Supabase unreachable — serve what we have
      return memoryStoreCache;
    }
    if (latestId === syncedSnapshotId) {
      return memoryStoreCache;
    }
  }

  // If Supabase was just unreachable, don't make every request wait on it again
  if (memoryStoreCache && now - lastDownloadFailure < 30000) {
    return memoryStoreCache;
  }

  const cloud = await downloadSnapshot();
  if (cloud) return cloud;
  lastDownloadFailure = Date.now();

  // Fallback to local/tmp disk if Supabase is unreachable or empty
  if (!memoryStoreCache) {
    memoryStoreCache = readStore();
  }
  return memoryStoreCache;
}

export function readStore(): OrgStoreSchema {
  if (memoryStoreCache && Array.isArray(memoryStoreCache.departments)) {
    return memoryStoreCache;
  }

  ensureDataDir();
  try {
    // 1. On Vercel: initialize /tmp/org_store.json from bundled local file if not present yet
    if (isVercel && !fs.existsSync(storeFilePath) && fs.existsSync(localStoreFilePath)) {
      try {
        const bundled = fs.readFileSync(localStoreFilePath, "utf8");
        fs.writeFileSync(storeFilePath, bundled, "utf8");
      } catch (copyErr) {
        console.warn("Could not copy bundled store to /tmp, will read direct:", copyErr);
      }
    }

    const targetFileToRead = fs.existsSync(storeFilePath)
      ? storeFilePath
      : (fs.existsSync(localStoreFilePath) ? localStoreFilePath : null);

    if (targetFileToRead) {
      const content = fs.readFileSync(targetFileToRead, "utf8");
      const parsed = JSON.parse(content);
      if (parsed && Array.isArray(parsed.departments)) {
        if (!Array.isArray(parsed.branches)) {
          parsed.branches = DEFAULT_BRANCHES;
        }
        memoryStoreCache = parsed;
        return parsed;
      }
    }
  } catch (err) {
    console.error("Error reading org_store.json:", err);
  }

  const initial = getInitialStore();
  writeStore(initial);
  return initial;
}

// Incremented on every local write (stores are mutated in place, so identity is not enough)
let localVersion = 0;
let pendingPush: { version: number; promise: Promise<boolean> } | null = null;

function startPush(store: OrgStoreSchema): Promise<boolean> {
  const version = localVersion;
  // NB: pushStoreSnapshotToSupabase serializes the store synchronously before its first await
  const promise = pushStoreSnapshotToSupabase(store)
    .then((id) => {
      if (id) {
        // Only adopt the new id if no newer local write happened meanwhile
        if (version === localVersion) syncedSnapshotId = id;
        return true;
      }
      return false;
    })
    .catch((err) => {
      console.error("Push to Supabase failed:", err);
      return false;
    });
  pendingPush = { version, promise };
  return promise;
}

export function writeStore(store: OrgStoreSchema) {
  localVersion++;
  memoryStoreCache = store;
  lastSyncTimestamp = Date.now();
  persistToDiskAsync(store);
  // Background push; API routes await it via syncCurrentStoreToCloud()
  startPush(store);
}

export async function writeStoreAsync(store: OrgStoreSchema): Promise<void> {
  localVersion++;
  memoryStoreCache = store;
  lastSyncTimestamp = Date.now();
  persistToDiskAsync(store);
  await startPush(store);
}

export async function syncCurrentStoreToCloud(): Promise<boolean> {
  const store = readStore();
  // Reuse the push writeStore() already started for this exact state instead of uploading twice
  if (pendingPush && pendingPush.version === localVersion) {
    return pendingPush.promise;
  }
  return startPush(store);
}

/**
 * Awaits the cloud save of the current state. On Vercel, local disk is ephemeral, so a failed
 * cloud save means the change is effectively lost — surface it as an error instead of
 * pretending it was saved.
 */
export async function commitToCloud(): Promise<void> {
  const ok = await syncCurrentStoreToCloud();
  if (!ok && isVercel) {
    throw new Error(
      "Ma'lumot bulutga (Supabase) saqlanmadi. Iltimos, qayta urinib ko'ring." +
        (getLastSupabaseSyncError() ? " [" + getLastSupabaseSyncError() + "]" : "")
    );
  }
}

// ==========================================
// 1. DEPARTMENTS CRUD
// ==========================================

export function getDepartments(): Department[] {
  const store = readStore();
  return [...store.departments].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
}

export function getDepartmentById(id: string): Department | null {
  const store = readStore();
  return store.departments.find((d) => d.id === id) || null;
}

export function saveDepartment(data: Partial<Department>): Department {
  const store = readStore();
  let updatedDept: Department;

  if (data.id) {
    const idx = store.departments.findIndex((d) => d.id === data.id);
    if (idx >= 0) {
      const prev = store.departments[idx];
      updatedDept = {
        ...prev,
        ...data,
        name: (data.name || prev.name).trim(),
        branch_id: data.branch_id !== undefined ? (data.branch_id || null) : (prev.branch_id || null),
        branch_ids: data.branch_ids !== undefined ? data.branch_ids : (prev.branch_ids || []),
      };
      store.departments[idx] = updatedDept;
    } else {
      updatedDept = {
        id: data.id,
        name: (data.name || "Yangi bo'lim").trim(),
        color_hex: data.color_hex || "#003933",
        sort_order: Number(data.sort_order) || 0,
        yqm_text: data.yqm_text?.trim() || null,
        branch_id: data.branch_id !== undefined ? (data.branch_id || null) : null,
        branch_ids: data.branch_ids !== undefined ? data.branch_ids : [],
        created_at: new Date().toISOString(),
      };
      store.departments.push(updatedDept);
    }
  } else {
    updatedDept = {
      id: "dept-" + Date.now(),
      name: (data.name || "Yangi bo'lim").trim(),
      color_hex: data.color_hex || "#003933",
      sort_order: Number(data.sort_order) || 0,
      yqm_text: data.yqm_text?.trim() || null,
      branch_id: data.branch_id !== undefined ? (data.branch_id || null) : null,
      branch_ids: data.branch_ids !== undefined ? data.branch_ids : [],
      created_at: new Date().toISOString(),
    };
    store.departments.push(updatedDept);
  }

  writeStore(store);
  return updatedDept;
}

export function deleteDepartment(id: string): boolean {
  const store = readStore();
  store.departments = store.departments.filter((d) => d.id !== id);
  writeStore(store);
  return true;
}

// ==========================================
// 2. POSITIONS CRUD
// ==========================================

export function getPositions(): (Position & { department?: Department })[] {
  const store = readStore();
  const deptMap = new Map(store.departments.map((d) => [d.id, d]));

  return store.positions
    .map((p) => ({
      ...p,
      department: p.department_id ? deptMap.get(p.department_id) : undefined,
    }))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
}

export function getPositionById(id: string): (Position & { department?: Department }) | null {
  const store = readStore();
  const pos = store.positions.find((p) => p.id === id);
  if (!pos) return null;

  const dept = pos.department_id
    ? store.departments.find((d) => d.id === pos.department_id)
    : undefined;

  return { ...pos, department: dept };
}

export function savePosition(data: Partial<Position>): Position {
  const store = readStore();
  let updatedPos: Position;

  if (data.id) {
    const idx = store.positions.findIndex((p) => p.id === data.id);
    if (idx >= 0) {
      const prev = store.positions[idx];
      updatedPos = {
        ...prev,
        ...data,
        title: (data.title || prev.title).trim(),
        branch_id: data.branch_id !== undefined ? (data.branch_id || null) : (prev.branch_id || null),
        branch_ids: data.branch_ids !== undefined ? data.branch_ids : (prev.branch_ids || []),
      };
      store.positions[idx] = updatedPos;
    } else {
      updatedPos = {
        id: data.id,
        department_id: data.department_id || store.departments[0]?.id || "dept-boshqaruv",
        title: (data.title || "Yangi lavozim").trim(),
        yqm_text: data.yqm_text?.trim() || null,
        status: data.status === "rejalashtirilgan" ? "rejalashtirilgan" : "mavjud",
        sort_order: Number(data.sort_order) || 0,
        branch_id: data.branch_id !== undefined ? (data.branch_id || null) : null,
        branch_ids: data.branch_ids !== undefined ? data.branch_ids : [],
        created_at: new Date().toISOString(),
      };
      store.positions.push(updatedPos);
    }
  } else {
    updatedPos = {
      id: "pos-" + Date.now(),
      department_id: data.department_id || store.departments[0]?.id || "dept-boshqaruv",
      title: (data.title || "Yangi lavozim").trim(),
      yqm_text: data.yqm_text?.trim() || null,
      status: data.status === "rejalashtirilgan" ? "rejalashtirilgan" : "mavjud",
      sort_order: Number(data.sort_order) || 0,
      branch_id: data.branch_id !== undefined ? (data.branch_id || null) : null,
      branch_ids: data.branch_ids !== undefined ? data.branch_ids : [],
      created_at: new Date().toISOString(),
    };
    store.positions.push(updatedPos);
  }

  writeStore(store);
  return updatedPos;
}

export function deletePosition(id: string): boolean {
  const store = readStore();
  const holders = store.employees.filter((e) => employeePositionIds(e).includes(id));
  if (holders.length > 0) {
    throw new ValidationError(
      `Bu lavozimda ${holders.length} ta xodim ishlaydi (${holders
        .slice(0, 3)
        .map((e) => e.full_name)
        .join(", ")}${holders.length > 3 ? "..." : ""}). Avval ularni boshqa lavozimga o'tkazing.`
    );
  }
  store.positions = store.positions.filter((p) => p.id !== id);
  writeStore(store);
  return true;
}

// ==========================================
// 3. EMPLOYEES CRUD
// ==========================================

export function getEmployees(): (Employee & {
  position?: Position & { department?: Department };
  branch?: Branch | null;
})[] {
  const store = readStore();
  const deptMap = new Map(store.departments.map((d) => [d.id, d]));
  const branchMap = new Map((store.branches || []).map((b) => [b.id, b]));
  const posMap = new Map(
    store.positions.map((p) => [
      p.id,
      { ...p, department: p.department_id ? deptMap.get(p.department_id) : undefined },
    ])
  );

  return store.employees.map((raw) => {
    const e = normalizeAssignments(raw);
    return {
      ...e,
      position: e.position_id ? posMap.get(e.position_id) : undefined,
      branch: e.branch_id ? branchMap.get(e.branch_id) || null : null,
    };
  });
}

export function getEmployeeById(id: string): (Employee & {
  position?: Position & { department?: Department };
  branch?: Branch | null;
}) | null {
  const store = readStore();
  const found = store.employees.find((e) => e.id === id);
  if (!found) return null;
  const emp = normalizeAssignments(found);

  const deptMap = new Map(store.departments.map((d) => [d.id, d]));
  const branchMap = new Map((store.branches || []).map((b) => [b.id, b]));
  const pos = emp.position_id
    ? store.positions.find((p) => p.id === emp.position_id)
    : null;

  const positionWithDept = pos
    ? { ...pos, department: pos.department_id ? deptMap.get(pos.department_id) : undefined }
    : undefined;

  return { ...emp, position: positionWithDept, branch: emp.branch_id ? branchMap.get(emp.branch_id) || null : null };
}

export function saveEmployee(data: Partial<Employee>): Employee {
  const store = readStore();
  const defaultBranchId = store.branches?.[0]?.id || "branch-1";
  let updatedEmp: Employee;

  if (data.id) {
    const idx = store.employees.findIndex((e) => e.id === data.id);
    if (idx >= 0) {
      const current = store.employees[idx];
      const incomingResume =
        data.resume !== undefined
          ? (data.resume ? data.resume.trim() : null)
          : ((data as any).bio !== undefined
              ? ((data as any).bio ? (data as any).bio.trim() : null)
              : current.resume);

      const incomingYqm =
        data.personal_yqm !== undefined
          ? (data.personal_yqm ? data.personal_yqm.trim() : null)
          : current.personal_yqm;

      updatedEmp = {
        ...current,
        ...data,
        full_name: (data.full_name || current.full_name).trim(),
        position_id: data.position_id !== undefined ? (data.position_id || null) : current.position_id,
        branch_id: data.branch_id !== undefined ? (data.branch_id || null) : (current.branch_id || defaultBranchId),
        branch_ids: data.branch_ids !== undefined ? data.branch_ids : (current.branch_ids || (data.branch_id ? [data.branch_id] : [defaultBranchId])),
        phone: data.phone !== undefined ? (data.phone ? data.phone.trim() : null) : current.phone,
        photo_url: data.photo_url !== undefined ? (data.photo_url ? data.photo_url.trim() : null) : current.photo_url,
        hired_at: data.hired_at !== undefined ? (data.hired_at || null) : current.hired_at,
        personal_yqm: incomingYqm,
        resume: incomingResume,
        portfolio_links: Array.isArray(data.portfolio_links)
          ? data.portfolio_links
          : current.portfolio_links || [],
        certificates: Array.isArray(data.certificates)
          ? data.certificates
          : current.certificates || [],
        subject: data.subject !== undefined ? (data.subject ? data.subject.trim() : null) : current.subject || null,
      };
      store.employees[idx] = updatedEmp;
    } else {
      const newResume = data.resume ? data.resume.trim() : ((data as any).bio ? (data as any).bio.trim() : null);
      updatedEmp = {
        id: data.id,
        position_id: data.position_id || null,
        branch_id: data.branch_id || defaultBranchId,
        branch_ids: data.branch_ids || (data.branch_id ? [data.branch_id] : [defaultBranchId]),
        full_name: (data.full_name || "Yangi xodim").trim(),
        phone: data.phone ? data.phone.trim() : null,
        photo_url: data.photo_url ? data.photo_url.trim() : null,
        hired_at: data.hired_at || null,
        personal_yqm: data.personal_yqm ? data.personal_yqm.trim() : null,
        resume: newResume,
        portfolio_links: Array.isArray(data.portfolio_links) ? data.portfolio_links : [],
        certificates: Array.isArray(data.certificates) ? data.certificates : [],
        subject: data.subject ? data.subject.trim() : null,
        created_at: new Date().toISOString(),
      };
      store.employees.push(updatedEmp);
    }
  } else {
    const newResume = data.resume ? data.resume.trim() : ((data as any).bio ? (data as any).bio.trim() : null);
    updatedEmp = {
      id: "emp-" + Date.now(),
      position_id: data.position_id || null,
      branch_id: data.branch_id || defaultBranchId,
      branch_ids: data.branch_ids || (data.branch_id ? [data.branch_id] : [defaultBranchId]),
      full_name: (data.full_name || "Yangi xodim").trim(),
      phone: data.phone ? data.phone.trim() : null,
      photo_url: data.photo_url ? data.photo_url.trim() : null,
      hired_at: data.hired_at || null,
      personal_yqm: data.personal_yqm ? data.personal_yqm.trim() : null,
      resume: newResume,
      portfolio_links: Array.isArray(data.portfolio_links) ? data.portfolio_links : [],
      certificates: Array.isArray(data.certificates) ? data.certificates : [],
      subject: data.subject ? data.subject.trim() : null,
      created_at: new Date().toISOString(),
    };
    store.employees.push(updatedEmp);
  }

  // Ish joylari (filial + lavozim). Yangi forma `assignments` yuboradi; eski so'rovlar
  // (faqat position_id / branch_ids) kelsa, ish joylari shulardan qayta tuziladi.
  const empIdx = store.employees.findIndex((e) => e.id === updatedEmp.id);
  const validBranch = (b: string) => b === "all" || (store.branches || []).some((x) => x.id === b);
  const validPos = (p: string | null) => !p || store.positions.some((x) => x.id === p);
  let nextAssignments: EmployeeAssignment[] | undefined;
  if (Array.isArray(data.assignments)) {
    nextAssignments = data.assignments.filter(
      (a) => a && validBranch(String(a.branch_id)) && validPos(a.position_id ?? null)
    );
    if (nextAssignments.length === 0) throw new ValidationError("Kamida bitta filial va lavozim belgilang");
  } else if (data.position_id !== undefined || data.branch_id !== undefined || data.branch_ids !== undefined) {
    const { assignments: _old, ...legacy } = updatedEmp; // eslint-disable-line @typescript-eslint/no-unused-vars
    nextAssignments = getEmployeeAssignments(legacy);
  }
  updatedEmp = normalizeAssignments(updatedEmp, nextAssignments);
  if (empIdx >= 0) store.employees[empIdx] = updatedEmp;

  // Xodim egallagan har bir lavozim "mavjud" holatiga o'tadi
  for (const posId of employeePositionIds(updatedEmp)) {
    const posIdx = store.positions.findIndex((p) => p.id === posId);
    if (posIdx >= 0 && store.positions[posIdx].status === "rejalashtirilgan") {
      store.positions[posIdx].status = "mavjud";
    }
  }

  writeStore(store);
  return updatedEmp;
}

/**
 * "O'chirish" endi xodimni arxivga o'tkazadi — barcha ma'lumotlari (rasm, sertifikatlar,
 * rezyume) saqlanib qoladi va istalgan vaqtda tiklash mumkin.
 */
export function deleteEmployee(id: string): boolean {
  return archiveEmployee(id) !== null;
}

export function archiveEmployee(id: string): Employee | null {
  const store = readStore();
  const emp = store.employees.find((e) => e.id === id);
  if (!emp) return null;
  const pos = emp.position_id ? store.positions.find((p) => p.id === emp.position_id) : undefined;
  const archived: Employee = {
    ...emp,
    archived_at: new Date().toISOString(),
    archived_position_title: pos?.title || emp.archived_position_title || null,
  };
  store.employees = store.employees.filter((e) => e.id !== id);
  store.archivedEmployees = [archived, ...(store.archivedEmployees || []).filter((e) => e.id !== id)];
  writeStore(store);
  return archived;
}

export function getArchivedEmployees(): Employee[] {
  const store = readStore();
  return [...(store.archivedEmployees || [])].sort((a, b) =>
    String(b.archived_at || "").localeCompare(String(a.archived_at || ""))
  );
}

export function getArchivedEmployeeById(id: string): Employee | null {
  const store = readStore();
  return (store.archivedEmployees || []).find((e) => e.id === id) || null;
}

/** Arxivdan qaytarish. Avvalgi lavozimi o'chirilgan bo'lsa, lavozimsiz qaytadi. */
export function restoreEmployee(id: string): Employee | null {
  const store = readStore();
  const emp = (store.archivedEmployees || []).find((e) => e.id === id);
  if (!emp) return null;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { archived_at, archived_position_title, ...rest } = emp;
  const posOk = (p: string | null) => !p || store.positions.some((x) => x.id === p);
  const branchOk = (b: string) => b === "all" || (store.branches || []).some((x) => x.id === b);
  const kept = getEmployeeAssignments(rest)
    .filter((a) => branchOk(a.branch_id))
    .map((a) => ({ ...a, position_id: posOk(a.position_id) ? a.position_id : null }));
  const restored: Employee = normalizeAssignments(
    rest as Employee,
    kept.length > 0 ? kept : [{ branch_id: store.branches?.[0]?.id || "branch-1", position_id: null }]
  );
  store.archivedEmployees = (store.archivedEmployees || []).filter((e) => e.id !== id);
  store.employees = [...store.employees.filter((e) => e.id !== id), restored];
  writeStore(store);
  return restored;
}

/** Faqat arxivdagi xodimni butunlay o'chirish (qaytarib bo'lmaydi). */
export function purgeArchivedEmployee(id: string): boolean {
  const store = readStore();
  const before = (store.archivedEmployees || []).length;
  store.archivedEmployees = (store.archivedEmployees || []).filter((e) => e.id !== id);
  if (store.archivedEmployees.length === before) return false;
  writeStore(store);
  return true;
}

// ==========================================
// 4. BRANCHES CRUD
// ==========================================

export function getBranches(): Branch[] {
  const store = readStore();
  if (Array.isArray(store.branches) && store.branches.length > 0) {
    return store.branches;
  }
  return DEFAULT_BRANCHES;
}

export function saveBranch(data: Partial<Branch>): Branch {
  const store = readStore();
  if (!Array.isArray(store.branches)) {
    store.branches = [...DEFAULT_BRANCHES];
  }

  let updatedBranch: Branch;

  if (data.id) {
    const idx = store.branches.findIndex((b) => b.id === data.id);
    if (idx >= 0) {
      updatedBranch = {
        ...store.branches[idx],
        name: (data.name || store.branches[idx].name).trim(),
        student_count:
          data.student_count !== undefined
            ? Number(data.student_count) || 0
            : store.branches[idx].student_count,
        room_count:
          data.room_count !== undefined
            ? Number(data.room_count) || 0
            : store.branches[idx].room_count,
        capacity_estimate:
          data.capacity_estimate !== undefined
            ? Number(data.capacity_estimate) || 0
            : store.branches[idx].capacity_estimate,
        ...branchExtras(data, store.branches[idx]),
      };
      store.branches[idx] = updatedBranch;
    } else {
      updatedBranch = {
        id: data.id,
        name: (data.name || "Yangi filial").trim(),
        student_count: Number(data.student_count) || 0,
        room_count: Number(data.room_count) || 0,
        capacity_estimate: Number(data.capacity_estimate) || 0,
        ...branchExtras(data),
        created_at: new Date().toISOString(),
      };
      store.branches.push(updatedBranch);
    }
  } else {
    updatedBranch = {
      id: "branch-" + Date.now(),
      name: (data.name || "Yangi filial").trim(),
      student_count: Number(data.student_count) || 0,
      room_count: Number(data.room_count) || 0,
      capacity_estimate: Number(data.capacity_estimate) || 0,
      ...branchExtras(data),
      created_at: new Date().toISOString(),
    };
    store.branches.push(updatedBranch);
  }

  writeStore(store);
  return updatedBranch;
}

function optionalCount(v: unknown, fallback: number | null | undefined): number | null {
  if (v === undefined) return fallback ?? null;
  if (v === null || v === "") return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function branchExtras(data: Partial<Branch>, current?: Branch) {
  return {
    seats_per_room: optionalCount(data.seats_per_room, current?.seats_per_room),
    shifts_per_day: optionalCount(data.shifts_per_day, current?.shifts_per_day),
    day_groups: optionalCount(data.day_groups, current?.day_groups),
    founder_employee_id:
      data.founder_employee_id !== undefined ? data.founder_employee_id || null : current?.founder_employee_id ?? null,
  };
}

export function deleteBranch(id: string): boolean {
  const store = readStore();
  const staff = store.employees.filter((e) => getEmployeeAssignments(e).some((a) => a.branch_id === id));
  if (staff.length > 0) {
    throw new ValidationError(
      `Bu filialda ${staff.length} ta xodim ishlaydi. Avval ularni boshqa filialga o'tkazing yoki shu filialdan olib tashlang.`
    );
  }
  if (Array.isArray(store.branches)) {
    store.branches = store.branches.filter((b) => b.id !== id);
    writeStore(store);
  }
  return true;
}

// ==========================================
// 5. MISSION SETTINGS
// ==========================================

export function getMission(): string {
  const store = readStore();
  return store.mission || HAZINIY_MAIN_MISSION;
}

export function saveMission(mission: string): string {
  const store = readStore();
  store.mission = mission.trim();
  writeStore(store);
  return store.mission;
}

// ==========================================
// 6. FULL ORG CHART STRUCTURE (Used by / and /admin)
// ==========================================

export function getFullOrgStructure(): any[] {
  const store = readStore();
  const employees = getEmployees();

  return store.departments
    .map((dept) => {
      const deptPositions = store.positions
        .filter((p) => p.department_id === dept.id)
        .map((pos) => {
          // Har bir xodim shu lavozimni egallagan filiallari bilan ko'rsatiladi
          // (masalan, bir filialda ustoz, boshqasida menejer bo'lsa — ikki joyda chiqadi)
          const posEmployees = employees.flatMap((e) => {
            const roleAssignments = (e.assignments || []).filter((a) => a.position_id === pos.id);
            if (roleAssignments.length === 0) return [];
            const branchIds = roleAssignments.map((a) => a.branch_id);
            return [
              {
                ...e,
                assignments: roleAssignments,
                branch_ids: branchIds,
                branch_id: branchIds[0],
                position_id: pos.id,
                position: { ...pos, department: dept },
              },
            ];
          });
          return {
            ...pos,
            status: pos.status,
            employees: posEmployees,
          };
        })
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

      return {
        ...dept,
        positions: deptPositions,
      };
    })
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
}

/**
 * Lightweight org structure for public pages: base64 photos are replaced with
 * cacheable /api/photo URLs and heavy fields (certificates, resume) are dropped.
 * This shrinks the home page payload from ~2MB to a few KB.
 */
export function photoVersion(dataUrl: string): string {
  return crypto.createHash("md5").update(dataUrl).digest("hex").slice(0, 10);
}

const photoVersionCache = new Map<string, string>();
function cachedPhotoVersion(id: string, dataUrl: string): string {
  const key = id + ":" + dataUrl.length + ":" + dataUrl.slice(-32);
  let v = photoVersionCache.get(key);
  if (!v) {
    v = photoVersion(dataUrl);
    photoVersionCache.set(key, v);
  }
  return v;
}

export function toPublicPhotoUrl(id: string, photoUrl: string | null | undefined): string | null {
  if (!photoUrl) return null;
  if (!photoUrl.startsWith("data:")) return photoUrl;
  return `/api/photo/${encodeURIComponent(id)}?v=${cachedPhotoVersion(id, photoUrl)}`;
}

export function getPublicOrgStructure(): any[] {
  return getFullOrgStructure().map((dept) => ({
    ...dept,
    positions: dept.positions.map((pos: any) => ({
      ...pos,
      employees: (pos.employees || []).map((e: any) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { certificates, resume, position, ...rest } = e;
        return {
          ...rest,
          position: position ? { id: position.id, title: position.title, department_id: position.department_id } : undefined,
          photo_url: toPublicPhotoUrl(e.id, e.photo_url),
        };
      }),
    })),
  }));
}

// ==========================================
// 7. ORG STRUCTURE HASH & AI ANALYSIS
// ==========================================

export function getOrgStructureHash(
  departments: Department[],
  positions: Position[],
  employees: Employee[],
  branches: Branch[]
): string {
  const normalizedData = {
    departments: departments.map((d) => ({
      id: d.id,
      name: d.name,
      sort_order: d.sort_order,
      yqm_text: d.yqm_text,
    })),
    positions: positions.map((p) => ({
      id: p.id,
      department_id: p.department_id,
      title: p.title,
      status: p.status,
      yqm_text: p.yqm_text,
    })),
    employees: employees.map((e) => ({
      id: e.id,
      position_id: e.position_id,
      branch_id: e.branch_id,
      assignments: getEmployeeAssignments(e),
      full_name: e.full_name,
      personal_yqm: e.personal_yqm,
    })),
    branches: branches.map((b) => ({
      id: b.id,
      name: b.name,
      room_count: b.room_count,
      capacity_estimate: b.capacity_estimate,
    })),
  };

  return crypto.createHash("md5").update(JSON.stringify(normalizedData)).digest("hex");
}

export async function getLatestOrgAIAnalysis(forceRefresh: boolean = false): Promise<OrgStructureAnalysis> {
  const store = readStore();
  const departments = store.departments;
  const positions = store.positions;
  const employees = store.employees;
  const branches = store.branches || DEFAULT_BRANCHES;

  const currentHash = getOrgStructureHash(departments, positions, employees, branches);

  // Return saved store.orgAnalysis if present and not force-refreshing
  if (
    !forceRefresh &&
    store.orgAnalysis &&
    Array.isArray(store.orgAnalysis.recommendations) &&
    store.orgAnalysis.recommendations.length > 0
  ) {
    return store.orgAnalysis;
  }

  const fullDepartments = getFullOrgStructure();
  const freshAnalysis = await analyzeOrgStructureWithGemini({
    departments: fullDepartments,
    positions,
    employees,
    branches,
    structureHash: currentHash,
  });

  // Merge with existing resolved recommendations
  if (store.orgAnalysis && Array.isArray(store.orgAnalysis.recommendations)) {
    const existingResolved = store.orgAnalysis.recommendations.filter((r) => r.is_resolved);
    for (const prev of existingResolved) {
      const matchIdx = freshAnalysis.recommendations.findIndex(
        (r) => r.id === prev.id || (prev.suggested_position_title && r.suggested_position_title === prev.suggested_position_title)
      );
      if (matchIdx >= 0) {
        freshAnalysis.recommendations[matchIdx] = {
          ...freshAnalysis.recommendations[matchIdx],
          ...prev,
          is_resolved: true,
        };
      }
    }
  }

  store.orgAnalysis = freshAnalysis;
  writeStore(store);
  return freshAnalysis;
}

export async function resolveOrgRecommendation(
  itemId: string
): Promise<{ analysis: OrgStructureAnalysis; affectedPosition: Position | null } | null> {
  const store = readStore();
  if (!store.orgAnalysis || !store.orgAnalysis.recommendations) {
    return null;
  }

  // Find item by id or prefix
  let item = store.orgAnalysis.recommendations.find((r) => r.id === itemId);
  if (!item && itemId) {
    const prefix = itemId.split("-").slice(0, 2).join("-");
    if (prefix && prefix !== "rec") {
      item = store.orgAnalysis.recommendations.find((r) => r.id.startsWith(prefix) && !r.is_resolved);
    }
  }
  if (!item) return null;

  item.is_resolved = true;
  let affectedPosition: Position | null = null;

  // 1. Agar suggested_position_id mavjud bo'lsa, lavozimni topib statusini 'mavjud'ga o'tkazamiz
  if (item.suggested_position_id) {
    const pos = store.positions.find((p) => p.id === item.suggested_position_id);
    if (pos) {
      pos.status = "mavjud";
      if (item.target_department_id) pos.department_id = item.target_department_id;
      affectedPosition = pos;
    }
  }

  // 2. Agar id orqali topilmagan bo'lsa, lekin tavsiya etilayotgan lavozim nomi bo'lsa
  if (!affectedPosition && item.suggested_position_title) {
    const cleanTitle = item.suggested_position_title.trim().toLowerCase();
    const existingPos =
      store.positions.find(
        (p) =>
          p.title.trim().toLowerCase() === cleanTitle &&
          (!item.target_department_id || p.department_id === item.target_department_id)
      ) || store.positions.find((p) => p.title.trim().toLowerCase() === cleanTitle);

    if (existingPos) {
      existingPos.status = "mavjud";
      if (item.target_department_id) existingPos.department_id = item.target_department_id;
      item.suggested_position_id = existingPos.id;
      affectedPosition = existingPos;
    } else {
      // Yangi lavozim sifatida qo'shamiz (status: 'mavjud')
      let targetDeptId = item.target_department_id;
      if (!targetDeptId && item.target_department_name) {
        const matched = store.departments.find(
          (d) =>
            d.name.toLowerCase() === item.target_department_name?.toLowerCase() ||
            item.target_department_name?.toLowerCase().includes(d.name.toLowerCase())
        );
        if (matched) targetDeptId = matched.id;
      }
      if (!targetDeptId) {
        targetDeptId = store.departments[0]?.id || "dept-boshqaruv";
      }

      const newPos: Position = {
        id: "pos-" + Date.now(),
        department_id: targetDeptId,
        title: item.suggested_position_title.trim(),
        yqm_text: null,
        status: "mavjud",
        sort_order: 99,
        created_at: new Date().toISOString(),
      };
      store.positions.push(newPos);
      item.suggested_position_id = newPos.id;
      affectedPosition = newPos;
    }
  }

  const branches = store.branches || DEFAULT_BRANCHES;
  const currentHash = getOrgStructureHash(store.departments, store.positions, store.employees, branches);

  if (store.orgAnalysis) {
    store.orgAnalysis.structure_hash = currentHash;
    store.orgAnalysis.is_resolved = store.orgAnalysis.recommendations.every((r) => r.is_resolved);
  }

  writeStore(store);
  return { analysis: store.orgAnalysis, affectedPosition };
}

export async function updateOrgRecommendation(
  itemId: string,
  updates: Partial<OrgStructureRecommendationItem>
): Promise<OrgStructureAnalysis> {
  const store = readStore();
  
  if (!store.orgAnalysis || !Array.isArray(store.orgAnalysis.recommendations) || store.orgAnalysis.recommendations.length === 0) {
    const fullDepartments = getFullOrgStructure();
    const branches = store.branches || DEFAULT_BRANCHES;
    store.orgAnalysis = await analyzeOrgStructureWithGemini({
      departments: fullDepartments,
      positions: store.positions,
      employees: store.employees,
      branches,
    });
  }

  // 1. Find item by exact id
  let idx = store.orgAnalysis.recommendations.findIndex((r) => r.id === itemId);

  // 2. If not found by exact id, try matching by suggested_position_id
  if (idx < 0 && updates.suggested_position_id) {
    idx = store.orgAnalysis.recommendations.findIndex(
      (r) => r.suggested_position_id && r.suggested_position_id === updates.suggested_position_id
    );
  }

  // 3. If not found, try matching by id prefix (e.g. rec-span, rec-overlap, rec-target)
  if (idx < 0 && itemId) {
    const prefix = itemId.split("-").slice(0, 2).join("-"); // e.g. "rec-span"
    if (prefix && prefix !== "rec") {
      idx = store.orgAnalysis.recommendations.findIndex((r) => r.id.startsWith(prefix));
    }
  }

  // 4. If still not found, fallback to the item matching the updated priority or index
  if (idx < 0 && store.orgAnalysis.recommendations.length > 0) {
    const targetPriority = Number(updates.priority) || 1;
    idx = store.orgAnalysis.recommendations.findIndex((r) => r.priority === targetPriority);
    if (idx < 0) {
      idx = Math.min(Math.max(0, targetPriority - 1), store.orgAnalysis.recommendations.length - 1);
    }
  }

  let targetDeptName = updates.target_department_name;
  if (updates.target_department_id) {
    const dept = store.departments.find((d) => d.id === updates.target_department_id);
    if (dept) {
      targetDeptName = dept.name;
    }
  }

  if (idx >= 0) {
    const current = store.orgAnalysis.recommendations[idx];
    const oldPriority = current.priority || 1;
    const newPriority = updates.priority !== undefined ? Number(updates.priority) : oldPriority;

    // Agar prioritet o'zgartirilgan bo'lsa, boshqa tavsiyaning prioritetini almashtiramiz
    if (newPriority !== oldPriority) {
      store.orgAnalysis.recommendations.forEach((r, i) => {
        if (i !== idx && r.priority === newPriority) {
          r.priority = oldPriority;
        }
      });
    }

    // Itemni to'liq joyida yangilaymiz (is_resolved = false bo'lib ro'yxatda tahrirlangan holatda turadi)
    store.orgAnalysis.recommendations[idx] = {
      ...current,
      ...updates,
      id: current.id || itemId,
      priority: newPriority,
      target_department_name: targetDeptName || current.target_department_name,
      is_resolved: false, // Foydalanuvchi faqat tahrirlab saqladi, hali Bajarildi deb belgilamadi
      is_custom: true,
    };
  } else {
    // Agar ro'yxat bo'sh bo'lgan bo'lsagina yangi element qo'shiladi
    const newItem: OrgStructureRecommendationItem = {
      id: itemId || "rec-custom-" + Date.now(),
      priority: updates.priority || 1,
      title: updates.title || "Tashkiliy tavsiya",
      text: updates.text || "",
      theory_basis: updates.theory_basis || "vysotskiy",
      suggested_position_title: updates.suggested_position_title || null,
      target_department_id: updates.target_department_id || null,
      target_department_name: targetDeptName || null,
      is_resolved: false,
      is_custom: true,
    };
    store.orgAnalysis.recommendations.push(newItem);
  }

  // Doimo prioritet bo'yicha tartiblaymiz (1, 2, 3...)
  store.orgAnalysis.recommendations.sort((a, b) => (a.priority || 1) - (b.priority || 1));

  // Agar dublikatlar bo'lib qolgan bo'lsa, faqat noyob id lar bo'yicha tozalaymiz
  const seenIds = new Set<string>();
  store.orgAnalysis.recommendations = store.orgAnalysis.recommendations.filter((r) => {
    if (seenIds.has(r.id)) return false;
    seenIds.add(r.id);
    return true;
  });

  // Update structure_hash to current hash so it won't be considered stale on page refresh
  const currentHash = getOrgStructureHash(
    store.departments,
    store.positions,
    store.employees,
    store.branches || DEFAULT_BRANCHES
  );
  store.orgAnalysis.structure_hash = currentHash;

  writeStore(store);
  return store.orgAnalysis;
}



