"use client";

import React, { useState, useEffect } from "react";
import { X, Building2, Save, Pencil, Calculator, Crown } from "lucide-react";
import { Branch, Employee } from "@/types";

interface BranchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: Partial<Branch>) => Promise<void>;
  initialData?: Branch | null;
  employees?: Employee[];
}

const toNum = (v: string) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function computeCapacity(rooms: number, seats: number, shifts: number, dayGroups: number): number {
  return rooms * seats * shifts * Math.max(1, dayGroups);
}

export function BranchModal({ isOpen, onClose, onSave, initialData, employees = [] }: BranchModalProps) {
  const [name, setName] = useState("");
  const [founderId, setFounderId] = useState("");
  const [roomCount, setRoomCount] = useState("");
  const [seatsPerRoom, setSeatsPerRoom] = useState("");
  const [shiftsPerDay, setShiftsPerDay] = useState("");
  const [dayGroups, setDayGroups] = useState("2");
  const [capacity, setCapacity] = useState("");
  const [manual, setManual] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (initialData) {
      setName(initialData.name || "");
      setFounderId(initialData.founder_employee_id || "");
      setRoomCount(String(initialData.room_count || ""));
      setSeatsPerRoom(initialData.seats_per_room ? String(initialData.seats_per_room) : "");
      setShiftsPerDay(initialData.shifts_per_day ? String(initialData.shifts_per_day) : "");
      setDayGroups(String(initialData.day_groups || 2));
      setCapacity(String(initialData.capacity_estimate || ""));
      // Kalkulyator ma'lumotlari yo'q eski filiallar uchun sig'im qo'lda kiritilgan deb olinadi
      setManual(!(initialData.seats_per_room && initialData.shifts_per_day));
    } else {
      setName("");
      setFounderId("");
      setRoomCount("");
      setSeatsPerRoom("");
      setShiftsPerDay("");
      setDayGroups("2");
      setCapacity("");
      setManual(false);
    }
  }, [initialData, isOpen]);

  if (!isOpen) return null;

  const isEditing = Boolean(initialData?.id);
  const rooms = toNum(roomCount);
  const seats = toNum(seatsPerRoom);
  const shifts = toNum(shiftsPerDay);
  const groups = toNum(dayGroups) || 1;
  const computed = computeCapacity(rooms, seats, shifts, groups);
  const canCompute = rooms > 0 && seats > 0 && shifts > 0;
  const finalCapacity = manual ? toNum(capacity) : computed;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Filial nomi kiritilishi shart");
      return;
    }
    if (!manual && !canCompute) {
      setError("Sig'imni hisoblash uchun xonalar, o'rinlar va smenalar sonini kiriting yoki sig'imni qo'lda kiriting");
      return;
    }
    if (finalCapacity <= 0) {
      setError("Maksimal sig'im 0 dan katta bo'lishi kerak");
      return;
    }

    try {
      setIsLoading(true);
      setError(null);
      await onSave({
        id: initialData?.id,
        name: name.trim(),
        room_count: rooms,
        seats_per_room: seats || null,
        shifts_per_day: shifts || null,
        day_groups: groups,
        capacity_estimate: finalCapacity,
        founder_employee_id: founderId || null,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || "Filial ma'lumotlarini saqlashda xatolik");
    } finally {
      setIsLoading(false);
    }
  };

  const inputCls =
    "w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-brand-accent focus:ring-2 focus:ring-emerald-100 text-sm font-semibold text-slate-800 outline-none transition bg-white";
  const labelCls = "block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1.5";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-lg bg-white rounded-3xl p-6 sm:p-7 shadow-2xl border border-slate-200 overflow-y-auto max-h-[92vh]">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-50 text-cyan-600">
              {isEditing ? <Pencil className="w-5 h-5" /> : <Building2 className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-brand-dark">
                {isEditing ? "Filialni tahrirlash" : "Yangi filial qo'shish"}
              </h2>
              <p className="text-xs text-slate-500">Filial nomi, asoschisi va maksimal sig&apos;imi</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          <div>
            <label className={labelCls}>
              Filial nomi <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Masalan: Safar Academy | Qaroqchitol filiali"
              className={inputCls}
              autoFocus
            />
          </div>

          <div>
            <label className={`${labelCls} flex items-center gap-1.5`}>
              <Crown className="w-3.5 h-3.5 text-amber-500" />
              Asoschi <span className="normal-case font-medium text-slate-400 tracking-normal">(ixtiyoriy)</span>
            </label>
            <select value={founderId} onChange={(e) => setFounderId(e.target.value)} className={inputCls}>
              <option value="">Belgilanmagan</option>
              {[...employees]
                .sort((a, b) => a.full_name.localeCompare(b.full_name))
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.full_name}
                  </option>
                ))}
            </select>
          </div>

          {/* Sig'im kalkulyatori */}
          <div className="rounded-2xl border border-emerald-900/10 bg-emerald-50/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-brand-dark">
                <Calculator className="w-4 h-4 text-brand-accent" />
                Maksimal sig&apos;im
              </span>
              <button
                type="button"
                onClick={() => {
                  if (!manual) setCapacity(String(computed || capacity || ""));
                  setManual(!manual);
                }}
                className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
              >
                {manual ? "Xonalar bo'yicha hisoblash" : "Qo'lda kiritish"}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls}>Xonalar soni</label>
                <input type="number" min={0} value={roomCount} onChange={(e) => setRoomCount(e.target.value)} placeholder="5" className={inputCls} />
              </div>
              {!manual && (
                <>
                  <div>
                    <label className={labelCls}>Bir xonada o&apos;rin</label>
                    <input type="number" min={0} value={seatsPerRoom} onChange={(e) => setSeatsPerRoom(e.target.value)} placeholder="16" className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Kunlik smenalar</label>
                    <input type="number" min={0} value={shiftsPerDay} onChange={(e) => setShiftsPerDay(e.target.value)} placeholder="4" className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Haftalik oqim</label>
                    <select value={dayGroups} onChange={(e) => setDayGroups(e.target.value)} className={inputCls}>
                      <option value="2">2 — toq / juft kunlar</option>
                      <option value="1">1 — har kuni bir guruh</option>
                      <option value="3">3 — haftada 2 kundan</option>
                    </select>
                  </div>
                </>
              )}
              {manual && (
                <div>
                  <label className={labelCls}>
                    Sig&apos;im (o&apos;rin) <span className="text-rose-500">*</span>
                  </label>
                  <input type="number" min={0} value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder="200" className={inputCls} />
                </div>
              )}
            </div>

            {!manual && (
              <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1 border-t border-emerald-900/10">
                <span className="text-[11px] text-slate-500">
                  {canCompute
                    ? `${rooms} xona × ${seats} o'rin × ${shifts} smena × ${groups} oqim`
                    : "Xonalar, o'rinlar va smenalarni kiriting"}
                </span>
                <span className="text-lg font-black text-brand-dark">{canCompute ? `${computed} o'rin` : "—"}</span>
              </div>
            )}
            <p className="text-[11px] leading-relaxed text-slate-500">
              Filial bir vaqtning o&apos;zida o&apos;qita oladigan eng ko&apos;p o&apos;quvchilar soni. Shtat (ustozlar,
              administratorlar) shu sig&apos;imga qarab rejalashtiriladi. Joriy o&apos;quvchilar soni CRM&apos;da yuritiladi.
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 transition cursor-pointer"
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              disabled={isLoading}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-dark hover:bg-emerald-950 text-white text-xs font-bold shadow-md transition disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{isLoading ? "Saqlanmoqda..." : "Saqlash"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
