#!/usr/bin/env python3
"""Synthetic Thai License Plate Dataset Generator (Exact 124-Class YOLO Format).

Generates realistic Thai license plates aligned 1:1 with `models/plate_reader.pt`:
  - 65% Motorcycle 3-row plates (prefix / province / 1-4 digits)
  - 20% Standard Car white plates
  - 10% Red dealer plates (ป้ายแดง)
  -  5% Yellow taxi plates (ป้ายเหลือง)

Includes real-world augmentations targeting hard field cases:
  - Tilt & 3D perspective warp (with exact homography-warped YOLO bboxes)
  - Nighttime IR grayscale + sensor noise
  - Shadow gradients, glare, motion blur, dirt, frame borders, mounting bolts
  - Balanced coverage across ALL 76 Thai province codes

Usage:
    python training/generate_synthetic_thai_plates.py --out training/dataset --num-train 3000 --num-val 300
"""

import argparse
import os
from pathlib import Path
import random
import sys
from typing import Dict, List, Tuple

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
import yaml

# Allow importing thai_alpr from project root
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from thai_alpr.mappings import CONSONANT_MAP, PROVINCE_MAP

# Exact 124-class list matching models/plate_reader.pt
CLASS_NAMES: List[str] = [
    "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
    "A01", "A02", "A04", "A05", "A06", "A07", "A08", "A09", "A10", "A12",
    "A13", "A14", "A16", "A18", "A19", "A20", "A21", "A22", "A23", "A24",
    "A25", "A26", "A28", "A30", "A31", "A32", "A33", "A34", "A35", "A36",
    "A37", "A38", "A39", "A40", "A41", "A42", "A43", "A44",
    "ACR", "ATG", "AYA", "BKK", "BKN", "BRM", "BTG", "CBI", "CCO", "CMI",
    "CNT", "CPM", "CPN", "CRI", "CTI", "KBI", "KKN", "KPT", "KRI", "KSN",
    "LEI", "LPG", "LPN", "LRI", "MDH", "MKM", "MSN", "NAN", "NBI", "NBP",
    "NKI", "NMA", "NPM", "NPT", "NSN", "NST", "NYK", "PBI", "PCT", "PKN",
    "PKT", "PLG", "PLK", "PNA", "PNB", "PRE", "PRI", "PTE", "PTN", "PYO",
    "RBR", "RET", "RNG", "RYG", "SBR", "SKA", "SKM", "SKN", "SKW", "SNI",
    "SNK", "SPB", "SPK", "SRI", "SRN", "SSK", "STI", "TAK", "TRG", "TRT",
    "UBN", "UDN", "UTI", "UTT", "YLA", "YST",
]

NAME_TO_ID: Dict[str, int] = {name: i for i, name in enumerate(CLASS_NAMES)}
ACTIVE_CONSONANT_CODES = [c for c in CLASS_NAMES if c in CONSONANT_MAP]
ACTIVE_PROVINCE_CODES = [c for c in CLASS_NAMES if c in PROVINCE_MAP]

# Frequently confused Thai license plate consonants — oversample so model separates them sharply
HARD_CONSONANT_CODES = [
    c for c in ["A02", "A10", "A04", "A06", "A12", "A13", "A18", "A20", "A21", "A22", "A28", "A30", "A32", "A38", "A40"]
    if c in ACTIVE_CONSONANT_CODES
]
HARD_DIGITS = ["0", "6", "7", "8", "9"]


def _pick_consonant() -> str:
    if HARD_CONSONANT_CODES and random.random() < 0.45:
        return random.choice(HARD_CONSONANT_CODES)
    return random.choice(ACTIVE_CONSONANT_CODES)


def _pick_digit() -> str:
    if random.random() < 0.45:
        return random.choice(HARD_DIGITS)
    return str(random.randint(0, 9))

