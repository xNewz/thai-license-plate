import { createClient, SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/+$/, "");

export const PROMPTPAY_ID = process.env.NEXT_PUBLIC_PROMPTPAY_ID || "0812345678";
export const PROMPTPAY_NAME = process.env.NEXT_PUBLIC_PROMPTPAY_NAME || "ThaiPlate AI";

let _client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!_client) {
    _client = createClient(
      supabaseUrl || "https://placeholder.supabase.co",
      supabaseAnonKey || "placeholder-anon-key"
    );
  }
  return _client;
}

export interface PackageTier {
  slug: string;
  name: string;
  description: string;
  price_thb: number;
  quota_limit: number;
  rate_limit_per_min: number;
  allow_video: boolean;
  features: string[];
  sort_order: number;
}

export interface UserProfile {
  id: string;
  email: string;
  role: "user" | "admin";
  package_slug: string;
  quota_limit: number;
  quota_used: number;
  plan_expires_at: string | null;
  created_at: string;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
}

export interface SlipOrderRecord {
  id: string;
  user_id: string;
  package_slug: string;
  amount_thb: number;
  slip_url: string;
  note: string;
  status: "pending" | "approved" | "rejected";
  admin_note: string;
  created_at: string;
  reviewed_at: string | null;
  profiles?: { email: string } | null;
}

export interface UsageLogRecord {
  id: number;
  endpoint: string;
  plates_detected: number;
  inference_ms: number;
  status_code: number;
  created_at: string;
}

export interface DetectionHistoryRecord {
  id: string;
  user_id: string;
  filename: string;
  plate_text: string;
  province_th: string;
  province_code: string;
  char_conf: number;
  province_conf: number;
  plates_count: number;
  charged: number;
  inference_ms: number;
  detections: {
    plate_text: string;
    province_th: string;
    province_en: string;
    province_code: string;
    plate_conf: number;
    char_conf: number;
    province_conf: number;
    bbox: { x1: number; y1: number; x2: number; y2: number };
  }[];
  thumbnail_base64?: string | null;
  created_at: string;
}

export const DEFAULT_PACKAGES: PackageTier[] = [
  {
    slug: "free",
    name: "Free",
    description: "เริ่มต้นทดลองใช้งาน API ป้ายทะเบียนไทย",
    price_thb: 0,
    quota_limit: 100,
    rate_limit_per_min: 10,
    allow_video: false,
    features: [
      "100 requests / เดือน",
      "อ่านป้ายทะเบียน + จังหวัด 76 รหัส",
      "Image REST API",
      "Rate limit 10 req/นาที",
    ],
    sort_order: 1,
  },
  {
    slug: "starter",
    name: "Starter",
    description: "เหมาะสำหรับโปรเจกต์ขนาดเล็กและร้านค้า",
    price_thb: 199,
    quota_limit: 2000,
    rate_limit_per_min: 30,
    allow_video: false,
    features: [
      "2,000 requests / เดือน",
      "อ่านป้ายทะเบียน + จังหวัด 76 รหัส",
      "Image REST API + Annotated Image",
      "Rate limit 30 req/นาที",
    ],
    sort_order: 2,
  },
  {
    slug: "pro",
    name: "Pro",
    description: "สำหรับระบบลานจอดรถและแอปพลิเคชันจริง",
    price_thb: 599,
    quota_limit: 10000,
    rate_limit_per_min: 60,
    allow_video: true,
    features: [
      "10,000 requests / เดือน",
      "Image + Video + Real-time WebSocket API",
      "ByteTrack ติดตามป้ายข้ามเฟรม",
      "Rate limit 60 req/นาที",
    ],
    sort_order: 3,
  },
  {
    slug: "business",
    name: "Business",
    description: "รองรับทราฟฟิกสูงและกล้องหลายตัวพร้อมกัน",
    price_thb: 1490,
    quota_limit: 50000,
    rate_limit_per_min: 180,
    allow_video: true,
    features: [
      "50,000 requests / เดือน",
      "Image + Video + Real-time WebSocket API",
      "Priority Queue & Support",
      "Rate limit 180 req/นาที",
    ],
    sort_order: 4,
  },
];

/** Generate a cryptographically random API key and its SHA-256 hex digest in the browser. */
export async function generateApiKeyPair(): Promise<{
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
}> {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const rawKey = `lpr_live_${hex}`;
  const keyPrefix = rawKey.slice(0, 16) + "...";

  const encoded = new TextEncoder().encode(rawKey);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const keyHash = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");

  return { rawKey, keyPrefix, keyHash };
}
