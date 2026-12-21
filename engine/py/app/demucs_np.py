"""Demucs (htdemucs) stem separation with numpy, around an ONNX copy of the network.

This mirrors demucs.apply.apply_model(model, mix, shifts=1, split=True, overlap=0.25) and the
HTDemucs spectrogram steps exactly, so the stems match the PyTorch version. The network itself
(everything between the spectrogram and the inverse spectrogram) runs in ONNX Runtime, on the
GPU through WebGPU when the browser has it. `infer` is that call: it takes the waveform
segment (1, 2, SEGMENT) and its complex-as-channels spectrogram (1, 4, 2048, 336) and returns
(spec (1, 4, 4, 2048, 336), wave (1, 4, 2, SEGMENT)).
"""
from __future__ import annotations

import math
import random

import numpy as np

SR = 44100
SEGMENT = 343980  # int(39/5 * 44100), the length the model was trained on
NFFT = 4096
HOP = 1024
SOURCES = ["drums", "bass", "other", "vocals"]
_WINDOW = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(NFFT) / NFFT)).astype(np.float64)  # periodic hann


def _stft(x: np.ndarray) -> np.ndarray:
    """torch.stft(n_fft=4096, hop=1024, hann, normalized=True, center=True, reflect). x: (C, N)."""
    pad = NFFT // 2
    xp = np.pad(x, ((0, 0), (pad, pad)), mode="reflect")
    n_frames = 1 + (xp.shape[-1] - NFFT) // HOP
    idx = np.arange(NFFT)[None, :] + HOP * np.arange(n_frames)[:, None]
    frames = xp[:, idx] * _WINDOW  # (C, T, NFFT)
    z = np.fft.rfft(frames, axis=-1) / math.sqrt(NFFT)
    return np.transpose(z, (0, 2, 1))  # (C, F, T)


def _istft(z: np.ndarray, length: int) -> np.ndarray:
    """torch.istft(n_fft=4096, hop=1024, hann, normalized=True, center=True, length=length). z: (..., F, T)."""
    lead = z.shape[:-2]
    z = z.reshape(-1, z.shape[-2], z.shape[-1])
    n_frames = z.shape[-1]
    frames = np.fft.irfft(np.transpose(z, (0, 2, 1)) * math.sqrt(NFFT), n=NFFT, axis=-1) * _WINDOW  # (B, T, NFFT)
    total = NFFT + HOP * (n_frames - 1)
    y = np.zeros((z.shape[0], total))
    env = np.zeros(total)
    w2 = _WINDOW ** 2
    for t in range(n_frames):
        s = t * HOP
        y[:, s:s + NFFT] += frames[:, t]
        env[s:s + NFFT] += w2
    start = NFFT // 2
    y = y[:, start:start + length]
    env = env[start:start + length]
    y = y / np.where(env > 1e-11, env, 1.0)
    if y.shape[-1] < length:
        y = np.pad(y, ((0, 0), (0, length - y.shape[-1])))
    return y.reshape(*lead, length)


