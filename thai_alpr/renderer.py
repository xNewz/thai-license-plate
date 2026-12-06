"""Thai Unicode video overlay renderer using Pillow + system Thai fonts.

OpenCV's cv2.putText() only supports ASCII, so we render Thai license plate
text & province names cleanly via Pillow onto the frame with minimal overhead.
"""

import os
from typing import List, Optional, Tuple
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = [
    "/System/Library/Fonts/Thonburi.ttc",
    "/System/Library/Fonts/SukhumvitSet.ttc",
    "/System/Library/Fonts/Supplemental/Ayuthaya.ttf",
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/usr/share/fonts/truetype/tlwg/Garuda-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansThai-Bold.ttf",
    "C:/Windows/Fonts/tahoma.ttf",
    "C:/Windows/Fonts/leelawdb.ttf",
]


def _load_thai_font(size: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                continue
    return ImageFont.load_default()


class ThaiPlateRenderer:
    """Draws bounding boxes, Thai plate + province labels, and an FPS HUD."""

    def __init__(self, font_size: int = 24, sub_font_size: int = 18):
        self.font_main = _load_thai_font(font_size)
        self.font_sub = _load_thai_font(sub_font_size)
        self.font_hud = _load_thai_font(18)

    def _draw_badge(
        self,
        canvas: np.ndarray,
        x: int,
        y: int,
        lines: List[Tuple[str, ImageFont.FreeTypeFont, Tuple[int, int, int, int]]],
        bg_color: Tuple[int, int, int, int],
        border_color: Optional[Tuple[int, int, int, int]] = None,
    ) -> None:
        """Render a small Thai text badge with Pillow and alpha-blend only that ROI onto BGR canvas."""
        h, w = canvas.shape[:2]
        dummy = ImageDraw.Draw(Image.new("RGBA", (1, 1)))
        boxes = [dummy.textbbox((0, 0), txt, font=fnt) for txt, fnt, _ in lines]
        tw = max((b[2] - b[0]) for b in boxes) + 20
        th = sum((b[3] - b[1]) for b in boxes) + 14 + 4 * max(0, len(lines) - 1)

        bx1 = max(2, min(x, w - tw - 2))
        by1 = max(2, min(y, h - th - 2))
        bx2 = min(w, bx1 + tw)
        by2 = min(h, by1 + th)
        rw, rh = bx2 - bx1, by2 - by1
        if rw <= 0 or rh <= 0:
            return

        patch = Image.new("RGBA", (rw, rh), (0, 0, 0, 0))
        draw = ImageDraw.Draw(patch, "RGBA")
        draw.rounded_rectangle(
            [0, 0, rw - 1, rh - 1],
            radius=8,
            fill=bg_color,
            outline=border_color,
            width=2 if border_color else 0,
        )
        cur_y = 6
        for (txt, fnt, fill), b in zip(lines, boxes):
            draw.text((10, cur_y - b[1]), txt, font=fnt, fill=fill)
            cur_y += (b[3] - b[1]) + 6

        rgba = np.array(patch)
        alpha = rgba[:, :, 3:4].astype(np.float32) / 255.0
        rgb_bgr = rgba[:, :, [2, 1, 0]].astype(np.float32)
        roi = canvas[by1:by2, bx1:bx2].astype(np.float32)
        blended = roi * (1.0 - alpha) + rgb_bgr * alpha
        canvas[by1:by2, bx1:bx2] = blended.astype(np.uint8)

    def draw(
        self,
        frame_bgr: np.ndarray,
        detections: list,
        fps: float = 0.0,
        device: str = "",
        total_logged: int = 0,
    ) -> np.ndarray:
        canvas = frame_bgr.copy()
        h, w = canvas.shape[:2]

        # Top-left HUD (fast ROI blend)
        hud_text = f"Thai ALPR (YOLO)  |  {fps:5.1f} FPS  |  {device.upper()}  |  Plates: {total_logged}"
        self._draw_badge(
            canvas,
            12,
            12,
            [(hud_text, self.font_hud, (248, 250, 252, 255))],
            bg_color=(15, 23, 42, 200),
        )

        # Draw bounding boxes & Thai badges
        for det in detections:
            x1, y1, x2, y2 = det.bbox
            color = (0, 230, 118) if det.province_th else (0, 196, 255)
            cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 2)

            corner = max(8, min(18, (x2 - x1) // 5))
            t = 3
            cv2.line(canvas, (x1, y1), (x1 + corner, y1), color, t)
            cv2.line(canvas, (x1, y1), (x1, y1 + corner), color, t)
            cv2.line(canvas, (x2, y1), (x2 - corner, y1), color, t)
            cv2.line(canvas, (x2, y1), (x2, y1 + corner), color, t)
            cv2.line(canvas, (x1, y2), (x1 + corner, y2), color, t)
            cv2.line(canvas, (x1, y2), (x1, y2 - corner), color, t)
            cv2.line(canvas, (x2, y2), (x2 - corner, y2), color, t)
            cv2.line(canvas, (x2, y2), (x2, y2 - corner), color, t)

            tid_prefix = f"#{det.track_id} " if det.track_id >= 0 else ""
            line1 = f"{tid_prefix}{det.plate_text or '...'}"
            line2 = det.province_th if det.province_th else "กำลังอ่านจังหวัด..."
            if det.province_conf > 0:
                line2 += f" ({int(det.province_conf * 100)}%)"

            border_color = (0, 230, 118, 255) if det.province_th else (255, 196, 0, 255)
            prov_fill = (110, 231, 183, 255) if det.province_th else (253, 224, 71, 255)
            badge_y = y1 - 68 if y1 > 74 else y2 + 6
            self._draw_badge(
                canvas,
                x1,
                badge_y,
                [
                    (line1, self.font_main, (255, 255, 255, 255)),
                    (line2, self.font_sub, prov_fill),
                ],
                bg_color=(15, 23, 42, 220),
                border_color=border_color,
            )

        return canvas
