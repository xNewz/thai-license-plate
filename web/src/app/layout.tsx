import type { Metadata } from "next";
import { Geist, IBM_Plex_Sans_Thai, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Navbar } from "@/components/Navbar";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import { cn } from "@/lib/utils";

const geist = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-geist",
});

const ibmThai = IBM_Plex_Sans_Thai({
  subsets: ["thai", "latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-thai",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-jetbrains",
});

export const metadata: Metadata = {
  title: "ThaiPlate API — ระบบอ่านป้ายทะเบียนไทย + จังหวัดแบบ Real-Time",
  description:
    "API ตรวจจับป้ายทะเบียนรถยนต์ไทยพร้อมอ่านหมวดอักษร ตัวเลข และจังหวัดด้วยระบบ AI เฉพาะทาง ไม่ใช้ OCR ทั่วไป",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="th"
      className={cn("dark", geist.variable, ibmThai.variable, jetbrainsMono.variable)}
    >
      <body className="min-h-screen overflow-x-hidden bg-background font-sans text-foreground antialiased">
        <Navbar />
        <main className="pb-20 md:pb-0">{children}</main>
        <MobileBottomNav />
      </body>
    </html>
  );
}
