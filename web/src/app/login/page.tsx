"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Car, Loader2 } from "lucide-react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setError("ยังไม่ได้ตั้งค่า NEXT_PUBLIC_SUPABASE_URL และ NEXT_PUBLIC_SUPABASE_ANON_KEY");
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const sb = getSupabase();
      if (mode === "login") {
        const { error: err } = await sb.auth.signInWithPassword({ email, password });
        if (err) throw err;
        router.push("/dashboard");
      } else {
        const { data, error: err } = await sb.auth.signUp({ email, password });
        if (err) throw err;
        if (data.session) {
          router.push("/dashboard");
        } else {
          setMessage("สมัครสมาชิกสำเร็จ! กรุณาเช็กอีเมลเพื่อยืนยันบัญชี แล้วกลับมาเข้าสู่ระบบ");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "เกิดข้อผิดพลาด");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-sm flex-col justify-center px-4 py-12">
      <div className="mb-6 flex flex-col items-center text-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-foreground text-background">
          <Car className="h-5 w-5" />
        </span>
        <h1 className="mt-4 text-xl font-semibold tracking-tight text-foreground">
          ยินดีต้อนรับสู่ ThaiPlate API
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          รับโควตาฟรีทันที 100 requests / เดือนหลังสมัครสมาชิก
        </p>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <Tabs value={mode} onValueChange={(v) => setMode(v as "login" | "signup")}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="login">เข้าสู่ระบบ</TabsTrigger>
              <TabsTrigger value="signup">สมัครสมาชิก</TabsTrigger>
            </TabsList>
          </Tabs>
          <CardTitle className="pt-3 text-base">
            {mode === "login" ? "ลงชื่อเข้าใช้บัญชีของคุณ" : "สร้างบัญชีนักพัฒนาใหม่"}
          </CardTitle>
          <CardDescription className="text-xs">
            {mode === "login"
              ? "กรอกอีเมลและรหัสผ่านเพื่อเข้าสู่หน้า Dashboard"
              : "กรอกอีเมลและตั้งรหัสผ่านอย่างน้อย 6 ตัวอักษร"}
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">อีเมล</Label>
              <Input
                id="email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">รหัสผ่าน</Label>
              <Input
                id="password"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}
            {message && (
              <Alert className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                <AlertDescription className="text-xs">{message}</AlertDescription>
              </Alert>
            )}

            <Button type="submit" disabled={loading} className="w-full h-9 font-medium">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {mode === "login" ? "เข้าสู่ระบบ" : "สร้างบัญชีฟรี"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
