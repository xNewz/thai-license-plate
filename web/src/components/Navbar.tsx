"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Car, LayoutDashboard, LogOut, ShieldCheck } from "lucide-react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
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
    <header className="sticky top-0 z-40 h-14 border-b border-border bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-semibold text-foreground">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-foreground text-background">
              <Car className="h-4 w-4" />
            </span>
            <span className="text-sm font-semibold tracking-tight">ThaiPlate API</span>
          </Link>

          <nav className="hidden md:flex items-center gap-1 text-sm">
            <Link
              href="/#playground"
              className="rounded-md px-3 py-1.5 text-muted-foreground hover:text-foreground transition-colors"
            >
              Playground
            </Link>
            <Link
              href="/#pricing"
              className="rounded-md px-3 py-1.5 text-muted-foreground hover:text-foreground transition-colors"
            >
              Pricing
            </Link>
            <Link
              href="/docs"
              className={cn(
                "rounded-md px-3 py-1.5 transition-colors",
                pathname === "/docs"
                  ? "text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Docs
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {email ? (
            <>
              <Link
                href="/dashboard"
                className={cn(
                  buttonVariants({
                    variant: pathname === "/dashboard" ? "secondary" : "ghost",
                    size: "sm",
                  })
                )}
              >
                <LayoutDashboard className="h-4 w-4" />
                Dashboard
              </Link>
              {isAdmin && (
                <Link
                  href="/admin"
                  className={cn(
                    buttonVariants({
                      variant: pathname === "/admin" ? "secondary" : "ghost",
                      size: "sm",
                    }),
                    "text-amber-400 hover:text-amber-300"
                  )}
                >
                  <ShieldCheck className="h-4 w-4" />
                  Admin
                </Link>
              )}
              <div className="hidden sm:block h-4 w-px bg-border mx-1" />
              <span className="hidden lg:inline text-xs text-muted-foreground max-w-[160px] truncate">
                {email}
              </span>
              <Button variant="ghost" size="icon-sm" onClick={handleLogout} title="ออกจากระบบ">
                <LogOut className="h-4 w-4" />
              </Button>
            </>
          ) : (
            <>
              <Link href="/login" className={buttonVariants({ variant: "ghost", size: "sm" })}>
                เข้าสู่ระบบ
              </Link>
              <Link href="/login" className={buttonVariants({ variant: "default", size: "sm" })}>
                เริ่มต้นฟรี
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
