"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Copy,
  Gauge,
  KeyRound,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { API_BASE_URL, DEFAULT_PACKAGES } from "@/lib/supabase";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

interface OpenAPIParam {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: {
    type?: string;
    default?: unknown;
  };
}

interface OpenAPIOperation {
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: OpenAPIParam[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: { $ref?: string; properties?: Record<string, unknown> } }>;
  };
}

interface OpenAPISpec {
  openapi?: string;
  info?: { title?: string; version?: string; description?: string };
  paths?: Record<string, Record<string, OpenAPIOperation>>;
  components?: {
    schemas?: Record<
      string,
      {
        properties?: Record<string, { type?: string; format?: string; description?: string; title?: string }>;
        required?: string[];
      }
    >;
  };
}

interface EndpointItem {
  id: string;
  method: string;
  path: string;
  summary: string;
  description: string;
  tag: string;
  parameters: OpenAPIParam[];
  hasFileUpload: boolean;
  bodyFields: { name: string; type: string; required: boolean; description: string }[];
}

const FALLBACK_SPEC: OpenAPISpec = {
  openapi: "3.1.0",
  info: { title: "Thai License Plate & Province ALPR API", version: "1.0.0" },
  paths: {
    "/health": {
      get: {
        summary: "Health & System Status",
        description: "ตรวจสอบสถานะเซิร์ฟเวอร์, device และโมเดลที่โหลด",
        tags: ["System"],
      },
    },
    "/detect/image": {
      post: {
        summary: "Detect Thai Plate & Province (Image)",
        description: "ตรวจจับป้ายทะเบียนไทย หมวดอักษร ตัวเลข และจังหวัด 76 รหัสจากภาพนิ่ง (ต้องส่ง X-API-Key)",
        tags: ["Detection"],
        parameters: [
          { name: "plate_conf", in: "query", schema: { type: "number", default: 0.35 }, description: "Plate detection confidence threshold" },
          { name: "reader_conf", in: "query", schema: { type: "number", default: 0.25 }, description: "Character & province confidence threshold" },
          { name: "annotated", in: "query", schema: { type: "boolean", default: false }, description: "คืนค่ารูป JPEG ที่วาดกรอบแล้วโดยตรง" },
          { name: "include_image", in: "query", schema: { type: "boolean", default: false }, description: "แนบ base64 รูปที่วาดกรอบแล้วใน JSON" },
          { name: "X-API-Key", in: "header", required: true, schema: { type: "string" }, description: "API Key จากหน้า Dashboard" },
        ],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                properties: {
                  file: { type: "string", format: "binary", description: "Image file (JPG, PNG, WEBP)" },
                },
              },
            },
          },
        },
      },
    },
    "/detect/video": {
      post: {
        summary: "Track & Detect Plates (Video)",
        description: "วิเคราะห์ไฟล์วิดีโอพร้อม ByteTrack ติดตามป้ายข้ามเฟรม (แพ็กเกจ Pro ขึ้นไป)",
        tags: ["Detection"],
        parameters: [
          { name: "frame_stride", in: "query", schema: { type: "integer", default: 1 }, description: "ประมวลผลทุก N เฟรม" },
          { name: "X-API-Key", in: "header", required: true, schema: { type: "string" }, description: "API Key (Pro/Business)" },
        ],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                properties: {
                  file: { type: "string", format: "binary", description: "Video file (MP4, MOV, AVI)" },
                },
              },
            },
          },
        },
      },
    },
  },
};

