"""Simple per-sample editing: trim, reverse, time-stretch, pitch, fades, normalize.

Edits never change the original file. Previews are rendered on the fly; "Save as new"
writes a new sound into the kit next to the original (or into Picks/ for sections picked
from the full song)."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import soundfile as sf


@dataclass
class EditParams:
    start: float = 0.0  # seconds into the source
    end: float | None = None
    reverse: bool = False
    normalize: bool = False
    fade_in_ms: float = 0.0
    fade_out_ms: float = 0.0
    semitones: float = 0.0
    stretch_ratio: float = 1.0  # >1 = faster/shorter, e.g. target_bpm / source_bpm


MAX_RENDER_SECONDS = 8 * 60


def load_region(path, start: float, end: float | None) -> tuple[np.ndarray, int]:
    info = sf.info(str(path))
    sr = info.samplerate
    s = max(0, int(round(start * sr)))
    e = info.frames if end is None else min(info.frames, int(round(end * sr)))
    if e - s < int(0.01 * sr):
        raise ValueError("The selection is too short. Drag the handles further apart.")
    if (e - s) / sr > MAX_RENDER_SECONDS:
        raise ValueError("The selection is too long to edit (8 minutes max).")
    data, _ = sf.read(str(path), start=s, stop=e, dtype="float32", always_2d=True)
    return data.T.copy(), sr


def render(audio: np.ndarray, sr: int, p: EditParams) -> np.ndarray:
    import librosa

    y = audio
    if p.reverse:
        y = y[:, ::-1].copy()
    if abs(p.stretch_ratio - 1.0) > 1e-3:
        rate = float(np.clip(p.stretch_ratio, 0.25, 4.0))
        y = np.stack([librosa.effects.time_stretch(ch, rate=rate) for ch in y])
    if abs(p.semitones) > 1e-3:
        st = float(np.clip(p.semitones, -24, 24))
        y = np.stack([librosa.effects.pitch_shift(ch, sr=sr, n_steps=st, res_type="soxr_hq") for ch in y])
    n = y.shape[-1]
    fi = min(n // 2, int(sr * max(0.0, p.fade_in_ms) / 1000))
    fo = min(n // 2, int(sr * max(0.0, p.fade_out_ms) / 1000))
    # Always at least a tiny fade so a trimmed edge never clicks.
    fi = max(fi, min(n // 2, int(sr * 0.002)))
    fo = max(fo, min(n // 2, int(sr * 0.003)))
    y = y.astype(np.float32, copy=True)
    if fi:
        y[:, :fi] *= np.linspace(0, 1, fi, dtype=np.float32)
    if fo:
        y[:, -fo:] *= np.linspace(1, 0, fo, dtype=np.float32)
    if p.normalize:
        peak = float(np.abs(y).max())
        if peak > 1e-6:
            y *= 0.891 / peak  # -1 dBFS
    return np.clip(y, -1.0, 1.0)
