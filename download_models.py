#!/usr/bin/env python3
"""Download pretrained Thai License Plate YOLO weights from Hugging Face."""

import os
import shutil
from huggingface_hub import hf_hub_download

MODELS = [
    ("PrasannaBAImodel/license-plate-keypoint-detection", "model", "license_plate_keypoint.pt", "models/plate_pose_detector.pt"),
    ("tanawichsingpae/thai-license-plate-detector", "model", "best.pt", "models/plate_detector.pt"),
    ("tanawichsingpae/thai-license-plate-ocr", "model", "best.pt", "models/plate_reader.pt"),
    ("Rattatammanoon/hurricane-od-thai-plate-detector", "model", "HurricaneOD_beta.pt", "models/hurricane_plate_detector.pt"),
    ("Sompote/License_plate_V_2", "space", "detect_plate.pt", "models/sompote_plate_detector.pt"),
]


def main() -> None:
    os.makedirs("models", exist_ok=True)
    for repo_id, repo_type, filename, dst in MODELS:
        if os.path.exists(dst):
            print(f"[SKIP] {dst} already exists")
            continue
        print(f"[DOWNLOAD] {repo_id}/{filename} -> {dst}")
        cached = hf_hub_download(repo_id=repo_id, repo_type=repo_type, filename=filename)
        shutil.copy2(cached, dst)
    print("[DONE] All Thai ALPR models are ready in ./models/")


if __name__ == "__main__":
    main()