def spec_input(seg: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """HTDemucs._spec + _magnitude for one (2, SEGMENT) segment. Returns (z complex (2, 2048, 336), mag (1, 4, 2048, 336))."""
    le = int(math.ceil(SEGMENT / HOP))
    pad = HOP // 2 * 3
    x = np.pad(seg.astype(np.float64), ((0, 0), (pad, pad + le * HOP - SEGMENT)), mode="reflect")
    z = _stft(x)[:, :-1, :]
    z = z[..., 2:2 + le]
    mag = np.stack([z.real, z.imag], axis=1).reshape(1, 4, z.shape[-2], z.shape[-1])
    return z, mag.astype(np.float32)


def spec_output(spec: np.ndarray) -> np.ndarray:
    """HTDemucs._mask (cac) + _ispec: (1, 4, 4, 2048, 336) -> waveforms (4, 2, SEGMENT)."""
    S, Fr, T = 4, spec.shape[-2], spec.shape[-1]
    m = spec.reshape(S, 2, 2, Fr, T).astype(np.float64)
    z = m[:, :, 0] + 1j * m[:, :, 1]  # (S, 2, Fr, T)
    z = np.pad(z, ((0, 0), (0, 0), (0, 1), (2, 2)))
    pad = HOP // 2 * 3
    le = HOP * int(math.ceil(SEGMENT / HOP)) + 2 * pad
    x = _istft(z, le)
    return x[..., pad:pad + SEGMENT]


def segment_count(length: int, shift: int) -> int:
    ls = length + SR // 2 - shift
    return len(range(0, ls, int(0.75 * SEGMENT)))


def weight() -> np.ndarray:
    w = np.concatenate([np.arange(1, SEGMENT // 2 + 1), np.arange(SEGMENT - SEGMENT // 2, 0, -1)]).astype(np.float64)
    return w / w.max()


def plan(mix: np.ndarray, shift: int | None = None):
    """Yields (segment (2, SEGMENT) float32, place) pairs; feed results to `Accumulator`."""
    L = mix.shape[-1]
    M = SR // 2
    if shift is None:
        shift = random.randint(0, M)
    padded = np.pad(mix, ((0, 0), (M, M)))
    P = padded.shape[-1]
    Ls = L + M - shift
    stride = int(0.75 * SEGMENT)
    for o in range(0, Ls, stride):
        clen = min(Ls - o, SEGMENT)
        delta = SEGMENT - clen
        start = shift + o - delta // 2
        end = start + SEGMENT
        cs, ce = max(0, start), min(P, end)
        seg = np.pad(padded[:, cs:ce], ((0, 0), (cs - start, end - ce))).astype(np.float32)
        yield seg, (o, clen, delta, Ls, M - shift, L)


class Accumulator:
    def __init__(self, length: int, shift: int):
        M = SR // 2
        self.Ls = length + M - shift
        self.cut = M - shift
        self.L = length
        self.out = np.zeros((4, 2, self.Ls), dtype=np.float32)
        self.sum = np.zeros(self.Ls, dtype=np.float32)
        self.w = weight().astype(np.float32)

    def add(self, place, y: np.ndarray):
        o, clen, delta = place[0], place[1], place[2]
        y = y[..., delta // 2: delta // 2 + clen]
        self.out[..., o:o + clen] += self.w[:clen] * y
        self.sum[o:o + clen] += self.w[:clen]

    def result(self) -> np.ndarray:
        """The separated sources (4, 2, length). Computed in place to keep memory down on long songs."""
        self.out /= self.sum
        return self.out[..., self.cut:self.cut + self.L]


def run_segment(seg: np.ndarray, infer) -> tuple[np.ndarray, np.ndarray]:
    """Inputs for the network and how to finish its outputs (for callers that await `infer`)."""
    z, mag = spec_input(seg)
    return seg[None], mag


def finish_segment(spec: np.ndarray, wave: np.ndarray) -> np.ndarray:
    return (spec_output(spec) + wave.reshape(4, 2, SEGMENT)).astype(np.float32)


def separate_sync(mix: np.ndarray, infer, shift: int | None = None, progress=None) -> dict[str, np.ndarray]:
    """For testing outside the browser: `infer(mix, mag) -> (spec, wave)` called synchronously."""
    M = SR // 2
    if shift is None:
        shift = random.randint(0, M)
    ref = mix.mean(0)
    mean, std = ref.mean(), ref.std(ddof=1) + 1e-8
    x = (mix - mean) / std
    acc = Accumulator(x.shape[-1], shift)
    items = list(plan(x, shift))
    for i, (seg, place) in enumerate(items):
        a, mag = run_segment(seg, infer)
        spec, wave = infer(a, mag)
        acc.add(place, finish_segment(spec, wave))
        if progress:
            progress((i + 1) / len(items))
    out = acc.result() * std + mean
    return {name: out[i] for i, name in enumerate(SOURCES)}
