"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Car,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  X,
} from "lucide-react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

type AuthMode = "login" | "signup" | "forgot";

function evaluatePassword(pw: string) {
  const checks = {
    length: pw.length >= 8,
    alpha: /[a-zA-Z]/.test(pw),
    number: /\d/.test(pw),
    special: /[^a-zA-Z0-9]/.test(pw),
  };
  const score = Object.values(checks).filter(Boolean).length;
  const label =
    score <= 1 ? "อ่อน" : score === 2 ? "ปานกลาง" : score === 3 ? "ดี" : "แข็งแรงมาก";
  const color =
    score <= 1
      ? "bg-rose-500"
      : score === 2
      ? "bg-amber-500"
      : score === 3
      ? "bg-sky-500"
      : "bg-emerald-500";
  return { checks, score, label, color };
}

function translateAuthError(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes("invalid login credentials")) return "อีเมลหรือรหัสผ่านไม่ถูกต้อง";
  if (m.includes("email not confirmed")) return "กรุณายืนยันอีเมลในกล่องจดหมายของคุณก่อนเข้าสู่ระบบ";
  if (m.includes("already registered")) return "อีเมลนี้ถูกสมัครใช้งานแล้ว กรุณาเข้าสู่ระบบ";
  if (m.includes("rate limit")) return "ทำรายการถี่เกินไป กรุณารอสักครู่แล้วลองใหม่";
  return msg;
}

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(true);

  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Client-side brute-force protection (5 failed attempts -> 30s cooldown)
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutSec, setLockoutSec] = useState(0);

  useEffect(() => {
    if (lockoutSec <= 0) return;
    const t = setInterval(() => setLockoutSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [lockoutSec]);

  const pwStrength = useMemo(() => evaluatePassword(password), [password]);
  const passwordsMatch = confirmPassword === password;

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setMessage(null);
  }

  async function handleGoogleLogin() {
    if (!isSupabaseConfigured) {
      setError("ยังไม่ได้ตั้งค่า Supabase Environment Variables");
      return;
    }
    setOauthLoading(true);
    setError(null);
    try {
      const sb = getSupabase();
      const { error: err } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/dashboard`,
        },
      });
      if (err) throw err;
    } catch (err) {
      setError(
        err instanceof Error
          ? translateAuthError(err.message)
          : "ไม่สามารถเชื่อมต่อ Google Login ได้"
      );
      setOauthLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (lockoutSec > 0) return;
    if (!isSupabaseConfigured) {
      setError("ยังไม่ได้ตั้งค่า NEXT_PUBLIC_SUPABASE_URL และ NEXT_PUBLIC_SUPABASE_ANON_KEY");
      return;
    }

    setError(null);
    setMessage(null);

    if (mode === "signup") {
      if (!pwStrength.checks.length || !pwStrength.checks.alpha || !pwStrength.checks.number) {
        setError("รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร ประกอบด้วยตัวอักษรและตัวเลข");
        return;
      }
      if (!passwordsMatch) {
        setError("รหัสผ่านและยืนยันรหัสผ่านไม่ตรงกัน");
        return;
      }
      if (!acceptTerms) {
        setError("กรุณายอมรับเงื่อนไขการใช้งานก่อนสมัครสมาชิก");
        return;
      }
    }

    setLoading(true);
    try {
      const sb = getSupabase();

      if (mode === "forgot") {
        const { error: err } = await sb.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/dashboard`,
        });
        if (err) throw err;
        setMessage("ส่งลิงก์รีเซ็ตรหัสผ่านไปยังอีเมลของคุณแล้ว กรุณาตรวจสอบกล่องจดหมาย");
        return;
      }

      if (mode === "login") {
        const { error: err } = await sb.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (err) {
          const nextFails = failedAttempts + 1;
          setFailedAttempts(nextFails);
          if (nextFails >= 5) {
            setLockoutSec(30);
            setFailedAttempts(0);
          }
          throw err;
        }
        setFailedAttempts(0);
        router.push("/dashboard");
      } else {
        const { data, error: err } = await sb.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/dashboard`,
          },
        });
        if (err) throw err;
        if (data.session) {
          router.push("/dashboard");
        } else {
          setMessage("สมัครสมาชิกสำเร็จ! กรุณาเช็กอีเมลเพื่อกดยืนยันบัญชี แล้วกลับมาเข้าสู่ระบบ");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? translateAuthError(err.message) : "เกิดข้อผิดพลาด");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid min-h-[calc(100vh-3.5rem)] lg:grid-cols-2">
      {/* Left Brand & Security Showcase Panel (Desktop) */}
      <div className="relative hidden flex-col justify-between border-r border-border bg-card/40 bg-grid-subtle p-10 lg:flex xl:p-14">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(255,255,255,0.06),transparent_60%)]"
        />

        <div className="relative space-y-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-foreground text-background">
              <Car className="h-4 w-4" />
            </span>
            <span className="text-base font-semibold tracking-tight text-foreground">
              ThaiPlate API
            </span>
            <Badge variant="secondary" className="font-mono text-[10px]">
              v2.0
            </Badge>
          </div>

          <div className="max-w-md space-y-3 pt-6">
            <h2 className="text-3xl font-bold tracking-tight text-foreground leading-tight">
              เริ่มต้นใช้งาน API อ่านป้ายทะเบียนไทยอย่างปลอดภัย
            </h2>
            <p className="text-sm text-muted-foreground leading-relaxed">
              จัดการ API Key แยกตามโปรเจกต์ ดูสถิติและโควตาแบบเรียลไทม์ พร้อมระบบป้องกันความปลอดภัยระดับ
              Production
            </p>
          </div>

          <div className="max-w-md space-y-3 pt-4">
            {[
              {
                icon: KeyRound,
                title: "ระบบจัดการ API Key ที่ปลอดภัย",
                desc: "คีย์ทุกตัวถูกเข้ารหัสก่อนจัดเก็บ แสดงคีย์เต็มเพียงครั้งเดียวตอนสร้าง และยกเลิกได้ทันที",
              },
              {
                icon: ShieldCheck,
                title: "แยกข้อมูลลูกค้าแต่ละบัญชีอย่างสมบูรณ์",
                desc: "ควบคุมสิทธิ์การเข้าถึงข้อมูล ประวัติการใช้งาน และคีย์ของแต่ละบัญชีแยกจากกันอย่างเข้มงวด",
              },
              {
                icon: Lock,
                title: "ควบคุมโควตาและ Rate Limit อัตโนมัติ",
                desc: "ป้องกันการเรียกใช้งานผิดปกติและช่วยควบคุมค่าใช้จ่ายตามแพ็กเกจที่เลือก",
              },
            ].map((item) => (
              <div
                key={item.title}
                className="flex items-start gap-3 rounded-xl border border-border/80 bg-background/60 p-3.5 backdrop-blur"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-card text-foreground">
                  <item.icon className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-foreground">{item.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="relative flex items-center justify-between border-t border-border/70 pt-6 text-xs text-muted-foreground">
          <span>รับฟรีทันที 100 requests / เดือน</span>
          <span>ThaiPlate API</span>
        </div>
      </div>

      {/* Right Auth Form Panel */}
      <div className="flex items-center justify-center px-4 py-12 sm:px-6">
        <div className="w-full max-w-[410px] space-y-6">
          {/* Mobile Brand Header */}
          <div className="flex flex-col items-center text-center lg:hidden">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-foreground text-background">
              <Car className="h-5 w-5" />
            </span>
            <h1 className="mt-3 text-xl font-bold tracking-tight text-foreground">
              ThaiPlate API
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">
              รับโควตาฟรีทันที 100 requests / เดือน
            </p>
          </div>

          <Card className="border-border/80 shadow-xl shadow-black/20">
            <CardHeader className="space-y-4 pb-4">
              {mode === "forgot" ? (
                <div>
                  <button
                    type="button"
                    onClick={() => switchMode("login")}
                    className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" /> กลับไปหน้าเข้าสู่ระบบ
                  </button>
                  <CardTitle className="text-lg">รีเซ็ตรหัสผ่าน</CardTitle>
                  <CardDescription className="text-xs">
                    กรอกอีเมลที่ใช้สมัคร ระบบจะส่งลิงก์ตั้งรหัสผ่านใหม่ไปให้ทางอีเมล
                  </CardDescription>
                </div>
              ) : (
                <>
                  <Tabs value={mode} onValueChange={(v) => switchMode(v as AuthMode)}>
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="login">เข้าสู่ระบบ</TabsTrigger>
                      <TabsTrigger value="signup">สมัครสมาชิก</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <div>
                    <CardTitle className="text-lg">
                      {mode === "login" ? "ลงชื่อเข้าใช้บัญชีของคุณ" : "สร้างบัญชีนักพัฒนาใหม่"}
                    </CardTitle>
                    <CardDescription className="mt-1 text-xs">
                      {mode === "login"
                        ? "เข้าสู่ระบบเพื่อจัดการ API Keys และดูโควตาการใช้งาน"
                        : "เริ่มต้นฟรี 100 requests/เดือน ไม่ต้องผูกบัตรเครดิต"}
                    </CardDescription>
                  </div>
                </>
              )}
            </CardHeader>

            <CardContent className="space-y-5">
              {/* Google OAuth Button */}
              {mode !== "forgot" && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full h-9 gap-2 font-medium"
                    onClick={handleGoogleLogin}
                    disabled={oauthLoading || loading}
                  >
                    {oauthLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="currentColor"
                          d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.48-1.73 4.34-5.27 4.34-3.17 0-5.76-2.63-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.78 4.14 14.68 3.2 12.17 3.2 7.21 3.2 3.2 7.21 3.2 12.17s4.01 8.97 8.97 8.97c5.18 0 8.61-3.64 8.61-8.77 0-.59-.06-1.04-.14-1.27z"
                        />
                      </svg>
                    )}
                    ดำเนินการต่อด้วย Google
                  </Button>

                  <div className="relative">
                    <Separator />
                    <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-card px-2.5 text-[11px] text-muted-foreground">
                      หรือใช้อีเมล
                    </span>
                  </div>
                </>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="email">อีเมล</Label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="pl-9"
                    />
                  </div>
                </div>

                {mode !== "forgot" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="password">รหัสผ่าน</Label>
                      {mode === "login" && (
                        <button
                          type="button"
                          onClick={() => switchMode("forgot")}
                          className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                        >
                          ลืมรหัสผ่าน?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete={mode === "login" ? "current-password" : "new-password"}
                        required
                        minLength={mode === "signup" ? 8 : 6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === "signup" ? "อย่างน้อย 8 ตัวอักษร" : "••••••••"}
                        className="pl-9 pr-9"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? "ซ่อนรหัสผ่าน" : "แสดงรหัสผ่าน"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>

                    {/* Real-time Password Strength Meter on Sign Up */}
                    {mode === "signup" && password.length > 0 && (
                      <div className="space-y-2 pt-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-muted-foreground">ความปลอดภัยรหัสผ่าน</span>
                          <span className="font-medium text-foreground">{pwStrength.label}</span>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {[1, 2, 3, 4].map((lvl) => (
                            <div
                              key={lvl}
                              className={cn(
                                "h-1 rounded-full transition-colors",
                                pwStrength.score >= lvl ? pwStrength.color : "bg-secondary"
                              )}
                            />
                          ))}
                        </div>
                        <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                          {[
                            { ok: pwStrength.checks.length, text: "8 ตัวอักษรขึ้นไป" },
                            { ok: pwStrength.checks.alpha, text: "ตัวอักษร A–Z" },
                            { ok: pwStrength.checks.number, text: "ตัวเลข 0–9" },
                            { ok: pwStrength.checks.special, text: "อักขระพิเศษ (!@#)" },
                          ].map((c) => (
                            <span
                              key={c.text}
                              className={cn("inline-flex items-center gap-1", c.ok && "text-emerald-400")}
                            >
                              {c.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3 opacity-40" />}
                              {c.text}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {mode === "signup" && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="confirm-password">ยืนยันรหัสผ่าน</Label>
                      <Input
                        id="confirm-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="กรอกรหัสผ่านอีกครั้ง"
                      />
                      {confirmPassword.length > 0 && !passwordsMatch && (
                        <p className="text-[11px] text-rose-400">รหัสผ่านไม่ตรงกัน</p>
                      )}
                    </div>

                    <label className="flex items-start gap-2.5 text-xs text-muted-foreground cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={acceptTerms}
                        onChange={(e) => setAcceptTerms(e.target.checked)}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-border accent-foreground"
                      />
                      <span>
                        ฉันยอมรับเงื่อนไขการใช้งานและนโยบายความเป็นส่วนตัวของ ThaiPlate API
                      </span>
                    </label>
                  </>
                )}

                {lockoutSec > 0 && (
                  <Alert variant="destructive">
                    <AlertDescription className="text-xs">
                      กรอกรหัสผ่านผิดหลายครั้งเกินกำหนด กรุณารออีก {lockoutSec} วินาที
                    </AlertDescription>
                  </Alert>
                )}

                {error && lockoutSec === 0 && (
                  <Alert variant="destructive">
                    <AlertDescription className="text-xs">{error}</AlertDescription>
                  </Alert>
                )}

                {message && (
                  <Alert className="border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                    <AlertDescription className="text-xs">{message}</AlertDescription>
                  </Alert>
                )}

                <Button
                  type="submit"
                  disabled={loading || lockoutSec > 0}
                  className="w-full h-9 font-semibold"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  {mode === "login"
                    ? "เข้าสู่ระบบ"
                    : mode === "signup"
                    ? "สร้างบัญชีฟรี"
                    : "ส่งลิงก์รีเซ็ตรหัสผ่าน"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
