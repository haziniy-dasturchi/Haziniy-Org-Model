// Haziniy ORG Model — TypeScript ma'lumotlar bazasi turlari

export type UserRole = 'admin' | 'user';
export type PositionStatus = 'mavjud' | 'rejalashtirilgan';

export interface Profile {
  id: string;
  full_name: string | null;
  role: UserRole;
  created_at: string;
  updated_at: string;
}

export interface Branch {
  id: string;
  name: string;
  student_count: number;
  room_count: number;
  capacity_estimate: number;
  created_at: string;
}

export interface Department {
  id: string;
  name: string;
  color_hex: string | null;
  sort_order: number;
  yqm_text: string | null;
  branch_id?: string | null; // Asosiy filial ID (agar faqat 1 ta filialga tegishli bo'lsa), 'all' yoki null bo'lsa barcha filiallar uchun
  branch_ids?: string[]; // Filiallar ID lari ro'yxati. Bo'sh bo'lsa barcha filiallarda mavjud
  created_at: string;
  // Bog'langan lavozimlar (join qilinganda)
  positions?: Position[];
}

export interface Position {
  id: string;
  department_id: string;
  title: string;
  yqm_text: string | null;
  status: PositionStatus;
  sort_order: number;
  estimated_salary?: number | null;
  branch_id?: string | null; // Asosiy filial ID, 'all' yoki null bo'lsa barcha filiallar uchun
  branch_ids?: string[]; // Filiallar ID lari ro'yxati. Bo'sh bo'lsa barcha filiallarda mavjud
  created_at: string;
  // Bog'langan bo'lim va xodimlar (join qilinganda)
  department?: Department;
  employees?: Employee[];
}

export interface CertificateItem {
  id: string;
  title: string;
  image_url: string;
  issued_date?: string | null;
}

export type PresentationKind = "pdf" | "html" | "pptx";

export interface PresentationFile {
  file_id: string; // bo'laklar (chunks) kaliti
  name: string;
  kind: PresentationKind;
  mime: string;
  size: number;
  chunks: number;
  uploaded_at: string;
}

export interface Employee {
  id: string;
  position_id: string | null;
  branch_id?: string | null; // Asosiy filial ID
  branch_ids?: string[]; // Xodim biriktirilgan filiallar ro'yxati (bir nechta filialda ishlasa)
  full_name: string;
  photo_url: string | null;
  phone: string | null;
  hired_at: string | null;
  resume: string | null;
  portfolio_links: string[];
  personal_yqm: string | null;
  certificates?: CertificateItem[];
  subject?: string | null; // O'qitadigan fani
  presentation?: PresentationFile | null; // Shaxsiy taqdimot (PDF / HTML / PPTX)
  archived_at?: string | null; // Arxivga o'tkazilgan vaqt (ishdan bo'shagan xodim)
  archived_position_title?: string | null; // Arxivga tushgan paytdagi lavozimi (masalan: Arab tili, Ingliz tili, Matematika)
  created_at: string;
  // Bog'langan lavozim va filial (join qilinganda)
  position?: Position;
  branch?: Branch | null;
}

export function isEmployeeInBranch(emp: Employee, selectedBranchId: string): boolean {
  if (!selectedBranchId || selectedBranchId === "all") return true;
  // Agar xodim faqat umumiyda ko'rsatilsin deb belgilangan bo'lsa (masalan Asoschi)
  if (emp.branch_id === "all") return false;
  if (emp.branch_ids && Array.isArray(emp.branch_ids) && emp.branch_ids.length > 0) {
    return emp.branch_ids.includes(selectedBranchId);
  }
  return emp.branch_id === selectedBranchId;
}

export function isDepartmentInBranch(dept: Department, selectedBranchId: string): boolean {
  if (!selectedBranchId || selectedBranchId === "all") return true;
  if (dept.branch_id === "all") return true;
  if (dept.branch_ids && Array.isArray(dept.branch_ids) && dept.branch_ids.length > 0) {
    if (dept.branch_ids.includes("all")) return true;
    return dept.branch_ids.includes(selectedBranchId);
  }
  if (dept.branch_id) {
    return dept.branch_id === selectedBranchId;
  }
  // Agar belgilanmagan bo'lsa, barcha filiallarda mavjud (umumiy)
  return true;
}

export function isPositionInBranch(pos: Position, selectedBranchId: string): boolean {
  if (!selectedBranchId || selectedBranchId === "all") return true;
  if (pos.branch_id === "all") return true;
  if (pos.branch_ids && Array.isArray(pos.branch_ids) && pos.branch_ids.length > 0) {
    if (pos.branch_ids.includes("all")) return true;
    return pos.branch_ids.includes(selectedBranchId);
  }
  if (pos.branch_id) {
    return pos.branch_id === selectedBranchId;
  }
  // Agar belgilanmagan bo'lsa, barcha filiallarda mavjud (umumiy)
  return true;
}

