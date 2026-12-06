# Real-Time Thai License Plate & Province Recognition (2-Stage YOLO, No Generic OCR)

ระบบตรวจจับป้ายทะเบียนรถยนต์ไทยพร้อมอ่าน **หมวดอักษร ตัวเลข และจังหวัด** ผ่านวิดีโอแบบ **Real-Time** โดยใช้โมเดล Deep Learning (YOLO) เฉพาะทางสำหรับป้ายไทยทั้ง 2 ขั้นตอน **ไม่ใช้ OCR ทั่วไป** (เช่น Tesseract/EasyOCR) เพื่อความแม่นยำและความเร็วสูงสุด

## สถาปัตยกรรมระบบ (2-Stage Specialized YOLO)

1. **Stage 1 — Thai License Plate Detector + ByteTrack**
   - `models/plate_detector.pt` (`tanawichsingpae/thai-license-plate-detector`) — โมเดลความแม่นยำสูงสำหรับตรวจจับตำแหน่งป้ายทะเบียนไทย
   - `models/hurricane_plate_detector.pt` (`Rattatammanoon/hurricane-od-thai-plate-detector`) — โมเดล YOLOv8n ความเร็วสูง (`--fast`)
   - ใช้ **ByteTrack** ติดตามป้ายทะเบียนข้ามเฟรม (`track_id`)
2. **Stage 2 — 124-Class Thai Character & Province YOLO Detector**
   - `models/plate_reader.pt` (`tanawichsingpae/thai-license-plate-ocr`)
   - ตรวจจับ **ตัวเลข `0–9`**, **พยัญชนะไทย `ก–ฮ`**, และ **จังหวัดของไทย 76 รหัส (รวม กรุงเทพมหานคร, เบตง ฯลฯ)** เป็น Object Detection classes โดยตรงในรอบเดียว
3. **Stage 3 — Spatial Layout Parser + Temporal Majority Voting**
   - Class-agnostic NMS ตัดตัวอักษรซ้ำซ้อน
   - จัดเรียงแถวอัตโนมัติ (รองรับทั้งป้ายรถยนต์ 1 แถว และป้ายมอเตอร์ไซค์ 2 แถว)
   - โหวตผลลัพธ์แบบถ่วงน้ำหนักตาม confidence ข้ามหลายเฟรมต่อ `track_id` ลดอาการอ่านเพี้ยนจากภาพเบลอ/แสงสะท้อน

## การใช้งาน

```bash
source .venv/bin/activate

# 1. ทดสอบกับกล้องเว็บแคมแบบ Real-Time
python run_video.py --source 0

# 2. โหมดความเร็วสูงสุด (YOLOv8n HurricaneOD)
python run_video.py --source 0 --fast

# 3. รันกับไฟล์วิดีโอ พร้อมบันทึกวิดีโอผลลัพธ์และ Log (CSV + JSONL + ภาพป้าย)
python run_video.py --source your_video.mp4 --save output.mp4 --log logs

# 4. รันกับกล้องวงจรปิด RTSP
python run_video.py --source rtsp://user:pass@192.168.1.10:554/stream --fast

# 5. ทดสอบกับรูปภาพเดียว
python run_video.py --source car.jpg --save result.jpg

# 6. รันชุดทดสอบและวัดความเร็ว (FPS Benchmark)
python demo_test.py
```

## โครงสร้างไฟล์

- `thai_alpr/pipeline.py` — เอนจิน 2-Stage YOLO + ByteTrack + CSV/JSONL/Crop Logger
- `thai_alpr/mappings.py` — ตารางแปลงรหัสพยัญชนะ `A01–A44` และรหัสจังหวัดไทยทั้งหมด
- `thai_alpr/parser.py` — ตัวจัดเรียงตัวอักษรป้ายไทย (รถยนต์/มอเตอร์ไซค์/รถบรรทุก) + Class-agnostic NMS
- `thai_alpr/tracker.py` — Temporal Confidence-Weighted Majority Voting ต่อ `track_id`
- `thai_alpr/renderer.py` — วาดกรอบและตัวอักษรภาษาไทยบนเฟรมวิดีโอด้วย Pillow + Font ภาษาไทย
- `run_video.py` — CLI สำหรับกล้อง, วิดีโอ, RTSP และรูปภาพ
- `download_models.py` — สคริปต์ดาวน์โหลดโมเดลทั้งหมดจาก Hugging Face
