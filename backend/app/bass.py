"""808s / bass notes: find clean, sustained notes in the bass stem and label them with
their pitch (e.g. 808_C#.wav)."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .analysis import NOTE_NAMES

MAX_NOTES = 8
MIN_LEN = 0.25  # seconds of steady pitch
MAX_LEN = 2.0


@dataclass
class BassNote:
    start: int
    end: int
    midi: int
    note: str
    quality: float


def extract(bass: np.ndarray, drums: np.ndarray | None, sr: int) -> list[tuple[np.ndarray, BassNote]]:
    import librosa

    y = bass.mean(0) if bass.ndim == 2 else bass
    if float(np.sqrt(np.mean(y**2))) < 1e-3:
        return []
    asr = 11025
    yl = librosa.resample(y, orig_sr=sr, target_sr=asr, res_type="soxr_hq")
    hop = 256
    f0, voiced, prob = librosa.pyin(
        yl, fmin=28, fmax=320, sr=asr, frame_length=2048, hop_length=hop, fill_na=np.nan
    )
    rms = librosa.feature.rms(y=yl, frame_length=2048, hop_length=hop)[0][: f0.size]
    loud = rms > 0.15 * (np.percentile(rms, 95) + 1e-9)
    midi = np.where(voiced & loud, np.round(librosa.hz_to_midi(np.nan_to_num(f0, nan=1.0))), -1).astype(int)

    # Onsets in the bass stem mark where notes begin.
    on = set(librosa.onset.onset_detect(y=yl, sr=asr, hop_length=hop, backtrack=True).tolist())
    dr = drums.mean(0) if drums is not None and drums.ndim == 2 else drums

    notes: list[BassNote] = []
    t = 0
    fps = asr / hop
    while t < midi.size:
        if midi[t] < 0:
            t += 1
            continue
        u = t
        while u + 1 < midi.size and midi[u + 1] == midi[t]:
            u += 1
        length = (u - t + 1) / fps
        if length >= MIN_LEN:
            # Start at the nearest onset just before the steady part, so we catch the attack.
            start_f = max([o for o in on if t - int(0.12 * fps) <= o <= t] or [t])
            s = int(start_f / fps * sr)
            e = min(int((u + 1) / fps * sr), s + int(MAX_LEN * sr), y.size)
            stability = float(np.nanmean(prob[t : u + 1]))
            bleed = 0.0
            if dr is not None:
                b_e = float(np.mean(y[s:e] ** 2)) + 1e-12
                d_e = float(np.mean(dr[s:e] ** 2))
                bleed = d_e / (d_e + b_e)
            q = 0.4 * stability + 0.3 * min(1.0, length / 1.0) + 0.3 * (1 - bleed)
            m = int(midi[t])
            notes.append(BassNote(s, e, m, NOTE_NAMES[m % 12], q))
        t = u + 1

    # Prefer a spread of different notes: best take of each note first, then second takes.
    notes.sort(key=lambda n: -n.quality)
    chosen: list[BassNote] = []
    for take in (1, 2):
        for n in notes:
            if len(chosen) >= MAX_NOTES:
                break
            same = sum(1 for c in chosen if c.midi == n.midi)
            if same == take - 1 and n not in chosen:
                chosen.append(n)
    chosen.sort(key=lambda n: n.midi)
    return [(bass[:, n.start : n.end].copy() if bass.ndim == 2 else bass[n.start : n.end].copy(), n) for n in chosen]
