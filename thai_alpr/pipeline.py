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
    warp_method: str = "bbox"
    corners: Optional[List[List[int]]] = None
    crop_bgr: Optional[np.ndarray] = None
    enhanced_bgr: Optional[np.ndarray] = None


def select_device(preferred: str = "auto") -> str:
    if preferred != "auto":
        return preferred
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def _resolve_weights(weights_path: str, device: str) -> Tuple[str, Optional[int], str]:
    """Prefer exported .onnx weights on CPU for 2-4x faster inference via onnxruntime."""
    p = Path(weights_path)
    task = "pose" if "pose" in p.stem else "detect"
    if device == "cpu" and p.suffix == ".pt":
        onnx_p = p.with_suffix(".onnx")
        if onnx_p.exists():
            if "plate_reader" in p.stem or (
                "plate_detector" in p.stem and "hurricane" not in p.stem and "sompote" not in p.stem
            ):
                return str(onnx_p), 640, task
            return str(onnx_p), 480, task
    return weights_path, None, task


def _order_corners(pts: np.ndarray) -> np.ndarray:
    """Order 4 arbitrary (x, y) points into [TL, TR, BR, BL]."""
    pts = np.asarray(pts, dtype=np.float32).reshape(4, 2)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).reshape(-1)
    tl = pts[np.argmin(s)]
    br = pts[np.argmax(s)]
    tr = pts[np.argmin(d)]
    bl = pts[np.argmax(d)]
    return np.array([tl, tr, br, bl], dtype=np.float32)


def _warp_from_corners(frame: np.ndarray, corners: np.ndarray, pad_ratio: float = 0.08) -> Optional[np.ndarray]:
    """Perspective-correct a tilted license plate using its 4 predicted corner keypoints."""
    if corners is None or len(corners) < 4:
        return None
    pts = _order_corners(corners[:4])
    tl, tr, br, bl = pts
    w_top = float(np.linalg.norm(tr - tl))
    w_bot = float(np.linalg.norm(br - bl))
    h_left = float(np.linalg.norm(bl - tl))
    h_right = float(np.linalg.norm(br - tr))
    w = int(max(w_top, w_bot))
    h = int(max(h_left, h_right))
    if w < 24 or h < 14:
        return None

    # Expand corners slightly outward along the plate plane so edge characters never clip
    center = pts.mean(axis=0)
    expanded = center + (pts - center) * (1.0 + pad_ratio * 1.4)

    if w < 280:
        scale = 280.0 / w
        w = int(w * scale)
        h = int(h * scale)

    dst = np.array(
        [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]],
        dtype=np.float32,
    )
    M = cv2.getPerspectiveTransform(expanded.astype(np.float32), dst)
    return cv2.warpPerspective(frame, M, (w, h), borderMode=cv2.BORDER_REPLICATE)


