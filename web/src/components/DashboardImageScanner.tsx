"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileJson,
  History,
  ImageIcon,
  KeyRound,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import {
  API_BASE_URL,
  DetectionHistoryRecord,
  getSupabase,
  isSupabaseConfigured,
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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface DetectItem {
  plate_text: string;
  province_th: string;
  province_en: string;
  province_code: string;
  plate_conf: number;
  char_conf: number;
  province_conf: number;
  bbox: { x1: number; y1: number; x2: number; y2: number };
}

export interface DetectResponse {
  count: number;
  inference_ms: number;
  device: string;
  charged: number;
  quota_remaining: number | null;
  detections: DetectItem[];
  annotated_image_base64?: string;
}

type QueueStatus = "pending" | "scanning" | "done" | "error";

interface QueueItem {
  id: string;
  file: File;
  previewUrl: string;
  status: QueueStatus;
  result?: DetectResponse;
  error?: string;
  scannedAt?: string;
}

interface DashboardImageScannerProps {
  profile: UserProfile;
  remaining: number;
  apiKey: string;
  onApiKeyChange: (val: string) => void;
  onOpenCreateKey: () => void;
  onQuotaChanged: () => void;
}

/** Downscale an annotated JPEG base64 string into a lightweight thumbnail (~12-20 KB) for history storage. */
async function createCompactThumbnail(base64Jpg?: string, maxWidth = 360): Promise<string | null> {
  if (!base64Jpg || typeof window === "undefined") return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.68);
        resolve(dataUrl.replace(/^data:image\/jpeg;base64,/, ""));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = `data:image/jpeg;base64,${base64Jpg}`;
  });
}

