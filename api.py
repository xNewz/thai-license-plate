#!/usr/bin/env python3
"""FastAPI Real-Time Thai License Plate & Province Recognition API.

Run server:
    source .venv/bin/activate
    uvicorn api:app --host 0.0.0.0 --port 8000

Endpoints:
    GET  /health            - Health check, device, and loaded model info
    POST /detect/image      - Detect Thai plates & provinces from an uploaded image
    POST /detect/video      - Track & aggregate plates across an uploaded video
    WS   /ws/stream         - Real-time WebSocket stream (send JPEG bytes -> JSON)
    GET  /stream/mjpeg      - Live MJPEG annotated video stream (?source=0 or RTSP/path)
    GET  /docs              - Interactive Swagger API documentation
"""

from collections import deque
from contextlib import asynccontextmanager
from dataclasses import asdict
from pathlib import Path
from typing import Any, Dict, Generator, List, Optional
import base64
import os
import tempfile
import threading
import time

import cv2
import numpy as np
from dotenv import load_dotenv

load_dotenv()

from fastapi import BackgroundTasks, Depends, FastAPI, File, Header, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse

from thai_alpr.auth_quota import (
    AuthContext,
    quota_manager,
    require_image_api_key,
    require_video_api_key,
)
from thai_alpr.pipeline import PlateDetection, ThaiALPRPipeline
from thai_alpr.renderer import ThaiPlateRenderer

# Environment configuration
USE_FAST_DETECTOR = os.getenv("ALPR_FAST", "false").lower() in ("1", "true", "yes")
USE_POSE_DETECTOR = os.getenv("ALPR_POSE", "true").lower() in ("1", "true", "yes")
_default_detector = (
    "models/hurricane_plate_detector.pt"
    if USE_FAST_DETECTOR
    else (
        "models/plate_pose_detector.pt"
        if (USE_POSE_DETECTOR and Path("models/plate_pose_detector.pt").exists())
        else "models/plate_detector.pt"
    )
)
DETECTOR_WEIGHTS = os.getenv("ALPR_DETECTOR", _default_detector)
_default_reader = (
    "models/plate_reader_v2.pt"
    if Path("models/plate_reader_v2.pt").exists()
    else "models/plate_reader.pt"
)
READER_WEIGHTS = os.getenv("ALPR_READER", _default_reader)
DEVICE = os.getenv("ALPR_DEVICE", "auto")

# Shared stateless image pipeline + renderer (protected by lock for thread safety)
_image_pipeline: Optional[ThaiALPRPipeline] = None
_renderer: Optional[ThaiPlateRenderer] = None
_infer_lock = threading.Lock()
_recent_ms: deque = deque(maxlen=50)


def _encode_b64_jpg(img: Optional[np.ndarray], quality: int = 88) -> Optional[str]:
    if img is None or img.size == 0:
        return None
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    return base64.b64encode(buf.tobytes()).decode("ascii") if ok else None


def _det_to_dict(det: PlateDetection, include_debug: bool = False) -> Dict[str, Any]:
    data: Dict[str, Any] = {
        "track_id": det.track_id,
        "plate_text": det.plate_text,
        "province_th": det.province_th,
        "province_en": det.province_en,
        "province_code": det.province_code,
        "char_conf": round(det.char_conf, 4),
        "province_conf": round(det.province_conf, 4),
        "plate_conf": round(det.plate_conf, 4),
        "bbox": {
            "x1": det.bbox[0],
            "y1": det.bbox[1],
            "x2": det.bbox[2],
            "y2": det.bbox[3],
        },
    }
    if include_debug:
        data["debug"] = {
            "warp_method": det.warp_method,
            "corners": det.corners,
            "warped_crop_base64": _encode_b64_jpg(det.crop_bgr),
            "enhanced_crop_base64": _encode_b64_jpg(det.enhanced_bgr),
        }
    return data