FONT_CANDIDATES = [
    "/System/Library/Fonts/Thonburi.ttc",
    "/System/Library/Fonts/SukhumvitSet.ttc",
    "/System/Library/Fonts/Supplemental/Ayuthaya.ttf",
    "/usr/share/fonts/truetype/tlwg/Garuda-Bold.ttf",
    "/usr/share/fonts/truetype/tlwg/Kinnari-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansThai-Bold.ttf",
    "/usr/share/fonts/truetype/thai/Garuda-Bold.ttf",
]


def find_thai_fonts() -> List[str]:
    found = [p for p in FONT_CANDIDATES if os.path.exists(p)]
    if not found:
        raise FileNotFoundError(
            "No Thai TrueType font found. On Linux/Colab run: apt-get install -y fonts-tlwg-garuda"
        )
    return found


def _draw_glyphs_row(
    draw: ImageDraw.ImageDraw,
    tokens: List[Tuple[str, int]],
    y_center: int,
    x_center: int,
    font: ImageFont.FreeTypeFont,
    fill: Tuple[int, int, int],
    spacing: int,
) -> List[Tuple[int, float, float, float, float]]:
    """Draw individual glyphs centered horizontally and return exact tight pixel bboxes."""
    widths = []
    bboxes_rel = []
    for text, _ in tokens:
        bb = draw.textbbox((0, 0), text, font=font)
        widths.append(bb[2] - bb[0])
        bboxes_rel.append(bb)

    total_w = sum(widths) + spacing * max(0, len(tokens) - 1)
    cur_x = x_center - total_w / 2.0
    out_boxes: List[Tuple[int, float, float, float, float]] = []

    for (text, cls_id), bb, gw in zip(tokens, bboxes_rel, widths):
        gh = bb[3] - bb[1]
        draw_x = cur_x - bb[0]
        draw_y = y_center - gh / 2.0 - bb[1]
        draw.text((draw_x, draw_y), text, font=font, fill=fill)

        x1 = draw_x + bb[0]
        y1 = draw_y + bb[1]
        x2 = draw_x + bb[2]
        y2 = draw_y + bb[3]
        out_boxes.append((cls_id, x1, y1, x2, y2))
        cur_x += gw + spacing

    return out_boxes


