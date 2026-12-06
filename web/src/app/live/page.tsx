"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Camera,
  CameraOff,
  Download,
  KeyRound,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  API_BASE_URL,
  getSupabase,
  isSupabaseConfigured,
  UserProfile,
} from "@/lib/supabase";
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
import { cn } from "@/lib/utils";

interface WsDetection {
  track_id: number;
  plate_text: string;
  province_th: string;
  province_en: string;
  province_code: string;
  char_conf: number;
  province_conf: number;
  plate_conf: number;
  bbox: { x1: number; y1: number; x2: number; y2: number };
}

interface WsPayload {
  frame?: number;
  inference_ms?: number;
  charged?: number;
  quota_remaining?: number | null;
  count?: number;
  detections?: WsDetection[];
  error?: string;
}

interface CapturedPlate {
  key: string;
  track_id: number;
  plate_text: string;
  province_th: string;
  province_code: string;
  char_conf: number;
  province_conf: number;
  seen_at: string;
}

export default function LiveCameraPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [allowVideo, setAllowVideo] = useState(false);

  // Camera & WebSocket state
  const [apiKey, setApiKey] = useState("");
  const [showKeyPanel, setShowKeyPanel] = useState(true);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [running, setRunning] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [quotaRemaining, setQuotaRemaining] = useState<number | null>(null);
  const [currentDets, setCurrentDets] = useState<WsDetection[]>([]);
  const [history, setHistory] = useState<CapturedPlate[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const captureRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const runningRef = useRef<boolean>(false);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? sessionStorage.getItem("thaiplate_live_key") : null;
    if (saved) {
      setApiKey(saved);
      setShowKeyPanel(false);
    }
  }, []);

  useEffect(() => {
    async function loadProfile() {
      if (!isSupabaseConfigured) {
        // Local mode without Supabase: allow testing directly
        setAllowVideo(true);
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
        .select("*, packages(allow_video)")
        .eq("id", userData.user.id)
        .single();

      if (prof) {
        setProfile(prof as UserProfile);
        const pkgAllow = Boolean((prof as { packages?: { allow_video?: boolean } }).packages?.allow_video);
        setAllowVideo(pkgAllow || prof.role === "admin");
        setQuotaRemaining(Math.max(0, prof.quota_limit - prof.quota_used));
      }
      setLoading(false);
    }
    loadProfile();
  }, [router]);

  const stopCamera = useCallback(() => {
    runningRef.current = false;
    setRunning(false);
    setWsConnected(false);
    inFlightRef.current = false;
    setCurrentDets([]);

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (overlayRef.current) {
      const ctx = overlayRef.current.getContext("2d");
      ctx?.clearRect(0, 0, overlayRef.current.width, overlayRef.current.height);
    }
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const drawOverlay = useCallback((dets: WsDetection[], srcW: number, srcH: number) => {
    const canvas = overlayRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const dw = video.clientWidth || srcW;
    const dh = video.clientHeight || srcH;
    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width = dw;
      canvas.height = dh;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, dw, dh);

    const sx = dw / Math.max(1, srcW);
    const sy = dh / Math.max(1, srcH);

    for (const d of dets) {
      const x1 = d.bbox.x1 * sx;
      const y1 = d.bbox.y1 * sy;
      const w = (d.bbox.x2 - d.bbox.x1) * sx;
      const h = (d.bbox.y2 - d.bbox.y1) * sy;

      ctx.strokeStyle = "#10b981";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x1, y1, w, h);

      const label1 = d.plate_text || "...";
      const label2 = d.province_th || "";
      ctx.font = "600 15px var(--font-thai), system-ui, sans-serif";
      const tw = Math.max(ctx.measureText(label1).width, ctx.measureText(label2).width) + 20;
      const th = label2 ? 44 : 26;
      const bx = Math.max(4, Math.min(x1, dw - tw - 4));
      const by = y1 > th + 6 ? y1 - th - 6 : y1 + h + 6;

      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, th, 6);
      ctx.fill();
      ctx.strokeStyle = "#10b981";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.fillText(label1, bx + 10, by + 18);
      if (label2) {
        ctx.font = "500 12px var(--font-thai), system-ui, sans-serif";
        ctx.fillStyle = "#6ee7b7";
        ctx.fillText(label2, bx + 10, by + 36);
      }
    }
  }, []);

  const sendNextFrame = useCallback(() => {
    if (!runningRef.current || inFlightRef.current) return;
    const ws = wsRef.current;
    const video = videoRef.current;
    const capCanvas = captureRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !video || !capCanvas) return;
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      setTimeout(sendNextFrame, 200);
      return;
    }

    // Cap width to 960px for crisp plates + low bandwidth
    const targetW = Math.min(960, video.videoWidth);
    const targetH = Math.round((video.videoHeight * targetW) / video.videoWidth);
    capCanvas.width = targetW;
    capCanvas.height = targetH;

    const ctx = capCanvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, targetW, targetH);

    inFlightRef.current = true;
    capCanvas.toBlob(
      (blob) => {
        if (!blob || !runningRef.current || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          inFlightRef.current = false;
          return;
        }
        wsRef.current.send(blob);
      },
      "image/jpeg",
      0.82
    );
  }, []);

  async function startCamera(nextFacing?: "environment" | "user") {
    const mode = nextFacing || facingMode;
    setError(null);

    if (isSupabaseConfigured && !apiKey.trim()) {
      setError("กรุณาใส่ API Key (lpr_live_...) ก่อนเริ่มเปิดกล้อง");
      return;
    }
    if (typeof window !== "undefined" && apiKey.trim()) {
      sessionStorage.setItem("thaiplate_live_key", apiKey.trim());
      setShowKeyPanel(false);
    }

    stopCamera();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: mode,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const wsBase = API_BASE_URL.replace(/^http/i, "ws");
      const query = apiKey.trim() ? `?api_key=${encodeURIComponent(apiKey.trim())}` : "";
      const ws = new WebSocket(`${wsBase}/ws/stream${query}`);
      wsRef.current = ws;

      runningRef.current = true;
      setRunning(true);

      ws.onopen = () => {
        setWsConnected(true);
        sendNextFrame();
      };

      ws.onmessage = (ev) => {
        inFlightRef.current = false;
        try {
          const msg: WsPayload = JSON.parse(String(ev.data));
          if (msg.error) {
            setError(msg.error);
            return;
          }
          if (typeof msg.inference_ms === "number") setLatencyMs(msg.inference_ms);
          if (typeof msg.quota_remaining === "number") setQuotaRemaining(msg.quota_remaining);

          const dets = msg.detections || [];
          setCurrentDets(dets);

          const capCanvas = captureRef.current;
          if (capCanvas) {
            drawOverlay(dets, capCanvas.width, capCanvas.height);
          }

          // Append/update detected plates in feed
          const valid = dets.filter((d) => d.plate_text && d.plate_text.length >= 3);
          if (valid.length > 0) {
            setHistory((prev) => {
              const next = [...prev];
              const nowStr = new Date().toLocaleTimeString("th-TH");
              for (const d of valid) {
                const key = d.track_id >= 0 ? `t-${d.track_id}` : `p-${d.plate_text}`;
                const existingIdx = next.findIndex((x) => x.key === key);
                const item: CapturedPlate = {
                  key,
                  track_id: d.track_id,
                  plate_text: d.plate_text,
                  province_th: d.province_th,
                  province_code: d.province_code,
                  char_conf: d.char_conf,
                  province_conf: d.province_conf,
                  seen_at: nowStr,
                };
                if (existingIdx >= 0) {
                  next[existingIdx] = item;
                } else {
                  next.unshift(item);
                }
              }
              return next.slice(0, 50);
            });
          }
        } finally {
          // Gentle 120ms pacing after each response so 2-core VPS stays smooth
          if (runningRef.current) {
            setTimeout(sendNextFrame, 120);
          }
        }
      };

      ws.onerror = () => {
        setError("ไม่สามารถเชื่อมต่อ WebSocket ได้ กรุณาตรวจสอบ API Key หรือสถานะ Backend");
      };

      ws.onclose = (ev) => {
        setWsConnected(false);
        if (ev.code === 4401) {
          setError("API Key ไม่ถูกต้อง หรือแพ็กเกจปัจจุบันไม่รองรับ Live Camera (ต้องเป็น Pro ขึ้นไป)");
          stopCamera();
        } else if (ev.code === 4402) {
          setError("โควตาประจำเดือนหมดแล้ว กรุณาอัปเกรดแพ็กเกจในหน้า Dashboard");
          stopCamera();
        }
      };
    } catch (err) {
      setError(
        err instanceof Error
          ? `ไม่สามารถเปิดกล้องได้: ${err.message}`
          : "ไม่สามารถเข้าถึงกล้องได้ กรุณาอนุญาตสิทธิ์กล้องในเบราว์เซอร์"
      );
      stopCamera();
    }
  }

  function exportCsv() {
    if (history.length === 0) return;
    const header = "time,track_id,plate_text,province_th,province_code,char_conf,province_conf";
    const rows = history.map(
      (h) =>
        `"${h.seen_at}",${h.track_id},"${h.plate_text}","${h.province_th}","${h.province_code}",${h.char_conf.toFixed(3)},${h.province_conf.toFixed(3)}`
    );
    const blob = new Blob(["\uFEFF" + [header, ...rows].join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `thaiplate-live-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Package Gate for Free / Starter users
  if (!allowVideo) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20">
        <Card className="text-center">
          <CardHeader className="items-center space-y-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-secondary text-foreground">
              <Lock className="h-5 w-5" />
            </span>
            <Badge variant="secondary">Pro & Business Feature</Badge>
            <CardTitle className="text-xl">Live Camera Scanner แบบ Real-Time</CardTitle>
            <CardDescription className="text-sm max-w-md">
              เปิดกล้องจากมือถือ แท็บเล็ต หรือโน้ตบุ๊กเพื่อตรวจจับป้ายทะเบียนไทย + จังหวัดแบบสด
              พร้อมบันทึกประวัติส่งออก CSV ได้ทันที (หักโควตาเฉพาะเมื่อเจอป้ายจริงเท่านั้น)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border border-border bg-background p-4 text-xs text-muted-foreground">
              แพ็กเกจปัจจุบันของคุณคือ{" "}
              <span className="font-semibold uppercase text-foreground">
                {profile?.package_slug || "free"}
              </span>{" "}
              — อัปเกรดเป็น <strong className="text-foreground">Pro (฿599/เดือน)</strong> เพื่อปลดล็อก
              Live Camera, Video API และ WebSocket
            </div>
            <div className="flex justify-center gap-2">
              <Link href="/dashboard?buy=pro" className={buttonVariants({ size: "lg" })}>
                อัปเกรดเป็น Pro
              </Link>
              <Link href="/dashboard" className={buttonVariants({ variant: "outline", size: "lg" })}>
                กลับ Dashboard
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 px-3 py-4 sm:space-y-6 sm:px-6 sm:py-8">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-base font-semibold tracking-tight text-foreground sm:text-xl">
              Live Camera
            </h1>
            <Badge
              variant="outline"
              className={cn(
                "gap-1.5 font-mono text-[10px]",
                wsConnected
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  : "text-muted-foreground"
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  wsConnected ? "bg-emerald-400 animate-pulse" : "bg-muted-foreground"
                )}
              />
              {wsConnected ? `LIVE · ${latencyMs.toFixed(0)}ms` : "OFFLINE"}
            </Badge>
          </div>
          <p className="hidden sm:block mt-1 text-xs text-muted-foreground">
            เปิดกล้องอ่านป้ายทะเบียนไทย + จังหวัดแบบ Real-Time · คิดโควตาเฉพาะเมื่อตรวจจับป้ายได้จริง
          </p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {quotaRemaining !== null && (
            <Badge variant="secondary" className="font-mono text-[11px]">
              โควตา: {quotaRemaining.toLocaleString()}
            </Badge>
          )}
          <Button
            variant="outline"
            size="xs"
            onClick={() => setShowKeyPanel((v) => !v)}
            className="h-8 gap-1.5"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{apiKey ? "เปลี่ยน Key" : "ใส่ API Key"}</span>
          </Button>
        </div>
      </div>

      {/* Collapsible API Key Bar (auto-hidden once saved so camera stays on top on mobile) */}
      {showKeyPanel && (
        <Card>
          <CardContent className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-end">
            <div className="w-full min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="live-key" className="text-xs flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                API Key (Pro / Business)
              </Label>
              <Input
                id="live-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="lpr_live_..."
                className="font-mono text-xs h-9 w-full"
                disabled={running}
              />
            </div>
            <Link
              href="/dashboard"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-9 w-full sm:w-auto")}
            >
              คัดลอกคีย์จาก Dashboard
            </Link>
          </CardContent>
        </Card>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTitle className="text-xs">แจ้งเตือน</AlertTitle>
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}

      {/* Main Split: Camera First on Mobile + Thumb-Friendly Control Bar */}
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-12">
        {/* Left: Video + Canvas Overlay + Touch Controls */}
        <Card className="min-w-0 lg:col-span-8 overflow-hidden">
          <CardContent className="p-0">
            <div className="relative aspect-[3/4] sm:aspect-video w-full bg-black flex items-center justify-center overflow-hidden">
              <video
                ref={videoRef}
                playsInline
                muted
                className="h-full w-full object-cover sm:object-contain"
              />
              <canvas
                ref={overlayRef}
                className="pointer-events-none absolute inset-0 h-full w-full"
              />
              <canvas ref={captureRef} className="hidden" />

              {/* Floating Camera Flip Button on Video (easy thumb tap) */}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  const next = facingMode === "environment" ? "user" : "environment";
                  setFacingMode(next);
                  if (running) startCamera(next);
                }}
                className="absolute right-3 top-3 z-10 h-9 gap-1.5 bg-background/80 backdrop-blur border border-border/80"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span className="text-xs">กล้อง{facingMode === "environment" ? "หลัง" : "หน้า"}</span>
              </Button>

              {!running && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/75 p-6 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border border-border bg-card">
                    <Radio className="h-5 w-5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">พร้อมสแกนป้ายทะเบียนสด</p>
                    <p className="mt-1 text-xs text-muted-foreground max-w-xs">
                      กดปุ่ม &quot;เปิดกล้อง&quot; ด้านล่างเพื่อเริ่มตรวจจับป้ายทะเบียนและจังหวัดแบบเรียลไทม์
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Big Thumb-Friendly Action Bar */}
            <div className="flex items-center gap-2 border-t border-border bg-card p-3">
              {running ? (
                <Button
                  variant="destructive"
                  className="h-11 flex-1 text-sm font-semibold"
                  onClick={stopCamera}
                >
                  <CameraOff className="h-4 w-4" /> หยุดกล้อง
                </Button>
              ) : (
                <Button
                  className="h-11 flex-1 text-sm font-semibold"
                  onClick={() => startCamera()}
                >
                  <Camera className="h-4 w-4" /> เปิดกล้องสแกนป้าย
                </Button>
              )}
            </div>

            {/* Live active detections strip */}
            {currentDets.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border bg-background/60 px-3 py-2.5">
                <span className="text-[11px] text-muted-foreground">เห็นตอนนี้:</span>
                {currentDets.map((d, i) => (
                  <Badge
                    key={i}
                    variant="outline"
                    className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  >
                    {d.plate_text || "..."} {d.province_th ? `· ${d.province_th}` : ""}
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Detected Plates Feed */}
        <Card className="lg:col-span-4 flex flex-col max-h-[560px]">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <div>
              <CardTitle className="text-sm">ป้ายทะเบียนที่อ่านได้ ({history.length})</CardTitle>
              <CardDescription className="text-xs">อัปเดตอัตโนมัติแบบเรียลไทม์</CardDescription>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon-xs"
                onClick={exportCsv}
                disabled={history.length === 0}
                title="ดาวน์โหลด CSV"
              >
                <Download className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setHistory([])}
                disabled={history.length === 0}
                title="ล้างรายการ"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </CardHeader>

          <Separator />

          <CardContent className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {history.length === 0 ? (
              <div className="flex h-full min-h-[200px] items-center justify-center text-center text-xs text-muted-foreground">
                เมื่อกล้องจับป้ายทะเบียนได้ รายการจะแสดงที่นี่ทันที
              </div>
            ) : (
              history.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background p-3"
                >
                  <div className="flex flex-col items-center justify-center rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-950 min-w-[105px]">
                    <span className="text-sm font-bold tracking-wide leading-tight">
                      {item.plate_text}
                    </span>
                    <span className="text-[10px] font-semibold text-zinc-700">
                      {item.province_th || "-"}
                    </span>
                  </div>
                  <div className="flex-1 text-right space-y-0.5">
                    <div className="font-mono text-[11px] text-muted-foreground">
                      {item.seen_at}
                    </div>
                    <div className="font-mono text-[11px] text-emerald-400">
                      {(item.char_conf * 100).toFixed(0)}%
                      {item.province_code ? ` · ${item.province_code}` : ""}
                    </div>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