def _decode_image_bytes(raw: bytes) -> np.ndarray:
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Invalid or corrupted image file.")
    return img


def _new_tracking_pipeline(plate_conf: float = 0.35, reader_conf: float = 0.25) -> ThaiALPRPipeline:
    """Create an isolated ByteTrack + voting pipeline reusing the already-loaded YOLO models."""
    assert _image_pipeline is not None
    pipe = ThaiALPRPipeline.__new__(ThaiALPRPipeline)
    pipe.device = _image_pipeline.device
    pipe.plate_conf = plate_conf
    pipe.reader_conf = reader_conf
    pipe.plate_imgsz = _image_pipeline.plate_imgsz
    pipe.reader_imgsz = _image_pipeline.reader_imgsz
    pipe.crop_pad = _image_pipeline.crop_pad
    pipe.min_plate_width = _image_pipeline.min_plate_width
    pipe.use_tracking = True
    pipe.read_interval = 3
    pipe.locked_interval = 12
    # Detector needs fresh tracker state per stream, so clone YOLO wrapper with same weights
    from ultralytics import YOLO
    from thai_alpr.tracker import PlateVoteTracker

    pipe.detector = YOLO(_image_pipeline.detector_weights_loaded, task=_image_pipeline.detector_task)
    pipe.reader = _image_pipeline.reader
    pipe.fallback_detectors = _image_pipeline.fallback_detectors
    pipe.vote_tracker = PlateVoteTracker(window_size=25)
    pipe.frame_idx = 0
    pipe.total_logged = 0
    pipe.log_dir = None
    pipe._csv_path = None
    pipe._jsonl_path = None
    pipe._crops_dir = None
    return pipe


@asynccontextmanager
async def lifespan(_: FastAPI):
    global _image_pipeline, _renderer
    import torch

    if not torch.cuda.is_available() and not torch.backends.mps.is_available():
        cpu_threads = int(os.getenv("OMP_NUM_THREADS", "2"))
        torch.set_num_threads(max(1, cpu_threads))

    _image_pipeline = ThaiALPRPipeline(
        detector_weights=DETECTOR_WEIGHTS,
        reader_weights=READER_WEIGHTS,
        device=DEVICE,
        use_tracking=False,
        log_dir=None,
    )
    _renderer = ThaiPlateRenderer()
    yield


