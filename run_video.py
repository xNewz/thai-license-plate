#!/usr/bin/env python3
"""Real-time Thai License Plate & Province Recognition CLI.

Examples:
    # Webcam (real-time)
    python run_video.py --source 0

    # Video file + save annotated output & CSV/JSON logs
    python run_video.py --source traffic.mp4 --save output.mp4 --log logs

    # Ultra-fast mode (uses YOLOv8n HurricaneOD plate detector)
    python run_video.py --source 0 --fast

    # RTSP IP camera
    python run_video.py --source rtsp://user:pass@192.168.1.10:554/stream

    # Single image test
    python run_video.py --source car.jpg --save result.jpg
"""

import argparse
from pathlib import Path
import time
import cv2

from thai_alpr.pipeline import ThaiALPRPipeline
from thai_alpr.renderer import ThaiPlateRenderer

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Real-time Thai License Plate & Province ALPR (2-Stage YOLO)")
    p.add_argument("--source", type=str, default="0", help="Webcam index (0), video path, RTSP URL, or image path")
    p.add_argument("--fast", action="store_true", help="Use YOLOv8n HurricaneOD detector for maximum FPS")
    p.add_argument("--detector", type=str, default=None, help="Custom Stage-1 plate detector .pt path")
    p.add_argument("--reader", type=str, default="models/plate_reader.pt", help="Stage-2 124-class char+province .pt path")
    p.add_argument("--device", type=str, default="auto", choices=["auto", "mps", "cuda", "cpu"], help="Inference device")
    p.add_argument("--conf", type=float, default=0.35, help="Plate detection confidence threshold")
    p.add_argument("--reader-conf", type=float, default=0.25, help="Character/province confidence threshold")
    p.add_argument("--imgsz", type=int, default=640, help="Stage-1 YOLO input size")
    p.add_argument("--save", type=str, default=None, help="Save annotated video (.mp4) or image (.jpg)")
    p.add_argument("--log", type=str, default="logs", help="Directory to save CSV/JSONL logs & cropped plates (empty to disable)")
    p.add_argument("--no-show", action="store_true", help="Run headless without opening an OpenCV window")
    return p.parse_args()


def main() -> None:
    args = parse_args()

    detector_path = args.detector or (
        "models/hurricane_plate_detector.pt" if args.fast else "models/plate_detector.pt"
    )
    src_path = Path(args.source)
    is_image = src_path.is_file() and src_path.suffix.lower() in IMAGE_EXTS

    pipeline = ThaiALPRPipeline(
        detector_weights=detector_path,
        reader_weights=args.reader,
        device=args.device,
        plate_conf=args.conf,
        reader_conf=args.reader_conf,
        plate_imgsz=args.imgsz,
        use_tracking=not is_image,
        log_dir=args.log if args.log else None,
    )
    renderer = ThaiPlateRenderer()

    print(f"[INFO] Device: {pipeline.device} | Detector: {detector_path} | Reader: {args.reader}")

    if is_image:
        img = cv2.imread(str(src_path))
        if img is None:
            raise FileNotFoundError(f"Cannot read image: {src_path}")
        t0 = time.perf_counter()
        dets = pipeline.process_frame(img)
        dt = max(1e-6, time.perf_counter() - t0)
        annotated = renderer.draw(img, dets, fps=1.0 / dt, device=pipeline.device, total_logged=len(dets))
        for d in dets:
            print(f"  -> Plate: {d.plate_text} | Province: {d.province_th} ({d.province_code}, {d.province_conf:.2f})")
        if args.save:
            cv2.imwrite(args.save, annotated)
            print(f"[INFO] Saved annotated image to {args.save}")
        if not args.no_show:
            cv2.imshow("Thai ALPR", annotated)
            cv2.waitKey(0)
            cv2.destroyAllWindows()
        return

    # Video / Webcam / RTSP stream
    source = int(args.source) if args.source.isdigit() else args.source
    cap = cv2.VideoCapture(source)
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video source: {args.source}")

    writer = None
    if args.save:
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        in_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        writer = cv2.VideoWriter(args.save, fourcc, in_fps, (w, h))

    fps_ema = 0.0
    frame_count = 0
    t_start = time.perf_counter()
    print("[INFO] Press 'q' to quit.")

    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break

            t0 = time.perf_counter()
            dets = pipeline.process_frame(frame)
            dt = max(1e-6, time.perf_counter() - t0)
            inst_fps = 1.0 / dt
            fps_ema = inst_fps if fps_ema == 0.0 else (0.85 * fps_ema + 0.15 * inst_fps)
            frame_count += 1

            annotated = renderer.draw(
                frame,
                dets,
                fps=fps_ema,
                device=pipeline.device,
                total_logged=pipeline.total_logged,
            )

            if writer is not None:
                writer.write(annotated)

            if not args.no_show:
                cv2.imshow("Thai ALPR (Real-Time YOLO)", annotated)
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    break
    finally:
        total_t = max(1e-6, time.perf_counter() - t_start)
        cap.release()
        if writer is not None:
            writer.release()
        if not args.no_show:
            cv2.destroyAllWindows()
        print(
            f"[DONE] Processed {frame_count} frames in {total_t:.2f}s "
            f"(avg {frame_count / total_t:.1f} FPS) | Logged plates: {pipeline.total_logged}"
        )


if __name__ == "__main__":
    main()
