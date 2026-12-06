"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Cpu,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Terminal,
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DemoResult | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    getSupabase()
      .from("packages")
      .select("*")
      .order("sort_order", { ascending: true })
      .then(({ data }) => {
        if (data && data.length > 0) setPackages(data as PackageTier[]);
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
      const res = await fetch(`${API_BASE_URL}/demo/detect`, {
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

  return (
    <div className="min-h-screen">
      {/* Hero */}
      <section className="relative border-b border-border">
        <div className="mx-auto max-w-5xl px-4 py-20 sm:px-6 lg:py-28 text-center">
          <Badge variant="secondary" className="mb-6 gap-2 px-3 py-1 font-normal text-xs">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            2-Stage YOLO · 124 Classes · อ่านป้ายไทย + จังหวัดครบ 76 รหัส
          </Badge>

          <h1 className="mx-auto max-w-3xl text-4xl font-bold tracking-tight text-foreground sm:text-5xl lg:text-6xl">
            API อ่านป้ายทะเบียนไทย
            <span className="block text-muted-foreground mt-1">
              แม่นยำระดับ Real-Time ไม่พึ่ง OCR ทั่วไป
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-2xl text-base text-muted-foreground sm:text-lg leading-relaxed">
            ตรวจจับตำแหน่งป้าย หมวดอักษร ตัวเลข และจังหวัดด้วยโมเดล Object Detection
            เฉพาะทางสำหรับป้ายทะเบียนไทย รองรับทั้ง Image REST API, Video Tracking และ WebSocket
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/login"
              className={cn(buttonVariants({ size: "lg" }), "h-10 px-6 font-medium")}
            >
              รับ API Key ฟรี 100 ครั้ง/เดือน
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="#playground"
              className={cn(
                buttonVariants({ variant: "outline", size: "lg" }),
                "h-10 px-6 font-medium"
              )}
            >
              ทดลองอัปโหลดรูป
            </a>
          </div>

          {/* Bento Metrics */}
          <div className="mt-16 grid gap-4 sm:grid-cols-3 text-left">
            {[
              {
                icon: Cpu,
                label: "Dedicated Model",
                title: "2-Stage Thai YOLO",
                desc: "แยกโมเดลจับป้ายและโมเดลอ่านอักษร 0–9, ก–ฮ และจังหวัดโดยตรง ไม่ใช้ OCR ทั่วไป",
              },
              {
                icon: MapPin,
                label: "Province Support",
                title: "ครบทุกจังหวัด + เบตง",
                desc: "คืนค่าทั้งชื่อภาษาไทย อังกฤษ รหัส 3 ตัวอักษร และค่าความมั่นใจแยกตัวอักษร/จังหวัด",
              },
              {
                icon: Zap,
                label: "Production Ready",
                title: "REST · Video · WebSocket",
                desc: "มี ByteTrack โหวตผลข้ามเฟรม ลดอาการอ่านเพี้ยนจากรถเคลื่อนที่หรือแสงสะท้อน",
              },
            ].map((item) => (
              <Card key={item.title} className="bg-card/50">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono text-muted-foreground">{item.label}</span>
                    <item.icon className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <CardTitle className="text-base pt-1">{item.title}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground leading-relaxed">{item.desc}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* Live Playground */}
      <section id="playground" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="mb-8 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
              Interactive Demo
            </p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Live Playground
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              อัปโหลดภาพรถหรือป้ายทะเบียนเพื่อทดสอบความแม่นยำและดูผลลัพธ์ JSON จริง
            </p>
          </div>
          <Badge variant="outline" className="w-fit font-mono text-xs text-muted-foreground">
            POST {API_BASE_URL}/demo/detect
          </Badge>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Upload & Preview */}
          <Card className="lg:col-span-6 flex flex-col">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium">Input Image</CardTitle>
              <CardDescription className="text-xs">รองรับไฟล์ JPG, PNG, WEBP</CardDescription>
            </CardHeader>
            <CardContent className="flex-1 flex flex-col gap-4">
              <label className="flex flex-1 min-h-[260px] cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background/60 p-6 text-center hover:border-foreground/40 transition-colors">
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
                  <div className="space-y-2">
                    <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card">
                      <Upload className="h-4 w-4 text-muted-foreground" />
                    </div>
                    <p className="text-sm font-medium text-foreground">
                      คลิกเพื่อเลือกรูปรถหรือป้ายทะเบียน
                    </p>
                    <p className="text-xs text-muted-foreground">
                      ระบบจะวาดกรอบและแสดงชื่อจังหวัดภาษาไทยให้อัตโนมัติ
                    </p>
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
                  className="flex-1 h-9 font-medium"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> กำลังวิเคราะห์...
                    </>
                  ) : (
                    <>
                      <ImageIcon className="h-4 w-4" /> อ่านป้ายทะเบียน
                    </>
                  )}
                </Button>
                {file && (
                  <Button variant="outline" className="h-9" onClick={() => onFileChange(null)}>
                    ล้างรูป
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

          {/* Right: Structured Output + JSON Tabs */}
          <Card className="lg:col-span-6 flex flex-col">
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
              <div>
                <CardTitle className="text-sm font-medium">Response</CardTitle>
                <CardDescription className="text-xs">
                  ผลลัพธ์จากโมเดล 2-Stage Thai YOLO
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
                      <TabsTrigger value="visual">ผลลัพธ์ ({result.count})</TabsTrigger>
                      <TabsTrigger value="json">JSON</TabsTrigger>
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

                  <TabsContent value="visual" className="mt-4 space-y-2.5 flex-1">
                    {result.detections.length === 0 ? (
                      <div className="rounded-lg border border-border bg-background p-6 text-center text-sm text-muted-foreground">
                        ไม่พบป้ายทะเบียนในภาพนี้
                      </div>
                    ) : (
                      result.detections.map((d, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg border border-border bg-background p-4"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-2xl font-bold tracking-tight text-foreground">
                              {d.plate_text || "-"}
                            </span>
                            <Badge variant="secondary" className="text-xs font-medium">
                              {d.province_th || "ไม่พบจังหวัด"}
                            </Badge>
                          </div>
                          <Separator className="my-2.5" />
                          <div className="flex flex-wrap gap-4 font-mono text-xs text-muted-foreground">
                            <span>CODE: {d.province_code || "-"}</span>
                            <span>CHAR: {(d.char_conf * 100).toFixed(1)}%</span>
                            <span>PROV: {(d.province_conf * 100).toFixed(1)}%</span>
                          </div>
                        </div>
                      ))
                    )}
                  </TabsContent>

                  <TabsContent value="json" className="mt-4 flex-1">
                    <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-background p-4 font-mono text-xs text-muted-foreground">
                      {cleanJson}
                    </pre>
                  </TabsContent>
                </Tabs>
              ) : (
                <div className="flex flex-1 min-h-[260px] flex-col items-center justify-center rounded-lg border border-border bg-background/40 p-8 text-center">
                  <Code2 className="h-7 w-7 text-muted-foreground/60 mb-2" />
                  <p className="text-sm text-muted-foreground">
                    อัปโหลดรูปด้านซ้ายแล้วกด &quot;อ่านป้ายทะเบียน&quot;
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </section>

      <Separator />

      {/* Pricing */}
      <section id="pricing" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="max-w-xl">
          <p className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
            Pricing
          </p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            แพ็กเกจราคาแบบโปร่งใส
          </h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            เริ่มต้นใช้งานฟรีได้ทันที อัปเกรดง่ายด้วย Thai QR PromptPay ไม่มีผูกบัตรอัตโนมัติ
          </p>
        </div>

        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {packages.map((pkg) => {
            const isPopular = pkg.slug === "pro";
            return (
              <Card
                key={pkg.slug}
                className={cn(
                  "flex flex-col",
                  isPopular && "border-foreground/40 ring-1 ring-foreground/20"
                )}
              >
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{pkg.name}</CardTitle>
                    {isPopular && <Badge>Popular</Badge>}
                  </div>
                  <CardDescription className="text-xs min-h-[32px]">
                    {pkg.description}
                  </CardDescription>
                  <div className="pt-3 flex items-baseline gap-1">
                    <span className="text-3xl font-bold tracking-tight text-foreground">
                      {pkg.price_thb === 0 ? "฿0" : `฿${pkg.price_thb.toLocaleString()}`}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {pkg.price_thb === 0 ? "/ ตลอดชีพ" : "/ 30 วัน"}
                    </span>
                  </div>
                </CardHeader>

                <CardContent className="flex-1">
                  <Separator className="mb-4" />
                  <ul className="space-y-2.5 text-xs text-muted-foreground">
                    {pkg.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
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
                    {pkg.price_thb === 0 ? "เริ่มต้นฟรี" : `เลือก ${pkg.name}`}
                  </Link>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      </section>

      <Separator />

      {/* Docs / Quick Start */}
      <section id="docs" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-muted-foreground" />
              <CardTitle className="text-base">Quick Start Integration</CardTitle>
            </div>
            <CardDescription className="text-xs">
              ส่งไฟล์ภาพผ่าน multipart/form-data พร้อม Header X-API-Key จากหน้า Dashboard
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="curl">
              <TabsList>
                <TabsTrigger value="curl">cURL</TabsTrigger>
                <TabsTrigger value="python">Python</TabsTrigger>
                <TabsTrigger value="js">JavaScript</TabsTrigger>
              </TabsList>
              <TabsContent value="curl" className="mt-3">
                <pre className="overflow-x-auto rounded-lg border border-border bg-background p-4 font-mono text-xs text-foreground">
{`curl -X POST "${API_BASE_URL}/detect/image" \\
  -H "X-API-Key: lpr_live_YOUR_API_KEY" \\
  -F "file=@car.jpg"`}
                </pre>
              </TabsContent>
              <TabsContent value="python" className="mt-3">
                <pre className="overflow-x-auto rounded-lg border border-border bg-background p-4 font-mono text-xs text-foreground">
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
                <pre className="overflow-x-auto rounded-lg border border-border bg-background p-4 font-mono text-xs text-foreground">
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
      </section>

      {/* Footer */}
      <footer className="border-t border-border py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-xs text-muted-foreground sm:flex-row sm:px-6">
          <p>© 2026 ThaiPlate API · 2-Stage YOLO Thai ALPR</p>
          <div className="flex items-center gap-4">
            <Link href="/dashboard" className="hover:text-foreground transition-colors">
              Dashboard
            </Link>
            <a href="#pricing" className="hover:text-foreground transition-colors">
              Pricing
            </a>
            <a href={`${API_BASE_URL}/docs`} target="_blank" rel="noreferrer" className="hover:text-foreground transition-colors">
              Swagger Docs
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
