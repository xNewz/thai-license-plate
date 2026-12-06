"""Temporal confidence-weighted voting per tracked license plate ID.

In real-time video, a single frame can suffer from motion blur or glare.
Aggregating predictions across frames for the same ByteTrack track_id stabilizes
both the plate number and the province with near-zero latency overhead.
"""

from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Deque, Dict, Tuple

from .mappings import decode_province
from .parser import ParsedPlate


@dataclass
class _TrackHistory:
    plate_votes: Deque[Tuple[str, float]] = field(default_factory=lambda: deque(maxlen=25))
    prov_votes: Deque[Tuple[str, float]] = field(default_factory=lambda: deque(maxlen=25))
    last_seen_frame: int = 0
    best_plate: str = ""
    best_plate_conf: float = 0.0
    best_prov_code: str = ""
    best_prov_conf: float = 0.0
    logged: bool = False


class PlateVoteTracker:
    """Maintains smoothed plate text & province predictions per track_id."""

    def __init__(self, window_size: int = 25, max_stale_frames: int = 120):
        self.window_size = window_size
        self.max_stale_frames = max_stale_frames
        self._tracks: Dict[int, _TrackHistory] = {}

    def update(self, track_id: int, parsed: ParsedPlate, frame_idx: int) -> ParsedPlate:
        if track_id < 0:
            return parsed

        hist = self._tracks.get(track_id)
        if hist is None:
            hist = _TrackHistory(
                plate_votes=deque(maxlen=self.window_size),
                prov_votes=deque(maxlen=self.window_size),
            )
            self._tracks[track_id] = hist

        hist.last_seen_frame = frame_idx

        # Only vote when plate text looks structurally plausible (at least 3 chars)
        if parsed.plate_text and parsed.char_count >= 3:
            # Bonus weight for complete Thai plates (5-8 chars including space)
            completeness = 1.2 if parsed.char_count >= 5 else 0.8
            hist.plate_votes.append((parsed.plate_text, parsed.char_conf * completeness))

        if parsed.province_code:
            hist.prov_votes.append((parsed.province_code, parsed.province_conf))

        # Weighted majority vote for plate text
        if hist.plate_votes:
            scores: Dict[str, float] = defaultdict(float)
            counts: Dict[str, int] = defaultdict(int)
            for text, weight in hist.plate_votes:
                scores[text] += weight
                counts[text] += 1
            best_text = max(scores.items(), key=lambda kv: kv[1])[0]
            hist.best_plate = best_text
            hist.best_plate_conf = min(1.0, scores[best_text] / max(1, counts[best_text]))

        # Weighted majority vote for province
        if hist.prov_votes:
            p_scores: Dict[str, float] = defaultdict(float)
            p_counts: Dict[str, int] = defaultdict(int)
            for code, weight in hist.prov_votes:
                p_scores[code] += weight
                p_counts[code] += 1
            best_code = max(p_scores.items(), key=lambda kv: kv[1])[0]
            hist.best_prov_code = best_code
            hist.best_prov_conf = min(1.0, p_scores[best_code] / max(1, p_counts[best_code]))

        prov_th, prov_en = decode_province(hist.best_prov_code) if hist.best_prov_code else ("", "")

        return ParsedPlate(
            plate_text=hist.best_plate or parsed.plate_text,
            province_th=prov_th or parsed.province_th,
            province_en=prov_en or parsed.province_en,
            province_code=hist.best_prov_code or parsed.province_code,
            char_conf=hist.best_plate_conf or parsed.char_conf,
            province_conf=hist.best_prov_conf or parsed.province_conf,
            char_count=parsed.char_count,
        )

    def get_cached(self, track_id: int) -> Tuple[ParsedPlate, int]:
        """Return the current smoothed reading and vote count for a track_id."""
        hist = self._tracks.get(track_id)
        if hist is None:
            return ParsedPlate("", "", "", "", 0.0, 0.0, 0), 0
        prov_th, prov_en = decode_province(hist.best_prov_code) if hist.best_prov_code else ("", "")
        return (
            ParsedPlate(
                plate_text=hist.best_plate,
                province_th=prov_th,
                province_en=prov_en,
                province_code=hist.best_prov_code,
                char_conf=hist.best_plate_conf,
                province_conf=hist.best_prov_conf,
                char_count=len(hist.best_plate.replace(" ", "")),
            ),
            len(hist.plate_votes),
        )

    def should_read(self, track_id: int, frame_idx: int, read_interval: int = 3, locked_interval: int = 12) -> bool:
        """Smart scheduling: read frequently at first, then periodically once stabilized."""
        if track_id < 0:
            return True
        hist = self._tracks.get(track_id)
        if hist is None or len(hist.plate_votes) < 3:
            return True
        if len(hist.plate_votes) >= 6 and hist.best_prov_code and hist.best_plate_conf >= 0.70:
            return (frame_idx - hist.last_seen_frame) >= locked_interval or (frame_idx % locked_interval == 0)
        return frame_idx % read_interval == 0

    def should_log(self, track_id: int, min_votes: int = 3) -> bool:
        """Return True once per track_id when the reading has stabilized."""
        hist = self._tracks.get(track_id)
        if hist is None or hist.logged:
            return False
        if len(hist.plate_votes) >= min_votes and hist.best_plate:
            hist.logged = True
            return True
        return False

    def cleanup(self, current_frame: int) -> None:
        stale = [
            tid
            for tid, h in self._tracks.items()
            if current_frame - h.last_seen_frame > self.max_stale_frames
        ]
        for tid in stale:
            del self._tracks[tid]
