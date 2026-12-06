"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import generatePayload from "promptpay-qr";
import QRCode from "qrcode";
import {
  Activity,
  Check,
  Clock,
  Copy,
  CreditCard,
  Gauge,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Package,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DashboardImageScanner } from "@/components/DashboardImageScanner";
import { cn } from "@/lib/utils";

type SectionTab = "overview" | "detect" | "keys" | "billing" | "logs";

function DashboardInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = useState<SectionTab>("overview");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [packages, setPackages] = useState<PackageTier[]>(DEFAULT_PACKAGES);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [orders, setOrders] = useState<SlipOrderRecord[]>([]);
  const [logs, setLogs] = useState<UsageLogRecord[]>([]);

  // Create API Key Dialog state
  const [keyDialogOpen, setKeyDialogOpen] = useState(false);
  const [newKeyName, setNewKeyName] = useState("Production Key");
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [creatingKey, setCreatingKey] = useState(false);

  // PromptPay Billing state
  const [selectedPkgSlug, setSelectedPkgSlug] = useState<string>("pro");
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [slipFile, setSlipFile] = useState<File | null>(null);
  const [slipNote, setSlipNote] = useState("");
  const [submittingSlip, setSubmittingSlip] = useState(false);
  const [orderFeedback, setOrderFeedback] = useState<string | null>(null);

  // Production Image Detection API key (shared with /live)
  const [detectApiKey, setDetectApiKey] = useState("");

  const loadAll = useCallback(
    async (silent = false) => {
      if (!isSupabaseConfigured) {
        setLoading(false);
        return;
      }
      if (silent) setRefreshing(true);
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
        sb
          .from("usage_logs")
          .select("*")
          .eq("user_id", uid)
          .order("created_at", { ascending: false })
          .limit(30),
      ]);

      if (profRes.data) setProfile(profRes.data as UserProfile);
      if (pkgRes.data && pkgRes.data.length > 0) setPackages(pkgRes.data as PackageTier[]);
      if (keyRes.data) setApiKeys(keyRes.data as ApiKeyRecord[]);
      if (orderRes.data) setOrders(orderRes.data as SlipOrderRecord[]);
      if (logRes.data) setLogs(logRes.data as UsageLogRecord[]);
      setLoading(false);
      setRefreshing(false);
    },
    [router]
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved =
      localStorage.getItem("thaiplate_api_key") ||
      sessionStorage.getItem("thaiplate_live_key") ||
      "";
    if (saved) setDetectApiKey(saved);
  }, []);

  useEffect(() => {
    const buy = searchParams.get("buy");
    if (buy && buy !== "free") {
      setSelectedPkgSlug(buy);
      setActiveTab("billing");
      return;
    }
    const tab = searchParams.get("tab") as SectionTab | null;
    if (tab && ["overview", "detect", "keys", "billing", "logs"].includes(tab)) {
      setActiveTab(tab);
    }
  }, [searchParams]);

  const paidPackages = packages.filter((p) => p.price_thb > 0);
  const selectedPkg = paidPackages.find((p) => p.slug === selectedPkgSlug) || paidPackages[0];

  useEffect(() => {
    if (!selectedPkg) return;
    const payload = generatePayload(PROMPTPAY_ID, { amount: selectedPkg.price_thb });
    QRCode.toDataURL(payload, { width: 220, margin: 2 })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(""));
  }, [selectedPkg]);

  async function handleCreateKey(e: React.FormEvent) {
    e.preventDefault();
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
      setDetectApiKey(rawKey);
      if (typeof window !== "undefined") {
        localStorage.setItem("thaiplate_api_key", rawKey);
        sessionStorage.setItem("thaiplate_live_key", rawKey);
      }
      setNewKeyName("Production Key");
      await loadAll(true);
    } catch (err) {
      alert(err instanceof Error ? err.message : "สร้าง API Key ไม่สำเร็จ");
    } finally {
      setCreatingKey(false);
    }
  }

  async function handleRevokeKey(id: string) {
    if (!confirm("ต้องการยกเลิก API Key นี้หรือไม่?")) return;
    await getSupabase().from("api_keys").update({ is_active: false }).eq("id", id);
    await loadAll(true);
  }

  function updateDetectApiKey(val: string) {
    setDetectApiKey(val);
    if (typeof window !== "undefined") {
      const trimmed = val.trim();
      if (trimmed) {
        localStorage.setItem("thaiplate_api_key", trimmed);
        sessionStorage.setItem("thaiplate_live_key", trimmed);
      } else {
        localStorage.removeItem("thaiplate_api_key");
      }
    }
  }

  async function handleSubmitSlip(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || !selectedPkg || !slipFile) return;
    setSubmittingSlip(true);
    setOrderFeedback(null);

    try {
      const sb = getSupabase();
      let slipUrl = "";

      const ext = slipFile.name.split(".").pop() || "jpg";
      const filePath = `${profile.id}/${Date.now()}.${ext}`;
      const { error: uploadErr } = await sb.storage
        .from("slips")
        .upload(filePath, slipFile, { upsert: true });

      if (!uploadErr) {
        const { data: pub } = sb.storage.from("slips").getPublicUrl(filePath);
        slipUrl = pub.publicUrl;
      } else {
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
      await loadAll(true);
    } catch (err) {
      alert(err instanceof Error ? err.message : "ส่งสลิปไม่สำเร็จ");
    } finally {
      setSubmittingSlip(false);
    }
  }

  if (!isSupabaseConfigured) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Alert>
          <AlertTitle>ยังไม่ได้ตั้งค่า Supabase Environment Variables</AlertTitle>
          <AlertDescription className="mt-1 text-xs">
            คัดลอก <code>web/.env.example</code> เป็น <code>web/.env</code> แล้วใส่{" "}
            <code>NEXT_PUBLIC_SUPABASE_URL</code> และ <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!profile) return null;

  const pct = Math.min(100, Math.round((profile.quota_used / Math.max(1, profile.quota_limit)) * 100));
  const remaining = Math.max(0, profile.quota_limit - profile.quota_used);
  const activeKeyCount = apiKeys.filter((k) => k.is_active).length;

  const navItems: { id: SectionTab; label: string; icon: typeof LayoutDashboard; badge?: number }[] = [
    { id: "overview", label: "ภาพรวม", icon: LayoutDashboard },
    { id: "detect", label: "ตรวจจับผ่านรูป", icon: ScanLine },
    { id: "keys", label: "API Keys", icon: KeyRound, badge: activeKeyCount },
    { id: "billing", label: "แพ็กเกจ & เติมเงิน", icon: CreditCard },
    { id: "logs", label: "ประวัติการใช้งาน", icon: Activity },
  ];

  return (
    <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-7xl flex-col md:flex-row">
      {/* Left Sidebar (Desktop) */}
      <aside className="w-full border-b border-border bg-background md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <div className="p-4">
          <p className="hidden md:block px-2.5 pb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Workspace
          </p>
          <nav className="flex gap-1 overflow-x-auto md:flex-col">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={cn(
                    "flex items-center justify-between gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {typeof item.badge === "number" && (
                    <span className="rounded bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Compact Quota Card inside Sidebar (Desktop) */}
          <div className="mt-6 hidden rounded-lg border border-border bg-card p-3.5 md:block">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground uppercase">{profile.package_slug}</span>
              <span className="font-mono text-muted-foreground">{pct}%</span>
            </div>
            <Progress value={pct} className="mt-2 h-1.5" />
            <p className="mt-2 text-[11px] text-muted-foreground">
              คงเหลือ {remaining.toLocaleString()} / {profile.quota_limit.toLocaleString()} req
            </p>
            <Button
              variant="outline"
              size="xs"
              className="mt-3 w-full"
              onClick={() => setActiveTab("billing")}
            >
              อัปเกรดแพ็กเกจ
            </Button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8 space-y-6">
        {/* Top Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">
              {navItems.find((n) => n.id === activeTab)?.label}
            </h1>
            <p className="text-xs text-muted-foreground">{profile.email}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => loadAll(true)}
              disabled={refreshing}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              รีเฟรช
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setCreatedRawKey(null);
                setKeyDialogOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              สร้าง API Key
            </Button>
          </div>
        </div>

        <Separator />

        {/* TAB 1: OVERVIEW */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            {/* 4 KPI Cards */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardDescription className="text-xs font-medium">โควตาคงเหลือ</CardDescription>
                  <Gauge className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold font-mono">{remaining.toLocaleString()}</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    จากทั้งหมด {profile.quota_limit.toLocaleString()} requests
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardDescription className="text-xs font-medium">ใช้ไปแล้วเดือนนี้</CardDescription>
                  <Activity className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold font-mono">
                    {profile.quota_used.toLocaleString()}
                  </div>
                  <Progress value={pct} className="mt-2 h-1.5" />
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardDescription className="text-xs font-medium">API Keys ที่เปิดใช้</CardDescription>
                  <KeyRound className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold font-mono">{activeKeyCount}</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    ทั้งหมด {apiKeys.length} คีย์
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardDescription className="text-xs font-medium">แพ็กเกจปัจจุบัน</CardDescription>
                  <Package className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold uppercase">{profile.package_slug}</div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {profile.plan_expires_at
                      ? `หมดอายุ ${new Date(profile.plan_expires_at).toLocaleDateString("th-TH")}`
                      : "ไม่มีวันหมดอายุ"}
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* Quick Start + Recent Logs */}
            <div className="grid gap-6 lg:grid-cols-12">
              <Card className="lg:col-span-5">
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm">Quick Start Endpoint</CardTitle>
                  <CardDescription className="text-xs">
                    คัดลอกคำสั่งนี้ไปทดสอบกับ API Key ของคุณ
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <pre className="overflow-x-auto rounded-lg border border-border bg-background p-3.5 font-mono text-[11px] leading-relaxed text-foreground">
{`curl -X POST "${API_BASE_URL}/detect/image" \\
  -H "X-API-Key: lpr_live_YOUR_KEY" \\
  -F "file=@car.jpg"`}
                  </pre>
                </CardContent>
              </Card>

              <Card className="lg:col-span-7">
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
                  <div>
                    <CardTitle className="text-sm">การเรียก API ล่าสุด</CardTitle>
                    <CardDescription className="text-xs">5 รายการล่าสุด</CardDescription>
                  </div>
                  <Button variant="ghost" size="xs" onClick={() => setActiveTab("logs")}>
                    ดูทั้งหมด
                  </Button>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Endpoint</TableHead>
                        <TableHead>ป้าย</TableHead>
                        <TableHead>Latency</TableHead>
                        <TableHead className="text-right">เวลา</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody className="font-mono text-xs">
                      {logs.slice(0, 5).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={4} className="py-6 text-center font-sans text-muted-foreground">
                            ยังไม่มีประวัติการใช้งาน API
                          </TableCell>
                        </TableRow>
                      ) : (
                        logs.slice(0, 5).map((l) => (
                          <TableRow key={l.id}>
                            <TableCell>{l.endpoint}</TableCell>
                            <TableCell>{l.plates_detected}</TableCell>
                            <TableCell>{l.inference_ms.toFixed(0)} ms</TableCell>
                            <TableCell className="text-right text-muted-foreground">
                              {new Date(l.created_at).toLocaleTimeString("th-TH")}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {/* TAB 2: PRODUCTION IMAGE DETECTION (QUOTA-BILLED) */}
        {activeTab === "detect" && (
          <DashboardImageScanner
            profile={profile}
            remaining={remaining}
            apiKey={detectApiKey}
            onApiKeyChange={updateDetectApiKey}
            onOpenCreateKey={() => {
              setCreatedRawKey(null);
              setKeyDialogOpen(true);
            }}
            onQuotaChanged={() => loadAll(true)}
          />
        )}

        {/* TAB 3: API KEYS */}
        {activeTab === "keys" && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="text-base">API Keys</CardTitle>
                <CardDescription className="text-xs">
                  ส่งคีย์ผ่าน Header <code className="text-foreground">X-API-Key</code> ในทุกคำขอ
                </CardDescription>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  setCreatedRawKey(null);
                  setKeyDialogOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" /> สร้าง Key ใหม่
              </Button>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ชื่อคีย์</TableHead>
                    <TableHead>Prefix</TableHead>
                    <TableHead>สถานะ</TableHead>
                    <TableHead>ใช้งานล่าสุด</TableHead>
                    <TableHead className="text-right">จัดการ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {apiKeys.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                        ยังไม่มี API Key กดปุ่ม &quot;สร้าง Key ใหม่&quot; ด้านบนเพื่อเริ่มต้น
                      </TableCell>
                    </TableRow>
                  ) : (
                    apiKeys.map((k) => (
                      <TableRow key={k.id}>
                        <TableCell className="font-medium">{k.name}</TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {k.key_prefix}
                        </TableCell>
                        <TableCell>
                          {k.is_active ? (
                            <Badge
                              variant="outline"
                              className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                            >
                              Active
                            </Badge>
                          ) : (
                            <Badge variant="secondary">Revoked</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {k.last_used_at ? new Date(k.last_used_at).toLocaleString("th-TH") : "-"}
                        </TableCell>
                        <TableCell className="text-right">
                          {k.is_active && (
                            <Button
                              variant="destructive"
                              size="xs"
                              onClick={() => handleRevokeKey(k.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> ยกเลิก
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}

        {/* TAB 3: BILLING / PROMPTPAY */}
        {activeTab === "billing" && (
          <div className="space-y-6">
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Package selector + QR */}
              <Card className="lg:col-span-6">
                <CardHeader>
                  <CardTitle className="text-base">เลือกแพ็กเกจและสแกน PromptPay</CardTitle>
                  <CardDescription className="text-xs">
                    โอนตามยอดที่ระบุแล้วแนบสลิปด้านขวา
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="grid grid-cols-3 gap-2.5">
                    {paidPackages.map((p) => (
                      <button
                        key={p.slug}
                        type="button"
                        onClick={() => setSelectedPkgSlug(p.slug)}
                        className={cn(
                          "rounded-lg border p-3 text-left transition-colors",
                          selectedPkg?.slug === p.slug
                            ? "border-foreground bg-secondary text-foreground"
                            : "border-border bg-background text-muted-foreground hover:border-foreground/40"
                        )}
                      >
                        <div className="text-xs font-semibold text-foreground">{p.name}</div>
                        <div className="mt-1 text-lg font-bold text-foreground">
                          ฿{p.price_thb.toLocaleString()}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {p.quota_limit.toLocaleString()} req
                        </div>
                      </button>
                    ))}
                  </div>

                  {selectedPkg && (
                    <div className="flex flex-col items-center rounded-xl border border-border bg-white p-5 text-zinc-900">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-blue-900">
                        <QrCode className="h-4 w-4" /> THAI QR PAYMENT (PROMPTPAY)
                      </div>
                      {qrDataUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={qrDataUrl} alt="PromptPay QR" className="mt-2 h-48 w-48" />
                      )}
                      <p className="mt-1 text-sm font-semibold">{PROMPTPAY_NAME}</p>
                      <p className="text-xs text-zinc-500">พร้อมเพย์: {PROMPTPAY_ID}</p>
                      <span className="mt-2 rounded-md bg-zinc-900 px-3 py-1 font-mono text-xs font-semibold text-white">
                        ฿{selectedPkg.price_thb.toLocaleString()}.00
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Slip upload form */}
              <Card className="lg:col-span-6 flex flex-col">
                <CardHeader>
                  <CardTitle className="text-base">แนบสลิปการโอนเงิน</CardTitle>
                  <CardDescription className="text-xs">
                    แอดมินจะตรวจสอบสลิปและเปิดใช้งานแพ็กเกจ {selectedPkg?.name} ให้ทันที
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex-1">
                  <form onSubmit={handleSubmitSlip} className="flex h-full flex-col justify-between space-y-4">
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <Label>ไฟล์สลิป (รูปภาพ)</Label>
                        <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background p-8 text-center hover:border-foreground/40 transition-colors">
                          <Upload className="h-6 w-6 text-muted-foreground" />
                          <span className="mt-2 text-sm font-medium text-foreground">
                            {slipFile ? slipFile.name : "คลิกเพื่อเลือกรูปสลิปโอนเงิน"}
                          </span>
                          <span className="mt-1 text-xs text-muted-foreground">JPG หรือ PNG</span>
                          <input
                            type="file"
                            accept="image/*"
                            required
                            className="hidden"
                            onChange={(e) => setSlipFile(e.target.files?.[0] ?? null)}
                          />
                        </label>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="slip-note">หมายเหตุ (ไม่บังคับ)</Label>
                        <Input
                          id="slip-note"
                          type="text"
                          value={slipNote}
                          onChange={(e) => setSlipNote(e.target.value)}
                          placeholder="เช่น โอนเวลา 14:15 น."
                        />
                      </div>

                      {orderFeedback && (
                        <Alert className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                          <AlertDescription className="text-xs">{orderFeedback}</AlertDescription>
                        </Alert>
                      )}
                    </div>

                    <Button
                      type="submit"
                      disabled={!slipFile || submittingSlip}
                      className="w-full h-9 font-medium"
                    >
                      {submittingSlip && <Loader2 className="h-4 w-4 animate-spin" />}
                      ยืนยันการแจ้งโอน ฿{selectedPkg?.price_thb.toLocaleString()}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </div>

            {/* Order History Table */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">ประวัติคำสั่งซื้อแพ็กเกจ</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>วันที่แจ้งโอน</TableHead>
                      <TableHead>แพ็กเกจ</TableHead>
                      <TableHead>ยอดเงิน</TableHead>
                      <TableHead className="text-right">สถานะ</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orders.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                          ยังไม่มีรายการแจ้งโอนเงิน
                        </TableCell>
                      </TableRow>
                    ) : (
                      orders.map((o) => (
                        <TableRow key={o.id}>
                          <TableCell className="text-xs text-muted-foreground">
                            {new Date(o.created_at).toLocaleString("th-TH")}
                          </TableCell>
                          <TableCell className="font-medium uppercase">{o.package_slug}</TableCell>
                          <TableCell className="font-mono">฿{o.amount_thb.toLocaleString()}</TableCell>
                          <TableCell className="text-right">
                            {o.status === "pending" && (
                              <Badge variant="outline" className="gap-1 border-amber-500/40 bg-amber-500/10 text-amber-400">
                                <Clock className="h-3 w-3" /> รอตรวจสอบ
                              </Badge>
                            )}
                            {o.status === "approved" && (
                              <Badge variant="outline" className="gap-1 border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                                <Check className="h-3 w-3" /> อนุมัติแล้ว
                              </Badge>
                            )}
                            {o.status === "rejected" && (
                              <Badge variant="destructive" className="gap-1">
                                <XCircle className="h-3 w-3" /> ปฏิเสธ
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        )}

        {/* TAB 4: USAGE LOGS */}
        {activeTab === "logs" && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">ประวัติการเรียกใช้งาน API</CardTitle>
              <CardDescription className="text-xs">แสดง 30 รายการล่าสุด</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>วัน-เวลา</TableHead>
                    <TableHead>Endpoint</TableHead>
                    <TableHead>ป้ายที่ตรวจพบ</TableHead>
                    <TableHead>เวลาประมวลผล</TableHead>
                    <TableHead className="text-right">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="font-mono text-xs">
                  {logs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="py-10 text-center font-sans text-muted-foreground">
                        ยังไม่มีประวัติการเรียกใช้งาน API
                      </TableCell>
                    </TableRow>
                  ) : (
                    logs.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="text-muted-foreground">
                          {new Date(l.created_at).toLocaleString("th-TH")}
                        </TableCell>
                        <TableCell>{l.endpoint}</TableCell>
                        <TableCell>{l.plates_detected}</TableCell>
                        <TableCell>{l.inference_ms.toFixed(0)} ms</TableCell>
                        <TableCell className="text-right">
                          <Badge
                            variant="outline"
                            className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                          >
                            {l.status_code}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Create API Key Dialog */}
      <Dialog open={keyDialogOpen} onOpenChange={setKeyDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>สร้าง API Key ใหม่</DialogTitle>
            <DialogDescription className="text-xs">
              ตั้งชื่อคีย์เพื่อแยกการใช้งานตามระบบหรือกล้องแต่ละจุด
            </DialogDescription>
          </DialogHeader>

          {createdRawKey ? (
            <div className="space-y-4">
              <Alert className="border-emerald-500/40 bg-emerald-500/10">
                <AlertTitle className="text-emerald-400 text-xs">สร้าง API Key สำเร็จ</AlertTitle>
                <AlertDescription className="text-xs text-muted-foreground">
                  คัดลอกเก็บไว้ทันที ระบบจะไม่แสดงคีย์เต็มอีกหลังปิดหน้าต่างนี้
                </AlertDescription>
              </Alert>
              <div className="flex items-center gap-2">
                <Input readOnly value={createdRawKey} className="font-mono text-xs" />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard.writeText(createdRawKey);
                    setCopiedKey(true);
                    setTimeout(() => setCopiedKey(false), 2000);
                  }}
                >
                  {copiedKey ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              <DialogFooter>
                <Button onClick={() => setKeyDialogOpen(false)}>เสร็จสิ้น</Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={handleCreateKey} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="key-name">ชื่อ API Key</Label>
                <Input
                  id="key-name"
                  required
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="เช่น Parking Gate A"
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setKeyDialogOpen(false)}>
                  ยกเลิก
                </Button>
                <Button type="submit" disabled={creatingKey}>
                  {creatingKey && <Loader2 className="h-4 w-4 animate-spin" />}
                  สร้างคีย์
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <DashboardInner />
    </Suspense>
  );
}
