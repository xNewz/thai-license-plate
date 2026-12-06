#!/usr/bin/env python3
"""Fine-tune the 124-class Thai License Plate Reader (YOLO) for motorcycles, tilt & IR.

Starts from pretrained `models/plate_reader.pt` so existing real-world car accuracy is
preserved while boosting 3-row Thai motorcycle plates, angled plates, red/taxi plates,
and nighttime IR grayscale plates.

Usage:
    # 1. Generate dataset first
    python training/generate_synthetic_thai_plates.py --num-train 3000 --num-val 300

    # 2. Fine-tune (auto-selects CUDA on Colab / MPS on Mac / CPU)
    python training/train_reader.py --epochs 40 --batch 16
"""

import argparse
from pathlib import Path
import shutil
import torch
from ultralytics import YOLO


def select_device(preferred: str = "auto") -> str:
    if preferred != "auto":
        return preferred
    if torch.cuda.is_available():
        return "0"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def main() -> None:
    p = argparse.ArgumentParser(description="Fine-tune 124-class Thai plate reader YOLO")
    p.add_argument("--weights", type=str, default="models/plate_reader.pt", help="Base pretrained .pt weights")
    p.add_argument("--data", type=str, default="training/dataset/data.yaml", help="Path to dataset data.yaml")
    p.add_argument("--epochs", type=int, default=40)
    p.add_argument("--batch", type=int, default=16)
    p.add_argument("--imgsz", type=int, default=640)
    p.add_argument("--lr0", type=float, default=0.001, help="Low LR for fine-tuning without catastrophic forgetting")
    p.add_argument("--device", type=str, default="auto")
    p.add_argument("--project", type=str, default="training/runs")
    p.add_argument("--name", type=str, default="thai_reader_v2")
    args = p.parse_args()

    device = select_device(args.device)
    print(f"[INFO] Fine-tuning {args.weights} on {args.data} | device={device} | epochs={args.epochs}")

    model = YOLO(args.weights)
    results = model.train(
        data=args.data,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        device=device,
        project=args.project,
        name=args.name,
        exist_ok=True,
        # Fine-tuning hyperparameters (gentle LR + rotation/perspective augmentation)
        lr0=args.lr0,
        lrf=0.05,
        cos_lr=True,
        warmup_epochs=2.0,
        degrees=14.0,
        translate=0.08,
        scale=0.35,
        shear=4.0,
        perspective=0.0004,
        fliplr=0.0,       # NEVER flip license plates horizontally!
        flipud=0.0,       # NEVER flip license plates vertically!
        mosaic=0.4,
        hsv_h=0.015,
        hsv_s=0.4,
        hsv_v=0.4,
        patience=12,
        workers=4,
    )

    best_pt = Path(results.save_dir) / "weights" / "best.pt"
    out_pt = Path("models/plate_reader_v2.pt")
    if best_pt.exists():
        shutil.copy2(best_pt, out_pt)
        print(f"[DONE] Fine-tuned model copied to: {out_pt}")
        print("[NEXT] To activate it, replace models/plate_reader.pt or set ALPR_READER=models/plate_reader_v2.pt")


if __name__ == "__main__":
    main()
