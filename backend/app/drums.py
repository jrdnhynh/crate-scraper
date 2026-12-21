"""Drum one-shots: find every hit in the drum stem, describe how it sounds, sort it into a
category, drop near-duplicates and keep the cleanest few of each kind.

Classification uses hand-tuned rules on a handful of sound features (how much low end,
how bright, how noisy, how long it rings, whether it is several fast bursts like a clap).
It is fast, needs no extra downloads, and is right most of the time on real drums.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

# Category key -> (zip folder, file label, longest length we keep in seconds)
DRUM_CATEGORIES: dict[str, tuple[str, str, float]] = {
    "kicks": ("Kicks", "Kick", 1.0),
    "snares": ("Snares", "Snare", 0.8),
    "claps": ("Claps", "Clap", 0.8),
    "hats": ("Hats", "Hat", 0.35),
    "openhats": ("Open Hats", "OpenHat", 1.2),
    "cymbals": ("Cymbals", "Cymbal", 3.0),
    "percussion": ("Percussion", "Perc", 1.0),
}
MAX_PER_CATEGORY = 8
MIN_PER_CATEGORY = 3


@dataclass
class Hit:
    start: int  # sample index in the stem
    end: int
    category: str = "percussion"
    features: dict = field(default_factory=dict)
    vector: np.ndarray | None = None
    quality: float = 0.0
    bleed: float = 0.0
    truncated: bool = False


def _mono(x: np.ndarray) -> np.ndarray:
    return x.mean(0) if x.ndim == 2 else x


def find_onsets(drums: np.ndarray, sr: int) -> np.ndarray:
    import librosa

    y = _mono(drums)
    hop = 256
    env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop, n_mels=64)
    if env.max() <= 0:
        return np.array([], dtype=int)
    env = env / env.max()
    frames = librosa.onset.onset_detect(
        onset_envelope=env, sr=sr, hop_length=hop, backtrack=True, delta=0.03, wait=int(0.03 * sr / hop)
    )
    return librosa.frames_to_samples(frames, hop_length=hop)


def _envelope(y: np.ndarray, sr: int, ms: float = 2.0) -> np.ndarray:
    n = max(1, int(sr * ms / 1000))
    m = (y.size // n) * n
    if m == 0:
        return np.abs(y)
    return np.abs(y[:m]).reshape(-1, n).max(1)


def describe(seg: np.ndarray, sr: int, pre: np.ndarray | None = None) -> dict:
    """Sound features of one mono hit. `pre` is the audio just before the hit: its spectrum is
    subtracted so a ringing kick or cymbal from earlier doesn't get counted as part of this hit."""
    n_fft = 4096
    L = min(seg.size, int(0.08 * sr), n_fft)
    win = np.zeros(n_fft)
    win[:L] = seg[:L] * np.hanning(L) if L > 8 else seg[:L]
    spec = np.abs(np.fft.rfft(win)) ** 2
    if pre is not None and pre.size > 64:
        P = min(pre.size, L)
        pw = np.zeros(n_fft)
        pw[:P] = pre[-P:] * np.hanning(P)
        spec = np.maximum(spec - (np.abs(np.fft.rfft(pw)) ** 2) * (L / P), 0)
    spec = spec + 1e-12
    freqs = np.fft.rfftfreq(n_fft, 1 / sr)
    total = spec.sum()

    def band(lo, hi):
        return float(spec[(freqs >= lo) & (freqs < hi)].sum() / total)

    # Measure how long it rings in the band where this hit lives, so a bass or kick tail
    # underneath a hi-hat doesn't make the hat look long.
    lo_e, mid_e, hi_e = band(20, 400), band(400, 3000), band(3000, sr / 2)
    from scipy.signal import butter, sosfilt

    if hi_e >= max(lo_e, mid_e):
        sos = butter(2, 3000, "highpass", fs=sr, output="sos")
    elif lo_e >= mid_e:
        sos = butter(2, 400, "lowpass", fs=sr, output="sos")
    else:
        sos = butter(2, [400, 3000], "bandpass", fs=sr, output="sos")
    both = sosfilt(sos, np.concatenate([pre if pre is not None else np.zeros(0), seg]))
    n_pre = 0 if pre is None else pre.size
    dseg = both[n_pre:]
    pre_lvl = float(np.abs(both[max(0, n_pre - int(0.005 * sr)) : n_pre]).max()) if n_pre else 0.0
    env = _envelope(dseg, sr, 2.0)
    peak_i = int(np.argmax(env)) if env.size else 0
    pk = float(env[peak_i]) if env.size else 0.0
    # Rings until -30 dB, or until it sinks back into whatever was already sounding before it.
    below = np.nonzero(env[peak_i:] < max(pk * 0.0316, pre_lvl * 1.1))[0]
    decay = (below[0] if below.size else env.size - peak_i) * 0.002
    peak = float(np.abs(seg).max()) if seg.size else 0.0

    # Claps are several separate bursts in the first ~40 ms, with dips in between.
    clap_band = sosfilt(butter(2, [800, 3500], "bandpass", fs=sr, output="sos"), seg[: int(0.06 * sr)])
    fine = _envelope(clap_band[: int(0.05 * sr)], sr, 1.0)
    bursts = 0
    if fine.size > 5 and fine.max() > 0:
        f = np.convolve(fine / fine.max(), np.ones(3) / 3, mode="same")
        peaks = [i for i in range(1, f.size - 1) if f[i] > 0.3 and f[i] >= f[i - 1] and f[i] > f[i + 1]]
        last = None
        for i in peaks:
            if last is None or f[last:i].min() < 0.6 * min(f[last], f[i]):
                bursts += 1
                last = i

    flat = float(np.exp(np.mean(np.log(spec))) / np.mean(spec))
    centroid = float((freqs * spec).sum() / total)
    return {
        "sub": band(20, 120),
        "lowmid": band(120, 400),
        "mid": band(400, 2000),
        "highmid": band(2000, 6000),
        "high": band(6000, sr / 2),
        "centroid": centroid,
        "flatness": flat,
        "decay": float(decay),
        "bursts": bursts,
        "peak": peak,
    }


