import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/adminAuth";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = getAdminSession();
  if (!session) {
    return NextResponse.json({ user: null });
  }
  const { id, full_name, role, phone } = session;
  return NextResponse.json({ user: { id, full_name, role, phone } });
}
