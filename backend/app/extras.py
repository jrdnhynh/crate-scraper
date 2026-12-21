"""Stage 7 sounds: melodic samples and FX / textures.

Melodies (from the melody stem, Demucs calls it "other"):
  * Chords and notes: short hits (stabs, plucks, piano chords). Each is labeled with the chord
    (e.g. "Am") or note it plays, found by matching its chroma against major/minor triads.
  * Phrases: 2-bar melodic phrases from different parts of the song, each labeled with its key.
    Unlike loops (picked for how well they repeat) these are picked to be different from each other.

FX and textures:
  * Intro and Outro: the song's own start and ending, cut on bar lines.
  * Build: the bars where the song rises into a drop (energy climbing in the highs).
  * Reverse cymbal: the kit's best cymbal reversed so it swells into the next bar.
  * Noise swell / noise fall: filtered noise that rises (or falls) over 2 bars at the song's BPM.
  * Ambience: the calmest, steadiest stretch of the melody stem, faded in and out.
  * Pad freeze: a chord from the song smeared into a long, soft pad.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .analysis import NOTE_NAMES

A_SR = 22050  # analysis rate


@dataclass
class Piece:
    start: int  # samples at full rate
    end: int
    label: str  # chord / note / key name
    score: float
    extra: dict = field(default_factory=dict)


def _mono(x: np.ndarray) -> np.ndarray:
    return x.mean(axis=0) if x.ndim == 2 else x


def _down(x: np.ndarray, sr: int) -> np.ndarray:
    import librosa

    return librosa.resample(_mono(x).astype(np.float32), orig_sr=sr, target_sr=A_SR)


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x)))) if x.size else 0.0


# ---------- chord naming ----------
def _templates():
    t = []
    for root in range(12):
        for q, iv in (("", (0, 4, 7)), ("m", (0, 3, 7))):
            v = np.zeros(12)
            v[[(root + i) % 12 for i in iv]] = 1
            v[root] += 0.3  # the root is usually a little stronger
            t.append((NOTE_NAMES[root] + q, v / np.linalg.norm(v)))
    return t


TEMPLATES = _templates()


def name_chroma(c: np.ndarray) -> tuple[str, str, float]:
    """('chord'|'note', name, confidence) for a 12-bin chroma vector."""
    c = np.maximum(c, 0)
    s = c.sum()
    if s <= 1e-9:
        return "note", "?", 0.0
    p = c / s
    top = int(np.argmax(p))
    second = np.sort(p)[-2]
    cn = c / (np.linalg.norm(c) + 1e-9)
    best, conf = max(((n, float(cn @ v)) for n, v in TEMPLATES), key=lambda x: x[1])
    # One pitch clearly on top, and no triad fits better -> a single note
    if p[top] > 0.3 and p[top] > 1.8 * second and conf < 0.9:
        return "note", NOTE_NAMES[top], float(min(1.0, p[top] * 2))
    return "chord", best, conf


def _chroma(y: np.ndarray) -> np.ndarray:
    import librosa

    import warnings

    if y.size < 8192:
        y = np.pad(y, (0, 8192 - y.size))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        C = librosa.feature.chroma_cqt(y=y, sr=A_SR, hop_length=512, n_chroma=12, bins_per_octave=36)
    return C.mean(axis=1)


def _tail_end(y: np.ndarray, s: int, e: int, db: float = 32) -> int:
    """Last point (in y's samples) where the sound is still within `db` of its peak."""
    seg = np.abs(y[s:e])
    if seg.size == 0:
        return e
    win = max(1, A_SR // 100)
    env = np.convolve(seg, np.ones(win) / win, mode="same")
    thr = env.max() * 10 ** (-db / 20)
    idx = np.nonzero(env > thr)[0]
    return s + int(idx[-1]) + win if idx.size else e


# ---------- melodies ----------
def melodies(other: np.ndarray, drums: np.ndarray, vocals: np.ndarray, sr: int, beats: np.ndarray,
             downbeats: np.ndarray, beats_per_bar: int, song_key: str, on_step=None):
    import librosa

    def step(label, f):
        if on_step:
            on_step(label, f)

    out: dict[str, list[tuple[np.ndarray, Piece]]] = {"chords": [], "phrases": []}
    y = _down(other, sr)
    if _rms(y) < 1e-3:
        return out
    d = _down(drums, sr)
    v = _down(vocals, sr)
    scale = sr / A_SR
    song_rms = _rms(y)

    step("Finding chords and notes…", 0.0)
    onsets = librosa.onset.onset_detect(y=y, sr=A_SR, hop_length=256, backtrack=True, units="samples",
                                        delta=0.12, wait=int(0.12 * A_SR / 256))
    hits: list[Piece] = []
    for i, s in enumerate(onsets):
        nxt = onsets[i + 1] if i + 1 < len(onsets) else len(y)
        e = min(nxt, s + int(2.0 * A_SR))
        if e - s < int(0.18 * A_SR):
            continue
        e = min(e, _tail_end(y, s, e))
        if e - s < int(0.15 * A_SR):
            continue
        seg = y[s:e]
        loud = _rms(seg)
        if loud < 0.35 * song_rms:
            continue
        kind, name, conf = name_chroma(_chroma(seg[: int(0.6 * A_SR)]))
        if name == "?":
            continue
        other_e = _rms(d[s:e]) + 0.7 * _rms(v[s:e])
        clean = loud / (loud + other_e + 1e-9)
        attack = float(np.abs(seg[: int(0.03 * A_SR)]).max() / (np.abs(seg).max() + 1e-9))
        score = conf * (0.4 + 0.6 * clean) * (0.6 + 0.4 * attack) * min(1.0, loud / song_rms)
        hits.append(Piece(int(s * scale), int(e * scale), name, score,
                          {"kind": kind, "clean": round(clean, 2), "fp": _fingerprint(seg)}))
    if hits:
        top = max(h.score for h in hits)
        hits = [h for h in hits if h.extra["clean"] >= 0.4 and h.score >= 0.35 * top]
    picked = _pick_distinct(hits, limit=12, per_label=2)
    for p in picked:
        a = other[..., p.start:p.end].copy()
        out["chords"].append((a, p))

    # Phrases: 2-bar windows from downbeats, as different from each other as possible.
    step("Finding melodic phrases…", 0.5)
    bars = 2
    bar_s = beats_per_bar * 60.0 / max(1.0, 60.0 / float(np.median(np.diff(beats))) if len(beats) > 2 else 120.0)
    starts = list(full_grid(downbeats, bar_s, other.shape[-1] / sr))
    cands: list[Piece] = []
    for i, t0 in enumerate(starts):
        if i + bars >= len(starts):
            break
        t1 = starts[i + bars]
        s, e = int(t0 * A_SR), int(t1 * A_SR)
        seg = y[s:e]
        loud = _rms(seg)
        if loud < 0.5 * song_rms:
            continue
        on_count = int(np.sum((onsets >= s) & (onsets < e)))
        if on_count < 2:
            continue
        c = _chroma(seg)
        other_e = _rms(d[s:e]) + 0.7 * _rms(v[s:e])
        clean = loud / (loud + other_e + 1e-9)
        score = clean * min(1.0, on_count / 6) * min(1.0, loud / song_rms)
        cands.append(Piece(int(t0 * sr), int(t1 * sr), "", score,
                           {"chroma": c / (np.linalg.norm(c) + 1e-9), "clean": round(clean, 2)}))
    chosen: list[Piece] = []
    for p in sorted(cands, key=lambda p: -p.score):
        if len(chosen) >= 6:
            break
        if any(abs(p.start - q.start) < (q.end - q.start) for q in chosen):
            continue
        if any(float(p.extra["chroma"] @ q.extra["chroma"]) > 0.97 for q in chosen):
            continue
        chosen.append(p)
    chosen.sort(key=lambda p: p.start)
    for p in chosen:
        a = other[..., p.start:p.end].copy()
        mid = (p.start + p.end) // 2
        names = []
        for s0, s1 in ((p.start, mid), (mid, p.end)):
            _, nm, conf = name_chroma(_chroma(_down(other[..., s0:s1], sr)))
            if conf > 0.6 and nm != "?" and (not names or names[-1] != nm):
                names.append(nm)
        p.label = song_key
        p.extra["chords"] = names
        out["phrases"].append((a, p))
    step("Melodies done", 1.0)
    return out


def _fingerprint(seg: np.ndarray) -> np.ndarray:
    import librosa

    m = librosa.feature.mfcc(y=seg[: int(0.5 * A_SR)] if seg.size > 2048 else np.pad(seg, (0, 2048)), sr=A_SR, n_mfcc=13)
    f = m.mean(axis=1)
    return f / (np.linalg.norm(f) + 1e-9)


def _pick_distinct(hits: list[Piece], limit: int, per_label: int) -> list[Piece]:
    chosen: list[Piece] = []
    per: dict[str, int] = {}
    for h in sorted(hits, key=lambda h: -h.score):
        if len(chosen) >= limit:
            break
        if per.get(h.label, 0) >= per_label:
            continue
        if any(q.label == h.label and float(q.extra["fp"] @ h.extra["fp"]) > 0.995 for q in chosen):
            continue
        per[h.label] = per.get(h.label, 0) + 1
        chosen.append(h)
    return chosen


def full_grid(downbeats: np.ndarray, bar_s: float, dur: float) -> np.ndarray:
    """Bar lines across the whole song: the detected ones, extended at the same spacing into
    quiet intros and outros where the beat tracker found no beats."""
    db = np.asarray(downbeats, dtype=float)
    if db.size < 2:
        return np.arange(0, dur, bar_s)
    sp = float(np.median(np.diff(db))) if db.size > 2 else bar_s
    head = []
    t = db[0] - sp
    while t > -0.05 * sp:
        head.append(max(0.0, t))
        t -= sp
    tail = []
    t = db[-1] + sp
    while t < dur - 0.25 * sp:
        tail.append(t)
        t += sp
    return np.array(head[::-1] + list(db) + tail)


# ---------- FX ----------
def _bar_rms(x: np.ndarray, sr: int, downbeats: np.ndarray) -> np.ndarray:
    m = _mono(x)
    edges = list(downbeats) + [m.size / sr]
    return np.array([_rms(m[int(a * sr):int(b * sr)]) for a, b in zip(edges[:-1], edges[1:])])


def _fade(a: np.ndarray, sr: int, fin: float, fout: float) -> np.ndarray:
    a = a.astype(np.float32).copy()
    n = a.shape[-1]
    i = min(n, int(fin * sr))
    o = min(n, int(fout * sr))
    if i:
        a[..., :i] *= np.linspace(0, 1, i, dtype=np.float32) ** 2
    if o:
        a[..., n - o:] *= np.linspace(1, 0, o, dtype=np.float32) ** 2
    return a


def fx(mix: np.ndarray, stems: dict[str, np.ndarray], sr: int, bpm: float, beats: np.ndarray,
       downbeats: np.ndarray, beats_per_bar: int, cymbal: np.ndarray | None, chord: tuple[np.ndarray, str] | None,
       on_step=None) -> list[tuple[np.ndarray, str, dict]]:
    """Returns (audio, kind, info) where kind is intro/outro/build/revcymbal/swell/fall/ambience/padfreeze."""
    import librosa
    from scipy.signal import butter, sosfilt

    def step(label, f):
        if on_step:
            on_step(label, f)

    res: list[tuple[np.ndarray, str, dict]] = []
    n = mix.shape[-1]
    bar_s = beats_per_bar * 60.0 / bpm
    db = full_grid(downbeats, bar_s, n / sr)
    drum_bars = _bar_rms(stems["drums"], sr, db)
    mix_bars = _bar_rms(mix, sr, db)
    loud = float(np.median(mix_bars)) if mix_bars.size else 0.0

    # Intro: from the first sound up to where the drums come in (1..8 bars), else the first 4 bars.
    step("Cutting intro and outro…", 0.0)
    m = _mono(mix)
    nz = np.nonzero(np.abs(m) > 0.01 * (np.abs(m).max() + 1e-9))[0]
    first = int(nz[0]) if nz.size else 0
    last = int(nz[-1]) if nz.size else n
    drum_med = float(np.median(drum_bars[drum_bars > 0])) if np.any(drum_bars > 0) else 0.0
    entry = next((i for i, r in enumerate(drum_bars) if r > 0.35 * drum_med), None) if drum_med else None
    if entry is not None and 1 <= entry <= 8 and db[entry] * sr - first > 0.8 * bar_s * sr:
        end_i = entry
    else:
        end_i = min(4, db.size - 1)
    a, b = first, int(db[end_i] * sr) if end_i < db.size else min(n, first + int(4 * bar_s * sr))
    if b - a > sr:
        res.append((_fade(mix[..., a:b], sr, 0.005, 0.25), "intro", {"bars": int(round((b - a) / sr / bar_s))}))

    # Outro: from the bar where the drums stop for good (or the last 4 bars) to the end of the sound.
    exit_i = None
    if drum_med:
        for i in range(len(drum_bars) - 1, -1, -1):
            if drum_bars[i] > 0.35 * drum_med:
                exit_i = i + 1
                break
    start_i = exit_i if exit_i is not None and 1 <= len(db) - exit_i <= 8 else max(0, len(db) - 4)
    a = int(db[start_i] * sr) if start_i < len(db) else max(0, last - int(4 * bar_s * sr))
    b = min(n, last + int(0.05 * sr))
    if b - a > sr:
        res.append((_fade(mix[..., a:b], sr, 0.01, min(1.5, (b - a) / sr / 3)), "outro",
                    {"bars": int(round((b - a) / sr / bar_s))}))

    # Build: 1-4 bars where the highs climb steadily and a loud bar follows.
    step("Looking for builds…", 0.3)
    sos = butter(4, 3500, btype="highpass", fs=sr, output="sos")
    hi = sosfilt(sos, m)
    hop = int(sr * 0.05)
    env = np.sqrt(np.convolve(hi**2, np.ones(hop) / hop, mode="valid")[::hop] + 1e-12)
    best = None
    beat_s = 60.0 / bpm
    for L in (2, 4, 1):
        for i in range(0, len(db) - L):
            t0, t1 = db[i], db[i + L]
            nb = int(round((t1 - t0) / beat_s))
            if nb < 4:
                continue
            # loudness of the highs on each beat (hats tick on every beat, so look at the trend)
            lv = np.array([np.log(np.mean(env[int((t0 + k * beat_s) / 0.05):max(int((t0 + k * beat_s) / 0.05) + 1,
                                                                            int((t0 + (k + 1) * beat_s) / 0.05))]) + 1e-9)
                           for k in range(nb)])
            steps = np.diff(lv)
            total = lv[-max(1, nb // 4):].mean() - lv[: max(1, nb // 4)].mean()
            if total < np.log(1.8):
                continue
            up = float(np.mean(steps > -0.05))
            jump = float(steps.max()) / total
            after = mix_bars[i + L] if i + L < len(mix_bars) else 0
            if up < 0.7 or jump > 0.45:
                continue  # a sudden entrance (drums coming in), not a build
            score = up * min(1.0, total / 2) * (1.0 if after >= 0.8 * loud else 0.6)
            if best is None or score > best[0]:
                best = (score, i, L)
        if best:
            break
    if best:
        _, i, L = best
        a, b = int(db[i] * sr), int(db[i + L] * sr)
        res.append((_fade(mix[..., a:b], sr, 0.02, 0.003), "build", {"bars": L, "start": round(a / sr, 2)}))

    # Reverse cymbal: ends exactly on the next bar line (1 bar long, silence in front if shorter).
    if cymbal is not None and cymbal.shape[-1] > sr * 0.3:
        rev = cymbal[..., ::-1]
        L = int(bar_s * sr)
        rev = rev[..., -L:] if rev.shape[-1] > L else np.concatenate(
            [np.zeros((rev.shape[0], L - rev.shape[-1]), np.float32), rev], axis=-1)
        res.append((_fade(rev, sr, 0.05, 0.004), "revcymbal", {"bars": 1}))

    # Noise swell and fall: 2 bars at the song's tempo, coloured by a sweeping filter.
    step("Making noise swells…", 0.55)
    L = int(2 * bar_s * sr)
    rng = np.random.default_rng(1)
    noise = rng.standard_normal((2, L)).astype(np.float32)
    tt = np.linspace(0, 1, L, dtype=np.float32)
    out = np.zeros_like(noise)
    blk = 1024
    for i in range(0, L, blk):
        f = 300 * (40 ** tt[i])  # 300 Hz -> 12 kHz
        sos = butter(2, [max(40.0, f * 0.5), min(sr / 2 - 100, f * 1.6)], btype="bandpass", fs=sr, output="sos")
        out[:, i:i + blk] = sosfilt(sos, noise[:, i:i + blk + 0])
    swell = out * (tt**2.2)
    swell /= np.abs(swell).max() + 1e-9
    swell = _fade(swell * 0.9, sr, 0.01, 0.004)
    res.append((swell, "swell", {"bars": 2}))
    res.append((_fade(swell[..., ::-1].copy(), sr, 0.004, 0.2), "fall", {"bars": 2}))

    # Ambience: the calmest steady 2 bars of the melody stem that still have sound in them.
    step("Finding ambience…", 0.75)
    oth = stems["other"]
    yo = _down(oth, sr)
    if _rms(yo) > 1e-3 and len(db) > 3:
        flux = librosa.onset.onset_strength(y=yo, sr=A_SR, hop_length=512)
        fr = A_SR / 512
        med = float(np.median(_bar_rms(oth, sr, db)))
        best = None
        for i in range(len(db) - 2):
            t0, t1 = db[i], db[i + 2]
            seg = yo[int(t0 * A_SR):int(t1 * A_SR)]
            lvl = _rms(seg)
            if lvl < 0.3 * med:
                continue
            busy = float(np.mean(flux[int(t0 * fr):int(t1 * fr)]))
            drums_here = drum_bars[i:i + 2].mean() / (drum_med + 1e-9) if drum_med else 0
            score = busy * (1 + drums_here)
            if best is None or score < best[0]:
                best = (score, i)
        if best:
            i = best[1]
            a, b = int(db[i] * sr), int(db[i + 2] * sr)
            sos = butter(2, 6000, btype="lowpass", fs=sr, output="sos")
            amb = sosfilt(sos, oth[..., a:b]).astype(np.float32)
            res.append((_fade(amb, sr, 0.6, 0.9), "ambience", {"bars": 2}))

    # Pad freeze: one of the song's chords stretched ~6x into a soft pad.
    step("Making a pad from a chord…", 0.9)
    if chord is not None:
        a, name = chord
        a = a[..., : int(min(a.shape[-1], 1.5 * sr))]
        rate = max(0.08, min(0.5, a.shape[-1] / sr / 5.0))  # about 5 seconds long
        pad = np.stack([librosa.effects.time_stretch(ch.astype(np.float32), rate=rate) for ch in a])
        sos = butter(2, 5000, btype="lowpass", fs=sr, output="sos")
        pad = sosfilt(sos, pad).astype(np.float32)
        pad /= np.abs(pad).max() + 1e-9
        res.append((_fade(pad * 0.8, sr, 0.8, 1.5), "padfreeze", {"key": name}))
    # Peak-normalize every FX to -1 dB so quiet intros and ambience are usable straight away.
    return [(a * (0.891 / (float(np.abs(a).max()) + 1e-9)) if np.abs(a).max() > 1e-6 else a, k, e) for a, k, e in res]
