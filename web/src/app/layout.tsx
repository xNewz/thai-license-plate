import type { Metadata } from "next";
import { IBM_Plex_Sans_Thai, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Navbar } from "@/components/Navbar";

const ibmThai = IBM_Plex_Sans_Thai({
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-thai",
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
    <html lang="th" className={`${ibmThai.variable} ${jetbrainsMono.variable} dark`}>
      <body className="min-h-screen bg-slate-950 font-sans text-slate-100 antialiased selection:bg-emerald-500/30 selection:text-emerald-200">
        <Navbar />
        <main>{children}</main>
      </body>
    </html>
  );
}
