#!/usr/bin/env bash
set -euo pipefail
python -m pip install --upgrade pip
# Install CPU-only torch first so Linux does not download huge CUDA dependencies.
python -m pip install --index-url https://download.pytorch.org/whl/cpu "torch==2.5.1+cpu"
python -m pip install -r requirements.txt
