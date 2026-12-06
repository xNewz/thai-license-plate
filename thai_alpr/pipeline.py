"""Real-time 2-Stage YOLO Thai License Plate Recognition Pipeline.

Stage 1: Thai License Plate Detection + ByteTrack multi-object tracking
Stage 2: 124-class YOLO Thai Character & Province Detector (no generic OCR)
Stage 3: Temporal confidence-weighted majority voting per track_id
"""

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import List, Optional, Tuple
import csv
import json
import cv2
import numpy as np
import torch
from ultralytics import YOLO

from .parser import RawSymbol, parse_plate_detections
from .tracker import PlateVoteTracker


@dataclass
class PlateDetection:
    track_id: int
    bbox: Tuple[int, int, int, int]  # (x1, y1, x2, y2)
    plate_conf: float
    plate_text: str
    province_th: str
    province_en: str
    province_code: str
    char_conf: float
    province_conf: float


def select_device(preferred: str = "auto") -> str:
    if preferred != "auto":
        return preferred
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


class ThaiALPRPipeline:
    """Two-stage YOLO Thai ALPR engine optimized for real-time video."""

    def __init__(
        self,
        detector_weights: str = "models/plate_detector.pt",
        reader_weights: str = "models/plate_reader.pt",
        device: str = "auto",
        plate_conf: float = 0.35,
        reader_conf: float = 0.25,
        plate_imgsz: int = 640,
        reader_imgsz: int = 640,
        crop_pad: float = 0.08,
        min_plate_width: int = 40,
        use_tracking: bool = True,
        read_interval: int = 3,
        locked_interval: int = 12,
        log_dir: Optional[str] = None,
    ):
        self.device = select_device(device)
        self.plate_conf = plate_conf
        self.reader_conf = reader_conf
        self.plate_imgsz = plate_imgsz
        self.reader_imgsz = reader_imgsz
        self.crop_pad = crop_pad
        self.min_plate_width = min_plate_width
        self.use_tracking = use_tracking
        self.read_interval = read_interval
        self.locked_interval = locked_interval

        self.detector = YOLO(detector_weights)
        self.reader = YOLO(reader_weights)
        self.vote_tracker = PlateVoteTracker(window_size=25)
        self.frame_idx = 0
        self.total_logged = 0

        # Optional CSV + JSONL + cropped plate logger
        self.log_dir = Path(log_dir) if log_dir else None
        self._csv_path: Optional[Path] = None
        self._jsonl_path: Optional[Path] = None
        self._crops_dir: Optional[Path] = None
        if self.log_dir:
            self.log_dir.mkdir(parents=True, exist_ok=True)
            self._crops_dir = self.log_dir / "crops"
            self._crops_dir.mkdir(exist_ok=True)
            self._csv_path = self.log_dir / "detections.csv"
            self._jsonl_path = self.log_dir / "detections.jsonl"
            if not self._csv_path.exists():
                with open(self._csv_path, "w", newline="", encoding="utf-8-sig") as f:
                    csv.writer(f).writerow([
                        "timestamp",
                        "frame",
                        "track_id",
                        "plate_text",
                        "province_th",
                        "province_en",
                        "province_code",
                        "char_conf",
                        "province_conf",
                        "plate_conf",
                        "crop_path",
                    ])

    def _crop_plate(self, frame: np.ndarray, x1: int, y1: int, x2: int, y2: int) -> np.ndarray:
        h, w = frame.shape[:2]
        pw = x2 - x1
        ph = y2 - y1
        pad_x = int(pw * self.crop_pad)
        pad_y = int(ph * self.crop_pad)
        cx1 = max(0, x1 - pad_x)
        cy1 = max(0, y1 - pad_y)
        cx2 = min(w, x2 + pad_x)
        cy2 = min(h, y2 + pad_y)
        crop = frame[cy1:cy2, cx1:cx2]
        # Upscale small crops slightly so Stage-2 YOLO resolves thin Thai vowels/provinces clearly
        if crop.size > 0 and crop.shape[1] < 220:
            scale = 220.0 / max(1, crop.shape[1])
            crop = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
        return crop

    def _read_crop(self, crop: np.ndarray):
        res = self.reader.predict(
            crop,
            conf=self.reader_conf,
            imgsz=self.reader_imgsz,
            device=self.device,
            verbose=False,
        )[0]
        symbols: List[RawSymbol] = []
        if res.boxes is not None and len(res.boxes) > 0:
            xyxy = res.boxes.xyxy.cpu().numpy()
            confs = res.boxes.conf.cpu().numpy()
            clss = res.boxes.cls.cpu().numpy().astype(int)
            for box, conf, cls_id in zip(xyxy, confs, clss):
                symbols.append(
                    RawSymbol(
                        class_name=self.reader.names[cls_id],
                        conf=float(conf),
                        x1=float(box[0]),
                        y1=float(box[1]),
                        x2=float(box[2]),
                        y2=float(box[3]),
                    )
                )
        ch, cw = crop.shape[:2]
        return parse_plate_detections(symbols, plate_width=float(cw), plate_height=float(ch))

    def _log_detection(self, det: PlateDetection, crop: np.ndarray) -> None:
        if not self.log_dir or not self._csv_path or not self._jsonl_path or not self._crops_dir:
            return
        ts = datetime.now().isoformat(timespec="seconds")
        safe_plate = det.plate_text.replace(" ", "_") or "unknown"
        crop_file = self._crops_dir / f"f{self.frame_idx}_id{det.track_id}_{safe_plate}.jpg"
        cv2.imwrite(str(crop_file), crop)

        row = {
            "timestamp": ts,
            "frame": self.frame_idx,
            "track_id": det.track_id,
            "plate_text": det.plate_text,
            "province_th": det.province_th,
            "province_en": det.province_en,
            "province_code": det.province_code,
            "char_conf": round(det.char_conf, 3),
            "province_conf": round(det.province_conf, 3),
            "plate_conf": round(det.plate_conf, 3),
            "crop_path": str(crop_file),
        }
        with open(self._csv_path, "a", newline="", encoding="utf-8-sig") as f:
            csv.writer(f).writerow(row.values())
        with open(self._jsonl_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
        self.total_logged += 1

    def process_frame(self, frame_bgr: np.ndarray) -> List[PlateDetection]:
        self.frame_idx += 1
        if self.use_tracking:
            results = self.detector.track(
                frame_bgr,
                persist=True,
                tracker="bytetrack.yaml",
                conf=self.plate_conf,
                imgsz=self.plate_imgsz,
                device=self.device,
                verbose=False,
            )[0]
        else:
            results = self.detector.predict(
                frame_bgr,
                conf=self.plate_conf,
                imgsz=self.plate_imgsz,
                device=self.device,
                verbose=False,
            )[0]

        detections: List[PlateDetection] = []
        if results.boxes is None or len(results.boxes) == 0:
            if self.frame_idx % 60 == 0:
                self.vote_tracker.cleanup(self.frame_idx)
            return detections

        xyxy = results.boxes.xyxy.cpu().numpy()
        confs = results.boxes.conf.cpu().numpy()
        ids = (
            results.boxes.id.cpu().numpy().astype(int)
            if results.boxes.id is not None
            else [-1] * len(xyxy)
        )

        for box, p_conf, tid in zip(xyxy, confs, ids):
            x1, y1, x2, y2 = map(int, box)
            if (x2 - x1) < self.min_plate_width:
                continue

            tid_int = int(tid)
            need_read = (not self.use_tracking) or self.vote_tracker.should_read(
                tid_int,
                self.frame_idx,
                read_interval=self.read_interval,
                locked_interval=self.locked_interval,
            )

            crop = None
            if need_read:
                crop = self._crop_plate(frame_bgr, x1, y1, x2, y2)
                if crop.size == 0:
                    continue
                parsed = self._read_crop(crop)
                smoothed = (
                    self.vote_tracker.update(tid_int, parsed, self.frame_idx)
                    if self.use_tracking
                    else parsed
                )
            else:
                smoothed, _ = self.vote_tracker.get_cached(tid_int)

            det = PlateDetection(
                track_id=tid_int,
                bbox=(x1, y1, x2, y2),
                plate_conf=float(p_conf),
                plate_text=smoothed.plate_text,
                province_th=smoothed.province_th,
                province_en=smoothed.province_en,
                province_code=smoothed.province_code,
                char_conf=smoothed.char_conf,
                province_conf=smoothed.province_conf,
            )
            detections.append(det)

            if self.log_dir:
                if self.use_tracking:
                    if self.vote_tracker.should_log(tid_int, min_votes=3):
                        if crop is None:
                            crop = self._crop_plate(frame_bgr, x1, y1, x2, y2)
                        self._log_detection(det, crop)
                elif det.plate_text:
                    if crop is None:
                        crop = self._crop_plate(frame_bgr, x1, y1, x2, y2)
                    self._log_detection(det, crop)

        if self.frame_idx % 60 == 0:
            self.vote_tracker.cleanup(self.frame_idx)

        return detections