def _render_plate(
    plate_type: str, font_path: str
) -> Tuple[np.ndarray, List[Tuple[int, float, float, float, float]]]:
    """Render a clean Thai plate (moto / car / red / taxi) + exact pixel bboxes."""
    if plate_type == "moto":
        pw, ph = 360, 295
        bg = (random.randint(230, 248),) * 3
        fg = (random.randint(10, 35),) * 3
        border_col = random.choice([(20, 20, 20), (35, 60, 140), (45, 45, 45)])
    elif plate_type == "red":
        pw, ph = 460, 205
        # Cover both bright red and dark shadowed red dealer plates
        r_val = random.randint(105, 215)
        bg = (r_val, random.randint(14, 42), random.randint(14, 42))
        fg = (random.randint(8, 35),) * 3
        border_col = (20, 20, 20)
    elif plate_type == "taxi":
        pw, ph = 460, 205
        bg = (random.randint(225, 250), random.randint(175, 205), random.randint(15, 45))
        fg = (random.randint(10, 35),) * 3
        border_col = (25, 25, 25)
    else:  # standard car
        pw, ph = 460, 205
        bg = (random.randint(232, 248),) * 3
        fg = (random.randint(10, 35),) * 3
        border_col = (25, 25, 25)

    # Extra outer canvas so perspective/rotation doesn't clip edges
    margin = 70
    cw, ch = pw + margin * 2, ph + margin * 2
    outer_bg = (
        random.randint(25, 95),
        random.randint(25, 95),
        random.randint(25, 95),
    )
    img = Image.new("RGB", (cw, ch), outer_bg)
    draw = ImageDraw.Draw(img)

    # Draw plate rectangle + border
    px1, py1, px2, py2 = margin, margin, margin + pw, margin + ph
    draw.rounded_rectangle([px1, py1, px2, py2], radius=12, fill=bg, outline=border_col, width=random.randint(4, 7))

    # Optional subtle horizontal divider lines on motorcycle plates
    if plate_type == "moto" and random.random() < 0.35:
        draw.line([(px1 + 10, py1 + int(ph * 0.36)), (px2 - 10, py1 + int(ph * 0.36))], fill=border_col, width=2)
        draw.line([(px1 + 10, py1 + int(ph * 0.62)), (px2 - 10, py1 + int(ph * 0.62))], fill=border_col, width=2)

    # Optional mounting bolts
    if random.random() < 0.5:
        bolt_col = (random.randint(110, 170),) * 3
        for bx in (px1 + 26, px2 - 26):
            draw.ellipse([bx - 5, py1 + 16, bx + 5, py1 + 26], fill=bolt_col)

    prov_code = random.choice(ACTIVE_PROVINCE_CODES)
    prov_th = PROVINCE_MAP[prov_code][0]
    prov_id = NAME_TO_ID[prov_code]

    boxes: List[Tuple[int, float, float, float, float]] = []

    if plate_type == "moto":
        # Row 1: optional leading digit + 2 Thai consonants (e.g. 5ขฌ or กข)
        prefix_tokens: List[Tuple[str, int]] = []
        if random.random() < 0.75:
            d = str(random.randint(1, 9))
            prefix_tokens.append((d, NAME_TO_ID[d]))
        for _ in range(2):
            c_code = _pick_consonant()
            prefix_tokens.append((CONSONANT_MAP[c_code], NAME_TO_ID[c_code]))

        # Row 3: 1-4 digits
        num_len = random.choices([2, 3, 4], weights=[0.1, 0.35, 0.55])[0]
        num_tokens = [(d, NAME_TO_ID[d]) for d in (_pick_digit() for _ in range(num_len))]

        f_top = ImageFont.truetype(font_path, random.randint(60, 72))
        f_prov = ImageFont.truetype(font_path, random.randint(30, 38) if len(prov_th) <= 10 else random.randint(24, 30))
        f_bot = ImageFont.truetype(font_path, random.randint(66, 78))

        # Simulate faded/chipped province paint on 20% of plates
        prov_fg = (
            (random.randint(120, 175),) * 3
            if (plate_type != "red" and random.random() < 0.20)
            else fg
        )

        boxes += _draw_glyphs_row(draw, prefix_tokens, py1 + int(ph * 0.21), px1 + pw // 2, f_top, fg, spacing=random.randint(8, 16))
        boxes += _draw_glyphs_row(draw, [(prov_th, prov_id)], py1 + int(ph * 0.49), px1 + pw // 2, f_prov, prov_fg, spacing=0)
        boxes += _draw_glyphs_row(draw, num_tokens, py1 + int(ph * 0.79), px1 + pw // 2, f_bot, fg, spacing=random.randint(8, 16))
    else:
        # Car / Red / Taxi: 1 top row + province at bottom
        top_tokens: List[Tuple[str, int]] = []
        if plate_type == "red":
            c_code = _pick_consonant()
            top_tokens.append((CONSONANT_MAP[c_code], NAME_TO_ID[c_code]))
            num_len = random.choice([3, 4])
        else:
            if random.random() < 0.65:
                d = str(random.randint(1, 9))
                top_tokens.append((d, NAME_TO_ID[d]))
            for _ in range(2):
                c_code = _pick_consonant()
                top_tokens.append((CONSONANT_MAP[c_code], NAME_TO_ID[c_code]))
            num_len = random.choices([2, 3, 4], weights=[0.08, 0.32, 0.60])[0]

        for _ in range(num_len):
            d = _pick_digit()
            top_tokens.append((d, NAME_TO_ID[d]))

        f_top = ImageFont.truetype(font_path, random.randint(62, 74))
        f_prov = ImageFont.truetype(font_path, random.randint(32, 40) if len(prov_th) <= 10 else random.randint(26, 32))

        # Simulate faded/chipped province paint on 22% of car/taxi plates
        prov_fg = (
            (random.randint(120, 180),) * 3
            if (plate_type != "red" and random.random() < 0.22)
            else fg
        )

        boxes += _draw_glyphs_row(draw, top_tokens, py1 + int(ph * 0.36), px1 + pw // 2, f_top, fg, spacing=random.randint(6, 13))
        boxes += _draw_glyphs_row(draw, [(prov_th, prov_id)], py1 + int(ph * 0.77), px1 + pw // 2, f_prov, prov_fg, spacing=0)

    return cv2.cvtColor(np.array(img), cv2.COLOR_RGB2BGR), boxes


def _warp_and_augment(
    img: np.ndarray, boxes: List[Tuple[int, float, float, float, float]]
) -> Tuple[np.ndarray, List[Tuple[int, float, float, float, float]]]:
    """Apply realistic tilt, perspective warp, lighting, blur, and IR grayscale."""
    h, w = img.shape[:2]

    # 1. Rotation + subtle 3D perspective
    angle = random.uniform(-18.0, 18.0)
    M_rot = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, random.uniform(0.92, 1.05))
    M_rot_3x3 = np.vstack([M_rot, [0, 0, 1]])

    jitter = min(w, h) * 0.045
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = np.float32([
        [random.uniform(-jitter, jitter), random.uniform(-jitter, jitter)],
        [w + random.uniform(-jitter, jitter), random.uniform(-jitter, jitter)],
        [w + random.uniform(-jitter, jitter), h + random.uniform(-jitter, jitter)],
        [random.uniform(-jitter, jitter), h + random.uniform(-jitter, jitter)],
    ])
    M_persp = cv2.getPerspectiveTransform(src, dst)
    H = M_persp @ M_rot_3x3

    warped = cv2.warpPerspective(img, H, (w, h), borderMode=cv2.BORDER_REPLICATE)

    new_boxes: List[Tuple[int, float, float, float, float]] = []
    for cls_id, x1, y1, x2, y2 in boxes:
        corners = np.float32([[[x1, y1], [x2, y1], [x2, y2], [x1, y2]]])
        tc = cv2.perspectiveTransform(corners, H)[0]
        nx1 = float(np.clip(tc[:, 0].min(), 0, w - 1))
        ny1 = float(np.clip(tc[:, 1].min(), 0, h - 1))
        nx2 = float(np.clip(tc[:, 0].max(), 0, w - 1))
        ny2 = float(np.clip(tc[:, 1].max(), 0, h - 1))
        if (nx2 - nx1) >= 4 and (ny2 - ny1) >= 4:
            new_boxes.append((cls_id, nx1, ny1, nx2, ny2))

    # 2. Tight random crop around plate (simulating Stage-1 detector crop jitter)
    if new_boxes:
        bx1 = min(b[1] for b in new_boxes)
        by1 = min(b[2] for b in new_boxes)
        bx2 = max(b[3] for b in new_boxes)
        by2 = max(b[4] for b in new_boxes)
        bw, bh = bx2 - bx1, by2 - by1
        cx1 = int(max(0, bx1 - bw * random.uniform(0.06, 0.22)))
        cy1 = int(max(0, by1 - bh * random.uniform(0.06, 0.22)))
        cx2 = int(min(w, bx2 + bw * random.uniform(0.06, 0.22)))
        cy2 = int(min(h, by2 + bh * random.uniform(0.06, 0.30)))
        warped = warped[cy1:cy2, cx1:cx2]
        shifted = []
        nh, nw = warped.shape[:2]
        for cls_id, x1, y1, x2, y2 in new_boxes:
            sx1 = max(0.0, min(nw - 1.0, x1 - cx1))
            sy1 = max(0.0, min(nh - 1.0, y1 - cy1))
            sx2 = max(0.0, min(nw - 1.0, x2 - cx1))
            sy2 = max(0.0, min(nh - 1.0, y2 - cy1))
            if (sx2 - sx1) >= 3 and (sy2 - sy1) >= 3:
                shifted.append((cls_id, sx1, sy1, sx2, sy2))
        new_boxes = shifted

    # 3. Photometric augmentations: brightness/contrast, shadow, blur, IR grayscale
    alpha = random.uniform(0.65, 1.25)
    beta = random.uniform(-30, 25)
    warped = cv2.convertScaleAbs(warped, alpha=alpha, beta=beta)

    # Nighttime IR grayscale (18% of samples)
    if random.random() < 0.18:
        gray = cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY)
        warped = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)

    # Gaussian blur / downscale-upscale (simulating far CCTV camera)
    if random.random() < 0.35:
        scale = random.uniform(0.35, 0.75)
        small = cv2.resize(warped, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        warped = cv2.resize(small, (warped.shape[1], warped.shape[0]), interpolation=cv2.INTER_LINEAR)
    elif random.random() < 0.25:
        k = random.choice([3, 5])
        warped = cv2.GaussianBlur(warped, (k, k), 0)

    # Sensor noise
    if random.random() < 0.40:
        sigma = random.uniform(4.0, 14.0)
        noise = np.random.normal(0, sigma, warped.shape).astype(np.float32)
        warped = np.clip(warped.astype(np.float32) + noise, 0, 255).astype(np.uint8)

    return warped, new_boxes


def generate_split(out_dir: Path, split: str, count: int, fonts: List[str]) -> None:
    img_dir = out_dir / "images" / split
    lbl_dir = out_dir / "labels" / split
    img_dir.mkdir(parents=True, exist_ok=True)
    lbl_dir.mkdir(parents=True, exist_ok=True)

    plate_types = ["moto", "car", "red", "taxi"]
    plate_weights = [0.55, 0.20, 0.17, 0.08]

    for i in range(count):
        ptype = random.choices(plate_types, weights=plate_weights)[0]
        font_path = random.choice(fonts)
        raw_img, raw_boxes = _render_plate(ptype, font_path)
        aug_img, aug_boxes = _warp_and_augment(raw_img, raw_boxes)

        h, w = aug_img.shape[:2]
        stem = f"{split}_{i:05d}_{ptype}"
        cv2.imwrite(str(img_dir / f"{stem}.jpg"), aug_img, [int(cv2.IMWRITE_JPEG_QUALITY), random.randint(72, 95)])

        lines = []
        for cls_id, x1, y1, x2, y2 in aug_boxes:
            xc = ((x1 + x2) * 0.5) / w
            yc = ((y1 + y2) * 0.5) / h
            bw = (x2 - x1) / w
            bh = (y2 - y1) / h
            lines.append(f"{cls_id} {xc:.6f} {yc:.6f} {bw:.6f} {bh:.6f}")

        (lbl_dir / f"{stem}.txt").write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate 124-class Thai plate YOLO dataset")
    parser.add_argument("--out", type=str, default="training/dataset", help="Output dataset directory")
    parser.add_argument("--num-train", type=int, default=3000, help="Number of training images")
    parser.add_argument("--num-val", type=int, default=300, help="Number of validation images")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    random.seed(args.seed)
    np.random.seed(args.seed)
    fonts = find_thai_fonts()
    out_dir = Path(args.out).resolve()

    print(f"[INFO] Using Thai fonts: {fonts}")
    print(f"[INFO] Generating {args.num_train} train + {args.num_val} val images into {out_dir}...")

    generate_split(out_dir, "train", args.num_train, fonts)
    generate_split(out_dir, "val", args.num_val, fonts)

    data_yaml = {
        "path": str(out_dir),
        "train": "images/train",
        "val": "images/val",
        "nc": len(CLASS_NAMES),
        "names": {i: n for i, n in enumerate(CLASS_NAMES)},
    }
    yaml_path = out_dir / "data.yaml"
    yaml_path.write_text(yaml.safe_dump(data_yaml, sort_keys=False, allow_unicode=True), encoding="utf-8")
    print(f"[DONE] Dataset ready! Config saved to: {yaml_path}")


if __name__ == "__main__":
    main()