export function isTeachingOrSupportRole(positionTitle?: string | null): boolean {
  if (!positionTitle) return false;
  const t = positionTitle.toLowerCase();
  return (
    t.includes("ustoz") ||
    t.includes("support") ||
    t.includes("o'qituvchi") ||
    t.includes("muallim")
  );
}


// ==================== YANGI TUZILMAVIY AI TAVSIYA TURLARI ====================

export type TheoryBasisType =
  | "vysotskiy"       // Aleksandr Vysotskiy: 7 ta funksional yo'nalish qamrovi
  | "span_of_control" // Nazorat radiusi (menejerga 6-12 kishi, filiallar oraliq boshqaruvi)
  | "face_overlap"    // Verne Harnish FACe: vazifalar chatishmasi (bitta odamda bir nechta yo'nalish)
  | "greiner";        // Greiner o'sish modeli: bosqichma-bosqich delegatsiya

export interface OrgStructureRecommendationItem {
  id: string;
  priority: number; // 1, 2, 3
  title: string;
  text?: string; // 1-2 gap: Holat/Fakt -> Muammo -> Aniq Harakat
  theory_basis?: TheoryBasisType;
  suggested_position_id?: string | null;
  suggested_position_title?: string | null;
  target_department_id?: string | null;
  target_department_name?: string | null;
  is_new_suggested_role?: boolean;
  is_resolved?: boolean;
  is_custom?: boolean;
  [key: string]: any;
}

export interface OrgStructureAnalysis {
  id: string;
  structure_hash: string;
  recommendations: OrgStructureRecommendationItem[];
  structured_items?: any[];
  summary_text?: string;
  generated_at: string;
  created_at?: string;
  is_resolved?: boolean;
}

// Backward-compatibility alias
export type RecommendationItem = OrgStructureRecommendationItem;
export type AIRecommendation = OrgStructureAnalysis;

export type SuggestedActionType = 'hire' | 'promote' | 'reorganize' | 'improve' | 'wait';

export interface FinanceSnapshot {
  id: string;
  snapshot_date: string;
  monthly_revenue: number;
  monthly_expenses: number;
  course_prices?: Record<string, number>;
  max_teacher_load?: number;
  min_teacher_load?: number;
  main_branch_students?: number;
  xazina_branch_students?: number;
  notes?: string;
  created_at?: string;
}

export interface EngineAnalysisResult {
  recommendations: any[];
  meta: {
    total_students: number;
    growth_stage: number;
    growth_stage_name: string;
    total_revenue: number;
    total_expenses: number;
    net_profit: number;
    average_net_profit: number;
    worst_net_profit: number;
    revenue_trend: string;
    growth_rate_pct: number;
    has_sufficient_history: boolean;
    single_point_risks_count: number;
    workload_imbalances_count: number;
  };
}

// Supabase Database Generic Schema Type
export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: Profile;
        Insert: Omit<Profile, 'created_at' | 'updated_at'> & {
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<Profile, 'id'>>;
      };
      branches: {
        Row: Branch;
        Insert: Omit<Branch, 'id' | 'created_at'> & {
          id?: string;
          created_at?: string;
        };
        Update: Partial<Omit<Branch, 'id'>>;
      };
      departments: {
        Row: Department;
        Insert: Omit<Department, 'id' | 'created_at' | 'positions'> & {
          id?: string;
          created_at?: string;
        };
        Update: Partial<Omit<Department, 'id' | 'positions'>>;
      };
      positions: {
        Row: Position;
        Insert: Omit<Position, 'id' | 'created_at' | 'department' | 'employees' | 'branch'> & {
          id?: string;
          created_at?: string;
        };
        Update: Partial<Omit<Position, 'id' | 'department' | 'employees' | 'branch'>>;
      };
      employees: {
        Row: Employee;
        Insert: Omit<Employee, 'id' | 'created_at' | 'position'> & {
          id?: string;
          created_at?: string;
        };
        Update: Partial<Omit<Employee, 'id' | 'position'>>;
      };
      ai_recommendations: {
        Row: OrgStructureAnalysis;
        Insert: Omit<OrgStructureAnalysis, 'id' | 'generated_at'> & {
          id?: string;
          generated_at?: string;
        };
        Update: Partial<Omit<OrgStructureAnalysis, 'id'>>;
      };
    };
  };
}
