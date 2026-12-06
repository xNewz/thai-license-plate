#!/usr/bin/env python3
"""Export Thai ALPR YOLO .pt weights to optimized ONNX for fast CPU inference on VPS.

Usage:
    python export_onnx.py
"""

from pathlib import Path
from ultralytics import YOLO

EXPORTS = [
    ("models/plate_pose_detector.pt", 480),
    ("models/plate_detector.pt", 640),
    ("models/hurricane_plate_detector.pt", 480),
    ("models/sompote_plate_detector.pt", 480),
    ("models/plate_reader.pt", 480),
    ("models/plate_reader_v2.pt", 480),
]


def main() -> None:
    for pt_path, imgsz in EXPORTS:
        p = Path(pt_path)
        if not p.exists():
            print(f"[SKIP] {pt_path} not found")
            continue
        onnx_path = p.with_suffix(".onnx")
        if onnx_path.exists():
            print(f"[SKIP] {onnx_path} already exists")
            continue
        print(f"[EXPORT] {pt_path} -> {onnx_path} (imgsz={imgsz})")
        model = YOLO(str(p))
        model.export(format="onnx", imgsz=imgsz, simplify=False, dynamic=False)
    print("[DONE] All ONNX models ready for fast CPU inference!")


if __name__ == "__main__":
    main()
