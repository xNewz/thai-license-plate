"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import generatePayload from "promptpay-qr";
import QRCode from "qrcode";
import {
  Check,
  Clock,
  Copy,
  CreditCard,
  KeyRound,
  Loader2,
  Plus,
  QrCode,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import {
  API_BASE_URL,
  ApiKeyRecord,
  DEFAULT_PACKAGES,
  generateApiKeyPair,
  getSupabase,
  isSupabaseConfigured,
  PackageTier,
  PROMPTPAY_ID,
  PROMPTPAY_NAME,
  SlipOrderRecord,
  UsageLogRecord,
  UserProfile,
} from "@/lib/supabase";

function DashboardInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [packages, setPackages] = useState<PackageTier[]>(DEFAULT_PACKAGES);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [orders, setOrders] = useState<SlipOrderRecord[]>([]);
  const [logs, setLogs] = useState<UsageLogRecord[]>([]);

  // API key creation state
  const [newKeyName, setNewKeyName] = useState("Production Key");
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [creatingKey, setCreatingKey] = useState(false);

  // PromptPay slip order state
  const [selectedPkgSlug, setSelectedPkgSlug] = useState<string>("pro");
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [slipFile, setSlipFile] = useState<File | null>(null);
  const [slipNote, setSlipNote] = useState("");
  const [submittingSlip, setSubmittingSlip] = useState(false);
  const [orderFeedback, setOrderFeedback] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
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

    const uid = userData.user.id;
    const [profRes, pkgRes, keyRes, orderRes, logRes] = await Promise.all([
      sb.from("profiles").select("*").eq("id", uid).single(),
      sb.from("packages").select("*").order("sort_order", { ascending: true }),
      sb.from("api_keys").select("*").eq("user_id", uid).order("created_at", { ascending: false }),
      sb.from("slip_orders").select("*").eq("user_id", uid).order("created_at", { ascending: false }),
      sb.from("usage_logs").select("*").eq("user_id", uid).order("created_at", { ascending: false }).limit(15),
    ]);

    if (profRes.data) setProfile(profRes.data as UserProfile);
    if (pkgRes.data && pkgRes.data.length > 0) setPackages(pkgRes.data as PackageTier[]);
    if (keyRes.data) setApiKeys(keyRes.data as ApiKeyRecord[]);
    if (orderRes.data) setOrders(orderRes.data as SlipOrderRecord[]);
    if (logRes.data) setLogs(logRes.data as UsageLogRecord[]);
    setLoading(false);
  }, [router]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const buy = searchParams.get("buy");
    if (buy && buy !== "free") {
      setSelectedPkgSlug(buy);
    }
  }, [searchParams]);

  const paidPackages = packages.filter((p) => p.price_thb > 0);
  const selectedPkg = paidPackages.find((p) => p.slug === selectedPkgSlug) || paidPackages[0];

  // Generate real Thai PromptPay QR whenever selected package changes
  useEffect(() => {
    if (!selectedPkg) return;
    const payload = generatePayload(PROMPTPAY_ID, { amount: selectedPkg.price_thb });
    QRCode.toDataURL(payload, { width: 240, margin: 2 })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(""));
  }, [selectedPkg]);

  async function handleCreateKey() {
    if (!profile) return;
    setCreatingKey(true);
    try {
      const { rawKey, keyPrefix, keyHash } = await generateApiKeyPair();
      const sb = getSupabase();
      const { error } = await sb.from("api_keys").insert({
        user_id: profile.id,
        name: newKeyName.trim() || "Default Key",
        key_prefix: keyPrefix,
        key_hash: keyHash,
        is_active: true,
      });
      if (error) throw error;
      setCreatedRawKey(rawKey);
      setNewKeyName("Production Key");
      await loadAll();
    } catch (err) {
      alert(err instanceof Error ? err.message : "สร้าง API Key ไม่สำเร็จ");
    } finally {
      setCreatingKey(false);
    }
  }

  async function handleRevokeKey(id: string) {
    if (!confirm("ต้องการยกเลิก API Key นี้หรือไม่?")) return;
    await getSupabase().from("api_keys").update({ is_active: false }).eq("id", id);
    await loadAll();
  }

  async function handleSubmitSlip(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || !selectedPkg || !slipFile) return;
    setSubmittingSlip(true);
    setOrderFeedback(null);

    try {
      const sb = getSupabase();
      let slipUrl = "";

      // Try Supabase Storage 'slips' bucket first
      const ext = slipFile.name.split(".").pop() || "jpg";
      const filePath = `${profile.id}/${Date.now()}.${ext}`;
      const { error: uploadErr } = await sb.storage
        .from("slips")
        .upload(filePath, slipFile, { upsert: true });

      if (!uploadErr) {
        const { data: pub } = sb.storage.from("slips").getPublicUrl(filePath);
        slipUrl = pub.publicUrl;
      } else {
        // Fallback: store compact base64 data URL if Storage bucket wasn't created yet
        slipUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = reject;
          reader.readAsDataURL(slipFile);
        });
      }

      const { error: insertErr } = await sb.from("slip_orders").insert({
        user_id: profile.id,
        package_slug: selectedPkg.slug,
        amount_thb: selectedPkg.price_thb,
        slip_url: slipUrl,
        note: slipNote.trim(),
        status: "pending",
      });
      if (insertErr) throw insertErr;

      setSlipFile(null);
      setSlipNote("");
      setOrderFeedback("ส่งสลิปเรียบร้อยแล้ว! แอดมินจะตรวจสอบและเติมโควตาให้โดยเร็วที่สุด");
      await loadAll();
    } catch (err) {
      alert(err instanceof Error ? err.message : "ส่งสลิปไม่สำเร็จ");
    } finally {
      setSubmittingSlip(false);
    }
  }

  if (!isSupabaseConfigured) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-amber-200">
          <h1 className="text-lg font-bold">ยังไม่ได้ตั้งค่า Supabase Environment Variables</h1>
          <p className="mt-2 text-sm text-amber-200/80">
            คัดลอก <code>web/.env.example</code> เป็น <code>web/.env.local</code> แล้วใส่{" "}
            <code>NEXT_PUBLIC_SUPABASE_URL</code> และ <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
      </div>
    );
  }

  if (!profile) return null;

  const pct = Math.min(100, Math.round((profile.quota_used / Math.max(1, profile.quota_limit)) * 100));

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6">
      {/* Header & Quota */}
      <div className="grid gap-6 md:grid-cols-3">
        <div className="md:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs uppercase tracking-wider text-slate-400">บัญชีผู้ใช้งาน</p>
              <h1 className="mt-0.5 text-xl font-bold text-white">{profile.email}</h1>
            </div>
            <span className="rounded-full bg-emerald-500/15 px-3.5 py-1 text-sm font-semibold uppercase text-emerald-300 ring-1 ring-emerald-500/30">
              แพ็กเกจ: {profile.package_slug}
            </span>
          </div>

          <div className="mt-6">
            <div className="flex justify-between text-sm">
              <span className="text-slate-300">โควตาการใช้งานเดือนนี้</span>
              <span className="font-mono font-semibold text-white">
                {profile.quota_used.toLocaleString()} / {profile.quota_limit.toLocaleString()} requests ({pct}%)
              </span>
            </div>
            <div className="mt-2 h-3 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full rounded-full transition-all ${
                  pct >= 90 ? "bg-rose-500" : "bg-emerald-500"
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
            {profile.plan_expires_at && (
              <p className="mt-2 text-xs text-slate-400">
                แพ็กเกจหมดอายุวันที่:{" "}
                {new Date(profile.plan_expires_at).toLocaleDateString("th-TH", {
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })}
              </p>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 flex flex-col justify-between">
          <div>
            <p className="text-xs uppercase tracking-wider text-slate-400">API Endpoint</p>
            <p className="mt-2 break-all rounded-lg bg-slate-950 p-2.5 font-mono text-xs text-emerald-300">
              {API_BASE_URL}/detect/image
            </p>
          </div>
          <p className="mt-4 text-xs text-slate-400">
            ส่ง Header <code className="text-slate-200">X-API-Key</code> พร้อมไฟล์{" "}
            <code className="text-slate-200">file</code> แบบ multipart/form-data
          </p>
        </div>
      </div>

      {/* API Keys */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-5 w-5 text-emerald-400" />
            <h2 className="text-lg font-bold text-white">จัดการ API Keys</h2>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="ชื่อ Key เช่น ลานจอดรถ A"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
            />
            <button
              onClick={handleCreateKey}
              disabled={creatingKey}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 transition"
            >
              {creatingKey ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              สร้าง Key ใหม่
            </button>
          </div>
        </div>

        {createdRawKey && (
          <div className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-4">
            <p className="text-xs font-semibold text-emerald-300">
              คัดลอก API Key นี้เก็บไว้ทันที (ระบบจะไม่แสดงคีย์เต็มอีกเพื่อความปลอดภัย):
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="flex-1 break-all rounded-lg bg-slate-950 px-3 py-2 font-mono text-sm text-white">
                {createdRawKey}
              </code>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(createdRawKey);
                  setCopiedKey(true);
                  setTimeout(() => setCopiedKey(false), 2000);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium text-white hover:bg-slate-700"
              >
                {copiedKey ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                {copiedKey ? "คัดลอกแล้ว" : "คัดลอก"}
              </button>
            </div>
          </div>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400">
                <th className="py-2.5 pr-4">ชื่อ</th>
                <th className="py-2.5 pr-4">Key Prefix</th>
                <th className="py-2.5 pr-4">สถานะ</th>
                <th className="py-2.5 pr-4">ใช้งานล่าสุด</th>
                <th className="py-2.5 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {apiKeys.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    ยังไม่มี API Key กด &quot;สร้าง Key ใหม่&quot; ด้านบนเพื่อเริ่มต้นใช้งาน
                  </td>
                </tr>
              ) : (
                apiKeys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-3 pr-4 font-medium text-white">{k.name}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-300">{k.key_prefix}</td>
                    <td className="py-3 pr-4">
                      {k.is_active ? (
                        <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs text-emerald-300">
                          Active
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-400">
                          Revoked
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-400">
                      {k.last_used_at ? new Date(k.last_used_at).toLocaleString("th-TH") : "-"}
                    </td>
                    <td className="py-3 text-right">
                      {k.is_active && (
                        <button
                          onClick={() => handleRevokeKey(k.id)}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> ยกเลิก
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Buy Package via PromptPay QR + Slip Upload */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="flex items-center gap-2.5">
          <CreditCard className="h-5 w-5 text-emerald-400" />
          <h2 className="text-lg font-bold text-white">
            ซื้อ / อัปเกรดแพ็กเกจ (โอน PromptPay แนบสลิป)
          </h2>
        </div>

        <div className="mt-5 grid gap-6 lg:grid-cols-2">
          {/* Left: Select package + PromptPay QR */}
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2.5">
              {paidPackages.map((p) => (
                <button
                  key={p.slug}
                  type="button"
                  onClick={() => setSelectedPkgSlug(p.slug)}
                  className={`rounded-xl border p-3 text-left transition ${
                    selectedPkg?.slug === p.slug
                      ? "border-emerald-500 bg-emerald-500/15 text-white"
                      : "border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600"
                  }`}
                >
                  <div className="text-sm font-bold">{p.name}</div>
                  <div className="mt-0.5 text-lg font-bold text-emerald-400">
                    ฿{p.price_thb.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {p.quota_limit.toLocaleString()} req/เดือน
                  </div>
                </button>
              ))}
            </div>

            {selectedPkg && (
              <div className="flex flex-col items-center rounded-2xl border border-slate-800 bg-white p-5 text-slate-900">
                <div className="flex items-center gap-1.5 text-sm font-bold text-blue-900">
                  <QrCode className="h-4 w-4" /> Thai QR Payment (PromptPay)
                </div>
                {qrDataUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qrDataUrl} alt="PromptPay QR" className="mt-2 h-52 w-52" />
                )}
                <p className="mt-1 text-sm font-semibold">{PROMPTPAY_NAME}</p>
                <p className="text-xs text-slate-600">พร้อมเพย์: {PROMPTPAY_ID}</p>
                <p className="mt-1 rounded-full bg-emerald-100 px-3 py-0.5 text-sm font-bold text-emerald-800">
                  ยอดโอน ฿{selectedPkg.price_thb.toLocaleString()}.00
                </p>
              </div>
            )}
          </div>

          {/* Right: Slip upload form */}
          <form onSubmit={handleSubmitSlip} className="flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-300">
                  แนบสลิปการโอนเงิน
                </label>
                <label className="mt-2 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-700 bg-slate-950 p-6 text-center hover:border-emerald-500/60 transition">
                  <Upload className="h-7 w-7 text-slate-500" />
                  <span className="mt-2 text-sm text-slate-300">
                    {slipFile ? slipFile.name : "คลิกเพื่อเลือกรูปสลิปโอนเงิน"}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    required
                    className="hidden"
                    onChange={(e) => setSlipFile(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-300">
                  หมายเหตุเพิ่มเติม (ถ้ามี)
                </label>
                <input
                  type="text"
                  value={slipNote}
                  onChange={(e) => setSlipNote(e.target.value)}
                  placeholder="เช่น โอนเวลา 12:30 น."
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-emerald-500"
                />
              </div>

              {orderFeedback && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
                  {orderFeedback}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={!slipFile || submittingSlip}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40 transition"
            >
              {submittingSlip && <Loader2 className="h-4 w-4 animate-spin" />}
              ส่งสลิปเพื่อขออนุมัติแพ็กเกจ {selectedPkg?.name}
            </button>
          </form>
        </div>

        {/* Order History */}
        {orders.length > 0 && (
          <div className="mt-6 border-t border-slate-800 pt-5">
            <h3 className="text-sm font-semibold text-slate-300">ประวัติการแจ้งโอนเงิน</h3>
            <div className="mt-3 space-y-2">
              {orders.map((o) => (
                <div
                  key={o.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-4 py-3 text-sm"
                >
                  <div>
                    <span className="font-semibold uppercase text-white">{o.package_slug}</span>
                    <span className="mx-2 text-slate-600">·</span>
                    <span className="text-emerald-400">฿{o.amount_thb.toLocaleString()}</span>
                    <span className="ml-3 text-xs text-slate-500">
                      {new Date(o.created_at).toLocaleString("th-TH")}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {o.status === "pending" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs text-amber-300">
                        <Clock className="h-3.5 w-3.5" /> รอแอดมินตรวจสอบ
                      </span>
                    )}
                    {o.status === "approved" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs text-emerald-300">
                        <Check className="h-3.5 w-3.5" /> อนุมัติแล้ว
                      </span>
                    )}
                    {o.status === "rejected" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-xs text-rose-300">
                        <XCircle className="h-3.5 w-3.5" /> ปฏิเสธ {o.admin_note ? `(${o.admin_note})` : ""}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Recent Usage Logs */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <h2 className="text-lg font-bold text-white">ประวัติการเรียก API ล่าสุด</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400">
                <th className="py-2 pr-4">เวลา</th>
                <th className="py-2 pr-4">Endpoint</th>
                <th className="py-2 pr-4">ป้ายที่พบ</th>
                <th className="py-2 pr-4">ความเร็ว</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono text-xs">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-5 text-center font-sans text-slate-500">
                    ยังไม่มีประวัติการใช้งาน API
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 pr-4 text-slate-400">
                      {new Date(l.created_at).toLocaleString("th-TH")}
                    </td>
                    <td className="py-2.5 pr-4 text-white">{l.endpoint}</td>
                    <td className="py-2.5 pr-4 text-emerald-400">{l.plates_detected}</td>
                    <td className="py-2.5 pr-4 text-slate-300">{l.inference_ms.toFixed(0)} ms</td>
                    <td className="py-2.5 text-emerald-300">{l.status_code}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
        </div>
      }
    >
      <DashboardInner />
    </Suspense>
  );
}
