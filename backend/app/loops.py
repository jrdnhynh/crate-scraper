"""Loops: 1, 2, 4 and 8-bar sections cut on the beat grid, from the full mix and each stem,
ranked by how loopable they are.

"Loopable" means the end flows naturally back into the start. We measure it three ways:
  * the bar right after the loop sounds like the loop's first bar (the music "comes back around"),
  * the sound just before the loop's end matches the sound just before its start (smooth seam),
  * the first and last bar are about as loud as each other (no fade or build-up inside).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

BAR_COUNTS = (1, 2, 4, 8)
SOURCES = [  # (key, label, stem name or None for the full mix)
    ("full", "Full", None),
    ("drums", "Drums", "drums"),
    ("bass", "Bass", "bass"),
    ("melody", "Melody", "other"),
    ("vocals", "Vocals", "vocals"),
]
# How many loops to keep for each (source, bar count).
KEEP = {
    "full": {1: 2, 2: 2, 4: 3, 8: 2},
    "drums": {1: 2, 2: 2, 4: 2, 8: 1},
    "bass": {1: 1, 2: 2, 4: 2, 8: 1},
    "melody": {1: 1, 2: 2, 4: 2, 8: 1},
    "vocals": {1: 1, 2: 1, 4: 2, 8: 1},
}
FEAT_SR = 22050
SEAM_MS = 12  # crossfade at the loop point


@dataclass
class Loop:
    source: str
    label: str
    bars: int
    start: int  # samples at full rate
    length: int
    score: float  # 0..1


def _corr(a: np.ndarray, b: np.ndarray) -> float:
    a = a - a.mean()
    b = b - b.mean()
    d = float(np.linalg.norm(a) * np.linalg.norm(b))
    return float(a @ b / d) if d > 1e-9 else 0.0


def _beat_features(y: np.ndarray, beats: np.ndarray):
    """Per-beat descriptors of a mono signal at FEAT_SR:
    feat[i]: what beat i sounds like (log-mel + chroma averaged over the beat)
    pre[i]:  the sound in the ~50 ms just before beat i
    rms[i]:  loudness of beat i"""
    import librosa

    hop = 512
    S = librosa.feature.melspectrogram(y=y, sr=FEAT_SR, n_fft=2048, hop_length=hop, n_mels=40)
    logS = np.log1p(S * 10)
    chroma = librosa.feature.chroma_stft(S=np.abs(librosa.stft(y, n_fft=2048, hop_length=hop)) ** 2, sr=FEAT_SR)
    frames = librosa.time_to_frames(beats, sr=FEAT_SR, hop_length=hop)
    frames = np.clip(frames, 0, logS.shape[1] - 1)
    nb = len(beats)
    feat = np.zeros((nb, 52), np.float32)
    pre = np.zeros((nb, 40), np.float32)
    rms = np.zeros(nb, np.float32)
    for i in range(nb):
        f0 = frames[i]
        f1 = frames[i + 1] if i + 1 < nb else min(logS.shape[1], f0 + (f0 - frames[i - 1] if i else 20))
        f1 = max(f1, f0 + 1)
        feat[i, :40] = logS[:, f0:f1].mean(1)
        feat[i, 40:] = chroma[:, f0:f1].mean(1) * 4
        p0 = max(0, f0 - 4)
        pre[i] = logS[:, p0:max(f0, p0 + 1)].mean(1)
        s0 = int(beats[i] * FEAT_SR)
        s1 = int(beats[i + 1] * FEAT_SR) if i + 1 < nb else s0 + int(0.5 * FEAT_SR)
        seg = y[s0:s1]
        rms[i] = float(np.sqrt(np.mean(seg**2))) if seg.size else 0.0
    return feat, pre, rms


def find_loops(
    mix: np.ndarray, stems: dict[str, np.ndarray], sr: int, bpm: float, beats: list[float],
    downbeats: list[float], beats_per_bar: int, on_step=None,
) -> list[tuple[np.ndarray, Loop]]:
    import librosa

    beats_a = np.asarray(beats, dtype=float)
    if beats_a.size < beats_per_bar * 2 or not downbeats:
        return []
    # Which beat indices are downbeats.
    first_db = int(np.argmin(np.abs(beats_a - downbeats[0])))
    db_idx = np.arange(first_db, beats_a.size, beats_per_bar)
    beat_len = 60.0 / bpm
    bar_samples = beats_per_bar * beat_len * sr

    # Beat times are only accurate to ~20 ms. Snap each loop start onto the actual attack
    # (nearest onset in the full mix) so the downbeat hit isn't clipped.
    mono_mix = mix.mean(0)
    hop = 128
    env = librosa.onset.onset_strength(y=mono_mix, sr=sr, hop_length=hop)
    onsets = librosa.onset.onset_detect(onset_envelope=env, sr=sr, hop_length=hop, backtrack=True, units="samples")

    def snap(t: float) -> int:
        s0 = int(round(t * sr))
        # Beat tracking tends to land a little after the attack, so look further back than forward.
        near = onsets[(onsets >= s0 - int(0.07 * sr)) & (onsets <= s0 + int(0.035 * sr))]
        if near.size:
            return int(near[np.argmin(np.abs(near - s0))])
        return s0

    out: list[tuple[np.ndarray, Loop]] = []
    for si, (key, label, stem) in enumerate(SOURCES):
        if on_step:
            on_step(f"Finding {label.lower()} loops…", si / len(SOURCES))
        audio = mix if stem is None else stems.get(stem)
        if audio is None:
            continue
        mono = audio.mean(0)
        y = librosa.resample(mono, orig_sr=sr, target_sr=FEAT_SR, res_type="soxr_hq")
        feat, pre, rms = _beat_features(y, beats_a)
        song_level = float(np.percentile(rms, 75)) + 1e-9
        if stem is not None and float(np.sqrt(np.mean(mono**2))) < 0.02 * float(np.sqrt(np.mean(mix.mean(0) ** 2))):
            continue  # stem is basically silent (e.g. an instrumental's vocal stem)

        for bars in BAR_COUNTS:
            nbeats = bars * beats_per_bar
            cands: list[tuple[float, int, int]] = []  # (score, b0, start_sample)
            for b0 in db_idx:
                b1 = b0 + nbeats
                if b1 >= beats_a.size:
                    break
                # Skip spans where the tracked tempo drifts from the song BPM (tempo changes, bad tracking).
                span = beats_a[b1] - beats_a[b0]
                if abs(span - nbeats * beat_len) > 0.04 * nbeats * beat_len:
                    continue
                level = rms[b0:b1].mean()
                if level < 0.3 * song_level:
                    continue  # mostly silence in this source
                k = min(beats_per_bar, beats_a.size - b1)
                comes_back = np.mean([_corr(feat[b1 + j], feat[b0 + j]) for j in range(k)])
                seam = _corr(pre[b1], pre[b0])
                first, last = rms[b0 : b0 + beats_per_bar].mean(), rms[b1 - beats_per_bar : b1].mean()
                steady = 1 - abs(first - last) / (max(first, last) + 1e-9)
                score = 0.45 * max(0, comes_back) + 0.35 * max(0, seam) + 0.2 * steady
                cands.append((score, int(b0), snap(beats_a[b0])))
            chosen = _pick(cands, feat, nbeats, KEEP[key][bars])
            for score, b0, start in chosen:
                length = int(round(bars * bar_samples))
                if start + length > audio.shape[-1]:
                    continue
                clip = _cut_seamless(audio, start, length, sr)
                out.append((clip, Loop(key, label, bars, start, length, round(float(score), 3))))
    return out


def _pick(cands, feat, nbeats, keep):
    """Best-scoring loops that don't overlap much and aren't the same music repeated
    (a chorus that comes back three times only needs to be in the kit once)."""
    cands = sorted(cands, key=lambda c: -c[0])
    chosen = []
    for c in cands:
        if len(chosen) >= keep:
            break
        b0 = c[1]
        v = feat[b0 : b0 + nbeats].mean(0)
        dup = False
        for o in chosen:
            if abs(o[1] - b0) < nbeats * 0.5:
                dup = True
                break
            if _corr(v, feat[o[1] : o[1] + nbeats].mean(0)) > 0.97:
                dup = True
                break
        if not dup:
            chosen.append(c)
    return chosen


def _cut_seamless(audio: np.ndarray, start: int, length: int, sr: int) -> np.ndarray:
    """Cut [start, start+length) and blend its last few ms with the audio that leads into
    `start` in the song. When the loop wraps around, the end then runs straight into the
    start exactly as it did in the original recording: no click, no gap."""
    clip = audio[:, start : start + length].astype(np.float32).copy()
    n = min(int(sr * SEAM_MS / 1000), start, length // 4)
    if n > 8:
        lead_in = audio[:, start - n : start]
        fade = np.linspace(0.0, 1.0, n, dtype=np.float32)
        # equal-power crossfade
        clip[:, -n:] = clip[:, -n:] * np.cos(fade * np.pi / 2) + lead_in * np.sin(fade * np.pi / 2)
    return clip
