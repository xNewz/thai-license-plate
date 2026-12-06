import type { Metadata } from "next";
import { IBM_Plex_Sans_Thai, JetBrains_Mono, Geist } from "next/font/google";
import "./globals.css";
import { Navbar } from "@/components/Navbar";
import { cn } from "@/lib/utils";

const geist = Geist({subsets:['latin'],variable:'--font-sans'});

const ibmThai = IBM_Plex_Sans_Thai({
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "ThaiPlate API — ระบบอ่านป้ายทะเบียนไทย + จังหวัด (2-Stage YOLO)",
  description:
    "API ตรวจจับป้ายทะเบียนรถยนต์ไทยพร้อมอ่านหมวดอักษร ตัวเลข และจังหวัดด้วยโมเดล YOLO เฉพาะทาง ไม่ใช้ OCR ทั่วไป",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="th" className={cn("dark", ibmThai.variable, jetbrainsMono.variable, "font-sans", geist.variable)}>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        <Navbar />
        <main>{children}</main>
      </body>
    </html>
  );
}
