"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Code2,
  Cpu,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Sparkles,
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

  return (
    <div className="pb-24">
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-slate-800/80 bg-gradient-to-b from-emerald-950/25 via-slate-950 to-slate-950">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-24">
          <div className="mx-auto max-w-3xl text-center">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full bg-emerald-500/10 px-3.5 py-1 text-xs font-medium text-emerald-300 ring-1 ring-emerald-500/30">
              <Sparkles className="h-3.5 w-3.5" />
              2-Stage Specialized YOLO · ไม่ใช้ OCR ทั่วไป · อ่านได้ครบทั้งจังหวัด
            </div>
            <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-6xl">
              API อ่านป้ายทะเบียนไทย{" "}
              <span className="bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent">
                แม่นยำระดับ Real-Time
              </span>
            </h1>
            <p className="mt-5 text-lg text-slate-300">
              ตรวจจับป้ายทะเบียนรถยนต์ไทย หมวดอักษร ตัวเลข และจังหวัด 76 รหัส ด้วยโมเดล YOLO
              124 คลาสเฉพาะทาง พร้อม REST API, Video Tracking และ WebSocket
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Link
                href="/login"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-base font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400 transition"
              >
                เริ่มต้นใช้งานฟรี 100 ครั้ง/เดือน
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a
                href="#playground"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/70 px-6 py-3 text-base font-medium text-white hover:bg-slate-800 transition"
              >
                ทดลองอัปโหลดรูปเลย
              </a>
            </div>
          </div>

          {/* Key highlights */}
          <div className="mt-16 grid gap-4 sm:grid-cols-3">
            {[
              {
                icon: Cpu,
                title: "โมเดล YOLO เฉพาะป้ายไทย",
                desc: "แยก Stage 1 จับป้าย + Stage 2 อ่านอักษร 0–9, ก–ฮ และจังหวัดเป็น Object Class โดยตรง",
              },
              {
                icon: MapPin,
                title: "รองรับครบทุกจังหวัด + เบตง",
                desc: "คืนค่าทั้งชื่อภาษาไทย ภาษาอังกฤษ รหัสจังหวัด และค่าความมั่นใจ (Confidence)",
              },
              {
                icon: Zap,
                title: "พร้อมต่อระบบลานจอดรถทันที",
                desc: "รองรับทั้ง Image REST API, Video Upload (ByteTrack) และ Real-Time WebSocket",
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6"
              >
                <item.icon className="h-6 w-6 text-emerald-400" />
                <h3 className="mt-3 font-semibold text-white">{item.title}</h3>
                <p className="mt-1.5 text-sm text-slate-400">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Live Playground */}
      <section id="playground" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h2 className="text-2xl font-bold text-white sm:text-3xl">
              Live Playground — ทดลองอ่านป้ายทะเบียนไทย
            </h2>
            <p className="mt-1 text-slate-400">
              อัปโหลดรูปรถหรือป้ายทะเบียนเพื่อทดสอบความแม่นยำจริงก่อนสมัครแพ็กเกจ
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500">
            Endpoint: {API_BASE_URL}/demo/detect
          </span>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Upload card */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-700 bg-slate-950/60 p-8 text-center hover:border-emerald-500/60 transition">
              {previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={
                    result?.annotated_image_base64
                      ? `data:image/jpeg;base64,${result.annotated_image_base64}`
                      : previewUrl
                  }
                  alt="Preview"
                  className="max-h-72 rounded-lg object-contain"
                />
              ) : (
                <>
                  <Upload className="h-10 w-10 text-slate-500" />
                  <p className="mt-3 text-sm font-medium text-slate-200">
                    คลิกเพื่อเลือกรูปรถหรือป้ายทะเบียนไทย
                  </p>
                  <p className="mt-1 text-xs text-slate-500">รองรับ JPG, PNG, WEBP</p>
                </>
              )}
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
              />
            </label>

            <div className="mt-4 flex items-center gap-3">
              <button
                onClick={runDemo}
                disabled={!file || loading}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40 transition"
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
              </button>
              {file && (
                <button
                  onClick={() => onFileChange(null)}
                  className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm text-slate-300 hover:bg-slate-800"
                >
                  ล้างรูป
                </button>
              )}
            </div>

            {error && (
              <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
                {error}
              </div>
            )}
          </div>

          {/* Result card */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 flex flex-col">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-white">ผลลัพธ์จาก AI</h3>
              {result && (
                <span className="rounded-full bg-emerald-500/15 px-3 py-0.5 font-mono text-xs text-emerald-300">
                  {result.inference_ms} ms · {result.device.toUpperCase()}
                </span>
              )}
            </div>

            {result ? (
              <div className="mt-4 space-y-3 flex-1">
                {result.detections.length === 0 ? (
                  <p className="text-sm text-slate-400">ไม่พบป้ายทะเบียนในภาพนี้</p>
                ) : (
                  result.detections.map((d, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-emerald-500/30 bg-slate-950 p-4"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-2xl font-bold tracking-wide text-white">
                          {d.plate_text || "-"}
                        </span>
                        <span className="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-sm font-medium text-emerald-300">
                          {d.province_th || "ไม่พบจังหวัด"}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-400 font-mono">
                        <span>Code: {d.province_code || "-"}</span>
                        <span>Char: {(d.char_conf * 100).toFixed(1)}%</span>
                        <span>Province: {(d.province_conf * 100).toFixed(1)}%</span>
                      </div>
                    </div>
                  ))
                )}

                <pre className="mt-4 max-h-52 overflow-auto rounded-xl bg-slate-950 p-3.5 font-mono text-xs text-slate-300">
                  {JSON.stringify(
                    {
                      count: result.count,
                      inference_ms: result.inference_ms,
                      detections: result.detections,
                    },
                    null,
                    2
                  )}
                </pre>
              </div>
            ) : (
              <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-950/60 p-8 text-center text-sm text-slate-500">
                <Code2 className="h-8 w-8 mb-2 text-slate-600" />
                อัปโหลดภาพด้านซ้ายแล้วกด &quot;อ่านป้ายทะเบียน&quot; เพื่อดูผลลัพธ์ JSON
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="text-center">
          <h2 className="text-3xl font-bold text-white">แพ็กเกจราคา API</h2>
          <p className="mt-2 text-slate-400">
            เริ่มฟรีได้ทันที อัปเกรดง่ายด้วย PromptPay QR พร้อมรับโควตาหลังตรวจสอบสลิป
          </p>
        </div>

        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {packages.map((pkg) => {
            const isPopular = pkg.slug === "pro";
            return (
              <div
                key={pkg.slug}
                className={`relative flex flex-col rounded-2xl border p-6 ${
                  isPopular
                    ? "border-emerald-500 bg-emerald-950/20 shadow-lg shadow-emerald-500/10"
                    : "border-slate-800 bg-slate-900/60"
                }`}
              >
                {isPopular && (
                  <span className="absolute -top-3 right-4 rounded-full bg-emerald-500 px-3 py-0.5 text-xs font-semibold text-slate-950">
                    แนะนำ
                  </span>
                )}
                <h3 className="text-lg font-bold text-white">{pkg.name}</h3>
                <p className="mt-1 text-xs text-slate-400">{pkg.description}</p>
                <div className="mt-5 flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-white">
                    {pkg.price_thb === 0 ? "ฟรี" : `฿${pkg.price_thb.toLocaleString()}`}
                  </span>
                  {pkg.price_thb > 0 && (
                    <span className="text-sm text-slate-400">/ 30 วัน</span>
                  )}
                </div>

                <ul className="mt-6 space-y-2.5 text-sm text-slate-300 flex-1">
                  {pkg.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <Link
                  href={`/dashboard?buy=${pkg.slug}`}
                  className={`mt-6 block w-full rounded-xl py-2.5 text-center text-sm font-semibold transition ${
                    isPopular
                      ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                      : "bg-slate-800 text-white hover:bg-slate-700"
                  }`}
                >
                  {pkg.price_thb === 0 ? "สมัครใช้งานฟรี" : `เลือกแพ็กเกจ ${pkg.name}`}
                </Link>
              </div>
            );
          })}
        </div>
      </section>

      {/* Quick Start Code */}
      <section className="mx-auto max-w-6xl px-4 pt-8 sm:px-6">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 sm:p-8">
          <h3 className="text-lg font-semibold text-white">ตัวอย่างการเรียกใช้งานด้วย cURL</h3>
          <pre className="mt-4 overflow-x-auto rounded-xl bg-slate-950 p-4 font-mono text-xs text-emerald-300">
{`curl -X POST "${API_BASE_URL}/detect/image" \\
  -H "X-API-Key: lpr_live_YOUR_API_KEY" \\
  -F "file=@car.jpg"`}
          </pre>
        </div>
      </section>
    </div>
  );
}
