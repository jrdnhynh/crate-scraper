"""Song info: tempo (BPM), beat grid, time signature and musical key."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field

import numpy as np

NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

# Krumhansl-Kessler key profiles (how strongly each note "belongs" to a key).
MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])

ANALYSIS_SR = 22050
HOP = 512


@dataclass
class SongInfo:
    bpm: float
    beats: list[float] = field(default_factory=list)  # beat times in seconds
    downbeats: list[float] = field(default_factory=list)  # first beat of each bar
    beats_per_bar: int = 4
    time_signature: str = "4/4"
    key: str = "C major"
    key_short: str = "C"
    key_confidence: float = 0.0
    key_relative: str = ""  # the relative major/minor: same notes, different home note
    duration: float = 0.0

    def to_dict(self) -> dict:
        return asdict(self)


def _mono(audio: np.ndarray, sr: int) -> np.ndarray:
    import librosa

    y = audio.mean(0) if audio.ndim == 2 else audio
    return librosa.resample(y, orig_sr=sr, target_sr=ANALYSIS_SR, res_type="soxr_hq")


def detect_tempo(mix: np.ndarray, drums: np.ndarray | None, sr: int) -> tuple[float, np.ndarray, np.ndarray]:
    """Returns (bpm, beat_times, onset_envelope). Uses the drum stem when it has enough energy,
    because a clean drum track gives far steadier beat tracking than the full mix."""
    import librosa

    y_mix = _mono(mix, sr)
    env = librosa.onset.onset_strength(y=y_mix, sr=ANALYSIS_SR, hop_length=HOP)
    if drums is not None:
        y_dr = _mono(drums, sr)
        if np.sqrt(np.mean(y_dr**2)) > 0.15 * np.sqrt(np.mean(y_mix**2)) + 1e-9:
            env_dr = librosa.onset.onset_strength(y=y_dr, sr=ANALYSIS_SR, hop_length=HOP)
            env = 0.7 * env_dr[: env.size] + 0.3 * env[: env_dr.size]

    tempo, beats = librosa.beat.beat_track(onset_envelope=env, sr=ANALYSIS_SR, hop_length=HOP, start_bpm=100, units="frames")
    bpm = float(np.atleast_1d(tempo)[0])
    # Refine with the median spacing of the tracked beats (more precise than the tempogram peak).
    beat_times = librosa.frames_to_time(beats, sr=ANALYSIS_SR, hop_length=HOP)
    if beat_times.size > 8:
        ibi = np.diff(beat_times)
        med = np.median(ibi)
        good = ibi[np.abs(ibi - med) < 0.1 * med]
        if good.size > 4:
            bpm = 60.0 / float(np.mean(good))
    # Fold into the range most producers expect (70–180 BPM).
    while bpm < 70:
        bpm *= 2
    while bpm > 180:
        bpm /= 2
    return round(bpm, 1), beat_times, env


def detect_meter(beat_times: np.ndarray, env: np.ndarray, y_low: np.ndarray | None = None) -> tuple[int, int]:
    """Guess beats-per-bar (3 or 4) and which beat is the downbeat.

    Downbeats tend to carry more low-end energy and stronger onsets. For each candidate
    meter and phase we measure how much stronger every Nth beat is than the rest.
    """
    import librosa

    if beat_times.size < 12:
        return 4, 0
    frames = librosa.time_to_frames(beat_times, sr=ANALYSIS_SR, hop_length=HOP)
    frames = np.clip(frames, 0, env.size - 1)
    strength = env[frames].astype(float)
    if y_low is not None:
        low = y_low[np.clip(frames, 0, y_low.size - 1)]
        strength = strength / (strength.mean() + 1e-9) + low / (low.mean() + 1e-9)
    strength = (strength - strength.mean()) / (strength.std() + 1e-9)

    best = {}
    for m in (3, 4):
        scores = []
        for phase in range(m):
            on = strength[phase::m]
            off = np.delete(strength, np.arange(phase, strength.size, m))
            scores.append(on.mean() - off.mean())
        p = int(np.argmax(scores))
        best[m] = (scores[p], p)
    # 4/4 is far more common; only call it 3/4 when the evidence is clearly stronger.
    if best[3][0] > 1.35 * best[4][0] and best[3][0] > 0.4:
        return 3, best[3][1]
    return 4, best[4][1]


def detect_key(harmonic: np.ndarray, sr: int) -> tuple[str, str, float]:
    """Key from the chroma (pitch-class energy) of the non-drum stems."""
    import librosa

    y = _mono(harmonic, sr)
    chroma = librosa.feature.chroma_cqt(y=y, sr=ANALYSIS_SR, hop_length=2048, bins_per_octave=36)
    # Weight frames by loudness so quiet noise doesn't vote.
    weights = chroma.sum(0)
    profile = (chroma * weights).sum(1)
    if profile.sum() <= 0:
        return "C major", "C", 0.0
    profile = profile / profile.sum()

    scores = []
    for tonic in range(12):
        for mode, ref in (("major", MAJOR_PROFILE), ("minor", MINOR_PROFILE)):
            r = np.corrcoef(profile, np.roll(ref, tonic))[0, 1]
            scores.append((r, tonic, mode))
    scores.sort(reverse=True)
    r, tonic, mode = scores[0]
    second = scores[1][0]
    name = f"{NOTE_NAMES[tonic]} {mode}"
    short = NOTE_NAMES[tonic] + ("m" if mode == "minor" else "")
    confidence = float(np.clip((r - second) * 10 + r * 0.5, 0, 1))
    return name, short, round(confidence, 2)


def analyze(mix: np.ndarray, stems: dict[str, np.ndarray], sr: int, on_step=None) -> SongInfo:
    import librosa

    def step(label: str, frac: float):
        if on_step:
            on_step(label, frac)

    duration = mix.shape[-1] / sr
    step("Finding the tempo…", 0.0)
    bpm, beat_times, env = detect_tempo(mix, stems.get("drums"), sr)

    step("Counting beats per bar…", 0.4)
    y_low = None
    if "bass" in stems or "drums" in stems:
        low_src = (stems.get("bass", 0) + stems.get("drums", 0))
        y = _mono(np.asarray(low_src), sr)
        S = np.abs(librosa.stft(y, n_fft=2048, hop_length=HOP))
        freqs = librosa.fft_frequencies(sr=ANALYSIS_SR, n_fft=2048)
        y_low = S[freqs < 150].sum(0)
    beats_per_bar, phase = detect_meter(beat_times, env, y_low)
    downbeats = beat_times[phase::beats_per_bar]

    step("Working out the key…", 0.6)
    harmonic = sum(stems[k] for k in ("other", "bass", "vocals") if k in stems) if stems else mix
    key, key_short, conf = detect_key(np.asarray(harmonic), sr)
    tonic, mode = key.split()
    i = NOTE_NAMES.index(tonic)
    relative = f"{NOTE_NAMES[(i + 9) % 12]} minor" if mode == "major" else f"{NOTE_NAMES[(i + 3) % 12]} major"

    return SongInfo(
        bpm=bpm,
        beats=[round(float(t), 4) for t in beat_times],
        downbeats=[round(float(t), 4) for t in downbeats],
        beats_per_bar=beats_per_bar,
        time_signature=f"{beats_per_bar}/4",
        key=key,
        key_short=key_short,
        key_confidence=conf,
        key_relative=relative,
        duration=round(duration, 3),
    )


def waveform_peaks(audio: np.ndarray, n: int = 1000) -> list[float]:
    """Max-abs peaks for drawing a waveform without decoding the whole file in the browser."""
    y = np.abs(audio).max(0) if audio.ndim == 2 else np.abs(audio)
    if y.size == 0:
        return [0.0] * n
    edges = np.linspace(0, y.size, n + 1).astype(int)
    peaks = np.maximum.reduceat(y, edges[:-1]) if y.size >= n else np.interp(np.linspace(0, y.size - 1, n), np.arange(y.size), y)
    top = float(peaks.max()) or 1.0
    return [round(float(p) / top, 3) for p in peaks]
