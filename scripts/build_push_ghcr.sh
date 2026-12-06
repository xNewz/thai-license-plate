#!/usr/bin/env bash
set -euo pipefail

IMAGE="ghcr.io/xnewz/thaiplate-api"
TAG="${1:-latest}"
PLATFORM="${PLATFORM:-linux/amd64}"
BUILDER_NAME="thaiplate-builder"

echo "==> Target image: ${IMAGE}:${TAG} (${PLATFORM})"

if ! docker info >/dev/null 2>&1; then
  echo "[ERROR] Docker is not running. Please open Docker Desktop first."
  exit 1
fi

# Auto-login to ghcr.io using GITHUB_TOKEN or GitHub CLI (`gh auth token`)
if [[ -n "${GITHUB_TOKEN:-}" ]]; then
  echo "$GITHUB_TOKEN" | docker login ghcr.io -u xNewz --password-stdin
elif command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  gh auth token | docker login ghcr.io -u xNewz --password-stdin
else
  echo "[WARN] Not auto-logged into ghcr.io. Assuming existing Docker login."
fi

# Ensure buildx builder exists for cross-platform build (Apple Silicon -> linux/amd64)
if ! docker buildx inspect "$BUILDER_NAME" >/dev/null 2>&1; then
  docker buildx create --name "$BUILDER_NAME" --driver docker-container --use
else
  docker buildx use "$BUILDER_NAME"
fi

echo "==> Building and pushing ${IMAGE}:${TAG}..."
TAGS=(-t "${IMAGE}:${TAG}")
if [[ "$TAG" != "latest" ]]; then
  TAGS+=(-t "${IMAGE}:latest")
fi

docker buildx build \
  --platform "$PLATFORM" \
  "${TAGS[@]}" \
  --push \
  .

echo ""
echo "==> Done! On your VPS, run:"
echo "    sudo docker compose pull && sudo docker compose up -d"
