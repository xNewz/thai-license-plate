"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Car, KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";

export function Navbar() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const sb = getSupabase();

    async function loadUser() {
      const { data } = await sb.auth.getUser();
      if (data.user) {
        setEmail(data.user.email ?? null);
        const { data: prof } = await sb
          .from("profiles")
          .select("role")
          .eq("id", data.user.id)
          .single();
        setIsAdmin(prof?.role === "admin");
      } else {
        setEmail(null);
        setIsAdmin(false);
      }
    }

    loadUser();
    const { data: sub } = sb.auth.onAuthStateChange(() => {
      loadUser();
    });
    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  async function handleLogout() {
    await getSupabase().auth.signOut();
    setEmail(null);
    setIsAdmin(false);
    router.push("/");
  }

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 font-semibold text-white">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Car className="h-5 w-5" />
          </span>
          <span className="text-lg tracking-tight">
            ThaiPlate <span className="text-emerald-400">API</span>
          </span>
        </Link>

        <nav className="flex items-center gap-2 sm:gap-5 text-sm">
          <Link
            href="/#playground"
            className="hidden sm:inline text-slate-300 hover:text-white transition"
          >
            ทดลองใช้งาน
          </Link>
          <Link
            href="/#pricing"
            className="hidden sm:inline text-slate-300 hover:text-white transition"
          >
            แพ็กเกจราคา
          </Link>

          {email ? (
            <>
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 font-medium text-white hover:bg-slate-700 transition"
              >
                <KeyRound className="h-4 w-4 text-emerald-400" />
                Dashboard
              </Link>
              {isAdmin && (
                <Link
                  href="/admin"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-3 py-1.5 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25 transition"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Admin
                </Link>
              )}
              <button
                onClick={handleLogout}
                title={email}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </>
          ) : (
            <Link
              href="/login"
              className="rounded-lg bg-emerald-500 px-4 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400 transition"
            >
              เข้าสู่ระบบ / สมัครฟรี
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
