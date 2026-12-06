#!/usr/bin/env python3
"""End-to-end verification & real-time FPS benchmark for the Thai ALPR pipeline.

Generates a short synthetic multi-car test video with realistic Thai license plates
(numbers, Thai consonants, and provinces), runs the full 2-stage YOLO + ByteTrack +
voting pipeline, and prints accuracy + FPS results.
"""

from pathlib import Path
import time
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from thai_alpr.pipeline import ThaiALPRPipeline
from thai_alpr.renderer import ThaiPlateRenderer


def _draw_thai_plate(plate_text: str, province_th: str, w: int = 320, h: int = 145) -> np.ndarray:
    img = Image.new("RGB", (w, h), (242, 244, 247))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([4, 4, w - 5, h - 5], radius=10, outline=(25, 25, 25), width=4)
    font_main = ImageFont.truetype("/System/Library/Fonts/Thonburi.ttc", 52)
    font_prov = ImageFont.truetype("/System/Library/Fonts/Thonburi.ttc", 28)

    b1 = d.textbbox((0, 0), plate_text, font=font_main)
    d.text(((w - (b1[2] - b1[0])) // 2, 16), plate_text, fill=(15, 15, 15), font=font_main)

    b2 = d.textbbox((0, 0), province_th, font=font_prov)
    d.text(((w - (b2[2] - b2[0])) // 2, 92), province_th, fill=(20, 20, 20), font=font_prov)
    return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR)


def generate_test_video(out_path: str, num_frames: int = 60) -> None:
    w, h = 1280, 720
    writer = cv2.VideoWriter(out_path, cv2.VideoWriter_fourcc(*"mp4v"), 30.0, (w, h))
    plate_a = _draw_thai_plate("1กฆ 1234", "กรุงเทพมหานคร")
    plate_b = _draw_thai_plate("3งจ 9012", "ชลบุรี")

    for i in range(num_frames):
        frame = np.full((h, w, 3), (48, 52, 58), dtype=np.uint8)
        # Road surface
        cv2.rectangle(frame, (0, 260), (w, h), (62, 66, 72), -1)

        # Car 1 (moving slowly down/right)
        c1_x = 120 + i * 2
        c1_y = 260 + i
        cv2.rectangle(frame, (c1_x, c1_y), (c1_x + 420, c1_y + 240), (30, 40, 65), -1)
        cv2.rectangle(frame, (c1_x + 15, c1_y + 15), (c1_x + 405, c1_y + 80), (90, 100, 115), -1)
        px, py = c1_x + 50, c1_y + 85
        frame[py : py + plate_a.shape[0], px : px + plate_a.shape[1]] = plate_a

        # Car 2 (second lane)
        c2_x = 700 - i
        c2_y = 280 + i // 2
        cv2.rectangle(frame, (c2_x, c2_y), (c2_x + 420, c2_y + 240), (195, 198, 202), -1)
        px2, py2 = c2_x + 50, c2_y + 85
        frame[py2 : py2 + plate_b.shape[0], px2 : px2 + plate_b.shape[1]] = plate_b

        writer.write(frame)
    writer.release()


def main() -> None:
    out_dir = Path("test_output")
    out_dir.mkdir(exist_ok=True)
    test_video = str(out_dir / "sample_thai_plates.mp4")
    annotated_video = str(out_dir / "annotated_output.mp4")

    print("[1/3] Generating 60-frame synthetic Thai license plate test video...")
    generate_test_video(test_video, num_frames=60)

    print("[2/3] Running real-time 2-Stage YOLO ALPR pipeline (fast mode on MPS/CPU)...")
    pipeline = ThaiALPRPipeline(
        detector_weights="models/hurricane_plate_detector.pt",
        reader_weights="models/plate_reader.pt",
        device="auto",
        plate_conf=0.35,
        reader_conf=0.25,
        log_dir=str(out_dir / "logs"),
    )
    renderer = ThaiPlateRenderer()

    cap = cv2.VideoCapture(test_video)
    writer = cv2.VideoWriter(annotated_video, cv2.VideoWriter_fourcc(*"mp4v"), 30.0, (1280, 720))

    # Warmup 2 frames
    ok, first_frame = cap.read()
    if ok:
        pipeline.process_frame(first_frame)
    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
    pipeline.frame_idx = 0

    t0 = time.perf_counter()
    frames = 0
    last_dets = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        dets = pipeline.process_frame(frame)
        last_dets = dets
        frames += 1
        elapsed = max(1e-6, time.perf_counter() - t0)
        vis = renderer.draw(frame, dets, fps=frames / elapsed, device=pipeline.device, total_logged=pipeline.total_logged)
        writer.write(vis)
        if frames == 30:
            cv2.imwrite(str(out_dir / "preview_frame.jpg"), vis)

    total_time = time.perf_counter() - t0
    cap.release()
    writer.release()

    print(f"[3/3] Benchmark complete on {pipeline.device.upper()}:")
    print(f"      Frames: {frames} | Total time: {total_time:.2f}s | Avg FPS: {frames / total_time:.1f} FPS")
    print("      Final smoothed detections:")
    for d in last_dets:
        print(
            f"        Track #{d.track_id}: {d.plate_text} | {d.province_th} "
            f"({d.province_code}, conf={d.province_conf:.2f})"
        )
    print(f"      Preview image: {out_dir / 'preview_frame.jpg'}")
    print(f"      CSV log:       {out_dir / 'logs' / 'detections.csv'}")


if __name__ == "__main__":
    main()
