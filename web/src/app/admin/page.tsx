"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Banknote,
  Check,
  Clock,
  Eye,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { getSupabase, isSupabaseConfigured, SlipOrderRecord } from "@/lib/supabase";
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
  const [allOrders, setAllOrders] = useState<SlipOrderRecord[]>([]);
  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reviewOrder, setReviewOrder] = useState<SlipOrderRecord | null>(null);

  const loadOrders = useCallback(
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

      const { data } = await sb
        .from("slip_orders")
        .select("*, profiles!slip_orders_user_id_fkey(email)")
        .order("created_at", { ascending: false });

      if (data) setAllOrders(data as SlipOrderRecord[]);
      setLoading(false);
      setRefreshing(false);
    },
    [router]
  );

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
      setReviewOrder(null);
      await loadOrders(true);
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
      await loadOrders(true);
    } catch (err) {
      alert(err instanceof Error ? err.message : "ปฏิเสธไม่สำเร็จ");
    } finally {
      setBusyId(null);
    }
  }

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
          <AlertDescription className="mt-2 space-y-2">
            <p className="text-xs">ตั้งค่าสิทธิ์แอดมินใน Supabase SQL Editor ด้วยคำสั่ง:</p>
            <pre className="overflow-x-auto rounded-lg bg-background p-3 font-mono text-xs text-foreground">
              update public.profiles set role = &apos;admin&apos; where email = &apos;your@email.com&apos;;
            </pre>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const pendingCount = allOrders.filter((o) => o.status === "pending").length;
  const approvedOrders = allOrders.filter((o) => o.status === "approved");
  const totalRevenue = approvedOrders.reduce((sum, o) => sum + o.amount_thb, 0);
  const visibleOrders = filter === "pending" ? allOrders.filter((o) => o.status === "pending") : allOrders;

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
              Admin — อนุมัติสลิป & แพ็กเกจ
            </h1>
            <p className="text-xs text-muted-foreground">
              ตรวจสอบหลักฐานการโอนเงิน PromptPay และเติมโควตาอัตโนมัติใน 1 คลิก
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => loadOrders(true)} disabled={refreshing}>
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
          รีเฟรช
        </Button>
      </div>

      {/* KPI Summary */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardDescription className="text-xs">รอตรวจสอบ</CardDescription>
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

      {/* Orders Data Table */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
          <div>
            <CardTitle className="text-base">รายการแจ้งโอนเงิน</CardTitle>
            <CardDescription className="text-xs">คลิก &quot;ตรวจสลิป&quot; เพื่อดูรูปขนาดเต็มและกดอนุมัติ</CardDescription>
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
    </div>
  );
}
