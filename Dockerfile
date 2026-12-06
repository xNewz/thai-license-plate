# Slim Production Dockerfile for 2-Core CPU VPS (Low Disk + Fast ONNX Runtime)
FROM python:3.10-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    fonts-tlwg-garuda \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PORT=8000 \
    ALPR_FAST=false \
    ALPR_POSE=true \
    OMP_NUM_THREADS=2 \
    OPENBLAS_NUM_THREADS=2 \
    MKL_NUM_THREADS=2

WORKDIR $HOME/app

# 1. CPU-only PyTorch (with PyPI fallback for transitive deps & ARM64 VPS)
RUN pip install --no-cache-dir --upgrade pip && \
    (pip install --no-cache-dir \
        --index-url https://download.pytorch.org/whl/cpu \
        --extra-index-url https://pypi.org/simple \
        torch torchvision || \
     pip install --no-cache-dir torch torchvision)

# 2. Web API + ONNX Runtime (pure binary wheels, no gcc needed)
RUN pip install --no-cache-dir --only-binary=:all: \
        numpy pillow pyyaml requests \
        fastapi uvicorn websockets python-multipart python-dotenv \
        huggingface_hub onnx onnxruntime opencv-python-headless

# 3. Ultralytics (reuse already-installed CPU torch & headless opencv)
RUN pip install --no-cache-dir --prefer-binary ultralytics && \
    pip uninstall -y opencv-python || true && \
    pip install --no-cache-dir --force-reinstall --no-deps opencv-python-headless

COPY --chown=user download_models.py export_onnx.py api.py ./
COPY --chown=user thai_alpr ./thai_alpr
COPY --chown=user models/plate_reader_v2.pt ./models/plate_reader_v2.pt
COPY --chown=user models/plate_pose_detector.pt ./models/plate_pose_detector.pt

# 4. Download fallback Stage-1 detectors, export Pose + Reader V2 (640) to ONNX, and clean cache
RUN python -c "import os, shutil; from huggingface_hub import hf_hub_download; os.makedirs('models', exist_ok=True); \
    [shutil.copy2(hf_hub_download(repo_id=r, repo_type=t, filename=f), d) for r,t,f,d in [ \
      ('Rattatammanoon/hurricane-od-thai-plate-detector','model','HurricaneOD_beta.pt','models/hurricane_plate_detector.pt'), \
      ('Sompote/License_plate_V_2','space','detect_plate.pt','models/sompote_plate_detector.pt') \
    ]]" && \
    python export_onnx.py && \
    rm -rf $HOME/.cache/huggingface $HOME/.cache/pip

EXPOSE 8000
CMD ["sh", "-c", "uvicorn api:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