app = FastAPI(
    title="Thai License Plate & Province ALPR API",
    description=(
        "Real-time 2-Stage YOLO Thai License Plate & Province Recognition API "
        "(no generic OCR). Supports single images, video files, real-time WebSocket "
        "streaming, and MJPEG streams."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get(
    "/health",
    summary="Health & System Status",
    description="ตรวจสอบสถานะเซิร์ฟเวอร์, อุปกรณ์ประมวลผล (MPS/CUDA/CPU), โมเดลที่โหลด และสถานะการเปิดใช้งาน API Key Auth",
    tags=["System"],
)
def health() -> Dict[str, Any]:
    assert _image_pipeline is not None
    avg_ms = round(sum(_recent_ms) / len(_recent_ms), 1) if _recent_ms else None
    return {
        "status": "ok",
        "device": _image_pipeline.device,
        "detector": _image_pipeline.detector_weights_loaded,
        "reader": _image_pipeline.reader_weights_loaded,
        "num_reader_classes": len(_image_pipeline.reader.names),
        "auth_enabled": quota_manager.enabled,
        "avg_inference_ms": avg_ms,
    }


@app.post(
    "/demo/detect",
    summary="Public Demo Image Detection",
    description="Endpoint ทดลองใช้งานหน้าเว็บ (จำกัด 3 req/นาที และ 10 req/วัน ต่อ IP)",
    tags=["Detection"],
    include_in_schema=False,
)
async def demo_detect_image(
    request: Request,
    file: UploadFile = File(..., description="Public playground image (rate limited)"),
    debug: bool = Query(False, include_in_schema=False),
):
    """Public strictly rate-limited demo endpoint for the landing page live playground."""
    assert _image_pipeline is not None and _renderer is not None

    # Optional origin check in production to block direct curl/script scraping
    allowed_origins = [
        o.strip().rstrip("/")
        for o in os.getenv("ALLOWED_DEMO_ORIGINS", "").split(",")
        if o.strip()
    ]
    if allowed_origins:
        origin = (request.headers.get("origin") or request.headers.get("referer") or "").rstrip("/")
        if not any(origin.startswith(a) for a in allowed_origins):
            raise HTTPException(status_code=403, detail="Demo endpoint is restricted to the official web playground.")

    # Resolve real client IP behind Cloudflare Tunnel / Caddy / Nginx
    forwarded = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for") or ""
    client_ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")

    demo_per_min = int(os.getenv("DEMO_LIMIT_PER_MIN", "3"))
    demo_per_day = int(os.getenv("DEMO_LIMIT_PER_DAY", "10"))
    quota_manager.check_demo_limit(client_ip, per_min=demo_per_min, per_day=demo_per_day)

    raw = await file.read()
    img = _decode_image_bytes(raw)
    t0 = time.perf_counter()
    with _infer_lock:
        _image_pipeline.plate_conf = 0.35
        _image_pipeline.reader_conf = 0.25
        dets = _image_pipeline.process_frame(img, return_debug=debug)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    _recent_ms.append(elapsed_ms)

    vis = _renderer.draw(img, dets, fps=1000.0 / max(1e-3, elapsed_ms), device=_image_pipeline.device, total_logged=len(dets))
    ok, buf = cv2.imencode(".jpg", vis, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    b64 = base64.b64encode(buf.tobytes()).decode("ascii") if ok else ""

    return JSONResponse(content={
        "count": len(dets),
        "inference_ms": round(elapsed_ms, 2),
        "device": _image_pipeline.device,
        "detections": [_det_to_dict(d, include_debug=debug) for d in dets],
        "annotated_image_base64": b64,
    })


@app.post(
    "/detect/image",
    summary="Detect Thai Plate & Province (Image)",
    description="ตรวจจับป้ายทะเบียนไทย หมวดอักษร ตัวเลข และจังหวัด 76 รหัสจากภาพนิ่ง (ต้องส่ง Header X-API-Key)",
    tags=["Detection"],
)
async def detect_image(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(..., description="Image file (JPG, PNG, WEBP)"),
    plate_conf: float = Query(0.35, ge=0.05, le=0.95, description="Plate detection confidence threshold"),
    reader_conf: float = Query(0.25, ge=0.05, le=0.95, description="Character & province confidence threshold"),
    annotated: bool = Query(False, description="If true, return annotated JPEG image directly"),
    include_image: bool = Query(False, description="If true, include base64 annotated JPEG in JSON"),
    debug: bool = Query(False, include_in_schema=False),
    auth: AuthContext = Depends(require_image_api_key),
):
    assert _image_pipeline is not None and _renderer is not None
    raw = await file.read()
    img = _decode_image_bytes(raw)

    t0 = time.perf_counter()
    with _infer_lock:
        _image_pipeline.plate_conf = plate_conf
        _image_pipeline.reader_conf = reader_conf
        dets = _image_pipeline.process_frame(img, return_debug=debug)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    _recent_ms.append(elapsed_ms)

    charged = 1 if len(dets) > 0 else 0
    if charged > 0:
        background_tasks.add_task(
            quota_manager.record_usage,
            auth,
            "/detect/image",
            len(dets),
            elapsed_ms,
            charged,
            200,
        )

    if annotated:
        vis = _renderer.draw(img, dets, fps=1000.0 / max(1e-3, elapsed_ms), device=_image_pipeline.device, total_logged=len(dets))
        ok, buf = cv2.imencode(".jpg", vis, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
        if not ok:
            raise HTTPException(status_code=500, detail="Failed to encode annotated image.")
        return Response(content=buf.tobytes(), media_type="image/jpeg")

    payload: Dict[str, Any] = {
        "count": len(dets),
        "inference_ms": round(elapsed_ms, 2),
        "device": _image_pipeline.device,
        "charged": charged,
        "quota_remaining": max(0, auth.quota_limit - auth.quota_used - charged) if not auth.is_local_bypass else None,
        "detections": [_det_to_dict(d, include_debug=debug) for d in dets],
    }

    if include_image:
        vis = _renderer.draw(img, dets, fps=1000.0 / max(1e-3, elapsed_ms), device=_image_pipeline.device, total_logged=len(dets))
        ok, buf = cv2.imencode(".jpg", vis, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
        if ok:
            payload["annotated_image_base64"] = base64.b64encode(buf.tobytes()).decode("ascii")

    return JSONResponse(content=payload)


@app.post(
    "/detect/video",
    summary="Track & Detect Plates (Video)",
    description="วิเคราะห์ไฟล์วิดีโอ (MP4/MOV/AVI) พร้อมติดตามป้ายข้ามเฟรมด้วย ByteTrack และโหวตความแม่นยำ (รองรับแพ็กเกจ Pro ขึ้นไป)",
    tags=["Detection"],
)
async def detect_video(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(..., description="Video file (MP4, MOV, AVI)"),
    plate_conf: float = Query(0.35, ge=0.05, le=0.95),
    reader_conf: float = Query(0.25, ge=0.05, le=0.95),
    frame_stride: int = Query(1, ge=1, le=10, description="Process every N-th frame for faster batch analysis"),
    auth: AuthContext = Depends(require_video_api_key),
):
    suffix = Path(file.filename or "video.mp4").suffix or ".mp4"
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(await file.read())
            tmp_path = tmp.name

        cap = cv2.VideoCapture(tmp_path)
        if not cap.isOpened():
            raise HTTPException(status_code=400, detail="Cannot open uploaded video file.")

        pipe = _new_tracking_pipeline(plate_conf=plate_conf, reader_conf=reader_conf)
        tracks: Dict[int, Dict[str, Any]] = {}
        frames_processed = 0
        raw_frame_idx = 0
        t0 = time.perf_counter()

        try:
            while True:
                ok, frame = cap.read()
                if not ok:
                    break
                raw_frame_idx += 1
                if raw_frame_idx % frame_stride != 0:
                    continue

                with _infer_lock:
                    dets = pipe.process_frame(frame)
                frames_processed += 1

                for d in dets:
                    if not d.plate_text:
                        continue
                    tid = d.track_id
                    if tid not in tracks:
                        tracks[tid] = {
                            **_det_to_dict(d),
                            "first_frame": raw_frame_idx,
                            "last_frame": raw_frame_idx,
                            "appearances": 1,
                        }
                    else:
                        tracks[tid].update(_det_to_dict(d))
                        tracks[tid]["last_frame"] = raw_frame_idx
                        tracks[tid]["appearances"] += 1
        finally:
            cap.release()

        total_s = max(1e-6, time.perf_counter() - t0)
        # Charge only when plates are actually detected (1 credit per unique tracked plate)
        charged = len(tracks)
        if charged > 0:
            background_tasks.add_task(
                quota_manager.record_usage,
                auth,
                "/detect/video",
                len(tracks),
                total_s * 1000.0,
                charged,
                200,
            )
        return {
            "frames_processed": frames_processed,
            "processing_seconds": round(total_s, 3),
            "avg_fps": round(frames_processed / total_s, 2),
            "unique_plates": len(tracks),
            "charged": charged,
            "plates": list(tracks.values()),
        }
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)


@app.websocket("/ws/stream")
async def websocket_stream(
    websocket: WebSocket,
    plate_conf: float = 0.35,
    reader_conf: float = 0.25,
    api_key: Optional[str] = None,
    token: Optional[str] = None,
):
    """Real-time WebSocket endpoint: send binary JPEG frames, receive JSON detections.

    Auth: pass ?token=st_... (safe for browsers) or Header X-API-Key / ?api_key=... (Pro/Business).
    Billing: charges 1 request credit on frame 1 and every 10 frames thereafter.
    """
    import asyncio

    try:
        if token:
            auth, _ = quota_manager.verify_stream_token(token)
        else:
            key = api_key or websocket.headers.get("x-api-key")
            auth = quota_manager.verify_api_key(key, require_video=True)
    except HTTPException as exc:
        await websocket.close(code=4401, reason=exc.detail)
        return

    await websocket.accept()
    pipe = _new_tracking_pipeline(plate_conf=plate_conf, reader_conf=reader_conf)
    session_charged = 0
    charged_tracks: set = set()
    try:
        while True:
            data = await websocket.receive_bytes()
            arr = np.frombuffer(data, dtype=np.uint8)
            frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if frame is None:
                await websocket.send_json({"error": "Invalid JPEG frame"})
                continue

            # Stop stream if monthly quota is exhausted
            if not auth.is_local_bypass and (auth.quota_used + session_charged) >= auth.quota_limit:
                await websocket.send_json({"error": "Monthly quota exceeded. Please upgrade your package."})
                await websocket.close(code=4402, reason="Monthly quota exceeded")
                return

            t0 = time.perf_counter()
            with _infer_lock:
                dets = pipe.process_frame(frame)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0

            # Charge ONLY when a new plate is detected (1 credit per unique tracked plate; empty frames = 0)
            new_hits = 0
            for d in dets:
                if d.track_id >= 0:
                    if d.track_id not in charged_tracks:
                        charged_tracks.add(d.track_id)
                        new_hits += 1
                else:
                    new_hits += 1

            if new_hits > 0:
                session_charged += new_hits
                asyncio.create_task(
                    asyncio.to_thread(
                        quota_manager.record_usage,
                        auth,
                        "/ws/stream",
                        len(dets),
                        elapsed_ms,
                        new_hits,
                        200,
                    )
                )

            await websocket.send_json({
                "frame": pipe.frame_idx,
                "inference_ms": round(elapsed_ms, 2),
                "charged": new_hits,
                "quota_remaining": (
                    max(0, auth.quota_limit - auth.quota_used - session_charged)
                    if not auth.is_local_bypass
                    else None
                ),
                "count": len(dets),
                "detections": [_det_to_dict(d) for d in dets],
            })
    except WebSocketDisconnect:
        return


@app.post(
    "/stream/token",
    summary="Create Short-Lived Stream Token (Safe for HTML/Browser)",
    description=(
        "สร้าง Token ชั่วคราวที่ผูกกับ URL กล้องเฉพาะตัวและหมดอายุอัตโนมัติ (default 5 นาที) "
        "ใช้เรียกจาก Backend ของคุณด้วย X-API-Key แล้วส่ง token ไปฝังใน <img src='/stream/mjpeg?token=...'> "
        "โดยไม่ต้องเปิดเผย API Key จริงในหน้าเว็บ"
    ),
    tags=["Streaming"],
)
def create_stream_token(
    source: str = Query(..., description="RTSP/HTTP camera stream URL (or local source in dev)"),
    ttl_seconds: int = Query(300, ge=30, le=3600, description="Token lifetime in seconds (30-3600)"),
    auth: AuthContext = Depends(require_video_api_key),
):
    if quota_manager.enabled:
        allowed_prefixes = ("rtsp://", "rtsps://", "http://", "https://")
        if not source.lower().startswith(allowed_prefixes):
            raise HTTPException(
                status_code=400,
                detail="In production mode, 'source' must be an rtsp://, rtsps://, http://, or https:// stream URL.",
            )
    token, exp = quota_manager.create_stream_token(auth, source=source, ttl_seconds=ttl_seconds)
    return {
        "token": token,
        "expires_at": exp,
        "ttl_seconds": ttl_seconds,
        "mjpeg_url": f"/stream/mjpeg?token={token}",
    }


@app.get(
    "/stream/mjpeg",
    summary="Live MJPEG Video Stream",
    description=(
        "สตรีมวิดีโอแบบ MJPEG พร้อมวาดกรอบป้ายและจังหวัดภาษาไทย "
        "รองรับ ?token=st_... (ปลอดภัยสำหรับฝังใน HTML <img>) หรือ Header X-API-Key สำหรับ Backend"
    ),
    tags=["Streaming"],
)
def mjpeg_stream(
    token: Optional[str] = Query(default=None, description="Short-lived token from POST /stream/token (recommended for browser <img>)"),
    source: Optional[str] = Query(default=None, description="Camera RTSP/HTTP URL (required only when not using token)"),
    plate_conf: float = Query(0.35, ge=0.05, le=0.95),
    reader_conf: float = Query(0.25, ge=0.05, le=0.95),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
):
    """Live annotated MJPEG stream. Prefer ?token=st_... from POST /stream/token for browser embeds."""
    assert _renderer is not None

    if token:
        auth, resolved_source = quota_manager.verify_stream_token(token)
    else:
        auth = quota_manager.verify_api_key(x_api_key, require_video=True)
        resolved_source = source or "0"
        if quota_manager.enabled:
            allowed_prefixes = ("rtsp://", "rtsps://", "http://", "https://")
            if not resolved_source.lower().startswith(allowed_prefixes):
                raise HTTPException(
                    status_code=400,
                    detail="In production mode, 'source' must be an rtsp://, rtsps://, http://, or https:// stream URL.",
                )

    src: Any = int(resolved_source) if resolved_source.isdigit() else resolved_source
    cap = cv2.VideoCapture(src)
    if not cap.isOpened():
        raise HTTPException(status_code=400, detail=f"Cannot open video source: {source}")

    pipe = _new_tracking_pipeline(plate_conf=plate_conf, reader_conf=reader_conf)

    def _gen() -> Generator[bytes, None, None]:
        fps_ema = 0.0
        session_charged = 0
        charged_tracks: set = set()
        try:
            while True:
                if not auth.is_local_bypass and (auth.quota_used + session_charged) >= auth.quota_limit:
                    break
                ok, frame = cap.read()
                if not ok:
                    break
                t0 = time.perf_counter()
                with _infer_lock:
                    dets = pipe.process_frame(frame)
                dt = max(1e-6, time.perf_counter() - t0)
                inst_fps = 1.0 / dt
                fps_ema = inst_fps if fps_ema == 0.0 else (0.85 * fps_ema + 0.15 * inst_fps)

                # Charge ONLY when a new plate is detected (1 credit per unique tracked plate)
                new_hits = 0
                for d in dets:
                    if d.track_id >= 0:
                        if d.track_id not in charged_tracks:
                            charged_tracks.add(d.track_id)
                            new_hits += 1
                    else:
                        new_hits += 1

                if new_hits > 0:
                    session_charged += new_hits
                    quota_manager.record_usage(
                        auth,
                        "/stream/mjpeg",
                        len(dets),
                        dt * 1000.0,
                        cost=new_hits,
                        status_code=200,
                    )

                vis = _renderer.draw(frame, dets, fps=fps_ema, device=pipe.device, total_logged=len(dets))
                ok_enc, buf = cv2.imencode(".jpg", vis, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
                if not ok_enc:
                    continue
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + buf.tobytes() + b"\r\n"
                )
        finally:
            cap.release()

    return StreamingResponse(_gen(), media_type="multipart/x-mixed-replace; boundary=frame")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("api:app", host="0.0.0.0", port=8000, reload=False)