class ThaiALPRPipeline:
    """Two-stage YOLO Thai ALPR engine optimized for real-time video."""

    def __init__(
        self,
        detector_weights: str = "models/plate_detector.pt",
        reader_weights: str = "models/plate_reader.pt",
        fallback_detectors: Optional[List[str]] = None,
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
        self.crop_pad = crop_pad
        self.min_plate_width = min_plate_width
        self.use_tracking = use_tracking
        self.read_interval = read_interval
        self.locked_interval = locked_interval

        det_resolved, det_onnx_sz, det_task = _resolve_weights(detector_weights, self.device)
        read_resolved, read_onnx_sz, _ = _resolve_weights(reader_weights, self.device)
        self.plate_imgsz = det_onnx_sz or plate_imgsz
        self.reader_imgsz = read_onnx_sz or reader_imgsz
        self.detector_weights_loaded = det_resolved
        self.reader_weights_loaded = read_resolved
        self.detector_task = det_task

        self.detector = YOLO(det_resolved, task=det_task)
        self.reader = YOLO(read_resolved, task="detect")
        # Optional fallback plate detectors (used ONLY when primary finds 0 plates, e.g. macro close-ups)
        default_fallbacks = [
            "models/plate_detector.pt",
            "models/sompote_plate_detector.pt",
            "models/hurricane_plate_detector.pt",
        ]
        fb_paths = fallback_detectors if fallback_detectors is not None else default_fallbacks
        self.fallback_detectors: List[Tuple[YOLO, int]] = []
        for fp in fb_paths:
            if fp != detector_weights and Path(fp).exists():
                fb_resolved, fb_sz, fb_task = _resolve_weights(fp, self.device)
                self.fallback_detectors.append((YOLO(fb_resolved, task=fb_task), fb_sz or self.plate_imgsz))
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

    def _run_reader_symbols(self, crop: np.ndarray, conf_override: Optional[float] = None) -> List[RawSymbol]:
        res = self.reader.predict(
            crop,
            conf=conf_override if conf_override is not None else self.reader_conf,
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
        return symbols

    @staticmethod
    def _rotate_crop(crop: np.ndarray, angle_deg: float) -> np.ndarray:
        h, w = crop.shape[:2]
        M = cv2.getRotationMatrix2D((w * 0.5, h * 0.5), angle_deg, 1.0)
        return cv2.warpAffine(crop, M, (w, h), borderMode=cv2.BORDER_REPLICATE)

    @staticmethod
    def _enhance_faded(crop: np.ndarray) -> np.ndarray:
        """Boost local contrast (LAB CLAHE + Unsharp Mask) to recover faded/dark province text."""
        lab = cv2.cvtColor(crop, cv2.COLOR_BGR2LAB)
        l_ch, a_ch, b_ch = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=3.5, tileGridSize=(6, 6))
        merged = cv2.cvtColor(cv2.merge([clahe.apply(l_ch), a_ch, b_ch]), cv2.COLOR_LAB2BGR)
        blur = cv2.GaussianBlur(merged, (0, 0), 1.5)
        return cv2.addWeighted(merged, 1.8, blur, -0.8, 0)

    def _read_crop_single(self, crop: np.ndarray):
        ch, cw = crop.shape[:2]
        symbols = self._run_reader_symbols(crop)

        # Detect Thai 3-row motorcycle plate:
        # Either square/tall crop (cw/ch < 1.6) with province in middle row
        from .mappings import is_province_class

        prov_syms = [s for s in symbols if is_province_class(s.class_name)]
        best_prov = max(prov_syms, key=lambda s: s.conf) if prov_syms else None
        is_moto_layout = (
            best_prov is not None
            and (cw / max(1, ch) < 1.6)
            and (0.20 <= best_prov.cy / max(1, ch) <= 0.68)
        )

        if is_moto_layout and best_prov is not None:
            py1 = int(best_prov.y1)
            py2 = int(best_prov.y2)
            ph = max(12, py2 - py1)

            # 1. Top row (prefix above province): compare full-crop top symbols vs isolated top strip
            full_top_syms = [
                RawSymbol(
                    class_name=s.class_name,
                    conf=s.conf,
                    x1=s.x1,
                    y1=float(ch * 0.10),
                    x2=s.x2,
                    y2=float(ch * 0.30),
                )
                for s in symbols
                if (not is_province_class(s.class_name)) and s.cy < py1 + ph * 0.15
            ]

            top_y2 = min(ch, py1 + int(ph * 0.25))
            top_strip = crop[0:top_y2, :]
            strip_top_syms: List[RawSymbol] = []
            if top_strip.size > 0 and top_strip.shape[0] >= 12:
                pad_b = int(top_strip.shape[0] * 0.45)
                pad_t = int(top_strip.shape[0] * 0.15)
                pad_x = max(20, int(top_strip.shape[1] * 0.14))
                top_padded = cv2.copyMakeBorder(
                    top_strip, pad_t, pad_b, pad_x, pad_x, cv2.BORDER_CONSTANT, value=(235, 235, 235)
                )
                raw_top = self._run_reader_symbols(top_padded, conf_override=max(0.20, self.reader_conf))
                for s in raw_top:
                    if not is_province_class(s.class_name):
                        strip_top_syms.append(
                            RawSymbol(
                                class_name=s.class_name,
                                conf=s.conf,
                                x1=s.x1,
                                y1=float(ch * 0.10),
                                x2=s.x2,
                                y2=float(ch * 0.30),
                            )
                        )

            score_full_top = sum(s.conf for s in full_top_syms)
            score_strip_top = sum(s.conf for s in strip_top_syms)
            top_syms = full_top_syms if score_full_top >= score_strip_top else strip_top_syms

            # 2. Bottom row (digits below province): compare full-crop bottom vs isolated bottom strip
            full_bot_syms = [
                RawSymbol(
                    class_name=s.class_name,
                    conf=s.conf,
                    x1=s.x1,
                    y1=float(ch * 0.65),
                    x2=s.x2,
                    y2=float(ch * 0.88),
                )
                for s in symbols
                if s.class_name.isdigit() and s.cy > py2 - ph * 0.15
            ]

            bot_y1 = max(0, py2 - int(ph * 0.15))
            bot_y2 = min(ch, py2 + int(ph * 2.3))
            bot_strip = crop[bot_y1:bot_y2, :]
            strip_bot_syms: List[RawSymbol] = []
            if bot_strip.size > 0 and bot_strip.shape[0] >= 12:
                pad_b = int(bot_strip.shape[0] * 0.45)
                pad_t = int(bot_strip.shape[0] * 0.15)
                pad_x = max(20, int(bot_strip.shape[1] * 0.14))
                bot_padded = cv2.copyMakeBorder(
                    bot_strip, pad_t, pad_b, pad_x, pad_x, cv2.BORDER_CONSTANT, value=(235, 235, 235)
                )
                raw_bot = self._run_reader_symbols(bot_padded, conf_override=max(0.18, self.reader_conf - 0.05))
                for s in raw_bot:
                    if s.class_name.isdigit():
                        strip_bot_syms.append(
                            RawSymbol(
                                class_name=s.class_name,
                                conf=s.conf,
                                x1=s.x1,
                                y1=float(ch * 0.65),
                                x2=s.x2,
                                y2=float(ch * 0.88),
                            )
                        )

            score_full_bot = sum(s.conf for s in full_bot_syms)
            score_strip_bot = sum(s.conf for s in strip_bot_syms)
            bot_syms = strip_bot_syms if score_strip_bot >= score_full_bot else full_bot_syms

            if top_syms and bot_syms:
                combined = top_syms + bot_syms + [best_prov]
                return parse_plate_detections(combined, plate_width=float(cw), plate_height=float(ch))

        return parse_plate_detections(symbols, plate_width=float(cw), plate_height=float(ch))

    def _read_crop(self, crop: np.ndarray):
        ch, cw = crop.shape[:2]
        best = self._read_crop_single(crop)

        # Smart tilt-recovery ONLY for angled/square motorcycle plates with incomplete reads
        # On CPU, trigger only when severely incomplete (< 4 chars) to keep latency low
        min_chars_for_tilt = 4 if self.device == "cpu" else 6
        if (cw / max(1, ch) < 1.65) and (best.char_count < min_chars_for_tilt or (self.device != "cpu" and best.char_conf < 0.72)):
            best_score = best.char_count * best.char_conf + (0.5 if best.province_code else 0.0)
            for angle in (-11.0, 11.0):
                cand = self._read_crop_single(self._rotate_crop(crop, angle))
                cand_score = cand.char_count * cand.char_conf + (0.5 if cand.province_code else 0.0)
                if cand_score > best_score:
                    best = cand
                    best_score = cand_score

        # Province recovery for faded / dark / weathered plates via LAB CLAHE + sharpening
        enhanced_used = None
        if not best.province_code:
            from .mappings import decode_province, is_province_class

            enh = self._enhance_faded(crop)
            enh_syms = self._run_reader_symbols(enh, conf_override=0.20)
            enh_provs = [s for s in enh_syms if is_province_class(s.class_name)]
            if enh_provs:
                top_p = max(enh_provs, key=lambda s: s.conf)
                p_th, p_en = decode_province(top_p.class_name)
                best.province_code = top_p.class_name
                best.province_th = p_th
                best.province_en = p_en
                best.province_conf = top_p.conf
                enhanced_used = enh

        return best, enhanced_used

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

    def process_frame(self, frame_bgr: np.ndarray, return_debug: bool = False) -> List[PlateDetection]:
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
        if (results.boxes is None or len(results.boxes) == 0) and self.fallback_detectors:
            # Try fallback detectors (e.g. Sompote / HurricaneOD) for angled motorcycle plates
            for fb, fb_imgsz in self.fallback_detectors:
                fb_res = fb.predict(
                    frame_bgr,
                    conf=max(0.25, self.plate_conf - 0.05),
                    imgsz=fb_imgsz,
                    device=self.device,
                    verbose=False,
                )[0]
                if fb_res.boxes is not None and len(fb_res.boxes) > 0:
                    results = fb_res
                    break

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
        kpts_all = (
            results.keypoints.xy.cpu().numpy()
            if getattr(results, "keypoints", None) is not None and results.keypoints.xy is not None
            else [None] * len(xyxy)
        )

        for box, p_conf, tid, kpts in zip(xyxy, confs, ids, kpts_all):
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
            enhanced_used = None
            warp_method = "bbox"
            corners_list = None
            if need_read:
                # Enterprise 4-corner perspective warp when Stage-1 YOLO-Pose keypoints are available
                if kpts is not None and len(kpts) >= 4:
                    warped = _warp_from_corners(frame_bgr, kpts, pad_ratio=self.crop_pad)
                    if warped is not None and warped.size > 0:
                        crop = warped
                        warp_method = "pose_4pt"
                        corners_list = [[int(pt[0]), int(pt[1])] for pt in _order_corners(kpts[:4])]
                if crop is None or crop.size == 0:
                    crop = self._crop_plate(frame_bgr, x1, y1, x2, y2)
                    warp_method = "bbox"
                if crop.size == 0:
                    continue
                parsed, enhanced_used = self._read_crop(crop)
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
                warp_method=warp_method,
                corners=corners_list if return_debug else None,
                crop_bgr=crop if return_debug else None,
                enhanced_bgr=enhanced_used if return_debug else None,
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
