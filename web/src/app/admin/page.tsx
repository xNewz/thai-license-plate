"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ExternalLink, Loader2, ShieldCheck, XCircle } from "lucide-react";
import { getSupabase, isSupabaseConfigured, SlipOrderRecord } from "@/lib/supabase";

export default function AdminPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [orders, setOrders] = useState<SlipOrderRecord[]>([]);
  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewSlip, setPreviewSlip] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    const sb = getSupabase();
    const { data: userData } = await sb.auth.getUser();
    if (!userData.user) {
      router.push("/login");
      return;
    }

    const { data: prof } = await sb
      .from("profiles")
      .select("role")
      .eq("id", userData.user.id)
      .single();

    if (prof?.role !== "admin") {
      setAuthorized(false);
      setLoading(false);
      return;
    }
    setAuthorized(true);

    let query = sb
      .from("slip_orders")
      .select("*, profiles!slip_orders_user_id_fkey(email)")
      .order("created_at", { ascending: false });

    if (filter === "pending") {
      query = query.eq("status", "pending");
    }

    const { data } = await query;
    if (data) setOrders(data as SlipOrderRecord[]);
    setLoading(false);
  }, [filter, router]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  async function handleApprove(orderId: string) {
    if (!confirm("ยืนยันอนุมัติสลิปและเติมโควตาแพ็กเกจให้ลูกค้ารายนี้?")) return;
    setBusyId(orderId);
    try {
      const { error } = await getSupabase().rpc("approve_slip_order", {
        p_order_id: orderId,
        p_admin_note: "Approved",
      });
      if (error) throw error;
      await loadOrders();
    } catch (err) {
      alert(err instanceof Error ? err.message : "อนุมัติไม่สำเร็จ");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(orderId: string) {
    const reason = prompt("ระบุเหตุผลในการปฏิเสธ (เช่น ยอดเงินไม่ตรง / สลิปซ้ำ):", "สลิปไม่ถูกต้อง");
    if (reason === null) return;
    setBusyId(orderId);
    try {
      const { error } = await getSupabase().rpc("reject_slip_order", {
        p_order_id: orderId,
        p_admin_note: reason,
      });
      if (error) throw error;
      await loadOrders();
    } catch (err) {
      alert(err instanceof Error ? err.message : "ปฏิเสธไม่สำเร็จ");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-rose-200">
          <h1 className="text-lg font-bold">สำหรับผู้ดูแลระบบ (Admin) เท่านั้น</h1>
          <p className="mt-2 text-xs text-rose-200/80">
            ตั้งค่าสิทธิ์แอดมินใน Supabase SQL Editor ด้วยคำสั่ง:
          </p>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-3 text-left font-mono text-xs text-emerald-300">
            update public.profiles set role = &apos;admin&apos; where email = &apos;your@email.com&apos;;
          </pre>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-xl font-bold text-white">Admin — ตรวจสอบสลิปและอนุมัติแพ็กเกจ</h1>
            <p className="text-xs text-slate-400">
              เมื่อกดอนุมัติ ระบบจะอัปเกรดแพ็กเกจและรีเซ็ตโควตา 30 วันให้ลูกค้าอัตโนมัติ
            </p>
          </div>
        </div>

        <div className="flex rounded-xl border border-slate-800 bg-slate-900 p-1 text-sm">
          <button
            onClick={() => setFilter("pending")}
            className={`rounded-lg px-4 py-1.5 font-medium transition ${
              filter === "pending" ? "bg-amber-500 text-slate-950" : "text-slate-400 hover:text-white"
            }`}
          >
            รอตรวจสอบ
          </button>
          <button
            onClick={() => setFilter("all")}
            className={`rounded-lg px-4 py-1.5 font-medium transition ${
              filter === "all" ? "bg-slate-700 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            ทั้งหมด
          </button>
        </div>
      </div>

      {orders.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-12 text-center text-slate-400">
          ไม่มีรายการแจ้งโอนเงินในหมวดนี้
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {orders.map((o) => (
            <div
              key={o.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <div className="flex gap-4">
                <button
                  type="button"
                  onClick={() => setPreviewSlip(o.slip_url)}
                  className="group relative h-32 w-24 shrink-0 overflow-hidden rounded-xl border border-slate-700 bg-slate-950"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={o.slip_url} alt="Slip" className="h-full w-full object-cover" />
                  <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 group-hover:opacity-100 transition">
                    <ExternalLink className="h-5 w-5 text-white" />
                  </span>
                </button>

                <div className="flex-1 space-y-1 text-sm">
                  <div className="font-semibold text-white">
                    {o.profiles?.email || o.user_id}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold uppercase text-emerald-300">
                      {o.package_slug}
                    </span>
                    <span className="font-bold text-white">฿{o.amount_thb.toLocaleString()}</span>
                  </div>
                  {o.note && <p className="text-xs text-slate-300">หมายเหตุ: {o.note}</p>}
                  <p className="text-xs text-slate-500">
                    แจ้งโอนเมื่อ: {new Date(o.created_at).toLocaleString("th-TH")}
                  </p>
                  <p className="text-xs">
                    สถานะ:{" "}
                    <span
                      className={
                        o.status === "approved"
                          ? "text-emerald-400"
                          : o.status === "rejected"
                          ? "text-rose-400"
                          : "text-amber-300"
                      }
                    >
                      {o.status}
                    </span>
                  </p>
                </div>
              </div>

              {o.status === "pending" && (
                <div className="mt-4 flex gap-2 border-t border-slate-800 pt-4">
                  <button
                    onClick={() => handleApprove(o.id)}
                    disabled={busyId === o.id}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 transition"
                  >
                    {busyId === o.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                    อนุมัติ & เติมโควตา
                  </button>
                  <button
                    onClick={() => handleReject(o.id)}
                    disabled={busyId === o.id}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-sm font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 transition"
                  >
                    <XCircle className="h-4 w-4" /> ปฏิเสธ
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Full-size Slip Modal */}
      {previewSlip && (
        <div
          onClick={() => setPreviewSlip(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewSlip}
            alt="Full Slip"
            className="max-h-[90vh] max-w-full rounded-2xl border border-slate-700"
          />
        </div>
      )}
    </div>
  );
}
