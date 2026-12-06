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
    ALPR_FAST=true \
    OMP_NUM_THREADS=2 \
    OPENBLAS_NUM_THREADS=2 \
    MKL_NUM_THREADS=2

WORKDIR $HOME/app

COPY --chown=user requirements.txt .

# 1. Force CPU-only PyTorch (use --index-url so PyPI never pulls huge CUDA wheels)
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu \
        torch torchvision

# 2. Install remaining deps using prebuilt wheels + headless OpenCV (skip lapx compile; scipy handles ByteTrack)
RUN grep -v '^lapx' requirements.txt | \
    sed 's/^opencv-python.*/opencv-python-headless>=4.10.0/' > requirements.docker.txt && \
    pip install --no-cache-dir --prefer-binary -r requirements.docker.txt && \
    pip uninstall -y opencv-python || true && \
    pip install --no-cache-dir --force-reinstall --no-deps opencv-python-headless && \
    rm -f requirements.docker.txt

COPY --chown=user download_models.py export_onnx.py api.py ./
COPY --chown=user thai_alpr ./thai_alpr

# 3. Download fast CPU models, export to ONNX, and remove cache
RUN python -c "import os, shutil; from huggingface_hub import hf_hub_download; os.makedirs('models', exist_ok=True); \
    [shutil.copy2(hf_hub_download(repo_id=r, repo_type=t, filename=f), d) for r,t,f,d in [ \
      ('Rattatammanoon/hurricane-od-thai-plate-detector','model','HurricaneOD_beta.pt','models/hurricane_plate_detector.pt'), \
      ('Sompote/License_plate_V_2','space','detect_plate.pt','models/sompote_plate_detector.pt'), \
      ('tanawichsingpae/thai-license-plate-ocr','model','best.pt','models/plate_reader.pt') \
    ]]" && \
    python export_onnx.py && \
    rm -rf $HOME/.cache/huggingface $HOME/.cache/pip

EXPOSE 8000
CMD ["sh", "-c", "uvicorn api:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
