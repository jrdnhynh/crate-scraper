"""Vocal chops: slice the vocal stem into short syllable chops (to play like an instrument)
and longer phrases, detect the pitch of each, and optionally make tuned / reversed /
pitch-shifted versions."""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .analysis import NOTE_NAMES

MAX_CHOPS = 32
MAX_PHRASES = 12
CHOP_MIN, CHOP_MAX = 0.08, 0.9  # seconds
PHRASE_MIN, PHRASE_MAX = 0.8, 8.0
PITCH_SR = 22050
PITCH_HOP = 256

MAJOR = [0, 2, 4, 5, 7, 9, 11]
MINOR = [0, 2, 3, 5, 7, 8, 10]

DEFAULT_OPTIONS = {"tune": False, "reverse": False, "shift12": False}


@dataclass
class Piece:
    kind: str  # "chop" or "phrase"
    start: int
    end: int
    midi: float | None = None  # median pitch (fractional), None if unpitched
    voiced: float = 0.0
    quality: float = 0.0
    vector: np.ndarray | None = None
    extra: dict = field(default_factory=dict)

    @property
    def note(self) -> str | None:
        return None if self.midi is None else NOTE_NAMES[int(round(self.midi)) % 12]


def _merge(intervals: np.ndarray, gap: int) -> list[list[int]]:
    out: list[list[int]] = []
    for s, e in intervals:
        if out and s - out[-1][1] < gap:
            out[-1][1] = int(e)
        else:
            out.append([int(s), int(e)])
    return out


def _trim_tail(y: np.ndarray, s: int, e: int, sr: int, db: float = 30) -> int:
    """Move the end in to just after the last moment the sound is within `db` of its peak."""
    seg = np.abs(y[s:e])
    if seg.size < 64:
        return e
    n = max(1, int(0.005 * sr))
    m = (seg.size // n) * n
    env = seg[:m].reshape(-1, n).max(1)
    loud = np.nonzero(env >= env.max() * 10 ** (-db / 20))[0]
    if loud.size:
        return min(e, s + (loud[-1] + 1) * n + int(0.03 * sr))
    return e


def extract(vocals: np.ndarray, others: np.ndarray | None, sr: int, on_step=None) -> dict[str, list[tuple[np.ndarray, Piece]]]:
    import librosa

    def step(label, frac):
        if on_step:
            on_step(label, frac)

    y = vocals.mean(0) if vocals.ndim == 2 else vocals
    peak = float(np.abs(y).max())
    if peak < 1e-3:
        return {}

    step("Listening for words and syllables…", 0.0)
    # 1) Where is someone singing? Non-silent stretches, small gaps merged.
    intervals = librosa.effects.split(y, top_db=38, ref=np.max, frame_length=2048, hop_length=512)
    sung = _merge(intervals, int(0.15 * sr))

    # 2) Pitch of the whole vocal once; pieces look up their frames.
    yp = librosa.resample(y, orig_sr=sr, target_sr=PITCH_SR, res_type="soxr_hq")
    f0, voiced, _ = librosa.pyin(yp, fmin=70, fmax=1000, sr=PITCH_SR, frame_length=2048, hop_length=PITCH_HOP)
    midi_track = np.where(voiced, librosa.hz_to_midi(np.nan_to_num(f0, nan=1.0)), np.nan)

    def pitch_of(s: int, e: int) -> tuple[float | None, float]:
        a = int(s / sr * PITCH_SR / PITCH_HOP)
        b = max(a + 1, int(e / sr * PITCH_SR / PITCH_HOP))
        m = midi_track[a:b]
        if m.size == 0:
            return None, 0.0
        v = float(np.mean(~np.isnan(m)))
        return (float(np.nanmedian(m)) if v >= 0.3 else None), v

    other_y = (others.mean(0) if others.ndim == 2 else others) if others is not None else None

    def score(p: Piece):
        seg = y[p.start : p.end]
        loud = min(1.0, float(np.abs(seg).max()) / (0.7 * peak))
        clean = 1.0
        if other_y is not None:
            v_e = float(np.mean(seg**2)) + 1e-12
            o_e = float(np.mean(other_y[p.start : p.end] ** 2))
            clean = v_e / (v_e + 0.25 * o_e)  # stems bleed a little; weigh it gently
        p.quality = 0.45 * p.voiced + 0.3 * loud + 0.25 * clean
        p.extra["clean"] = round(clean, 2)

    step("Cutting chops and phrases…", 0.4)
    # 3) Syllable onsets inside the sung stretches.
    # max_size smooths across frequency so vibrato and slides don't count as new syllables.
    env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=256, lag=2, max_size=5)
    onsets = librosa.onset.onset_detect(
        onset_envelope=env, sr=sr, hop_length=256, backtrack=True, units="samples", delta=0.08, wait=int(0.1 * sr / 256)
    )
    rms = librosa.feature.rms(y=y, frame_length=1024, hop_length=256)[0]

    def same_syllable(a: int, mid: int, b: int) -> bool:
        """No real dip in loudness around `mid` and the pitch holds: one syllable, not two."""
        fa, fm, fb = a // 256, mid // 256, b // 256
        around = rms[max(fa, fm - 4) : fm + 4]
        if around.size == 0:
            return False
        dip = float(around.min()) / (float(rms[fa:fb].mean()) + 1e-9)
        p1, _ = pitch_of(a, mid)
        p2, _ = pitch_of(mid, b)
        return dip > 0.6 and p1 is not None and p2 is not None and abs(p1 - p2) < 0.6

    chops: list[Piece] = []
    phrases: list[Piece] = []
    for s, e in sung:
        # Phrases: the sung stretch itself, split if very long.
        dur = (e - s) / sr
        if dur >= PHRASE_MIN:
            for ps, pe in _split_long(s, e, onsets, sr):
                pm, pv = pitch_of(ps, pe)
                p = Piece("phrase", ps, _trim_tail(y, ps, pe, sr, 40), pm, pv)
                score(p)
                phrases.append(p)
        # Chops: from each onset to the next onset (or the end of the stretch).
        pts = [int(o) for o in onsets if s - int(0.02 * sr) <= o < e]
        if not pts or pts[0] - s > int(0.05 * sr):
            pts = [s] + pts
        pts.append(e)
        # Merge boundaries that fall inside one held syllable.
        merged = [pts[0]]
        for i in range(1, len(pts) - 1):
            if not same_syllable(merged[-1], pts[i], pts[i + 1]):
                merged.append(pts[i])
        merged.append(pts[-1])
        pts = merged
        for a, b in zip(pts[:-1], pts[1:]):
            b = min(b, a + int(CHOP_MAX * sr))
            b = _trim_tail(y, a, b, sr, 30)
            if (b - a) / sr < CHOP_MIN:
                continue
            pm, pv = pitch_of(a, b)
            p = Piece("chop", a, b, pm, pv)
            score(p)
            chops.append(p)

    step("Keeping the best chops…", 0.8)
    for p in chops + phrases:
        p.vector = _vector(y[p.start : p.end], sr)
    # Drop chops that are mostly other instruments bleeding through, unless that leaves too few.
    clean_chops = [p for p in chops if p.extra.get("clean", 1) >= 0.25]
    chops = _pick(clean_chops if len(clean_chops) >= 8 else chops, MAX_CHOPS)
    phrases = _pick(phrases, MAX_PHRASES)

    def take(p: Piece):
        return vocals[:, p.start : p.end].copy() if vocals.ndim == 2 else vocals[p.start : p.end].copy()

    return {"chops": [(take(p), p) for p in chops], "phrases": [(take(p), p) for p in phrases]}


