"""Settings for Crate Scraper. Everything can be overridden with environment variables."""
from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

# Where uploaded songs and finished kits are stored. Kept between runs, which is what
# powers the "History" list (no need to re-analyze a song you already processed).
DATA_DIR = Path(os.environ.get("CRATE_DATA_DIR", BASE_DIR.parent / "data")).resolve()
JOBS_DIR = DATA_DIR / "jobs"
JOBS_DIR.mkdir(parents=True, exist_ok=True)

# Demucs model. htdemucs = Hybrid Transformer Demucs (4 stems: drums, bass, other, vocals).
DEMUCS_MODEL = os.environ.get("CRATE_DEMUCS_MODEL", "htdemucs")

# "auto" picks the GPU (CUDA) when one is present, otherwise the CPU.
DEVICE = os.environ.get("CRATE_DEVICE", "auto")

# Set CRATE_ALLOW_ROUGH_STEMS=0 to make a job fail instead of falling back to the
# rough (non-AI) stem splitter when Demucs cannot be loaded.
ALLOW_ROUGH_STEMS = os.environ.get("CRATE_ALLOW_ROUGH_STEMS", "1") != "0"

# Working sample rate for analysis and stems.
SAMPLE_RATE = 44100

ALLOWED_EXTENSIONS = {".wav", ".flac", ".mp3", ".aiff", ".aif", ".m4a"}
MAX_UPLOAD_MB = int(os.environ.get("CRATE_MAX_UPLOAD_MB", "400"))

# Built frontend (served by FastAPI in the one-command / docker setups).
FRONTEND_DIST = Path(os.environ.get("CRATE_FRONTEND_DIST", BASE_DIR.parent / "frontend" / "dist")).resolve()