def classify(f: dict) -> str:
    bright = f["highmid"] + f["high"]
    if f["sub"] > 0.42 and f["centroid"] < 3000:
        return "kicks"
    if f["bursts"] >= 3 and f["sub"] < 0.15 and f["lowmid"] < 0.25 and f["mid"] + f["highmid"] > 0.4:
        return "claps"
    metallic = f["high"] > 0.45 or (bright > 0.8 and f["centroid"] > 6000)
    if metallic and f["sub"] + f["lowmid"] < 0.12:
        if f["decay"] >= 0.6:
            return "cymbals"
        if f["decay"] >= 0.12:
            return "openhats"
        return "hats"
    if f["bursts"] >= 3 and f["sub"] < 0.2 and f["lowmid"] < 0.25:
        return "claps"
    if f["lowmid"] + f["mid"] > 0.2 and bright > 0.15 and f["sub"] < 0.35:
        return "snares"
    if f["bursts"] >= 3 and f["sub"] < 0.2:
        return "claps"
    if f["sub"] > 0.3 and f["centroid"] < 900:
        return "kicks"
    return "percussion"


def _vector(seg: np.ndarray, sr: int, f: dict) -> np.ndarray:
    """A compact fingerprint used to spot near-identical hits."""
    import librosa

    head = seg[: int(0.15 * sr)]
    if head.size < 2048:
        head = np.pad(head, (0, 2048 - head.size))
    mfcc = librosa.feature.mfcc(y=head, sr=sr, n_mfcc=13, n_fft=2048, hop_length=512)
    v = np.concatenate([mfcc.mean(1), mfcc.std(1) * 0.5, [np.log1p(f["decay"] * 10) * 10]])
    return v.astype(np.float32)