export function DashboardImageScanner({
  profile,
  remaining,
  apiKey,
  onApiKeyChange,
  onOpenCreateKey,
  onQuotaChanged,
}: DashboardImageScannerProps) {
  const [showKey, setShowKey] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [plateConf, setPlateConf] = useState(0.35);
  const [readerConf, setReaderConf] = useState(0.25);

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [inspectorView, setInspectorView] = useState<"annotated" | "original" | "json">("annotated");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isDragging, setIsDragging] = useState(false);

  // Persistent Detection History state
  const [historyList, setHistoryList] = useState<DetectionHistoryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyStorageMode, setHistoryStorageMode] = useState<"cloud" | "local">("cloud");
  const [tableTab, setTableTab] = useState<"history" | "session">("history");
  const [selectedHistory, setSelectedHistory] = useState<DetectionHistoryRecord | null>(null);

  const abortRef = useRef<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const localHistoryKey = `thaiplate_detection_history_${profile.id}`;

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    if (isSupabaseConfigured) {
      const sb = getSupabase();
      const { data, error } = await sb
        .from("detection_history")
        .select("*")
        .eq("user_id", profile.id)
        .order("created_at", { ascending: false })
        .limit(100);

      if (!error && data) {
        setHistoryStorageMode("cloud");
        setHistoryList(data as DetectionHistoryRecord[]);
        setLoadingHistory(false);
        return;
      }
    }

    // Fallback to browser localStorage if cloud table isn't created yet
    setHistoryStorageMode("local");
    try {
      const raw = typeof window !== "undefined" ? localStorage.getItem(localHistoryKey) : null;
      if (raw) {
        setHistoryList(JSON.parse(raw) as DetectionHistoryRecord[]);
      }
    } catch {
      // ignore parse errors
    }
    setLoadingHistory(false);
  }, [profile.id, localHistoryKey]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const persistHistoryEntry = useCallback(
    async (filename: string, data: DetectResponse) => {
      const primary = data.detections[0];
      const plateText =
        data.detections.map((d) => d.plate_text).filter(Boolean).join(", ") || "ไม่พบป้าย";
      const provinceTh =
        data.detections.map((d) => d.province_th).filter(Boolean).join(", ") || "";
      const provinceCode = primary?.province_code || "";
      const thumb = await createCompactThumbnail(data.annotated_image_base64, 360);

      const newRecord: DetectionHistoryRecord = {
        id:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        user_id: profile.id,
        filename,
        plate_text: plateText,
        province_th: provinceTh,
        province_code: provinceCode,
        char_conf: primary?.char_conf || 0,
        province_conf: primary?.province_conf || 0,
        plates_count: data.count,
        charged: data.charged || 0,
        inference_ms: data.inference_ms || 0,
        detections: data.detections,
        thumbnail_base64: thumb,
        created_at: new Date().toISOString(),
      };

      // Optimistically prepend to UI
      setHistoryList((prev) => {
        const next = [newRecord, ...prev].slice(0, 100);
        if (historyStorageMode === "local" && typeof window !== "undefined") {
          try {
            localStorage.setItem(localHistoryKey, JSON.stringify(next.slice(0, 40)));
          } catch {
            // quota exceeded in localStorage -> store without thumbnails
            try {
              const slim = next.slice(0, 40).map((r) => ({ ...r, thumbnail_base64: null }));
              localStorage.setItem(localHistoryKey, JSON.stringify(slim));
            } catch {
              // ignore
            }
          }
        }
        return next;
      });

      if (isSupabaseConfigured) {
        const sb = getSupabase();
        const { data: inserted, error } = await sb
          .from("detection_history")
          .insert({
            user_id: profile.id,
            filename: newRecord.filename,
            plate_text: newRecord.plate_text,
            province_th: newRecord.province_th,
            province_code: newRecord.province_code,
            char_conf: newRecord.char_conf,
            province_conf: newRecord.province_conf,
            plates_count: newRecord.plates_count,
            charged: newRecord.charged,
            inference_ms: newRecord.inference_ms,
            detections: newRecord.detections,
            thumbnail_base64: newRecord.thumbnail_base64,
          })
          .select("*")
          .single();

        if (!error && inserted) {
          setHistoryStorageMode("cloud");
          setHistoryList((prev) =>
            prev.map((r) => (r.id === newRecord.id ? (inserted as DetectionHistoryRecord) : r))
          );
        } else if (error) {
          // Table not created yet -> save to localStorage so it still persists
          setHistoryStorageMode("local");
          if (typeof window !== "undefined") {
            try {
              const existing = JSON.parse(
                localStorage.getItem(localHistoryKey) || "[]"
              ) as DetectionHistoryRecord[];
              localStorage.setItem(
                localHistoryKey,
                JSON.stringify([newRecord, ...existing].slice(0, 40))
              );
            } catch {
              // ignore
            }
          }
        }
      }
    },
    [profile.id, historyStorageMode, localHistoryKey]
  );

  async function deleteHistoryItem(id: string) {
    setHistoryList((prev) => {
      const next = prev.filter((r) => r.id !== id);
      if (historyStorageMode === "local" && typeof window !== "undefined") {
        localStorage.setItem(localHistoryKey, JSON.stringify(next));
      }
      return next;
    });
    if (selectedHistory?.id === id) setSelectedHistory(null);

    if (historyStorageMode === "cloud" && isSupabaseConfigured) {
      await getSupabase().from("detection_history").delete().eq("id", id);
    }
  }

  async function clearAllHistory() {
    if (!confirm("ต้องการลบประวัติการตรวจจับทั้งหมดหรือไม่?")) return;
    setHistoryList([]);
    setSelectedHistory(null);
    if (typeof window !== "undefined") {
      localStorage.removeItem(localHistoryKey);
    }
    if (historyStorageMode === "cloud" && isSupabaseConfigured) {
      await getSupabase().from("detection_history").delete().eq("user_id", profile.id);
    }
  }

  const addFiles = useCallback((files: FileList | File[]) => {
    const arr = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (arr.length === 0) return;

    const newItems: QueueItem[] = arr.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      status: "pending",
    }));

    setQueue((prev) => [...newItems, ...prev]);
    setSelectedId((cur) => cur || newItems[0].id);
    setGlobalError(null);
  }, []);

  // Support Ctrl+V / Cmd+V pasting screenshots or copied images directly
  useEffect(() => {
    function handlePaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) {
            const ext = f.type.split("/")[1] || "png";
            const named = new File([f], `pasted-${Date.now()}.${ext}`, { type: f.type });
            pastedFiles.push(named);
          }
        }
      }
      if (pastedFiles.length > 0) {
        addFiles(pastedFiles);
      }
    }
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [addFiles]);

  const selectedItem = useMemo(
    () => queue.find((q) => q.id === selectedId) || queue[0] || null,
    [queue, selectedId]
  );

  const stats = useMemo(() => {
    const doneItems = queue.filter((q) => q.status === "done" && q.result);
    const pendingCount = queue.filter((q) => q.status === "pending").length;
    const totalPlates = doneItems.reduce((acc, q) => acc + (q.result?.count || 0), 0);
    const totalCharged = doneItems.reduce((acc, q) => acc + (q.result?.charged || 0), 0);
    const avgMs =
      doneItems.length > 0
        ? doneItems.reduce((acc, q) => acc + (q.result?.inference_ms || 0), 0) / doneItems.length
        : 0;
    return {
      total: queue.length,
      done: doneItems.length,
      pending: pendingCount,
      totalPlates,
      totalCharged,
      avgMs,
    };
  }, [queue]);

  const scanOne = useCallback(
    async (item: QueueItem, key: string): Promise<{ ok: boolean; charged: number }> => {
      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: "scanning", error: undefined } : q))
      );
      setSelectedId(item.id);

      try {
        const form = new FormData();
        form.append("file", item.file);
        const url = `${API_BASE_URL}/detect/image?include_image=true&plate_conf=${plateConf.toFixed(
          2
        )}&reader_conf=${readerConf.toFixed(2)}`;

        const res = await fetch(url, {
          method: "POST",
          headers: { "X-API-Key": key },
          body: form,
        });

        if (!res.ok) {
          let errText = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson?.detail) errText = String(errJson.detail);
          } catch {
            const raw = await res.text();
            if (raw) errText = raw;
          }
          throw new Error(errText);
        }

        const data: DetectResponse = await res.json();
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? {
                  ...q,
                  status: "done",
                  result: data,
                  scannedAt: new Date().toLocaleTimeString("th-TH"),
                }
              : q
          )
        );
        // Save to persistent detection history (non-blocking)
        void persistHistoryEntry(item.file.name, data);
        return { ok: true, charged: data.charged || 0 };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "เชื่อมต่อ API ไม่สำเร็จ";
        setQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: "error", error: msg } : q))
        );
        return { ok: false, charged: 0 };
      }
    },
    [plateConf, readerConf]
  );

  async function runQueue(targetIds?: string[]) {
    const key = apiKey.trim();
    if (!key) {
      setGlobalError("กรุณากรอก X-API-Key ของคุณก่อนเริ่มสแกน (หรือกดปุ่มสร้างคีย์ใหม่)");
      return;
    }
    if (remaining <= 0) {
      setGlobalError("โควตาเดือนนี้หมดแล้ว กรุณาอัปเกรดแพ็กเกจเพื่อใช้งานต่อ");
      return;
    }

    const targets = targetIds
      ? queue.filter((q) => targetIds.includes(q.id))
      : queue.filter((q) => q.status === "pending" || q.status === "error");

    if (targets.length === 0) return;

    setGlobalError(null);
    setIsRunning(true);
    abortRef.current = false;

    let anyCharged = false;
    for (const item of targets) {
      if (abortRef.current) break;
      const res = await scanOne(item, key);
      if (res.charged > 0) anyCharged = true;
    }

    setIsRunning(false);
    if (anyCharged) {
      setTimeout(() => onQuotaChanged(), 350);
    }
  }

  function stopQueue() {
    abortRef.current = true;
  }

  function removeItem(id: string) {
    setQueue((prev) => {
      const target = prev.find((q) => q.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      const next = prev.filter((q) => q.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id || null);
      }
      return next;
    });
  }

  function clearQueue() {
    if (isRunning) return;
    queue.forEach((q) => URL.revokeObjectURL(q.previewUrl));
    setQueue([]);
    setSelectedId(null);
    setGlobalError(null);
  }

  function copyWithFeedback(text: string, keyId: string) {
    navigator.clipboard.writeText(text);
    setCopiedKey(keyId);
    setTimeout(() => setCopiedKey(null), 1500);
  }

  function downloadAnnotatedImage(item: QueueItem) {
    if (!item.result?.annotated_image_base64) return;
    const a = document.createElement("a");
    a.href = `data:image/jpeg;base64,${item.result.annotated_image_base64}`;
    const base = item.file.name.replace(/\.[^/.]+$/, "");
    a.download = `annotated_${base}.jpg`;
    a.click();
  }

  // Flattened results for the searchable table & exports
  const resultRows = useMemo(() => {
    const rows: {
      rowId: string;
      itemId: string;
      time: string;
      filename: string;
      plate: string;
      province: string;
      provinceCode: string;
      charConf: number;
      provConf: number;
      charged: number;
      ms: number;
    }[] = [];

    for (const item of queue) {
      if (item.status !== "done" || !item.result) continue;
      if (item.result.detections.length === 0) {
        rows.push({
          rowId: `${item.id}-empty`,
          itemId: item.id,
          time: item.scannedAt || "-",
          filename: item.file.name,
          plate: "ไม่พบป้าย",
          province: "-",
          provinceCode: "",
          charConf: 0,
          provConf: 0,
          charged: 0,
          ms: item.result.inference_ms,
        });
      } else {
        item.result.detections.forEach((d, i) => {
          rows.push({
            rowId: `${item.id}-${i}`,
            itemId: item.id,
            time: item.scannedAt || "-",
            filename: item.file.name,
            plate: d.plate_text || "-",
            province: d.province_th || "-",
            provinceCode: d.province_code || "",
            charConf: d.char_conf,
            provConf: d.province_conf,
            charged: i === 0 ? item.result!.charged : 0,
            ms: item.result!.inference_ms,
          });
        });
      }
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.plate.toLowerCase().includes(q) ||
        r.province.toLowerCase().includes(q) ||
        r.provinceCode.toLowerCase().includes(q) ||
        r.filename.toLowerCase().includes(q)
    );
  }, [queue, searchQuery]);

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return historyList;
    return historyList.filter(
      (r) =>
        r.plate_text.toLowerCase().includes(q) ||
        r.province_th.toLowerCase().includes(q) ||
        r.province_code.toLowerCase().includes(q) ||
        r.filename.toLowerCase().includes(q)
    );
  }, [historyList, searchQuery]);

  function exportCsv() {
    const isHistory = tableTab === "history";
    if (isHistory && filteredHistory.length === 0) return;
    if (!isHistory && resultRows.length === 0) return;

    const header = [
      "วัน-เวลา",
      "ไฟล์",
      "ทะเบียน",
      "จังหวัด",
      "รหัสจังหวัด",
      "ความมั่นใจอักษร (%)",
      "ความมั่นใจจังหวัด (%)",
      "หักโควตา",
      "เวลาประมวลผล (ms)",
    ];
    const lines = isHistory
      ? filteredHistory.map((r) => [
          `"${new Date(r.created_at).toLocaleString("th-TH")}"`,
          `"${r.filename.replace(/"/g, '""')}"`,
          `"${r.plate_text.replace(/"/g, '""')}"`,
          `"${(r.province_th || "-").replace(/"/g, '""')}"`,
          r.province_code || "",
          r.char_conf ? (r.char_conf * 100).toFixed(1) : "0",
          r.province_conf ? (r.province_conf * 100).toFixed(1) : "0",
          String(r.charged),
          r.inference_ms.toFixed(0),
        ])
      : resultRows.map((r) => [
          r.time,
          `"${r.filename.replace(/"/g, '""')}"`,
          `"${r.plate.replace(/"/g, '""')}"`,
          `"${r.province.replace(/"/g, '""')}"`,
          r.provinceCode,
          r.charConf ? (r.charConf * 100).toFixed(1) : "0",
          r.provConf ? (r.provConf * 100).toFixed(1) : "0",
          String(r.charged),
          r.ms.toFixed(0),
        ]);
    const csv = "\uFEFF" + [header.join(","), ...lines.map((l) => l.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `thaiplate-${isHistory ? "history" : "batch"}-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportJson() {
    const isHistory = tableTab === "history";
    const report = isHistory
      ? filteredHistory.map((r) => ({
          id: r.id,
          created_at: r.created_at,
          filename: r.filename,
          plate_text: r.plate_text,
          province_th: r.province_th,
          province_code: r.province_code,
          plates_count: r.plates_count,
          charged: r.charged,
          inference_ms: r.inference_ms,
          detections: r.detections,
        }))
      : queue
          .filter((q) => q.status === "done" && q.result)
          .map((q) => ({
            filename: q.file.name,
            scanned_at: q.scannedAt,
            count: q.result!.count,
            charged: q.result!.charged,
            inference_ms: q.result!.inference_ms,
            detections: q.result!.detections,
          }));
    if (report.length === 0) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `thaiplate-${isHistory ? "history" : "batch"}-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function copyAllPlates() {
    const plates =
      tableTab === "history"
        ? filteredHistory
            .filter((r) => r.plates_count > 0 && r.plate_text !== "ไม่พบป้าย")
            .map((r) => [r.plate_text, r.province_th].filter(Boolean).join(" "))
        : resultRows
            .filter((r) => r.plate !== "ไม่พบป้าย")
            .map((r) => [r.plate, r.province !== "-" ? r.province : ""].filter(Boolean).join(" "));
    if (plates.length === 0) return;
    copyWithFeedback(plates.join("\n"), "all-plates");
  }

  const batchProgress =
    stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;

  return (
    <div className="space-y-5">
      {/* Top Workstation Control Bar */}
      <Card>
        <CardContent className="pt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <ScanLine className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">
                    Batch Image Scanner
                  </h2>
                  <Badge variant="secondary" className="uppercase text-[10px] font-mono">
                    {profile.package_slug}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  อัปโหลดได้หลายรูปพร้อมกัน หรือกด Ctrl+V วางภาพ — หักโควตาเฉพาะภาพที่พบป้าย
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Badge variant="outline" className="font-mono text-xs py-1 px-2.5">
                โควตาคงเหลือ {remaining.toLocaleString()} req
              </Badge>
              <Button
                variant={showSettings ? "secondary" : "outline"}
                size="sm"
                onClick={() => setShowSettings((s) => !s)}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                ปรับความไว
              </Button>
            </div>
          </div>

          {/* API Key Input Row */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type={showKey ? "text" : "password"}
                value={apiKey}
                onChange={(e) => onApiKeyChange(e.target.value)}
                placeholder="วาง X-API-Key ของคุณ (lpr_live_...)"
                className="pl-9 pr-10 font-mono text-xs h-9"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                title={showKey ? "ซ่อนคีย์" : "แสดงคีย์"}
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <Button variant="outline" size="sm" onClick={onOpenCreateKey}>
              <Plus className="h-3.5 w-3.5" />
              สร้างคีย์ใหม่
            </Button>
          </div>

          {/* Collapsible Confidence Threshold Sliders */}
          {showSettings && (
            <div className="grid gap-4 rounded-lg border border-border bg-background/60 p-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">ความไวตรวจจับกรอบป้าย (Plate)</span>
                  <span className="font-mono text-muted-foreground">{plateConf.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.85}
                  step={0.05}
                  value={plateConf}
                  onChange={(e) => setPlateConf(parseFloat(e.target.value))}
                  className="w-full accent-primary cursor-pointer"
                />
                <p className="text-[11px] text-muted-foreground">
                  ลดค่าลง (เช่น 0.20) สำหรับภาพระยะไกลหรือแสงน้อย
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">ความไวอ่านตัวอักษร & จังหวัด (Reader)</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-muted-foreground">{readerConf.toFixed(2)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setPlateConf(0.35);
                        setReaderConf(0.25);
                      }}
                      className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                    >
                      <RotateCcw className="h-3 w-3" /> รีเซ็ต
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.75}
                  step={0.05}
                  value={readerConf}
                  onChange={(e) => setReaderConf(parseFloat(e.target.value))}
                  className="w-full accent-primary cursor-pointer"
                />
                <p className="text-[11px] text-muted-foreground">
                  ค่าแนะนำ 0.25 · ลดลงหากป้ายซีดหรือจังหวัดจางมาก
                </p>
              </div>
            </div>
          )}

          {globalError && (
            <Alert variant="destructive">
              <AlertTitle className="text-xs">ไม่สามารถเริ่มสแกนได้</AlertTitle>
              <AlertDescription className="text-xs">{globalError}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* Live Batch KPI Strip */}
      {queue.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-border bg-card px-4 py-3">
            <p className="text-[11px] text-muted-foreground">ความคืบหน้า</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-foreground">
              {stats.done} / {stats.total} <span className="text-xs font-normal text-muted-foreground">รูป</span>
            </p>
          </div>
          <div className="rounded-lg border border-border bg-card px-4 py-3">
            <p className="text-[11px] text-muted-foreground">ป้ายที่ตรวจพบ</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-emerald-500">
              {stats.totalPlates} <span className="text-xs font-normal text-muted-foreground">ป้าย</span>
            </p>
          </div>
          <div className="rounded-lg border border-border bg-card px-4 py-3">
            <p className="text-[11px] text-muted-foreground">ความเร็วเฉลี่ย</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-foreground">
              {stats.avgMs > 0 ? `${Math.round(stats.avgMs)} ms` : "—"}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-card px-4 py-3">
            <p className="text-[11px] text-muted-foreground">หักโควตารอบนี้</p>
            <p className="mt-0.5 font-mono text-lg font-bold text-foreground">
              {stats.totalCharged > 0 ? `-${stats.totalCharged}` : "0"}{" "}
              <span className="text-xs font-normal text-muted-foreground">req</span>
            </p>
          </div>
        </div>
      )}

      {/* Main 2-Column Workstation: Left = Multi-Upload & Queue, Right = Visual Inspector */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN (5 cols): Dropzone + Queue List */}
        <Card className="lg:col-span-5 flex flex-col">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <div>
              <CardTitle className="text-sm">คิวรูปภาพ ({queue.length})</CardTitle>
              <CardDescription className="text-xs">
                เลือกหลายไฟล์พร้อมกัน หรือกด Ctrl+V วางภาพได้ทันที
              </CardDescription>
            </div>
            {queue.length > 0 && (
              <Button
                variant="ghost"
                size="xs"
                onClick={clearQueue}
                disabled={isRunning}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
                ล้างคิว
              </Button>
            )}
          </CardHeader>

          <CardContent className="flex-1 flex flex-col gap-3">
            {/* Multi-File Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "cursor-pointer rounded-lg border border-dashed p-5 text-center transition-colors",
                isDragging
                  ? "border-primary bg-primary/5"
                  : "border-border bg-background/40 hover:border-foreground/40"
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-secondary mb-2">
                <Upload className="h-4 w-4 text-muted-foreground" />
              </div>
              <p className="text-xs font-medium text-foreground">
                ลากหลายรูปมาวาง หรือคลิกเลือกไฟล์
              </p>
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <ClipboardPaste className="h-3 w-3" /> รองรับ Ctrl+V / Cmd+V วางภาพจากคลิปบอร์ด
              </p>
            </div>

            {/* Batch Action Buttons + Progress */}
            {queue.length > 0 && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  {!isRunning ? (
                    <Button
                      className="flex-1"
                      size="sm"
                      onClick={() => runQueue()}
                      disabled={stats.pending === 0 && !queue.some((q) => q.status === "error")}
                    >
                      <Play className="h-3.5 w-3.5" />
                      {stats.pending > 0
                        ? `เริ่มสแกนทั้งหมด (${stats.pending} รูป)`
                        : queue.some((q) => q.status === "error")
                        ? "ลองสแกนรายการที่พลาดใหม่"
                        : "สแกนครบทั้งหมดแล้ว"}
                    </Button>
                  ) : (
                    <Button variant="destructive" className="flex-1" size="sm" onClick={stopQueue}>
                      <Square className="h-3.5 w-3.5" />
                      หยุดสแกน ({stats.done}/{stats.total})
                    </Button>
                  )}
                </div>
                {isRunning && <Progress value={batchProgress} className="h-1.5" />}
              </div>
            )}

            {/* Queue Items List */}
            {queue.length > 0 && (
              <div className="max-h-[380px] space-y-1.5 overflow-y-auto pr-1">
                {queue.map((item) => {
                  const isSel = selectedItem?.id === item.id;
                  const firstPlate = item.result?.detections?.[0];
                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        "group flex cursor-pointer items-center gap-2.5 rounded-lg border p-2 transition-colors",
                        isSel
                          ? "border-foreground/40 bg-secondary/70"
                          : "border-border bg-background/40 hover:bg-secondary/40"
                      )}
                    >
                      {/* Thumbnail */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="h-11 w-14 shrink-0 rounded object-cover border border-border bg-black/30"
                      />

                      {/* Info */}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-foreground">
                          {item.file.name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                          {item.status === "pending" && (
                            <span className="text-muted-foreground">รอสแกน</span>
                          )}
                          {item.status === "scanning" && (
                            <span className="inline-flex items-center gap-1 text-primary">
                              <Loader2 className="h-3 w-3 animate-spin" /> กำลังวิเคราะห์...
                            </span>
                          )}
                          {item.status === "done" && item.result && (
                            item.result.count > 0 ? (
                              <span className="inline-flex items-center gap-1 text-emerald-500 font-medium truncate">
                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                                {firstPlate?.plate_text}
                                {firstPlate?.province_th ? ` · ${firstPlate.province_th}` : ""}
                                {item.result.count > 1 ? ` (+${item.result.count - 1})` : ""}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">ไม่พบป้าย (0 req)</span>
                            )
                          )}
                          {item.status === "error" && (
                            <span className="inline-flex items-center gap-1 text-destructive truncate">
                              <XCircle className="h-3 w-3 shrink-0" /> {item.error}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Quick Rescan / Delete */}
                      <div className="flex shrink-0 items-center gap-1">
                        {item.status !== "scanning" && (
                          <button
                            type="button"
                            title="สแกนรูปนี้"
                            disabled={isRunning}
                            onClick={(e) => {
                              e.stopPropagation();
                              runQueue([item.id]);
                            }}
                            className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-40"
                          >
                            <Play className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          title="ลบออกจากคิว"
                          disabled={isRunning && item.status === "scanning"}
                          onClick={(e) => {
                            e.stopPropagation();
                            removeItem(item.id);
                          }}
                          className="rounded p-1 text-muted-foreground hover:bg-background hover:text-destructive disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* RIGHT COLUMN (7 cols): High-Detail Visual Inspector */}
        <Card className="lg:col-span-7 flex flex-col">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
            <div className="min-w-0">
              <CardTitle className="text-sm truncate">
                {selectedItem ? selectedItem.file.name : "ตัวตรวจสอบผลลัพธ์"}
              </CardTitle>
              <CardDescription className="text-xs">
                {selectedItem?.status === "done" && selectedItem.result
                  ? `พบ ${selectedItem.result.count} ป้าย · ${selectedItem.result.inference_ms.toFixed(
                      0
                    )} ms · ${
                      selectedItem.result.charged > 0
                        ? `หักโควตา -${selectedItem.result.charged}`
                        : "ไม่หักโควตา (0)"
                    }`
                  : selectedItem?.status === "scanning"
                  ? "กำลังประมวลผลด้วย AI Engine..."
                  : "เลือกรูปภาพทางซ้ายเพื่อดูผลลัพธ์อย่างละเอียด"}
              </CardDescription>
            </div>

            {selectedItem && (
              <div className="flex items-center gap-1.5">
                {selectedItem.result?.annotated_image_base64 && (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => downloadAnnotatedImage(selectedItem)}
                  >
                    <Download className="h-3 w-3" />
                    โหลดภาพตีกรอบ
                  </Button>
                )}
                <div className="flex items-center gap-0.5 rounded-md border border-border p-0.5">
                  {(
                    [
                      ["annotated", "ตีกรอบ"],
                      ["original", "ต้นฉบับ"],
                      ["json", "JSON"],
                    ] as const
                  ).map(([tab, label]) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setInspectorView(tab)}
                      className={cn(
                        "rounded px-2 py-1 text-[11px] font-medium transition-colors",
                        inspectorView === tab
                          ? "bg-secondary text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </CardHeader>

          <CardContent className="flex-1 flex flex-col gap-4">
            {!selectedItem ? (
              <div className="flex min-h-[340px] flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border/70 bg-background/30 p-8 text-center">
                <ImageIcon className="h-9 w-9 text-muted-foreground/40 mb-2.5" />
                <p className="text-sm font-medium text-foreground">พร้อมตรวจจับป้ายทะเบียน</p>
                <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                  ลากรูปหลายใบมาวางทางซ้าย หรือกด Ctrl+V วางภาพ แล้วกด &ldquo;เริ่มสแกนทั้งหมด&rdquo;
                </p>
              </div>
            ) : inspectorView === "json" ? (
              <div className="relative flex-1">
                {selectedItem.result ? (
                  <>
                    <Button
                      variant="outline"
                      size="xs"
                      className="absolute right-2.5 top-2.5 z-10"
                      onClick={() =>
                        copyWithFeedback(
                          JSON.stringify(
                            {
                              count: selectedItem.result!.count,
                              inference_ms: selectedItem.result!.inference_ms,
                              charged: selectedItem.result!.charged,
                              quota_remaining: selectedItem.result!.quota_remaining,
                              detections: selectedItem.result!.detections,
                            },
                            null,
                            2
                          ),
                          "inspector-json"
                        )
                      }
                    >
                      {copiedKey === "inspector-json" ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-500" /> คัดลอกแล้ว
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> คัดลอก JSON
                        </>
                      )}
                    </Button>
                    <pre className="max-h-[420px] overflow-auto rounded-lg border border-border bg-background p-4 font-mono text-[11px] leading-relaxed text-foreground">
                      {JSON.stringify(
                        {
                          count: selectedItem.result.count,
                          inference_ms: selectedItem.result.inference_ms,
                          charged: selectedItem.result.charged,
                          quota_remaining: selectedItem.result.quota_remaining,
                          detections: selectedItem.result.detections,
                        },
                        null,
                        2
                      )}
                    </pre>
                  </>
                ) : (
                  <div className="flex min-h-[300px] items-center justify-center rounded-lg border border-border bg-background/40 text-xs text-muted-foreground">
                    ยังไม่มีข้อมูล JSON — กดสแกนรูปนี้ก่อน
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Image Viewport */}
                <div className="relative overflow-hidden rounded-lg border border-border bg-black/50">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={
                      inspectorView === "annotated" && selectedItem.result?.annotated_image_base64
                        ? `data:image/jpeg;base64,${selectedItem.result.annotated_image_base64}`
                        : selectedItem.previewUrl
                    }
                    alt={selectedItem.file.name}
                    className="mx-auto max-h-80 w-full object-contain"
                  />
                  {selectedItem.status === "scanning" && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/50 backdrop-blur-[1px]">
                      <div className="flex items-center gap-2 rounded-full bg-background/90 px-4 py-2 text-xs font-medium text-foreground shadow-lg">
                        <Loader2 className="h-4 w-4 animate-spin text-primary" />
                        กำลังตรวจจับและอ่านป้ายทะเบียน...
                      </div>
                    </div>
                  )}
                </div>

                {/* Error Alert if failed */}
                {selectedItem.status === "error" && (
                  <Alert variant="destructive">
                    <AlertTitle className="text-xs">ตรวจจับไม่สำเร็จ</AlertTitle>
                    <AlertDescription className="text-xs">{selectedItem.error}</AlertDescription>
                  </Alert>
                )}

                {/* Pending CTA */}
                {selectedItem.status === "pending" && (
                  <div className="flex items-center justify-between rounded-lg border border-border bg-background/50 px-4 py-3">
                    <span className="text-xs text-muted-foreground">
                      รูปนี้ยังไม่ได้สแกน กดเพื่อวิเคราะห์ทันที
                    </span>
                    <Button
                      size="xs"
                      onClick={() => runQueue([selectedItem.id])}
                      disabled={isRunning}
                    >
                      <Play className="h-3 w-3" /> สแกนรูปนี้
                    </Button>
                  </div>
                )}

                {/* Realistic Thai License Plate Cards */}
                {selectedItem.status === "done" && selectedItem.result && (
                  selectedItem.result.detections.length === 0 ? (
                    <div className="rounded-lg border border-border bg-background/50 p-4 text-center text-xs text-muted-foreground">
                      ไม่พบป้ายทะเบียนในภาพนี้ — ระบบไม่หักโควตาของคุณ (ลองลดค่า &ldquo;ความไวตรวจจับกรอบป้าย&rdquo; หากป้ายอยู่ไกล)
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {selectedItem.result.detections.map((d, idx) => {
                        const copyText = [d.plate_text, d.province_th].filter(Boolean).join(" ");
                        const kId = `plate-${selectedItem.id}-${idx}`;
                        return (
                          <div
                            key={idx}
                            className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-background/70 p-3.5"
                          >
                            {/* Thai License Plate Visual Badge */}
                            <div className="flex items-start justify-between gap-2">
                              <div className="rounded-md border-2 border-foreground/80 bg-white px-3.5 py-1.5 text-center text-zinc-950 shadow-sm min-w-[136px]">
                                <div className="text-lg font-extrabold tracking-wider leading-tight">
                                  {d.plate_text || "—"}
                                </div>
                                <div className="text-[11px] font-semibold text-zinc-700 leading-tight mt-0.5">
                                  {d.province_th || "ไม่ระบุจังหวัด"}
                                </div>
                              </div>
                              <Button
                                variant="outline"
                                size="xs"
                                onClick={() => copyWithFeedback(copyText, kId)}
                              >
                                {copiedKey === kId ? (
                                  <>
                                    <Check className="h-3 w-3 text-emerald-500" /> คัดลอกแล้ว
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" /> คัดลอก
                                  </>
                                )}
                              </Button>
                            </div>

                            {/* Confidence Bars */}
                            <div className="space-y-1.5 text-[11px]">
                              <div className="flex items-center justify-between text-muted-foreground">
                                <span>ความมั่นใจอักษร</span>
                                <span className="font-mono text-foreground">
                                  {(d.char_conf * 100).toFixed(1)}%
                                </span>
                              </div>
                              <Progress value={Math.round(d.char_conf * 100)} className="h-1" />
                              <div className="flex items-center justify-between text-muted-foreground pt-0.5">
                                <span>
                                  จังหวัด {d.province_code ? `(${d.province_code})` : ""}
                                </span>
                                <span className="font-mono text-foreground">
                                  {d.province_code ? `${(d.province_conf * 100).toFixed(1)}%` : "—"}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Persistent Detection History & Session Results Table */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pb-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-0.5 rounded-md border border-border p-0.5">
                <button
                  type="button"
                  onClick={() => setTableTab("history")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors",
                    tableTab === "history"
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <History className="h-3.5 w-3.5" />
                  ประวัติการตรวจจับ ({historyList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTableTab("session")}
                  className={cn(
                    "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                    tableTab === "session"
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  ผลลัพธ์รอบนี้ ({resultRows.length})
                </button>
              </div>
              {tableTab === "history" && (
                <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">
                  {historyStorageMode === "cloud" ? "บันทึกบนคลาวด์อัตโนมัติ" : "บันทึกในเบราว์เซอร์"}
                </Badge>
              )}
            </div>
            <CardDescription className="text-xs">
              {tableTab === "history"
                ? "ประวัติการตรวจจับทั้งหมดจะถูกเก็บไว้โดยอัตโนมัติ คลิกที่แถวเพื่อดูภาพและรายละเอียด"
                : "รายการที่สแกนในคิวรอบนี้ คลิกที่แถวเพื่อเปิดดูภาพตีกรอบด้านบน"}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาทะเบียน / จังหวัด..."
                className="h-8 w-44 pl-8 text-xs"
              />
            </div>
            <Button variant="outline" size="xs" onClick={copyAllPlates}>
              {copiedKey === "all-plates" ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" /> คัดลอกแล้ว
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" /> คัดลอกทุกป้าย
                </>
              )}
            </Button>
            <Button variant="outline" size="xs" onClick={exportCsv}>
              <Download className="h-3.5 w-3.5" /> CSV
            </Button>
            <Button variant="outline" size="xs" onClick={exportJson}>
              <FileJson className="h-3.5 w-3.5" /> JSON
            </Button>
            {tableTab === "history" && (
              <>
                <Button variant="ghost" size="xs" onClick={loadHistory} disabled={loadingHistory}>
                  <RefreshCw className={cn("h-3.5 w-3.5", loadingHistory && "animate-spin")} />
                </Button>
                {historyList.length > 0 && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={clearAllHistory}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </>
            )}
          </div>
        </CardHeader>

        <CardContent>
          {tableTab === "history" ? (
            loadingHistory ? (
              <div className="flex items-center justify-center py-10 text-xs text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> กำลังโหลดประวัติการตรวจจับ...
              </div>
            ) : filteredHistory.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                {searchQuery
                  ? "ไม่พบรายการที่ตรงกับคำค้นหา"
                  : "ยังไม่มีประวัติการตรวจจับ เมื่อคุณสแกนรูปภาพ ระบบจะบันทึกประวัติไว้ที่นี่โดยอัตโนมัติ"}
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-16">ภาพ</TableHead>
                    <TableHead>วัน-เวลา</TableHead>
                    <TableHead>ทะเบียน</TableHead>
                    <TableHead>จังหวัด</TableHead>
                    <TableHead>ความมั่นใจ</TableHead>
                    <TableHead>โควตา</TableHead>
                    <TableHead>Latency</TableHead>
                    <TableHead className="text-right">จัดการ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="text-xs">
                  {filteredHistory.map((item) => (
                    <TableRow
                      key={item.id}
                      onClick={() => setSelectedHistory(item)}
                      className="cursor-pointer"
                    >
                      <TableCell>
                        {item.thumbnail_base64 ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={`data:image/jpeg;base64,${item.thumbnail_base64}`}
                            alt={item.filename}
                            className="h-9 w-12 rounded border border-border object-cover bg-black/30"
                          />
                        ) : (
                          <div className="flex h-9 w-12 items-center justify-center rounded border border-border bg-secondary/40 text-muted-foreground">
                            <ImageIcon className="h-3.5 w-3.5" />
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="font-mono text-[11px] text-foreground">
                          {new Date(item.created_at).toLocaleString("th-TH", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                        <div className="max-w-[140px] truncate text-[10px] text-muted-foreground">
                          {item.filename}
                        </div>
                      </TableCell>
                      <TableCell className="font-semibold text-foreground">
                        {item.plate_text}
                      </TableCell>
                      <TableCell>{item.province_th || "—"}</TableCell>
                      <TableCell className="font-mono text-muted-foreground">
                        {item.char_conf > 0 ? `${(item.char_conf * 100).toFixed(0)}%` : "—"}
                      </TableCell>
                      <TableCell className="font-mono">
                        {item.charged > 0 ? `-${item.charged}` : "0"}
                      </TableCell>
                      <TableCell className="font-mono text-muted-foreground">
                        {item.inference_ms.toFixed(0)} ms
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteHistoryItem(item.id);
                          }}
                          className="text-muted-foreground hover:text-destructive"
                          title="ลบรายการนี้"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          ) : resultRows.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              ยังไม่มีผลลัพธ์ในคิวรอบนี้
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>เวลา</TableHead>
                  <TableHead>ไฟล์</TableHead>
                  <TableHead>ทะเบียน</TableHead>
                  <TableHead>จังหวัด</TableHead>
                  <TableHead>ความมั่นใจ</TableHead>
                  <TableHead>โควตา</TableHead>
                  <TableHead className="text-right">Latency</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="text-xs">
                {resultRows.map((r) => (
                  <TableRow
                    key={r.rowId}
                    onClick={() => {
                      setSelectedId(r.itemId);
                      setInspectorView("annotated");
                    }}
                    className="cursor-pointer"
                  >
                    <TableCell className="font-mono text-muted-foreground">{r.time}</TableCell>
                    <TableCell className="max-w-[160px] truncate">{r.filename}</TableCell>
                    <TableCell className="font-semibold text-foreground">{r.plate}</TableCell>
                    <TableCell>{r.province}</TableCell>
                    <TableCell className="font-mono text-muted-foreground">
                      {r.charConf > 0 ? `${(r.charConf * 100).toFixed(0)}%` : "—"}
                    </TableCell>
                    <TableCell className="font-mono">
                      {r.charged > 0 ? `-${r.charged}` : "0"}
                    </TableCell>
                    <TableCell className="text-right font-mono text-muted-foreground">
                      {r.ms.toFixed(0)} ms
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Saved History Detail Modal */}
      <Dialog
        open={Boolean(selectedHistory)}
        onOpenChange={(open) => {
          if (!open) setSelectedHistory(null);
        }}
      >
        <DialogContent className="sm:max-w-xl">
          {selectedHistory && (
            <>
              <DialogHeader>
                <DialogTitle className="text-base truncate">
                  {selectedHistory.plate_text}
                  {selectedHistory.province_th ? ` · ${selectedHistory.province_th}` : ""}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {selectedHistory.filename} ·{" "}
                  {new Date(selectedHistory.created_at).toLocaleString("th-TH")} ·{" "}
                  {selectedHistory.inference_ms.toFixed(0)} ms
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                {selectedHistory.thumbnail_base64 && (
                  <div className="overflow-hidden rounded-lg border border-border bg-black/40">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`data:image/jpeg;base64,${selectedHistory.thumbnail_base64}`}
                      alt={selectedHistory.filename}
                      className="mx-auto max-h-64 w-full object-contain"
                    />
                  </div>
                )}

                {selectedHistory.detections && selectedHistory.detections.length > 0 && (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {selectedHistory.detections.map((d, idx) => {
                      const copyText = [d.plate_text, d.province_th].filter(Boolean).join(" ");
                      const kId = `hist-plate-${selectedHistory.id}-${idx}`;
                      return (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 p-3"
                        >
                          <div className="rounded border-2 border-foreground/80 bg-white px-3 py-1 text-center text-zinc-950">
                            <div className="text-base font-extrabold leading-tight">
                              {d.plate_text || "—"}
                            </div>
                            <div className="text-[10px] font-semibold text-zinc-700">
                              {d.province_th || "ไม่ระบุจังหวัด"}
                            </div>
                          </div>
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => copyWithFeedback(copyText, kId)}
                          >
                            {copiedKey === kId ? (
                              <Check className="h-3 w-3 text-emerald-500" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            คัดลอก
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <pre className="max-h-48 overflow-auto rounded-lg border border-border bg-background p-3 font-mono text-[11px] text-foreground">
                  {JSON.stringify(selectedHistory.detections, null, 2)}
                </pre>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
