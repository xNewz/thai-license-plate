"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen,
  Camera,
  Car,
  CreditCard,
  LayoutDashboard,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
  const [email, setEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [packageSlug, setPackageSlug] = useState<string>("free");

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const sb = getSupabase();

    async function loadUser() {
      const { data } = await sb.auth.getUser();
      if (data.user) {
        setEmail(data.user.email ?? null);
        const { data: prof } = await sb
          .from("profiles")
          .select("role, package_slug")
          .eq("id", data.user.id)
          .single();
        setIsAdmin(prof?.role === "admin");
        setPackageSlug(prof?.package_slug || "free");
      } else {
        setEmail(null);
        setIsAdmin(false);
        setPackageSlug("free");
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

  const initials = email ? email.slice(0, 2).toUpperCase() : "U";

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
              href="/live"
              className={cn(
                "rounded-md px-3 py-1.5 transition-colors",
                pathname === "/live"
                  ? "text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Live Camera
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
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="บัญชีผู้ใช้"
                className="flex items-center gap-2 rounded-full p-0.5 outline-none ring-1 ring-border hover:ring-foreground/40 focus-visible:ring-2 focus-visible:ring-ring transition"
              >
                <Avatar className="h-8 w-8">
                  <AvatarFallback className="bg-secondary text-xs font-semibold text-foreground">
                    {initials}
                  </AvatarFallback>
                </Avatar>
              </DropdownMenuTrigger>

              <DropdownMenuContent align="end" sideOffset={8} className="w-60 p-1.5">
                <div className="flex items-center gap-2.5 px-2 py-2">
                  <Avatar className="h-8 w-8">
                    <AvatarFallback className="bg-secondary text-xs font-semibold text-foreground">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-foreground">{email}</p>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <Badge variant="secondary" className="h-4 px-1.5 font-mono text-[9px] uppercase">
                        {packageSlug}
                      </Badge>
                      {isAdmin && (
                        <Badge
                          variant="outline"
                          className="h-4 border-amber-500/40 bg-amber-500/10 px-1.5 text-[9px] text-amber-400"
                        >
                          Admin
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>

                <DropdownMenuSeparator />

                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => router.push("/dashboard")}>
                    <LayoutDashboard className="h-4 w-4 text-muted-foreground" />
                    Dashboard
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => router.push("/live")}>
                    <Camera className="h-4 w-4 text-muted-foreground" />
                    Live Camera
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => router.push("/dashboard?buy=pro")}>
                    <CreditCard className="h-4 w-4 text-muted-foreground" />
                    แพ็กเกจ & เติมเงิน
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => router.push("/docs")}>
                    <BookOpen className="h-4 w-4 text-muted-foreground" />
                    API Docs
                  </DropdownMenuItem>
                  {isAdmin && (
                    <DropdownMenuItem
                      onClick={() => router.push("/admin")}
                      className="text-amber-400 focus:text-amber-300"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      Admin Panel
                    </DropdownMenuItem>
                  )}
                </DropdownMenuGroup>

                <DropdownMenuSeparator />

                <DropdownMenuItem
                  onClick={handleLogout}
                  className="text-rose-400 focus:bg-rose-500/10 focus:text-rose-300"
                >
                  <LogOut className="h-4 w-4" />
                  ออกจากระบบ
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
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