const ERROR_ROWS = [
  {
    code: "200",
    label: "OK",
    tone: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
    meaning: "ประมวลผลสำเร็จ",
    fix: "อ่านผลลัพธ์ป้ายทะเบียนและจังหวัดจากฟิลด์ detections",
  },
  {
    code: "400",
    label: "Bad Request",
    tone: "border-amber-500/40 bg-amber-500/10 text-amber-400",
    meaning: "ไฟล์รูปภาพหรือวิดีโอเสียหายหรือไม่รองรับ",
    fix: "ตรวจสอบว่าเป็นไฟล์ JPG, PNG, WEBP หรือ MP4 ที่สมบูรณ์",
  },
  {
    code: "401",
    label: "Unauthorized",
    tone: "border-rose-500/40 bg-rose-500/10 text-rose-400",
    meaning: "ไม่ได้ส่ง API Key หรือคีย์ถูกยกเลิก (Revoked)",
    fix: "ส่ง Header X-API-Key ที่ยัง Active อยู่จากหน้า Dashboard",
  },
  {
    code: "402",
    label: "Payment Required",
    tone: "border-violet-500/40 bg-violet-500/10 text-violet-400",
    meaning: "โควตาประจำเดือนหมด หรือแพ็กเกจหมดอายุ",
    fix: "ต่ออายุหรืออัปเกรดแพ็กเกจผ่าน PromptPay ในหน้า Dashboard",
  },
  {
    code: "403",
    label: "Forbidden",
    tone: "border-rose-500/40 bg-rose-500/10 text-rose-400",
    meaning: "แพ็กเกจปัจจุบันไม่รองรับ Video / WebSocket API",
    fix: "อัปเกรดเป็นแพ็กเกจ Pro หรือ Business เพื่อปลดล็อก",
  },
  {
    code: "422",
    label: "Unprocessable",
    tone: "border-amber-500/40 bg-amber-500/10 text-amber-400",
    meaning: "ฟิลด์หรือพารามิเตอร์ไม่ตรงตาม Schema",
    fix: "ตรวจสอบชื่อฟิลด์ใน form-data ให้ใช้คีย์ชื่อ file",
  },
  {
    code: "429",
    label: "Too Many Requests",
    tone: "border-orange-500/40 bg-orange-500/10 text-orange-400",
    meaning: "ยิงคำขอถี่เกิน Rate Limit ต่อนาทีของแพ็กเกจ",
    fix: "เว้นระยะการส่งคำขอ (Exponential Backoff) หรืออัปเกรดแพ็กเกจ",
  },
];

function parseOpenAPISpec(spec: OpenAPISpec): EndpointItem[] {
  const items: EndpointItem[] = [];
  const paths = spec.paths || {};
  const schemas = spec.components?.schemas || {};

  for (const [path, methods] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(methods)) {
      const upper = method.toUpperCase();
      if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(upper)) continue;

      const bodyFields: EndpointItem["bodyFields"] = [];
      let hasFileUpload = false;

      const multipart = op.requestBody?.content?.["multipart/form-data"]?.schema;
      const jsonBody = op.requestBody?.content?.["application/json"]?.schema;
      const targetSchema = multipart || jsonBody;

      if (targetSchema) {
        let resolved = targetSchema as {
          properties?: Record<string, { type?: string; format?: string; description?: string; title?: string }>;
          required?: string[];
        };
        if (targetSchema.$ref) {
          const refName = targetSchema.$ref.split("/").pop() || "";
          if (schemas[refName]) resolved = schemas[refName];
        }
        const reqSet = new Set(resolved.required || []);
        for (const [fname, fdef] of Object.entries(resolved.properties || {})) {
          const isBin = fdef.format === "binary" || fname === "file";
          if (isBin) hasFileUpload = true;
          bodyFields.push({
            name: fname,
            type: isBin ? "file (binary)" : fdef.type || "string",
            required: reqSet.has(fname) || isBin,
            description: fdef.description || fdef.title || "",
          });
        }
      }

      items.push({
        id: `ep-${upper.toLowerCase()}-${path.replace(/[^a-z0-9]/gi, "-")}`,
        method: upper,
        path,
        summary: op.summary || `${upper} ${path}`,
        description: op.description || "",
        tag: op.tags?.[0] || "API",
        parameters: op.parameters || [],
        hasFileUpload,
        bodyFields,
      });
    }
  }
  return items;
}

function methodBadgeClass(method: string): string {
  switch (method) {
    case "GET":
      return "border-sky-500/40 bg-sky-500/10 text-sky-400";
    case "POST":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-400";
    case "DELETE":
      return "border-rose-500/40 bg-rose-500/10 text-rose-400";
    default:
      return "border-amber-500/40 bg-amber-500/10 text-amber-400";
  }
}

