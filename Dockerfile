# Hugging Face Spaces (Docker SDK) — Free 2 vCPU / 16 GB RAM
FROM python:3.10-slim

# System libraries for OpenCV + Thai system font for Pillow overlay
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    fonts-tlwg-garuda \
    && rm -rf /var/lib/apt/lists/*

# HF Spaces runs as non-root user 1000
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    ALPR_FAST=true

WORKDIR $HOME/app

COPY --chown=user requirements.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu \
        torch torchvision && \
    pip install --no-cache-dir -r requirements.txt

COPY --chown=user download_models.py api.py ./
COPY --chown=user thai_alpr ./thai_alpr

# Pre-download Thai plate YOLO models into the image so cold starts are instant
RUN python download_models.py

EXPOSE 7860
CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "7860"]
