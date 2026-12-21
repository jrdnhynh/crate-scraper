"""Stem separation, browser version.

In the browser the Demucs network runs in ONNX Runtime (WebGPU or WebAssembly), which can only be
called asynchronously, while the analysis pipeline is ordinary synchronous Python. So
crate_browser.process() separates the stems first (awaiting each chunk) and leaves the result
here; pipeline.run() then picks it up through separate() as usual.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import numpy as np

STEM_NAMES = ["vocals", "drums", "bass", "other"]
ProgressFn = Callable[[float], None]

PRECOMPUTED: "SeparationResult | None" = None


@dataclass
class SeparationResult:
    stems: dict[str, np.ndarray]  # name -> (2, samples) float32 at 44.1 kHz
    method: str  # "demucs"
    device: str  # "webgpu" or "wasm"
    note: str = ""


def separate(audio: np.ndarray, on_progress: ProgressFn) -> SeparationResult:
    global PRECOMPUTED
    if PRECOMPUTED is None:
        raise RuntimeError("The stems weren't separated before the analysis started.")
    res, PRECOMPUTED = PRECOMPUTED, None
    on_progress(1.0)
    return res