def _split_long(s: int, e: int, onsets: np.ndarray, sr: int) -> list[tuple[int, int]]:
    """Break a long sung stretch into phrases of at most PHRASE_MAX seconds, cutting at onsets."""
    out = []
    cur = s
    limit = int(PHRASE_MAX * sr)
    while e - cur > limit:
        cands = [int(o) for o in onsets if cur + int(PHRASE_MIN * 2 * sr) <= o <= cur + limit]
        cut = cands[-1] if cands else cur + limit
        out.append((cur, cut))
        cur = cut
    if (e - cur) / sr >= PHRASE_MIN:
        out.append((cur, e))
    return out


def _vector(seg: np.ndarray, sr: int) -> np.ndarray:
    import librosa

    if seg.size < 2048:
        seg = np.pad(seg, (0, 2048 - seg.size))
    mfcc = librosa.feature.mfcc(y=seg, sr=sr, n_mfcc=13, n_fft=2048, hop_length=512)
    return np.concatenate([mfcc.mean(1), mfcc.std(1) * 0.5]).astype(np.float32)


def _pick(pieces: list[Piece], limit: int) -> list[Piece]:
    """Best first, skipping near-identical repeats (same word sung the same way again)."""
    if not pieces:
        return []
    pieces = sorted(pieces, key=lambda p: -p.quality)
    V = np.stack([p.vector for p in pieces])
    V = (V - V.mean(0)) / (V.std(0) + 1e-6)
    kept: list[int] = []
    for i, p in enumerate(pieces):
        if len(kept) >= limit:
            break
        dup = False
        for j in kept:
            same_note = (p.midi is None) == (pieces[j].midi is None) and (
                p.midi is None or abs(p.midi - pieces[j].midi) < 0.5
            )
            if same_note and np.linalg.norm(V[i] - V[j]) < 2.0:
                dup = True
                break
        if not dup:
            kept.append(i)
    return [pieces[i] for i in kept]


def tune_to_key(audio: np.ndarray, midi: float, key: str, sr: int) -> tuple[np.ndarray, float]:
    """Pitch-shift a chop onto the nearest note of the song's scale. Returns (audio, new_midi)."""
    import librosa

    tonic_name, mode = key.split()
    tonic = NOTE_NAMES.index(tonic_name)
    scale = [(tonic + i) % 12 for i in (MAJOR if mode == "major" else MINOR)]
    best = min(
        (round(midi) + d for d in range(-6, 7) if (round(midi) + d) % 12 in scale),
        key=lambda m: abs(m - midi),
    )
    shift = best - midi
    if abs(shift) < 0.08:
        return audio, float(best)
    return pitch_shift(audio, shift, sr), float(best)


def pitch_shift(audio: np.ndarray, semitones: float, sr: int) -> np.ndarray:
    import librosa

    if audio.ndim == 2:
        return np.stack([librosa.effects.pitch_shift(ch, sr=sr, n_steps=semitones, res_type="soxr_hq") for ch in audio])
    return librosa.effects.pitch_shift(audio, sr=sr, n_steps=semitones, res_type="soxr_hq")