function buildSnippets(ep: EndpointItem) {
  const needsKey = ep.path.startsWith("/detect/") || ep.path.startsWith("/stream/");
  const url = `${API_BASE_URL}${ep.path}`;

  if (ep.path === "/stream/mjpeg") {
    return {
      curl: `# 1) ขอ Short-Lived Token จากฝั่ง Backend (ปลอดภัย ไม่หลุด Key)\ncurl -X POST "${API_BASE_URL}/stream/token?source=rtsp://user:pass@192.168.1.10:554/stream&ttl_seconds=300" \\\n  -H "X-API-Key: lpr_live_YOUR_API_KEY"\n\n# 2) นำ token ที่ได้ไปเปิดสตรีม\ncurl -N "${url}?token=st_YOUR_SHORT_LIVED_TOKEN"`,
      python: `import requests\n\n# 1) Backend ขอ Token ชั่วคราว (หมดอายุใน 5 นาที)\ntok = requests.post(\n    "${API_BASE_URL}/stream/token",\n    params={"source": "rtsp://user:pass@192.168.1.10:554/stream", "ttl_seconds": 300},\n    headers={"X-API-Key": "lpr_live_YOUR_API_KEY"},\n).json()["token"]\n\n# 2) ส่ง URL นี้ให้ Frontend (ไม่เปิดเผย API Key)\nprint(f"${url}?token={tok}")`,
      js: `<!-- ฝั่ง Frontend ใช้เฉพาะ Short-Lived Token (ห้ามใส่ API Key ใน HTML) -->\n<img\n  src="${url}?token=st_YOUR_SHORT_LIVED_TOKEN"\n  alt="Live Thai ALPR Stream"\n/>`,
    };
  }

  const curl =
    ep.method === "GET"
      ? `curl -X GET "${url}"${needsKey ? ` \\\n  -H "X-API-Key: lpr_live_YOUR_API_KEY"` : ""}`
      : `curl -X ${ep.method} "${url}" \\\n${
          needsKey ? `  -H "X-API-Key: lpr_live_YOUR_API_KEY" \\\n` : ""
        }${ep.hasFileUpload ? `  -F "file=@sample.jpg"` : ""}`.trim();

  const python =
    ep.method === "GET"
      ? `import requests\n\nres = requests.get(\n    "${url}",${
          needsKey ? `\n    headers={"X-API-Key": "lpr_live_YOUR_API_KEY"},` : ""
        }\n)\nprint(res.json())`
      : `import requests\n\nres = requests.${ep.method.toLowerCase()}(\n    "${url}",${
          needsKey ? `\n    headers={"X-API-Key": "lpr_live_YOUR_API_KEY"},` : ""
        }${
          ep.hasFileUpload ? `\n    files={"file": open("sample.jpg", "rb")},` : ""
        }\n)\nprint(res.json())`;

  const js =
    ep.method === "GET"
      ? `const res = await fetch("${url}"${
          needsKey ? `, {\n  headers: { "X-API-Key": "lpr_live_YOUR_API_KEY" },\n}` : ""
        });\nconsole.log(await res.json());`
      : `const form = new FormData();\nform.append("file", fileInput.files[0]);\n\nconst res = await fetch("${url}", {\n  method: "${ep.method}",${
          needsKey ? `\n  headers: { "X-API-Key": "lpr_live_YOUR_API_KEY" },` : ""
        }\n  body: form,\n});\nconsole.log(await res.json());`;

  return { curl, python, js };
}

