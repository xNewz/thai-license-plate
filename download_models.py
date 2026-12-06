#!/usr/bin/env python3
"""Download pretrained Thai License Plate YOLO weights from Hugging Face."""

import os
import shutil
from huggingface_hub import hf_hub_download

MODELS = [
    ("tanawichsingpae/thai-license-plate-detector", "best.pt", "models/plate_detector.pt"),
    ("tanawichsingpae/thai-license-plate-ocr", "best.pt", "models/plate_reader.pt"),
    ("Rattatammanoon/hurricane-od-thai-plate-detector", "HurricaneOD_beta.pt", "models/hurricane_plate_detector.pt"),
]


def main() -> None:
    os.makedirs("models", exist_ok=True)
    for repo_id, filename, dst in MODELS:
        if os.path.exists(dst):
            print(f"[SKIP] {dst} already exists")
            continue
        print(f"[DOWNLOAD] {repo_id}/{filename} -> {dst}")
        cached = hf_hub_download(repo_id=repo_id, filename=filename)
        shutil.copy2(cached, dst)
    print("[DONE] All Thai ALPR models are ready in ./models/")


if __name__ == "__main__":
    main()
