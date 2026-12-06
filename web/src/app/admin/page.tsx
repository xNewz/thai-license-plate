"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Banknote,
  Check,
  Clock,
  Eye,
  Gift,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  XCircle,
} from "lucide-react";
import {
  DEFAULT_PACKAGES,
  getSupabase,
  isSupabaseConfigured,
  PackageTier,
  SlipOrderRecord,
  UserProfile,
} from "@/lib/supabase";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export default function AdminPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [authorized, setAuthorized] = useState(false);

  const [section, setSection] = useState<"orders" | "users">("orders");
  const [allOrders, setAllOrders] = useState<SlipOrderRecord[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [packages, setPackages] = useState<PackageTier[]>(DEFAULT_PACKAGES);

  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const [userSearch, setUserSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reviewOrder, setReviewOrder] = useState<SlipOrderRecord | null>(null);

  // Grant Package Dialog state
  const [grantUser, setGrantUser] = useState<UserProfile | null>(null);
  const [grantPkgSlug, setGrantPkgSlug] = useState<string>("pro");
  const [grantDays, setGrantDays] = useState<number>(30);
  const [grantResetUsage, setGrantResetUsage] = useState<boolean>(true);
  const [granting, setGranting] = useState(false);

  const loadData = useCallback(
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

      const [ordersRes, usersRes, pkgRes] = await Promise.all([
        sb
          .from("slip_orders")
          .select("*, profiles!slip_orders_user_id_fkey(email)")
          .order("created_at", { ascending: false }),
        sb.from("profiles").select("*").order("created_at", { ascending: false }),
        sb.from("packages").select("*").order("sort_order", { ascending: true }),
      ]);

      if (ordersRes.data) setAllOrders(ordersRes.data as SlipOrderRecord[]);
      if (usersRes.data) setUsers(usersRes.data as UserProfile[]);
      if (pkgRes.data && pkgRes.data.length > 0) setPackages(pkgRes.data as PackageTier[]);
      setLoading(false);
      setRefreshing(false);
    },
    [router]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleApprove(orderId: string) {
    if (!confirm("ยืนยันอนุมัติสลิปและเติมโควตาแพ็กเกจให้ลูกค้ารายนี้?")) return;
    setBusyId(orderId);
    try {
      const { error } = await getSupabase().rpc("approve_slip_order", {
        p_order_id: orderId,
        p_admin_note: "Approved",
      });
      if (error) throw error;
      setReviewOrder(null);
      await loadData(true);
    } catch (err) {
      alert(err instanceof Error ? err.message : "อนุมัติไม่สำเร็จ");
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(orderId: string) {
    const reason = prompt("ระบุเหตุผลในการปฏิเสธ:", "สลิปไม่ถูกต้อง");
    if (reason === null) return;
    setBusyId(orderId);
    try {
      const { error } = await getSupabase().rpc("reject_slip_order", {
        p_order_id: orderId,
        p_admin_note: reason,
      });
      if (error) throw error;
      setReviewOrder(null);
      await loadData(true);
    } catch (err) {
      alert(err instanceof Error ? err.message : "ปฏิเสธไม่สำเร็จ");
    } finally {
      setBusyId(null);
    }
  }

  async function handleGrantPackage(e: React.FormEvent) {
    e.preventDefault();
    if (!grantUser) return;
    setGranting(true);
    try {
      const { error } = await getSupabase().rpc("admin_grant_package", {
        p_user_id: grantUser.id,
        p_package_slug: grantPkgSlug,
        p_days: grantDays,
        p_reset_usage: grantResetUsage,
      });
      if (error) throw error;
      setGrantUser(null);
      await loadData(true);
    } catch (err) {
      alert(
        err instanceof Error
          ? `${err.message} (อย่าลืมรันฟังก์ชัน admin_grant_package ใน Supabase SQL Editor)`
          : "ให้แพ็กเกจไม่สำเร็จ"
      );
    } finally {
      setGranting(false);
    }
  }

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.package_slug.toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20">
        <Alert variant="destructive">
          <AlertTitle>สำหรับผู้ดูแลระบบ (Admin) เท่านั้น</AlertTitle>
          <AlertDescription className="mt-2 text-xs">
            บัญชีของคุณไม่มีสิทธิ์เข้าถึงหน้านี้
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const pendingCount = allOrders.filter((o) => o.status === "pending").length;
  const approvedOrders = allOrders.filter((o) => o.status === "approved");
  const totalRevenue = approvedOrders.reduce((sum, o) => sum + o.amount_thb, 0);
  const visibleOrders =
    filter === "pending" ? allOrders.filter((o) => o.status === "pending") : allOrders;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-amber-400">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">
              Admin Panel
            </h1>
            <p className="text-xs text-muted-foreground">
              อนุมัติสลิป PromptPay และจัดการแพ็กเกจให้ผู้ใช้งานโดยตรง
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Tabs value={section} onValueChange={(v) => setSection(v as "orders" | "users")}>
            <TabsList>
              <TabsTrigger value="orders">อนุมัติสลิป ({pendingCount})</TabsTrigger>
              <TabsTrigger value="users">ผู้ใช้งาน ({users.length})</TabsTrigger>
            </TabsList>
          </Tabs>
          <Button variant="outline" size="sm" onClick={() => loadData(true)} disabled={refreshing}>
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            รีเฟรช
          </Button>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid gap-4 sm:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardDescription className="text-xs">ผู้ใช้งานทั้งหมด</CardDescription>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono">{users.length}</div>
            <p className="text-xs text-muted-foreground mt-1">บัญชีในระบบ</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardDescription className="text-xs">สลิปรอตรวจสอบ</CardDescription>
            <Clock className="h-4 w-4 text-amber-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono">{pendingCount}</div>
            <p className="text-xs text-muted-foreground mt-1">รายการรออนุมัติ</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardDescription className="text-xs">อนุมัติแล้ว</CardDescription>
            <Check className="h-4 w-4 text-emerald-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono">{approvedOrders.length}</div>
            <p className="text-xs text-muted-foreground mt-1">ออเดอร์สำเร็จ</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardDescription className="text-xs">ยอดรับรวม</CardDescription>
            <Banknote className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono">฿{totalRevenue.toLocaleString()}</div>
            <p className="text-xs text-muted-foreground mt-1">จากรายการที่อนุมัติ</p>
          </CardContent>
        </Card>
      </div>

      {/* SECTION 1: SLIP ORDERS */}
      {section === "orders" && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="text-base">รายการแจ้งโอนเงิน</CardTitle>
              <CardDescription className="text-xs">
                คลิก &quot;ตรวจสลิป&quot; เพื่อดูรูปขนาดเต็มและกดอนุมัติ
              </CardDescription>
            </div>
            <Tabs value={filter} onValueChange={(v) => setFilter(v as "pending" | "all")}>
              <TabsList>
                <TabsTrigger value="pending">รอตรวจสอบ ({pendingCount})</TabsTrigger>
                <TabsTrigger value="all">ทั้งหมด ({allOrders.length})</TabsTrigger>
              </TabsList>
            </Tabs>
          </CardHeader>

          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ลูกค้า</TableHead>
                  <TableHead>แพ็กเกจ</TableHead>
                  <TableHead>ยอดเงิน</TableHead>
                  <TableHead>เวลาที่แจ้ง</TableHead>
                  <TableHead>สถานะ</TableHead>
                  <TableHead className="text-right">จัดการ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleOrders.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                      ไม่มีรายการแจ้งโอนเงินในหมวดนี้
                    </TableCell>
                  </TableRow>
                ) : (
                  visibleOrders.map((o) => (
                    <TableRow key={o.id}>
                      <TableCell>
                        <div className="font-medium">{o.profiles?.email || o.user_id}</div>
                        {o.note && <div className="text-xs text-muted-foreground">{o.note}</div>}
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="uppercase">
                          {o.package_slug}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono font-medium">
                        ฿{o.amount_thb.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(o.created_at).toLocaleString("th-TH")}
                      </TableCell>
                      <TableCell>
                        {o.status === "pending" && (
                          <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-400">
                            Pending
                          </Badge>
                        )}
                        {o.status === "approved" && (
                          <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                            Approved
                          </Badge>
                        )}
                        {o.status === "rejected" && <Badge variant="destructive">Rejected</Badge>}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button variant="outline" size="xs" onClick={() => setReviewOrder(o)}>
                          <Eye className="h-3.5 w-3.5" /> ตรวจสลิป
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* SECTION 2: USERS & GRANT PACKAGE */}
      {section === "users" && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
            <div>
              <CardTitle className="text-base">ผู้ใช้งาน & ให้แพ็กเกจโดยตรง</CardTitle>
              <CardDescription className="text-xs">
                เลือกผู้ใช้งานเพื่ออัปเกรดหรือมอบแพ็กเกจ + เติมโควตาได้ทันทีโดยไม่ต้องแนบสลิป
              </CardDescription>
            </div>
            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="ค้นหาอีเมลหรือแพ็กเกจ..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          </CardHeader>

          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>อีเมล</TableHead>
                  <TableHead>แพ็กเกจ</TableHead>
                  <TableHead>โควตาใช้งาน</TableHead>
                  <TableHead>วันหมดอายุ</TableHead>
                  <TableHead className="text-right">จัดการ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                      ไม่พบผู้ใช้งาน
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredUsers.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{u.email}</span>
                          {u.role === "admin" && (
                            <Badge variant="outline" className="h-4 border-amber-500/40 bg-amber-500/10 px-1.5 text-[9px] text-amber-400">
                              Admin
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="uppercase">
                          {u.package_slug}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {u.quota_used.toLocaleString()} / {u.quota_limit.toLocaleString()}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {u.plan_expires_at
                          ? new Date(u.plan_expires_at).toLocaleDateString("th-TH")
                          : "-"}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => {
                            setGrantUser(u);
                            setGrantPkgSlug(u.package_slug === "free" ? "pro" : u.package_slug);
                            setGrantDays(30);
                            setGrantResetUsage(true);
                          }}
                        >
                          <Gift className="h-3.5 w-3.5" /> ให้แพ็กเกจ
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Slip Review Dialog */}
      <Dialog open={Boolean(reviewOrder)} onOpenChange={(open) => !open && setReviewOrder(null)}>
        <DialogContent className="sm:max-w-lg">
          {reviewOrder && (
            <>
              <DialogHeader>
                <DialogTitle>ตรวจสอบหลักฐานการโอนเงิน</DialogTitle>
                <DialogDescription className="text-xs">
                  {reviewOrder.profiles?.email || reviewOrder.user_id} · แพ็กเกจ{" "}
                  <span className="uppercase font-semibold">{reviewOrder.package_slug}</span> · ฿
                  {reviewOrder.amount_thb.toLocaleString()}
                </DialogDescription>
              </DialogHeader>

              <div className="overflow-hidden rounded-lg border border-border bg-background p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={reviewOrder.slip_url}
                  alt="Slip"
                  className="max-h-[55vh] w-full rounded object-contain"
                />
              </div>

              {reviewOrder.note && (
                <p className="text-xs text-muted-foreground">หมายเหตุลูกค้า: {reviewOrder.note}</p>
              )}

              <Separator />

              {reviewOrder.status === "pending" ? (
                <DialogFooter className="gap-2">
                  <Button
                    variant="destructive"
                    onClick={() => handleReject(reviewOrder.id)}
                    disabled={busyId === reviewOrder.id}
                  >
                    <XCircle className="h-4 w-4" /> ปฏิเสธ
                  </Button>
                  <Button
                    onClick={() => handleApprove(reviewOrder.id)}
                    disabled={busyId === reviewOrder.id}
                  >
                    {busyId === reviewOrder.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                    อนุมัติ & เติมโควตา
                  </Button>
                </DialogFooter>
              ) : (
                <DialogFooter>
                  <Button variant="outline" onClick={() => setReviewOrder(null)}>
                    ปิด
                  </Button>
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Grant Package Dialog */}
      <Dialog open={Boolean(grantUser)} onOpenChange={(open) => !open && setGrantUser(null)}>
        <DialogContent className="sm:max-w-md">
          {grantUser && (
            <form onSubmit={handleGrantPackage} className="space-y-4">
              <DialogHeader>
                <DialogTitle>มอบแพ็กเกจให้ผู้ใช้งาน</DialogTitle>
                <DialogDescription className="text-xs">
                  บัญชี: <span className="font-medium text-foreground">{grantUser.email}</span>
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-2">
                <Label>เลือกแพ็กเกจ</Label>
                <div className="grid grid-cols-2 gap-2">
                  {packages.map((p) => (
                    <button
                      key={p.slug}
                      type="button"
                      onClick={() => setGrantPkgSlug(p.slug)}
                      className={cn(
                        "rounded-lg border p-2.5 text-left transition-colors",
                        grantPkgSlug === p.slug
                          ? "border-foreground bg-secondary text-foreground"
                          : "border-border bg-background text-muted-foreground hover:border-foreground/40"
                      )}
                    >
                      <div className="text-xs font-semibold text-foreground">{p.name}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {p.quota_limit.toLocaleString()} req / เดือน
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {grantPkgSlug !== "free" && (
                <div className="space-y-1.5">
                  <Label htmlFor="grant-days">ระยะเวลา (วัน)</Label>
                  <div className="flex gap-2">
                    {[30, 90, 365].map((d) => (
                      <Button
                        key={d}
                        type="button"
                        variant={grantDays === d ? "secondary" : "outline"}
                        size="xs"
                        onClick={() => setGrantDays(d)}
                      >
                        {d} วัน
                      </Button>
                    ))}
                    <Input
                      id="grant-days"
                      type="number"
                      min={1}
                      max={3650}
                      value={grantDays}
                      onChange={(e) => setGrantDays(Math.max(1, Number(e.target.value) || 30))}
                      className="h-7 w-20 font-mono text-xs"
                    />
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={grantResetUsage}
                  onChange={(e) => setGrantResetUsage(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-foreground"
                />
                รีเซ็ตโควตาที่ใช้ไปแล้วเป็น 0 ทันที
              </label>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setGrantUser(null)}>
                  ยกเลิก
                </Button>
                <Button type="submit" disabled={granting}>
                  {granting && <Loader2 className="h-4 w-4 animate-spin" />}
                  ยืนยันให้แพ็กเกจ
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