export default function DocsPage() {
  const [spec, setSpec] = useState<OpenAPISpec>(FALLBACK_SPEC);
  const [syncedLive, setSyncedLive] = useState(false);
  const [syncing, setSyncing] = useState(true);
  const [activeSection, setActiveSection] = useState<string>("get-started");
  const [search, setSearch] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [tryApiKey, setTryApiKey] = useState("");
  const [tryFile, setTryFile] = useState<File | null>(null);
  const [tryLoading, setTryLoading] = useState(false);
  const [tryResponse, setTryResponse] = useState<{
    status: number;
    ms: number;
    body: string;
  } | null>(null);

  const fetchOpenAPI = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await fetch(`${API_BASE_URL}/openapi.json`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: OpenAPISpec = await res.json();
      setSpec(json);
      setSyncedLive(true);
    } catch {
      setSpec(FALLBACK_SPEC);
      setSyncedLive(false);
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    fetchOpenAPI();
  }, [fetchOpenAPI]);

  const endpoints = useMemo(() => parseOpenAPISpec(spec), [spec]);
  const filteredEndpoints = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return endpoints;
    return endpoints.filter(
      (e) =>
        e.path.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        e.method.toLowerCase().includes(q)
    );
  }, [endpoints, search]);

  const activeEndpoint = endpoints.find((e) => e.id === activeSection) || null;

  function copyText(id: string, text: string) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  }

  async function runTryIt(ep: EndpointItem) {
    setTryLoading(true);
    setTryResponse(null);
    const t0 = performance.now();
    try {
      const headers: Record<string, string> = {};
      if (tryApiKey.trim()) headers["X-API-Key"] = tryApiKey.trim();

      let body: FormData | undefined;
      if (ep.hasFileUpload) {
        if (!tryFile) {
          setTryResponse({ status: 400, ms: 0, body: "กรุณาเลือกไฟล์รูปภาพหรือวิดีโอก่อนกดส่ง" });
          setTryLoading(false);
          return;
        }
        body = new FormData();
        body.append("file", tryFile);
      }

      const res = await fetch(`${API_BASE_URL}${ep.path}`, {
        method: ep.method,
        headers,
        body,
      });
      const ms = Math.round(performance.now() - t0);
      const ct = res.headers.get("content-type") || "";
      const text = ct.includes("application/json")
        ? JSON.stringify(await res.json(), null, 2)
        : await res.text();
      setTryResponse({ status: res.status, ms, body: text });
    } catch (err) {
      setTryResponse({
        status: 0,
        ms: Math.round(performance.now() - t0),
        body: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setTryLoading(false);
    }
  }

  const guideNav = [
    { id: "get-started", label: "Get Started", icon: Rocket },
    { id: "authentication", label: "Authentication", icon: KeyRound },
    { id: "errors", label: "Rate Limits & Errors", icon: AlertTriangle },
    { id: "websocket", label: "Real-Time WebSocket", icon: Radio },
  ];

  const currentBreadcrumb = activeEndpoint
    ? ["API Reference", activeEndpoint.path]
    : ["Guides", guideNav.find((g) => g.id === activeSection)?.label || "Docs"];

  return (
    <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-7xl flex-col md:flex-row">
      {/* Left Docs Sidebar */}
      <aside className="w-full border-b border-border bg-background md:w-68 md:shrink-0 md:border-r md:border-b-0">
        <div className="sticky top-14 max-h-[calc(100vh-3.5rem)] overflow-y-auto p-4 space-y-5">
          {/* Search Endpoints */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหา Endpoint..."
              className="h-8 pl-8 text-xs"
            />
          </div>

          {/* OpenAPI Sync Pill */}
          <div className="flex items-center justify-between rounded-lg border border-border bg-card/70 px-3 py-2">
            <div className="flex items-center gap-2 text-[11px]">
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  syncedLive ? "bg-emerald-400" : "bg-amber-400"
                )}
              />
              <span className="font-medium text-foreground">
                {syncedLive ? `OpenAPI v${spec.info?.version || "1.0"}` : "Cached Spec"}
              </span>
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={fetchOpenAPI}
              disabled={syncing}
              title="รีเฟรช OpenAPI Schema"
            >
              <RefreshCw className={cn("h-3 w-3", syncing && "animate-spin")} />
            </Button>
          </div>

          {/* Guides */}
          <div>
            <p className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Getting Started
            </p>
            <nav className="space-y-0.5">
              {guideNav.map((g) => (
                <button
                  key={g.id}
                  onClick={() => {
                    setActiveSection(g.id);
                    setTryResponse(null);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors",
                    activeSection === g.id
                      ? "bg-secondary font-medium text-foreground"
                      : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                  )}
                >
                  <g.icon className="h-3.5 w-3.5 shrink-0" />
                  {g.label}
                </button>
              ))}
            </nav>
          </div>

          {/* Auto-synced API Reference */}
          <div>
            <p className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Endpoints ({filteredEndpoints.length})
            </p>
            <nav className="space-y-0.5">
              {filteredEndpoints.map((ep) => (
                <button
                  key={ep.id}
                  onClick={() => {
                    setActiveSection(ep.id);
                    setTryResponse(null);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                    activeSection === ep.id
                      ? "bg-secondary font-medium text-foreground"
                      : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                  )}
                >
                  <span
                    className={cn(
                      "w-10 shrink-0 rounded border px-1 py-0.5 text-center font-mono text-[9px] font-bold",
                      methodBadgeClass(ep.method)
                    )}
                  >
                    {ep.method}
                  </span>
                  <span className="truncate font-mono">{ep.path}</span>
                </button>
              ))}
            </nav>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="min-w-0 flex-1 px-4 py-8 sm:px-8 lg:px-10">
        {/* Breadcrumb */}
        <div className="mb-6 flex items-center gap-1.5 text-xs text-muted-foreground">
          <BookOpen className="h-3.5 w-3.5" />
          <span>Docs</span>
          <ChevronRight className="h-3.5 w-3.5 opacity-60" />
          <span>{currentBreadcrumb[0]}</span>
          <ChevronRight className="h-3.5 w-3.5 opacity-60" />
          <span className="font-medium text-foreground font-mono">{currentBreadcrumb[1]}</span>
        </div>

        {/* SECTION 1: GET STARTED */}
        {activeSection === "get-started" && (
          <div className="max-w-4xl space-y-8">
            <div className="space-y-2">
              <h1 className="text-3xl font-bold tracking-tight text-foreground">Get Started</h1>
              <p className="text-sm text-muted-foreground leading-relaxed">
                เชื่อมต่อระบบอ่านป้ายทะเบียนไทย + จังหวัดเข้ากับแอปพลิเคชันของคุณได้ภายใน 3 นาที
                ผ่าน REST API, Video Tracking หรือ Real-Time WebSocket
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Badge variant="secondary" className="font-mono text-[10px]">
                  BASE URL
                </Badge>
                <code className="font-mono text-xs text-foreground">{API_BASE_URL}</code>
              </div>
              <Button
                variant="outline"
                size="xs"
                onClick={() => copyText("base-url", API_BASE_URL)}
              >
                {copiedId === "base-url" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedId === "base-url" ? "คัดลอกแล้ว" : "คัดลอก"}
              </Button>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              {[
                {
                  step: "01",
                  title: "สร้างบัญชีฟรี",
                  desc: "สมัครสมาชิกเพื่อรับโควตาฟรีทันที 100 requests / เดือน",
                  href: "/login",
                  cta: "สมัครสมาชิก",
                },
                {
                  step: "02",
                  title: "สร้าง API Key",
                  desc: "สร้างคีย์ lpr_live_... จากหน้า Dashboard แยกตามโปรเจกต์ได้",
                  href: "/dashboard",
                  cta: "ไปที่ Dashboard",
                },
                {
                  step: "03",
                  title: "ยิง Request แรก",
                  desc: "ส่งรูปไปยัง POST /detect/image พร้อม Header X-API-Key",
                  onClick: () => {
                    const imgEp = endpoints.find((e) => e.path === "/detect/image");
                    if (imgEp) setActiveSection(imgEp.id);
                  },
                  cta: "ดู /detect/image",
                },
              ].map((item) => (
                <Card key={item.step} className="flex flex-col justify-between bg-card/60">
                  <CardHeader className="pb-3">
                    <span className="font-mono text-xs font-semibold text-muted-foreground">
                      STEP {item.step}
                    </span>
                    <CardTitle className="pt-1 text-base">{item.title}</CardTitle>
                    <CardDescription className="text-xs leading-relaxed">
                      {item.desc}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {item.href ? (
                      <Link
                        href={item.href}
                        className={cn(buttonVariants({ variant: "outline", size: "xs" }), "w-full")}
                      >
                        {item.cta} <ArrowRight className="h-3 w-3" />
                      </Link>
                    ) : (
                      <Button
                        variant="outline"
                        size="xs"
                        className="w-full"
                        onClick={item.onClick}
                      >
                        {item.cta} <ArrowRight className="h-3 w-3" />
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
                <div className="flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-muted-foreground" />
                  <CardTitle className="text-sm">Quick Start Request</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="curl">
                  <TabsList>
                    <TabsTrigger value="curl">cURL</TabsTrigger>
                    <TabsTrigger value="python">Python</TabsTrigger>
                    <TabsTrigger value="js">JavaScript</TabsTrigger>
                  </TabsList>
                  <TabsContent value="curl" className="mt-3">
                    <pre className="overflow-x-auto rounded-lg border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
{`curl -X POST "${API_BASE_URL}/detect/image" \\
  -H "X-API-Key: lpr_live_YOUR_API_KEY" \\
  -F "file=@car.jpg"`}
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
        )}

        {/* SECTION 2: AUTHENTICATION */}
        {activeSection === "authentication" && (
          <div className="max-w-4xl space-y-6">
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-foreground">Authentication</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                คำขอทุกครั้งไปยัง <code>/detect/*</code> และ <code>/ws/stream</code> ต้องยืนยันตัวตนด้วย API Key
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader className="pb-2">
                  <Badge variant="outline" className="w-fit border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-[10px]">
                    RECOMMENDED
                  </Badge>
                  <CardTitle className="pt-1 text-base">HTTP Header</CardTitle>
                  <CardDescription className="text-xs">
                    ปลอดภัยกว่า ไม่แสดงคีย์ใน URL หรือ Server Log
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <pre className="overflow-x-auto rounded-lg border border-border bg-background p-3.5 font-mono text-xs text-foreground">
                    X-API-Key: lpr_live_xxxxxxxxxxxx
                  </pre>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <Badge variant="secondary" className="w-fit text-[10px]">
                    WEBSOCKET / BROWSER
                  </Badge>
                  <CardTitle className="pt-1 text-base">Query Parameter</CardTitle>
                  <CardDescription className="text-xs">
                    ใช้สำหรับ WebSocket Client ที่ตั้ง Header ไม่ได้
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <pre className="overflow-x-auto rounded-lg border border-border bg-background p-3.5 font-mono text-xs text-foreground">
                    ?api_key=lpr_live_xxxxxxxxxxxx
                  </pre>
                </CardContent>
              </Card>
            </div>

            <Alert>
              <ShieldCheck className="h-4 w-4" />
              <AlertTitle className="text-xs">ความปลอดภัยของ API Key</AlertTitle>
              <AlertDescription className="text-xs text-muted-foreground">
                ระบบเข้ารหัสคีย์ก่อนจัดเก็บโดยไม่บันทึกข้อความธรรมดา หากสงสัยว่าคีย์รั่วไหล
                สามารถกด Revoke ในหน้า Dashboard ได้ทันทีโดยไม่กระทบคีย์อื่น
              </AlertDescription>
            </Alert>
          </div>
        )}

        {/* SECTION 3: RATE LIMITS & ERROR CODES (POLISHED!) */}
        {activeSection === "errors" && (
          <div className="max-w-4xl space-y-8">
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-foreground">
                Rate Limits & Error Codes
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                ข้อจำกัดความถี่ในการเรียกใช้งานตามแพ็กเกจ และความหมายของรหัสสถานะ HTTP ทั้งหมด
              </p>
            </div>

            {/* Rate Limit Tier Cards */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Gauge className="h-4 w-4 text-muted-foreground" />
                Rate Limit แยกตามแพ็กเกจ
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {DEFAULT_PACKAGES.map((pkg) => (
                  <Card key={pkg.slug} className="bg-card/60">
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-sm">{pkg.name}</CardTitle>
                        {pkg.allow_video && (
                          <Badge variant="secondary" className="text-[10px]">
                            Video
                          </Badge>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-1">
                      <div className="font-mono text-2xl font-bold text-foreground">
                        {pkg.rate_limit_per_min}
                        <span className="text-xs font-normal text-muted-foreground"> req/min</span>
                      </div>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {pkg.quota_limit.toLocaleString()} req / เดือน
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>

            {/* Color-Coded Error Status Table */}
            <div className="space-y-3">
              <div className="text-sm font-semibold text-foreground">HTTP Status Codes</div>
              <div className="overflow-hidden rounded-xl border border-border bg-card/50">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-card hover:bg-card">
                      <TableHead className="w-44 pl-4">Status</TableHead>
                      <TableHead>ความหมาย</TableHead>
                      <TableHead className="pr-4">วิธีแก้ไข</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="text-xs">
                    {ERROR_ROWS.map((row) => (
                      <TableRow key={row.code} className="hover:bg-secondary/30">
                        <TableCell className="pl-4 py-3.5">
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className={cn("font-mono text-[11px] font-bold", row.tone)}>
                              {row.code}
                            </Badge>
                            <span className="font-mono text-xs text-muted-foreground">
                              {row.label}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="font-medium text-foreground py-3.5">
                          {row.meaning}
                        </TableCell>
                        <TableCell className="pr-4 text-muted-foreground py-3.5">
                          {row.fix}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* Error Response Format Example */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">รูปแบบ JSON เมื่อเกิด Error</CardTitle>
                <CardDescription className="text-xs">
                  ทุก Error จะคืนค่า JSON ที่มีฟิลด์ <code>detail</code> อธิบายสาเหตุชัดเจน
                </CardDescription>
              </CardHeader>
              <CardContent>
                <pre className="overflow-x-auto rounded-lg border border-border bg-background p-4 font-mono text-xs text-rose-300">
{`// HTTP 429 Too Many Requests
{
  "detail": "Rate limit exceeded (30 requests/minute). Please slow down or upgrade your plan."
}`}
                </pre>
              </CardContent>
            </Card>
          </div>
        )}

        {/* SECTION 4: WEBSOCKET */}
        {activeSection === "websocket" && (
          <div className="max-w-4xl space-y-6">
            <div>
              <Badge variant="outline" className="mb-2 border-emerald-500/40 bg-emerald-500/10 font-mono text-xs text-emerald-400">
                WS /ws/stream · Pro & Business
              </Badge>
              <h1 className="text-3xl font-bold tracking-tight text-foreground">
                Real-Time WebSocket API
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                ส่งเฟรมภาพ JPEG แบบ Binary ผ่าน WebSocket เพื่อตรวจจับและติดตามป้ายทะเบียนแบบ Real-Time
                พร้อม ByteTrack + Temporal Majority Voting แยกต่อ Session
              </p>
            </div>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">Python Client Example (Webcam / RTSP)</CardTitle>
              </CardHeader>
              <CardContent>
                <pre className="overflow-x-auto rounded-lg border border-border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
{`import asyncio, cv2, websockets

async def stream():
    uri = "${API_BASE_URL.replace(/^http/, "ws")}/ws/stream?api_key=lpr_live_YOUR_API_KEY"
    async with websockets.connect(uri) as ws:
        cap = cv2.VideoCapture(0)
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            _, jpg = cv2.imencode(".jpg", frame)
            await ws.send(jpg.tobytes())
            result = await ws.recv()
            print(result)

asyncio.run(stream())`}
                </pre>
              </CardContent>
            </Card>
          </div>
        )}

        {/* SECTION 5: AUTO-SYNCED OPENAPI ENDPOINT (2-Column Stripe-Style) */}
        {activeEndpoint && (() => {
          const snippets = buildSnippets(activeEndpoint);
          return (
            <div className="space-y-6">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <Badge
                    variant="outline"
                    className={cn("font-mono text-xs font-bold", methodBadgeClass(activeEndpoint.method))}
                  >
                    {activeEndpoint.method}
                  </Badge>
                  <code className="font-mono text-lg font-semibold text-foreground">
                    {activeEndpoint.path}
                  </code>
                </div>
                <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">
                  {activeEndpoint.summary}
                </h1>
                {activeEndpoint.description && (
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    {activeEndpoint.description}
                  </p>
                )}
              </div>

              <Separator />

              <div className="grid gap-6 xl:grid-cols-12 items-start">
                {/* Left Column: Parameters + Body + Try It */}
                <div className="xl:col-span-7 space-y-6">
                  {activeEndpoint.path === "/stream/mjpeg" && (
                    <Alert className="border-emerald-500/40 bg-emerald-500/5">
                      <ShieldCheck className="h-4 w-4 text-emerald-400" />
                      <AlertTitle className="text-xs font-semibold text-foreground">
                        วิธีฝังสตรีมบนหน้าเว็บอย่างปลอดภัย (ไม่เปิดเผย API Key)
                      </AlertTitle>
                      <AlertDescription className="mt-2 space-y-1.5 text-xs text-muted-foreground leading-relaxed">
                        <p>
                          ห้ามใส่ <code className="text-foreground">lpr_live_...</code> ลงใน HTML หรือ
                          Frontend โดยตรง ให้ทำตาม 2 ขั้นตอน:
                        </p>
                        <ol className="list-decimal pl-4 space-y-1">
                          <li>
                            ให้ <strong className="text-foreground">Backend ของคุณ</strong> เรียก{" "}
                            <code className="text-foreground">POST /stream/token</code> พร้อม Header{" "}
                            <code className="text-foreground">X-API-Key</code> เพื่อรับ Token ชั่วคราว (
                            <code className="text-foreground">st_...</code>) ที่ล็อกเฉพาะ URL กล้องและหมดอายุอัตโนมัติใน 5 นาที
                          </li>
                          <li>
                            ส่งเฉพาะ URL{" "}
                            <code className="text-foreground">/stream/mjpeg?token=st_...</code> ไปใส่ในแท็ก{" "}
                            <code className="text-foreground">&lt;img&gt;</code> ฝั่ง Frontend
                          </li>
                        </ol>
                        <p className="pt-1 text-[11px]">
                          *(หักโควตา 1 request ทุกๆ 30 เฟรมที่สตรีม · รองรับแพ็กเกจ Pro และ Business)*
                        </p>
                      </AlertDescription>
                    </Alert>
                  )}

                  {activeEndpoint.parameters.length > 0 && (
                    <div className="space-y-2.5">
                      <h2 className="text-sm font-semibold text-foreground">Parameters</h2>
                      <div className="overflow-hidden rounded-xl border border-border bg-card/50">
                        <Table>
                          <TableHeader>
                            <TableRow className="bg-card hover:bg-card">
                              <TableHead className="pl-4">Name</TableHead>
                              <TableHead>In</TableHead>
                              <TableHead>Type</TableHead>
                              <TableHead className="pr-4">Description</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody className="text-xs">
                            {activeEndpoint.parameters.map((p) => (
                              <TableRow key={`${p.in}-${p.name}`}>
                                <TableCell className="pl-4 font-mono font-medium">
                                  {p.name}
                                  {p.required && <span className="ml-1 text-rose-400">*</span>}
                                </TableCell>
                                <TableCell>
                                  <Badge variant="secondary" className="font-mono text-[10px]">
                                    {p.in}
                                  </Badge>
                                </TableCell>
                                <TableCell className="font-mono text-muted-foreground">
                                  {p.schema?.type || "string"}
                                  {p.schema?.default !== undefined && ` (${String(p.schema.default)})`}
                                </TableCell>
                                <TableCell className="pr-4 text-muted-foreground">
                                  {p.description || "-"}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </div>
                  )}

                  {activeEndpoint.bodyFields.length > 0 && (
                    <div className="space-y-2.5">
                      <h2 className="text-sm font-semibold text-foreground">
                        Request Body <span className="font-mono text-xs font-normal text-muted-foreground">(multipart/form-data)</span>
                      </h2>
                      <div className="overflow-hidden rounded-xl border border-border bg-card/50">
                        <Table>
                          <TableHeader>
                            <TableRow className="bg-card hover:bg-card">
                              <TableHead className="pl-4">Field</TableHead>
                              <TableHead>Type</TableHead>
                              <TableHead className="pr-4">Description</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody className="text-xs">
                            {activeEndpoint.bodyFields.map((f) => (
                              <TableRow key={f.name}>
                                <TableCell className="pl-4 font-mono font-medium">
                                  {f.name}
                                  {f.required && <span className="ml-1 text-rose-400">*</span>}
                                </TableCell>
                                <TableCell className="font-mono text-muted-foreground">{f.type}</TableCell>
                                <TableCell className="pr-4 text-muted-foreground">
                                  {f.description || "-"}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </div>
                  )}

                  {activeEndpoint.path !== "/stream/mjpeg" && (
                    <Card>
                      <CardHeader className="pb-3">
                        <CardTitle className="text-sm">Try It Live</CardTitle>
                        <CardDescription className="text-xs">
                          ทดสอบยิงคำขอจริงไปยัง {API_BASE_URL}{activeEndpoint.path}
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        {activeEndpoint.path.startsWith("/detect/") && (
                          <div className="space-y-1.5">
                            <Label htmlFor="try-key">X-API-Key</Label>
                            <Input
                              id="try-key"
                              value={tryApiKey}
                              onChange={(e) => setTryApiKey(e.target.value)}
                              placeholder="lpr_live_..."
                              className="font-mono text-xs"
                            />
                          </div>
                        )}

                        {activeEndpoint.hasFileUpload && (
                          <div className="space-y-1.5">
                            <Label htmlFor="try-file">file</Label>
                            <Input
                              id="try-file"
                              type="file"
                              accept={activeEndpoint.path.includes("video") ? "video/*" : "image/*"}
                              onChange={(e) => setTryFile(e.target.files?.[0] ?? null)}
                            />
                          </div>
                        )}

                        <Button size="sm" onClick={() => runTryIt(activeEndpoint)} disabled={tryLoading}>
                          {tryLoading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                          Send Request
                        </Button>

                        {tryResponse && (
                          <div className="space-y-2 pt-2">
                            <div className="flex items-center gap-2 text-xs font-mono">
                              <Badge
                                variant="outline"
                                className={
                                  tryResponse.status >= 200 && tryResponse.status < 300
                                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                                    : "border-rose-500/40 bg-rose-500/10 text-rose-400"
                                }
                              >
                                HTTP {tryResponse.status || "ERR"}
                              </Badge>
                              <span className="text-muted-foreground">{tryResponse.ms} ms</span>
                            </div>
                            <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-background p-4 font-mono text-xs text-muted-foreground">
                              {tryResponse.body}
                            </pre>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  )}
                </div>

                {/* Right Sticky Column: Code Examples */}
                <div className="xl:col-span-5 xl:sticky xl:top-20 space-y-4">
                  <Card>
                    <CardHeader className="pb-3">
                      <div className="flex items-center gap-2">
                        <Terminal className="h-4 w-4 text-muted-foreground" />
                        <CardTitle className="text-sm">Request Example</CardTitle>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <Tabs defaultValue="curl">
                        <TabsList className="grid w-full grid-cols-3">
                          <TabsTrigger value="curl">cURL</TabsTrigger>
                          <TabsTrigger value="python">Python</TabsTrigger>
                          <TabsTrigger value="js">JS</TabsTrigger>
                        </TabsList>
                        {(["curl", "python", "js"] as const).map((lang) => (
                          <TabsContent key={lang} value={lang} className="mt-3 space-y-2">
                            <div className="flex justify-end">
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => copyText(`${activeEndpoint.id}-${lang}`, snippets[lang])}
                              >
                                {copiedId === `${activeEndpoint.id}-${lang}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                {copiedId === `${activeEndpoint.id}-${lang}` ? "Copied" : "Copy"}
                              </Button>
                            </div>
                            <pre className="overflow-x-auto rounded-lg border border-border bg-background p-3.5 font-mono text-[11px] leading-relaxed text-foreground">
                              {snippets[lang]}
                            </pre>
                          </TabsContent>
                        ))}
                      </Tabs>
                    </CardContent>
                  </Card>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
