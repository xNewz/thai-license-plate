# คู่มือ Deploy เว็บขาย API ป้ายทะเบียนไทย ฟรี 100%

ระบบแบ่งเป็น 3 ส่วนที่ทำงานร่วมกันได้ฟรีทั้งหมด:
1. **Supabase** (Database + Auth + เก็บสลิป) — Free Tier
2. **Hugging Face Spaces** (FastAPI + 2-Stage YOLO Docker, ฟรี 2 vCPU / 16 GB RAM)
3. **Vercel** (Next.js Frontend + Dashboard + Admin Panel) — Free Hobby Tier

---

## ขั้นตอนที่ 1: ตั้งค่า Supabase (ฟรี)

1. สร้างโปรเจกต์ใหม่ที่ https://supabase.com
2. ไปที่ **SQL Editor** → กด New Query → คัดลอกเนื้อหาทั้งหมดในไฟล์ `supabase/schema.sql` วางแล้วกด **Run**
   - ระบบจะสร้างตาราง `packages`, `profiles`, `api_keys`, `slip_orders`, `usage_logs`, Storage bucket `slips`, RLS policies และฟังก์ชันอนุมัติสลิปให้อัตโนมัติ
3. ไปที่ **Project Settings → API** แล้วคัดลอกเก็บไว้ 3 ค่า:
   - `Project URL` (`SUPABASE_URL`)
   - `anon public` key (`NEXT_PUBLIC_SUPABASE_ANON_KEY`)
   - `service_role` key (`SUPABASE_SERVICE_ROLE_KEY` — ใช้เฉพาะฝั่ง FastAPI Backend เท่านั้น ห้ามใส่ใน Frontend)

---

## ขั้นตอนที่ 2: Deploy FastAPI + YOLO บน Hugging Face Spaces (ฟรี 16 GB RAM)

1. ไปที่ https://huggingface.co/new-space
2. ตั้งชื่อ Space เช่น `thai-license-plate-api`
   - **SDK**: เลือก **Docker** (Blank)
   - **Hardware**: **CPU basic · 2 vCPU · 16 GB RAM · FREE**
3. ไปที่แท็บ **Settings → Variables and secrets** ของ Space แล้วเพิ่ม Secrets:
   - `SUPABASE_URL` = URL ของ Supabase
   - `SUPABASE_SERVICE_ROLE_KEY` = service_role key ของ Supabase
4. Push โค้ดขึ้น Space (หรืออัปโหลดไฟล์ `Dockerfile`, `requirements.txt`, `download_models.py`, `api.py`, และโฟลเดอร์ `thai_alpr/`):
   ```bash
   git remote add hf https://huggingface.co/spaces/<YOUR_HF_USER>/thai-license-plate-api
   git push hf main
   ```
5. เมื่อ Build เสร็จจะได้ URL ของ Backend เช่น:
   `https://<YOUR_HF_USER>-thai-license-plate-api.hf.space`
   (ทดสอบเปิด `/health` หรือ `/docs` ได้ทันที)

---

## ขั้นตอนที่ 3: Deploy หน้าเว็บ Next.js บน Vercel (ฟรี)

1. Push โค้ดขึ้น GitHub (`https://github.com/xNewz/thai-license-plate`)
2. ไปที่ https://vercel.com/new → Import repo `thai-license-plate`
3. ตั้งค่า **Root Directory** เป็น `web`
4. เพิ่ม **Environment Variables** ใน Vercel:
   - `NEXT_PUBLIC_SUPABASE_URL` = URL ของ Supabase
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = anon key ของ Supabase
   - `NEXT_PUBLIC_API_URL` = URL ของ Hugging Face Space (เช่น `https://<YOUR_HF_USER>-thai-license-plate-api.hf.space`)
   - `NEXT_PUBLIC_PROMPTPAY_ID` = เบอร์พร้อมเพย์ (10 หลัก) หรือเลขบัตรประชาชน (13 หลัก) สำหรับรับเงิน
   - `NEXT_PUBLIC_PROMPTPAY_NAME` = ชื่อบัญชีที่จะแสดงใต้ QR
5. กด **Deploy**

---

## ขั้นตอนที่ 4: ตั้งค่าบัญชีตัวเองเป็น Admin (สำหรับอนุมัติสลิป)

1. สมัครสมาชิกบนหน้าเว็บของคุณ (`/login`) ด้วยอีเมลของคุณเอง
2. เปิด Supabase **SQL Editor** แล้วรันคำสั่งนี้:
   ```sql
   update public.profiles
   set role = 'admin'
   where email = 'your@email.com';
   ```
3. รีเฟรชหน้าเว็บ จะเห็นปุ่ม **Admin** ขึ้นบนแถบเมนู → กดเข้าไปตรวจสอบสลิปและกด **อนุมัติ & เติมโควตา** ได้ใน 1 คลิกครับ
