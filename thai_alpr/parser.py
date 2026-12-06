"""Spatial layout parser & class-agnostic NMS for Thai license plates.

Handles both:
- Standard car/pickup/taxi/truck plates (1 character row + province at bottom)
- Motorcycle plates (2 character rows + province in middle)
"""

from dataclasses import dataclass
from typing import List, Optional, Tuple
import re

from .mappings import decode_char, decode_province, is_province_class


@dataclass
class RawSymbol:
    class_name: str
    conf: float
    x1: float
    y1: float
    x2: float
    y2: float

    @property
    def cx(self) -> float:
        return (self.x1 + self.x2) * 0.5

    @property
    def cy(self) -> float:
        return (self.y1 + self.y2) * 0.5

    @property
    def width(self) -> float:
        return max(1.0, self.x2 - self.x1)

    @property
    def height(self) -> float:
        return max(1.0, self.y2 - self.y1)


@dataclass
class ParsedPlate:
    plate_text: str
    province_th: str
    province_en: str
    province_code: str
    char_conf: float
    province_conf: float
    char_count: int


def _iou(a: RawSymbol, b: RawSymbol) -> float:
    ix1 = max(a.x1, b.x1)
    iy1 = max(a.y1, b.y1)
    ix2 = min(a.x2, b.x2)
    iy2 = min(a.y2, b.y2)
    iw = max(0.0, ix2 - ix1)
    ih = max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0
    area_a = a.width * a.height
    area_b = b.width * b.height
    return inter / max(1e-6, area_a + area_b - inter)


def _class_agnostic_nms(symbols: List[RawSymbol], iou_thresh: float = 0.45) -> List[RawSymbol]:
    """Suppress overlapping duplicate character detections regardless of class."""
    sorted_syms = sorted(symbols, key=lambda s: s.conf, reverse=True)
    kept: List[RawSymbol] = []
    for cand in sorted_syms:
        if all(_iou(cand, k) < iou_thresh for k in kept):
            kept.append(cand)
    return kept


def _format_thai_plate(raw_chars: str) -> str:
    """Insert a clean space between the prefix group (e.g. 1กข / กข) and number group (1234)."""
    if not raw_chars:
        return ""
    # Standard car/moto format: optional leading digit + 1-2 Thai letters + 1-4 digits
    m = re.match(r"^(\d?[ก-ฮ]{1,2})(\d{1,4})$", raw_chars)
    if m:
        return f"{m.group(1)} {m.group(2)}"
    # Commercial/truck format: 2 digits + dash + 4 digits (e.g. 70-1234)
    m_truck = re.match(r"^(\d{2})(\d{4})$", raw_chars)
    if m_truck:
        return f"{m_truck.group(1)}-{m_truck.group(2)}"
    return raw_chars


def parse_plate_detections(
    symbols: List[RawSymbol],
    plate_width: float,
    plate_height: float,
    char_iou_thresh: float = 0.45,
) -> ParsedPlate:
    """Convert raw Stage-2 YOLO detections into ordered Thai plate text + province."""
    char_syms: List[RawSymbol] = []
    prov_syms: List[RawSymbol] = []

    for s in symbols:
        if is_province_class(s.class_name):
            prov_syms.append(s)
        elif decode_char(s.class_name):
            char_syms.append(s)

    # 1. Province: pick the highest-confidence province class on the plate
    best_prov: Optional[RawSymbol] = max(prov_syms, key=lambda s: s.conf) if prov_syms else None
    if best_prov is not None:
        prov_th, prov_en = decode_province(best_prov.class_name)
        prov_code = best_prov.class_name
        prov_conf = best_prov.conf
    else:
        prov_th, prov_en, prov_code, prov_conf = "", "", "", 0.0

    # 2. Characters: apply class-agnostic NMS so each glyph slot has 1 prediction
    char_syms = _class_agnostic_nms(char_syms, iou_thresh=char_iou_thresh)
    if not char_syms:
        return ParsedPlate(
            plate_text="",
            province_th=prov_th,
            province_en=prov_en,
            province_code=prov_code,
            char_conf=0.0,
            province_conf=prov_conf,
            char_count=0,
        )

    # 3. Detect single-row (car) vs two-row (motorcycle) layout via vertical spread
    ys = [s.cy for s in char_syms]
    avg_h = sum(s.height for s in char_syms) / len(char_syms)
    y_span = max(ys) - min(ys)

    if len(char_syms) >= 3 and y_span > avg_h * 0.85:
        # Two-row layout (e.g. motorcycle plate: top row prefix, bottom row digits)
        y_mid = (min(ys) + max(ys)) * 0.5
        top_row = sorted([s for s in char_syms if s.cy <= y_mid], key=lambda s: s.cx)
        bot_row = sorted([s for s in char_syms if s.cy > y_mid], key=lambda s: s.cx)
        ordered = top_row + bot_row
    else:
        # Standard single-row car plate: left-to-right
        ordered = sorted(char_syms, key=lambda s: s.cx)

    raw_text = "".join(decode_char(s.class_name) for s in ordered)
    formatted_text = _format_thai_plate(raw_text)
    avg_char_conf = sum(s.conf for s in ordered) / len(ordered)

    return ParsedPlate(
        plate_text=formatted_text,
        province_th=prov_th,
        province_en=prov_en,
        province_code=prov_code,
        char_conf=avg_char_conf,
        province_conf=prov_conf,
        char_count=len(ordered),
    )