def extract(
    drums: np.ndarray, others: np.ndarray | None, sr: int, on_step=None
) -> dict[str, list[tuple[np.ndarray, Hit]]]:
    """Returns {category: [(stereo_audio, hit), ...]} with the best few hits per category."""

    def step(label: str, frac: float):
        if on_step:
            on_step(label, frac)

    step("Finding drum hits…", 0.0)
    y = _mono(drums)
    other_y = _mono(others) if others is not None else None
    onsets = find_onsets(drums, sr)
    if onsets.size == 0:
        return {}

    song_peak = float(np.abs(y).max()) or 1.0
    hits: list[Hit] = []
    longest = max(v[2] for v in DRUM_CATEGORIES.values())
    bounds = np.append(onsets, y.size)
    # Very long songs: look at up to 900 hits, spread evenly.
    idx = np.arange(onsets.size)
    if idx.size > 900:
        idx = np.linspace(0, onsets.size - 1, 900).astype(int)

    step("Sorting kicks, snares and hats…", 0.2)
    for n, i in enumerate(idx):
        s = int(onsets[i])
        nxt = int(bounds[i + 1])
        e = min(nxt, s + int(longest * sr), y.size)
        if e - s < int(0.03 * sr):
            continue
        seg = y[s:e]
        f = describe(seg, sr, y[max(0, s - int(0.04 * sr)) : s])
        if f["peak"] < 0.05 * song_peak:  # ghost notes and noise
            continue
        cat = classify(f)
        max_len = DRUM_CATEGORIES[cat][2]
        # Trim the tail once the sound has died away (-45 dB) or the category limit is hit.
        env = _envelope(y[s : min(s + int(max_len * sr), y.size)], sr, 2.0)
        pk = int(np.argmax(env))
        quiet = np.nonzero(env[pk:] < env[pk] * 0.0056)[0]
        natural_end = s + int(((pk + quiet[0]) if quiet.size else env.size) * 0.002 * sr) + int(0.02 * sr)
        end = min(natural_end, s + int(max_len * sr), y.size)
        truncated = nxt < end - int(0.03 * sr)
        end = min(end, nxt + int(0.005 * sr)) if truncated else end

        bleed = 0.0
        if other_y is not None:
            d_e = float(np.mean(y[s:end] ** 2)) + 1e-12
            o_e = float(np.mean(other_y[s:end] ** 2))
            bleed = o_e / (o_e + d_e)
        h = Hit(start=s, end=end, category=cat, features=f, bleed=bleed, truncated=truncated)
        h.vector = _vector(y[s:end], sr, f)
        hits.append(h)
        if n % 50 == 0:
            step("Sorting kicks, snares and hats…", 0.2 + 0.6 * n / max(1, idx.size))

    # Quality: little bleed from other instruments, not cut off by the next hit, loud enough.
    for h in hits:
        loud = min(1.0, h.features["peak"] / (0.6 * song_peak))
        h.quality = 0.55 * (1 - h.bleed) + 0.25 * (0.0 if h.truncated else 1.0) + 0.2 * loud

    step("Keeping the cleanest hits…", 0.85)
    out: dict[str, list[tuple[np.ndarray, Hit]]] = {}
    for cat in DRUM_CATEGORIES:
        group = sorted((h for h in hits if h.category == cat), key=lambda h: -h.quality)
        if not group:
            continue
        chosen = dedupe(group)
        out[cat] = [(drums[:, h.start : h.end].copy() if drums.ndim == 2 else drums[h.start : h.end].copy(), h) for h in chosen]
    return out


def dedupe(group: list[Hit]) -> list[Hit]:
    """Greedy pick in quality order, skipping hits that sound nearly the same as one we kept.
    The 'nearly the same' distance adapts to how varied this song's hits are."""
    if len(group) <= 1:
        return group
    V = np.stack([h.vector for h in group])
    V = (V - V.mean(0)) / (V.std(0) + 1e-6)
    d = np.linalg.norm(V[:, None] - V[None], axis=-1)
    pairwise = d[np.triu_indices(len(group), 1)]
    thr = 0.45 * float(np.median(pairwise)) if pairwise.size else 0.0
    kept: list[int] = []
    floor = 0.7 * group[0].quality  # group is sorted best first; skip clearly worse takes
    for i in range(len(group)):
        if group[i].quality >= floor and all(d[i, j] > thr for j in kept):
            kept.append(i)
        if len(kept) >= MAX_PER_CATEGORY:
            break
    # Too few distinct hits? Top up with the next best ones so there is still a choice.
    i = 0
    while len(kept) < min(MIN_PER_CATEGORY, len(group)) and i < len(group):
        if i not in kept:
            kept.append(i)
        i += 1
    return [group[i] for i in kept]
