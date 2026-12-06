"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Image as ImageIcon,
  Layers,
  Loader2,
  MapPin,
  ParkingSquare,
  ShieldCheck,
  Terminal,
  Truck,
  Upload,
  Zap,
} from "lucide-react";
import {
  API_BASE_URL,
  DEFAULT_PACKAGES,
  getSupabase,
  isSupabaseConfigured,
  PackageTier,
} from "@/lib/supabase";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

interface DemoDetection {
  plate_text: string;
  province_th: string;
  province_en: string;
  province_code: string;
  char_conf: number;
  province_conf: number;
  plate_conf: number;
  debug?: {
    warp_method: string;
    corners: number[][] | null;
    warped_crop_base64: string | null;
    enhanced_crop_base64: string | null;
  };
}

interface DemoResult {
  count: number;
  inference_ms: number;
  device: string;
  detections: DemoDetection[];
  annotated_image_base64?: string;
}

export default function HomePage() {
  const [packages, setPackages] = useState<PackageTier[]>(DEFAULT_PACKAGES);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DemoResult | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [canDebug, setCanDebug] = useState(process.env.NODE_ENV === "development");
  const [debugMode, setDebugMode] = useState(false);
  const [avgLatencyMs, setAvgLatencyMs] = useState<number | null>(null);

  useEffect(() => {
    fetch(`${API_BASE_URL}/health`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.avg_inference_ms === "number" && data.avg_inference_ms > 0) {
          setAvgLatencyMs(data.avg_inference_ms);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const sb = getSupabase();
    sb.from("packages")
      .select("*")
      .order("sort_order", { ascending: true })
      .then(({ data }) => {
        if (data && data.length > 0) setPackages(data as PackageTier[]);
      });

    sb.auth.getUser().then(({ data }) => {
      if (!data.user) return;
      sb.from("profiles")
        .select("role")
        .eq("id", data.user.id)
        .single()
        .then(({ data: prof }) => {
          if (prof?.role === "admin") setCanDebug(true);
        });
    });
  }, []);

  function onFileChange(f: File | null) {
    setFile(f);
    setResult(null);
    setError(null);
    if (f) {
      setPreviewUrl(URL.createObjectURL(f));
    } else {
      setPreviewUrl(null);
    }
  }

  async function runDemo() {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const useDebug = canDebug && debugMode;
      const res = await fetch(`${API_BASE_URL}/demo/detect${useDebug ? "?debug=true" : ""}`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `HTTP ${res.status}`);
      }
      const data: DemoResult = await res.json();
      setResult(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "ไม่สามารถเชื่อมต่อ AI API ได้ กรุณาตรวจสอบว่า Backend กำลังทำงานอยู่"
      );
    } finally {
      setLoading(false);
    }
  }

  const cleanJson = result
    ? JSON.stringify(
        {
          count: result.count,
          inference_ms: result.inference_ms,
          device: result.device,
          detections: result.detections,
        },
        null,
        2
      )
    : "";

  const curlSnippet = `curl -X POST "${API_BASE_URL}/detect/image" \\\n  -H "X-API-Key: lpr_live_YOUR_API_KEY" \\\n  -F "file=@car.jpg"`;

  return (
    <div className="min-h-screen">
      {/* HERO: 2-Column Split with Architectural Grid + Live API Inspector Visual */}
      <section className="relative overflow-hidden border-b border-border bg-grid-subtle">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-[480px] bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.07),transparent_65%)]"
        />

        <div className="relative mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            {/* Left Copy */}
            <div className="lg:col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card/80 px-3.5 py-1 text-xs text-muted-foreground backdrop-blur">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>ThaiPlate AI Engine v2 · อ่านป้ายทะเบียนไทย + จังหวัด</span>
              </div>

              <h1 className="text-4xl font-bold tracking-tight text-foreground sm:text-5xl lg:text-[54px] lg:leading-[1.12]">
                API อ่านป้ายทะเบียนไทย
                <span className="block text-muted-foreground mt-1">
                  แม่นยำระดับ Production พร้อมระบุจังหวัด
                </span>
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                สร้างมาเพื่อป้ายทะเบียนไทยโดยเฉพาะ ด้วยโมเดล Object Detection 124 คลาส
                อ่านทั้งหมวดอักษร ตัวเลข และจังหวัด 76 รหัสได้ตรงๆ โดยไม่พึ่ง OCR ทั่วไป
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/login"
                  className={cn(buttonVariants({ size: "lg" }), "h-11 px-6 text-sm font-semibold")}
                >
                  เริ่มต้นใช้งานฟรี 100 req/เดือน
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href="#playground"
                  className={cn(
                    buttonVariants({ variant: "outline", size: "lg" }),
                    "h-11 px-6 text-sm font-medium bg-background/60 backdrop-blur"
                  )}
                >
                  ทดลองอัปโหลดรูปจริง
                </a>
              </div>

              {/* Spec Strip */}
              <div className="grid grid-cols-3 gap-4 border-t border-border/80 pt-6 max-w-lg">
                <div>
                  <div className="font-mono text-xl font-bold text-foreground">124</div>
                  <div className="text-xs text-muted-foreground">คลาสอักษร & จังหวัด</div>
                </div>
                <div>
                  <div className="font-mono text-xl font-bold text-foreground">
                    {avgLatencyMs
                      ? avgLatencyMs >= 1000
                        ? `~${(avgLatencyMs / 1000).toFixed(1)}s`
                        : `~${Math.round(avgLatencyMs)}ms`
                      : "<1s"}
                  </div>
                  <div className="text-xs text-muted-foreground">ความเร็วเฉลี่ยต่อภาพ</div>
                </div>
                <div>
                  <div className="font-mono text-xl font-bold text-foreground">76+</div>
                  <div className="text-xs text-muted-foreground">จังหวัด + เบตง</div>
                </div>
              </div>
            </div>

            {/* Right Visual: Realistic API Inspector Window */}
            <div className="lg:col-span-5">
              <div className="rounded-xl border border-border bg-card shadow-2xl shadow-black/40 overflow-hidden">
                {/* Window Chrome */}
                <div className="flex items-center justify-between border-b border-border bg-background/60 px-4 py-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
                    <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
                    <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    POST /detect/image
                  </span>
                  <Badge
                    variant="outline"
                    className="h-5 border-emerald-500/40 bg-emerald-500/10 px-1.5 font-mono text-[10px] text-emerald-400"
                  >
                    200 OK
                  </Badge>
                </div>

                {/* Simulated Thai License Plate Output Card */}
                <div className="p-5 space-y-4">
                  <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-background p-4">
                    {/* Authentic Mini Thai Plate Graphic */}
                    <div className="flex flex-col items-center justify-center rounded-md border-2 border-zinc-300 bg-white px-4 py-2 text-zinc-950 shadow-sm min-w-[148px]">
                      <span className="text-lg font-bold tracking-wider leading-tight">
                        ชม 880
                      </span>
                      <span className="text-[11px] font-semibold tracking-tight text-zinc-700">
                        กรุงเทพมหานคร
                      </span>
                    </div>

                    <div className="flex-1 space-y-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Char Conf.</span>
                        <span className="font-mono font-semibold text-foreground">95.0%</span>
                      </div>
                      <Progress value={95} className="h-1.5" />
                      <div className="flex justify-between pt-0.5">
                        <span className="text-muted-foreground">Province</span>
                        <span className="font-mono font-semibold text-emerald-400">BKK · 86.0%</span>
                      </div>
                      <Progress value={86} className="h-1.5" />
                    </div>
                  </div>

                  {/* JSON Preview */}
                  <pre className="rounded-lg border border-border bg-background p-3.5 font-mono text-[11px] leading-relaxed text-muted-foreground overflow-x-auto">
{`{
  "count": 1,
  "inference_ms": 142.4,
  "detections": [
    {
      "plate_text": "ชม 880",
      "province_th": "กรุงเทพมหานคร",
      "province_code": "BKK",
      "char_conf": 0.950,
      "province_conf": 0.860
    }
  ]
}`}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* USE CASES STRIP */}
      <section className="border-b border-border bg-card/30">
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              { icon: ParkingSquare, title: "Smart Parking", desc: "เปิดไม้กั้นลานจอดรถอัตโนมัติ" },
              { icon: Building2, title: "หมู่บ้าน & คอนโด", desc: "บันทึกทะเบียนรถเข้า-ออก VMS" },
              { icon: Truck, title: "โลจิสติกส์ & คลังสินค้า", desc: "ตรวจสอบรถขนส่งหน้าประตู" },
              { icon: Camera, title: "CCTV & RTSP", desc: "เชื่อมต่อกล้องวงจรปิด Real-Time" },
            ].map((u) => (
              <div key={u.title} className="flex items-start gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground">
                  <u.icon className="h-4 w-4" />
                </div>
                <div>
                  <div className="text-sm font-medium text-foreground">{u.title}</div>
                  <div className="text-xs text-muted-foreground">{u.desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ARCHITECTURE: WHY 2-STAGE YOLO BEATS GENERIC OCR */}
      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
        <div className="max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
            Architecture
          </p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            ทำไมระบบของเราถึงแม่นยำกว่า OCR ทั่วไป
          </h2>
          <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
            OCR ทั่วไปมักอ่านพยัญชนะไทยที่คล้ายกันผิดพลาด (เช่น ข/ช, ด/ต, พ/ผ) และอ่านชื่อจังหวัดขนาดเล็กด้านล่างไม่ติด
            เราจึงพัฒนาเอนจิน AI เฉพาะทางสำหรับป้ายทะเบียนไทย 3 ขั้นตอน
          </p>
        </div>

        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {[
            {
              step: "01",
              icon: Cpu,
              title: "Thai Plate Localization",
              desc: "ตรวจจับตำแหน่งป้ายทะเบียนไทยอย่างแม่นยำ แม้รถเอียง ภาพมืด หรือมีหลายคันในเฟรมเดียว",
            },
            {
              step: "02",
              icon: Layers,
              title: "124-Class Char & Province",
              desc: "จำแนกตัวเลข 0–9, พยัญชนะ ก–ฮ และจังหวัด 76 รหัสโดยตรง พร้อมจัดเรียงแถวอัตโนมัติ",
            },
            {
              step: "03",
              icon: ShieldCheck,
              title: "Multi-Frame Temporal Voting",
              desc: "สำหรับวิดีโอและ Real-Time Stream ระบบประมวลผลและโหวตผลลัพธ์ข้ามเฟรม ลดอาการอ่านเพี้ยนจากภาพเบลอ",
            },
          ].map((item) => (
            <Card key={item.step} className="relative overflow-hidden bg-card/60">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-muted-foreground">
                    STAGE {item.step}
                  </span>
                  <div className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background">
                    <item.icon className="h-4 w-4 text-foreground" />
                  </div>
                </div>
                <CardTitle className="pt-2 text-base">{item.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-muted-foreground">{item.desc}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <Separator />

      {/* LIVE PLAYGROUND */}
      <section id="playground" className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
        <div className="mb-8 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
              Interactive Playground
            </p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              ทดสอบความแม่นยำด้วยภาพจริงของคุณ
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              ลากวางหรือเลือกรูปรถที่มีป้ายทะเบียนไทย (รองรับหลายคันในรูปเดียว)
            </p>
          </div>
          <Badge variant="outline" className="w-fit font-mono text-xs text-muted-foreground">
            POST {API_BASE_URL}/demo/detect
          </Badge>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Dropzone */}
          <Card className="lg:col-span-6 flex flex-col">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
              <div>
                <CardTitle className="text-sm font-medium">Input Image</CardTitle>
                <CardDescription className="text-xs">รองรับ JPG, PNG, WEBP</CardDescription>
              </div>
              {file && (
                <Button variant="ghost" size="xs" onClick={() => onFileChange(null)}>
                  ล้างรูป
                </Button>
              )}
            </CardHeader>
            <CardContent className="flex-1 flex flex-col gap-4">
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped && dropped.type.startsWith("image/")) {
                    onFileChange(dropped);
                  }
                }}
                className={cn(
                  "flex flex-1 min-h-[290px] cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed p-6 text-center transition-colors",
                  dragActive
                    ? "border-foreground bg-secondary/40"
                    : "border-border bg-background/60 hover:border-foreground/40"
                )}
              >
                {previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={
                      result?.annotated_image_base64
                        ? `data:image/jpeg;base64,${result.annotated_image_base64}`
                        : previewUrl
                    }
                    alt="Preview"
                    className="max-h-72 rounded-md object-contain"
                  />
                ) : (
                  <div className="space-y-2.5">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card">
                      <Upload className="h-4 w-4 text-muted-foreground" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        ลากไฟล์มาวาง หรือคลิกเพื่อเลือกรูปภาพ
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        ระบบจะตรวจจับป้าย วาดกรอบ และแสดงจังหวัดภาษาไทยให้ทันที
                      </p>
                    </div>
                  </div>
                )}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
                />
              </label>

              <div className="flex items-center gap-2">
                <Button
                  onClick={runDemo}
                  disabled={!file || loading}
                  className="flex-1 h-10 font-semibold"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> กำลังวิเคราะห์ป้ายทะเบียน...
                    </>
                  ) : (
                    <>
                      <ImageIcon className="h-4 w-4" /> อ่านป้ายทะเบียน
                    </>
                  )}
                </Button>
                {canDebug && (
                  <Button
                    type="button"
                    variant={debugMode ? "secondary" : "outline"}
                    className="h-10 text-xs font-mono"
                    onClick={() => setDebugMode((v) => !v)}
                    title="Dev/Admin only: แสดงภาพป้ายที่ดัดตรง (Warped)"
                  >
                    Debug: {debugMode ? "ON" : "OFF"}
                  </Button>
                )}
              </div>

              {error && (
                <Alert variant="destructive">
                  <AlertDescription className="text-xs">{error}</AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          {/* Right: Structured Output + JSON */}
          <Card className="lg:col-span-6 flex flex-col">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
              <div>
                <CardTitle className="text-sm font-medium">Detection Output</CardTitle>
                <CardDescription className="text-xs">
                  ผลลัพธ์การตรวจจับป้ายทะเบียนและจังหวัด
                </CardDescription>
              </div>
              {result && (
                <Badge
                  variant="outline"
                  className="gap-1.5 border-emerald-500/40 bg-emerald-500/10 font-mono text-xs text-emerald-400"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {result.inference_ms} ms · {result.device.toUpperCase()}
                </Badge>
              )}
            </CardHeader>

            <CardContent className="flex-1 flex flex-col">
              {result ? (
                <Tabs defaultValue="visual" className="flex-1 flex flex-col">
                  <div className="flex items-center justify-between gap-2">
                    <TabsList>
                      <TabsTrigger value="visual">ป้ายที่พบ ({result.count})</TabsTrigger>
                      {canDebug && debugMode && <TabsTrigger value="debug">Debug Warp</TabsTrigger>}
                      <TabsTrigger value="json">Raw JSON</TabsTrigger>
                    </TabsList>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        navigator.clipboard.writeText(cleanJson);
                        setCopiedJson(true);
                        setTimeout(() => setCopiedJson(false), 1500);
                      }}
                    >
                      {copiedJson ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedJson ? "คัดลอกแล้ว" : "Copy JSON"}
                    </Button>
                  </div>

                  <TabsContent value="visual" className="mt-4 space-y-3 flex-1">
                    {result.detections.length === 0 ? (
                      <div className="rounded-lg border border-border bg-background p-8 text-center text-sm text-muted-foreground">
                        ไม่พบป้ายทะเบียนในภาพนี้
                      </div>
                    ) : (
                      result.detections.map((d, idx) => (
                        <div
                          key={idx}
                          className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-background p-4"
                        >
                          <div className="flex flex-col items-center justify-center rounded-md border-2 border-zinc-300 bg-white px-4 py-1.5 text-zinc-950 min-w-[140px]">
                            <span className="text-base font-bold tracking-wider">
                              {d.plate_text || "-"}
                            </span>
                            <span className="text-[11px] font-semibold text-zinc-700">
                              {d.province_th || "ไม่พบจังหวัด"}
                            </span>
                          </div>

                          <div className="flex-1 min-w-[180px] space-y-1.5 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Province Code</span>
                              <Badge variant="secondary" className="font-mono text-[11px]">
                                {d.province_code || "-"}
                              </Badge>
                            </div>
                            <div className="flex items-center justify-between font-mono">
                              <span className="text-muted-foreground">Char Confidence</span>
                              <span className="text-foreground">
                                {(d.char_conf * 100).toFixed(1)}%
                              </span>
                            </div>
                            <div className="flex items-center justify-between font-mono">
                              <span className="text-muted-foreground">Province Confidence</span>
                              <span className="text-emerald-400">
                                {(d.province_conf * 100).toFixed(1)}%
                              </span>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </TabsContent>

                  {canDebug && debugMode && (
                    <TabsContent value="debug" className="mt-4 space-y-3 flex-1">
                      {result.detections.length === 0 ? (
                        <div className="rounded-lg border border-border bg-background p-8 text-center text-sm text-muted-foreground">
                          ไม่พบป้ายทะเบียน
                        </div>
                      ) : (
                        result.detections.map((d, idx) => (
                          <div
                            key={idx}
                            className="space-y-3 rounded-lg border border-border bg-background p-4"
                          >
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-foreground">
                                #{idx + 1} {d.plate_text || "-"} · {d.province_th || "-"}
                              </span>
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {d.debug?.warp_method || "bbox"}
                              </Badge>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              {d.debug?.warped_crop_base64 && (
                                <div className="space-y-1.5">
                                  <p className="font-mono text-[10px] text-muted-foreground">
                                    Warped / Cropped Plate
                                  </p>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={`data:image/jpeg;base64,${d.debug.warped_crop_base64}`}
                                    alt="Warped Plate"
                                    className="max-h-36 w-full rounded border border-border object-contain bg-black/40"
                                  />
                                </div>
                              )}
                              {d.debug?.enhanced_crop_base64 && (
                                <div className="space-y-1.5">
                                  <p className="font-mono text-[10px] text-emerald-400">
                                    Enhanced (Faded Recovery)
                                  </p>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={`data:image/jpeg;base64,${d.debug.enhanced_crop_base64}`}
                                    alt="Enhanced Plate"
                                    className="max-h-36 w-full rounded border border-emerald-500/40 object-contain bg-black/40"
                                  />
                                </div>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </TabsContent>
                  )}

                  <TabsContent value="json" className="mt-4 flex-1">
                    <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-background p-4 font-mono text-xs text-muted-foreground">
                      {cleanJson}
                    </pre>
                  </TabsContent>
                </Tabs>
              ) : (
                <div className="flex flex-1 min-h-[290px] flex-col items-center justify-center rounded-lg border border-border bg-background/40 p-8 text-center">
                  <Code2 className="h-7 w-7 text-muted-foreground/50 mb-2.5" />
                  <p className="text-sm font-medium text-foreground">พร้อมรับภาพทดสอบ</p>
                  <p className="mt-1 text-xs text-muted-foreground max-w-xs">
                    อัปโหลดภาพรถด้านซ้ายแล้วกด &quot;อ่านป้ายทะเบียน&quot; เพื่อดูผลลัพธ์แบบเรียลไทม์
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      <Separator />

      {/* PRICING */}
      <section id="pricing" className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
            Pricing
          </p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            แพ็กเกจราคาที่ชัดเจน คุ้มค่าตั้งแต่เริ่มใช้งาน
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            ไม่มีค่าแรกเข้า ไม่ต้องผูกบัตรเครดิต ชำระเงินด้วย Thai QR PromptPay และเริ่มใช้ API ได้ทันที
          </p>
        </div>

        <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {packages.map((pkg) => {
            const isPopular = pkg.slug === "pro";
            const perReq =
              pkg.price_thb > 0 && pkg.quota_limit > 0
                ? (pkg.price_thb / pkg.quota_limit).toFixed(2)
                : null;
            return (
              <Card
                key={pkg.slug}
                className={cn(
                  "flex flex-col transition-colors",
                  isPopular
                    ? "border-foreground/50 bg-card shadow-xl shadow-black/30 ring-1 ring-foreground/20"
                    : "bg-card/50 hover:border-foreground/30"
                )}
              >
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{pkg.name}</CardTitle>
                    {isPopular && <Badge>แนะนำ</Badge>}
                  </div>
                  <CardDescription className="text-xs min-h-[34px] pt-1">
                    {pkg.description}
                  </CardDescription>
                  <div className="pt-4">
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-bold tracking-tight text-foreground">
                        {pkg.price_thb === 0 ? "฿0" : `฿${pkg.price_thb.toLocaleString()}`}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {pkg.price_thb === 0 ? "/ ตลอดชีพ" : "/ 30 วัน"}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                      {perReq ? `เฉลี่ย ~฿${perReq} / request` : "ทดลองใช้งานฟรีทุกเดือน"}
                    </p>
                  </div>
                </CardHeader>

                <CardContent className="flex-1">
                  <Separator className="mb-4" />
                  <ul className="space-y-2.5 text-xs text-muted-foreground">
                    {pkg.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>

                <CardFooter>
                  <Link
                    href={`/dashboard?buy=${pkg.slug}`}
                    className={cn(
                      buttonVariants({
                        variant: isPopular ? "default" : "outline",
                      }),
                      "w-full h-9 font-medium"
                    )}
                  >
                    {pkg.price_thb === 0 ? "เริ่มต้นฟรี" : `เลือกแพ็กเกจ ${pkg.name}`}
                  </Link>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      </section>

      <Separator />

      {/* DEVELOPER INTEGRATION */}
      <section id="docs" className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
        <div className="grid gap-8 lg:grid-cols-12 items-start">
          <div className="lg:col-span-4 space-y-3">
            <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
              Developer Experience
            </p>
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              เชื่อมต่อได้ใน 5 บรรทัด
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              รองรับทุกภาษาโปรแกรมมิ่ง ส่งภาพผ่านมาตรฐาน HTTP multipart/form-data
              พร้อม Header <code className="text-foreground">X-API-Key</code> และรับผลลัพธ์ JSON ทันที
            </p>
            <div className="pt-2 flex flex-wrap gap-2">
              <Link
                href="/docs"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <Terminal className="h-3.5 w-3.5" />
                เปิดเอกสาร API Docs ฉบับเต็ม
              </Link>
            </div>
          </div>

          <Card className="lg:col-span-8">
            <CardContent className="pt-6">
              <Tabs defaultValue="curl">
                <div className="flex items-center justify-between gap-2">
                  <TabsList>
                    <TabsTrigger value="curl">cURL</TabsTrigger>
                    <TabsTrigger value="python">Python</TabsTrigger>
                    <TabsTrigger value="js">JavaScript</TabsTrigger>
                  </TabsList>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      navigator.clipboard.writeText(curlSnippet);
                      setCopiedSnippet(true);
                      setTimeout(() => setCopiedSnippet(false), 1500);
                    }}
                  >
                    {copiedSnippet ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedSnippet ? "Copied" : "Copy"}
                  </Button>
                </div>

                <TabsContent value="curl" className="mt-3">
                  <pre className="overflow-x-auto rounded-lg border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
                    {curlSnippet}
                  </pre>
                </TabsContent>
                <TabsContent value="python" className="mt-3">
                  <pre className="overflow-x-auto rounded-lg border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
{`import requests

res = requests.post(
    "${API_BASE_URL}/detect/image",
    headers={"X-API-Key": "lpr_live_YOUR_API_KEY"},
    files={"file": open("car.jpg", "rb")},
)
print(res.json())`}
                  </pre>
                </TabsContent>
                <TabsContent value="js" className="mt-3">
                  <pre className="overflow-x-auto rounded-lg border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
{`const form = new FormData();
form.append("file", fileInput.files[0]);

const res = await fetch("${API_BASE_URL}/detect/image", {
  method: "POST",
  headers: { "X-API-Key": "lpr_live_YOUR_API_KEY" },
  body: form,
});
console.log(await res.json());`}
                  </pre>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* CTA BANNER */}
      <section className="border-t border-border bg-card/40">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-6 px-4 py-14 text-center sm:flex-row sm:px-6 sm:text-left">
          <div>
            <h3 className="text-xl font-bold tracking-tight text-foreground">
              พร้อมนำระบบอ่านป้ายทะเบียนไทยไปใช้ในโปรเจกต์ของคุณหรือยัง?
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              สมัครวันนี้รับฟรีทันที 100 requests/เดือน สร้าง API Key ได้ภายใน 30 วินาที
            </p>
          </div>
          <Link
            href="/login"
            className={cn(buttonVariants({ size: "lg" }), "h-10 px-6 font-semibold shrink-0")}
          >
            สร้างบัญชีฟรีเลย
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="border-t border-border py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 text-xs text-muted-foreground sm:flex-row sm:px-6">
          <div className="flex items-center gap-3">
            <span className="font-semibold text-foreground">ThaiPlate API</span>
            <span>·</span>
            <span>© 2026 All rights reserved.</span>
          </div>
          <div className="flex items-center gap-5">
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              All Systems Operational
            </span>
            <Link href="/dashboard" className="hover:text-foreground transition-colors">
              Dashboard
            </Link>
            <a href="#pricing" className="hover:text-foreground transition-colors">
              Pricing
            </a>
            <Link href="/docs" className="hover:text-foreground transition-colors">
              API Docs
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
