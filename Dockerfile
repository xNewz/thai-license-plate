# Production Dockerfile for ThaiPlate ALPR API (Optimized for 2-Core CPU VPS with ONNX Runtime)
FROM python:3.10-slim

# System libraries for OpenCV + Thai system font for Pillow overlay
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
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu \
        torch torchvision && \
    pip install --no-cache-dir -r requirements.txt

COPY --chown=user download_models.py export_onnx.py api.py ./
COPY --chown=user thai_alpr ./thai_alpr

# Download weights and export to ONNX at build time for 2-4x faster CPU inference
RUN python download_models.py && python export_onnx.py

EXPOSE 8000
CMD ["sh", "-c", "uvicorn api:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
