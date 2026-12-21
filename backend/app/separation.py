"""Stem separation: split a song into vocals, drums, bass and other (melody).

Uses Demucs (htdemucs). If Demucs or its model can't be loaded, falls back to a rough
splitter built from classic DSP (harmonic/percussive separation + filtering) so the
app still works, and tells the user the stems are rough.
"""
from __future__ import annotations

import logging
import threading
from dataclasses import dataclass
from typing import Callable

import numpy as np

from .config import ALLOW_ROUGH_STEMS, DEMUCS_MODEL, DEVICE, SAMPLE_RATE

log = logging.getLogger("crate.separation")

STEM_NAMES = ["vocals", "drums", "bass", "other"]
ProgressFn = Callable[[float], None]

_model = None
_model_lock = threading.Lock()


@dataclass
class SeparationResult:
    stems: dict[str, np.ndarray]  # name -> (2, samples) float32 at SAMPLE_RATE
    method: str  # "demucs" or "rough"
    device: str
    note: str = ""


def pick_device() -> str:
    if DEVICE != "auto":
        return DEVICE
    return "cuda" if gpu_status()["usable"] else "cpu"


_GPU: dict | None = None


def nvidia_gpu_name() -> str | None:
    """Name of an NVIDIA card in this computer (via nvidia-smi), even if PyTorch can't use it."""
    import os
    import shutil
    import subprocess

    exe = shutil.which("nvidia-smi")
    if not exe:
        for p in (r"C:\Windows\System32\nvidia-smi.exe", r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe"):
            if os.path.isfile(p):
                exe = p
                break
    if not exe:
        return None
    try:
        out = subprocess.run([exe, "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True, timeout=10)
        name = out.stdout.strip().splitlines()[0].strip() if out.returncode == 0 and out.stdout.strip() else None
        return name or "NVIDIA GPU"
    except Exception:  # noqa: BLE001
        return "NVIDIA GPU"


def gpu_status() -> dict:
    """Can PyTorch really run on the GPU? Checked once by running a tiny calculation on it, because a
    PyTorch build made for older cards can see a new card (e.g. RTX 50-series) but not run on it."""
    global _GPU
    if _GPU is not None:
        return _GPU
    card = nvidia_gpu_name()
    st = {"usable": False, "card": card, "note": "", "torch_cuda": None}
    try:
        import torch

        st["torch_cuda"] = torch.version.cuda
        if torch.cuda.is_available():
            x = torch.ones(64, 64, device="cuda")
            float((x @ x).sum().item())
            st["usable"] = True
            st["card"] = torch.cuda.get_device_name(0)
        elif card:
            st["note"] = (f"Found your {card}, but the installed PyTorch is the CPU-only version"
                          if torch.version.cuda is None else
                          f"Found your {card}, but PyTorch (CUDA {torch.version.cuda}) can't reach it. "
                          "Updating your NVIDIA driver may help")
    except Exception as e:  # noqa: BLE001
        if card:
            st["note"] = (f"Found your {card}, but this PyTorch build can't run on it "
                          f"({e.__class__.__name__}). RTX 50-series cards need the CUDA 12.8 or newer build")
    if st["note"]:
        st["note"] += ". Close Crate Scraper and double-click gpu-setup.bat to fix it."
    _GPU = st
    return st


BLOCKED_MARKERS = ("application control policy", "winerror 4551", "smart app control", "blocked this file")


def _blocked_by_windows(e: BaseException) -> bool:
    """Windows Smart App Control / App Control refuses to load PyTorch's DLLs, e.g.
    'DLL load failed while importing _C: An Application Control policy has blocked this file.'"""
    text = f"{e} {getattr(e, '__cause__', '') or ''}".lower()
    return getattr(e, "winerror", None) == 4551 or any(m in text for m in BLOCKED_MARKERS)


def demucs_available() -> tuple[bool, str]:
    try:
        import torch  # noqa: F401
    except Exception as e:  # pragma: no cover - depends on install
        if _blocked_by_windows(e):
            return False, (
                "Windows Security (Smart App Control) blocked PyTorch, the AI library Demucs needs, "
                "so it couldn't load."
            )
        return False, f"PyTorch, the AI library Demucs needs, couldn't load ({e.__class__.__name__}: {e})."
    try:
        import demucs  # noqa: F401
    except Exception as e:  # pragma: no cover
        return False, f"Demucs is not installed ({e.__class__.__name__}: {e})."
    return True, ""


def _load_model():
    global _model
    with _model_lock:
        if _model is None:
            from demucs.pretrained import get_model

            m = get_model(DEMUCS_MODEL)
            m.eval()
            _model = m
    return _model


class _ProgressPool:
    """Stand-in for demucs's thread pool that reports how many chunks are done."""

    class _Result:
        def __init__(self, pool, func, args, kwargs):
            self.pool, self.func, self.args, self.kwargs = pool, func, args, kwargs

        def result(self):
            out = self.func(*self.args, **self.kwargs)
            self.pool.done += 1
            self.pool.report()
            return out

    def __init__(self, on_progress: ProgressFn):
        self.on_progress = on_progress
        self.submitted = 0
        self.done = 0

    def submit(self, func, *args, **kwargs):
        self.submitted += 1
        return _ProgressPool._Result(self, func, args, kwargs)

    def report(self):
        if self.submitted:
            self.on_progress(min(1.0, self.done / self.submitted))


def separate_demucs(audio: np.ndarray, on_progress: ProgressFn) -> SeparationResult:
    import torch
    from demucs.apply import apply_model

    device = pick_device()
    model = _load_model()
    if model.samplerate != SAMPLE_RATE:
        from .audio_io import resample

        audio = resample(audio, SAMPLE_RATE, model.samplerate)

    wav = torch.from_numpy(audio)
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    wav = (wav - mean) / std

    pool = _ProgressPool(on_progress)
    with torch.no_grad():
        sources = apply_model(
            model, wav[None], device=device, shifts=1, split=True, overlap=0.25,
            progress=False, pool=pool,
        )[0]
    sources = sources * std + mean

    stems = {}
    for name, src in zip(model.sources, sources):
        arr = src.cpu().numpy().astype(np.float32)
        if model.samplerate != SAMPLE_RATE:
            from .audio_io import resample

            arr = resample(arr, model.samplerate, SAMPLE_RATE)
        stems[name] = arr
    note = "" if device == "cuda" else "Running on CPU, so separation is slower than with a GPU."
    return SeparationResult(stems=stems, method="demucs", device=device, note=note)


def separate_rough(audio: np.ndarray, on_progress: ProgressFn) -> SeparationResult:
    """Non-AI fallback. Quality is much lower than Demucs, but every later step still works."""
    import librosa
    from scipy.signal import butter, sosfiltfilt

    sr = SAMPLE_RATE
    n_fft, hop = 4096, 1024
    stems = {k: np.zeros_like(audio) for k in STEM_NAMES}

    for i, ch in enumerate(audio):
        S = librosa.stft(ch, n_fft=n_fft, hop_length=hop)
        H, P = librosa.decompose.hpss(S, margin=(1.0, 2.0))
        on_progress(0.25 + 0.3 * i)
        drums = librosa.istft(P, hop_length=hop, length=ch.size)
        harm = librosa.istft(H, hop_length=hop, length=ch.size)
        stems["drums"][i] = drums
        low = sosfiltfilt(butter(4, 160, "low", fs=sr, output="sos"), harm)
        stems["bass"][i] = low
        stems["other"][i] = harm - low

    # Vocals: centre-panned harmonic content in the voice range.
    centre_h = stems["other"].mean(0)
    voice_band = butter(4, [180, 6000], "bandpass", fs=sr, output="sos")
    centre_v = sosfiltfilt(voice_band, centre_h)
    vox = np.stack([centre_v, centre_v]).astype(np.float32) * 0.8
    stems["vocals"] = vox
    stems["other"] = (stems["other"] - 0.6 * vox).astype(np.float32)
    on_progress(1.0)
    return SeparationResult(
        stems={k: v.astype(np.float32) for k, v in stems.items()},
        method="rough",
        device="cpu",
    )


def separate(audio: np.ndarray, on_progress: ProgressFn) -> SeparationResult:
    ok, why = demucs_available()
    if ok:
        try:
            return separate_demucs(audio, on_progress)
        except Exception as e:
            log.exception("Demucs failed")
            if "urlopen" in str(e) or "URLError" in e.__class__.__name__ or "HTTP Error" in str(e):
                why = "Couldn't download the Demucs AI model (it needs internet the first time, about 80 MB)."
            else:
                why = f"Demucs could not run ({e.__class__.__name__}: {e})."
    if not ALLOW_ROUGH_STEMS:
        raise RuntimeError(why)
    res = separate_rough(audio, on_progress)
    fix = (
        "See the README section 'Windows blocked PyTorch' to fix this."
        if "Smart App Control" in why
        else "See the README section 'Stems sound rough' to fix this."
    )
    res.note = why + " Used the rough built-in splitter instead, so stems will bleed into each other. " + fix
    return res
