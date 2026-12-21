"""Reading and writing audio files."""
from __future__ import annotations

import io
import shutil
import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf

from .config import SAMPLE_RATE

SUBTYPES = {16: "PCM_16", 24: "PCM_24"}


class AudioReadError(RuntimeError):
    pass


def load_audio(path: Path, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Decode any supported file to float32 stereo, shape (2, samples), at `sr`.

    ffmpeg handles every format (MP3, M4A, AIFF, FLAC, WAV) and resamples in one go.
    A ".f32" file is audio the browser version already decoded: raw float32, left channel
    then right channel, at `sr`.
    """
    if Path(path).suffix == ".f32":
        data = np.fromfile(str(path), dtype=np.float32)
        if data.size < sr:
            raise AudioReadError("This file is too short or contains no audio.")
        return data.reshape(2, -1).copy()
    if shutil.which("ffmpeg") is None:
        raise AudioReadError("ffmpeg is not installed. See the README for how to install it.")
    cmd = [
        "ffmpeg", "-nostdin", "-v", "error", "-i", str(path),
        "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "2", "-ar", str(sr), "-",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        msg = proc.stderr.decode(errors="ignore").strip().splitlines()
        raise AudioReadError("Could not read this audio file. " + (msg[-1] if msg else ""))
    data = np.frombuffer(proc.stdout, dtype=np.float32)
    if data.size < sr:  # under half a second of stereo audio
        raise AudioReadError("This file is too short or contains no audio.")
    return data.reshape(-1, 2).T.copy()


def resample(audio: np.ndarray, sr_from: int, sr_to: int) -> np.ndarray:
    if sr_from == sr_to:
        return audio
    import librosa

    return librosa.resample(audio, orig_sr=sr_from, target_sr=sr_to, res_type="soxr_hq")


def apply_edge_fades(audio: np.ndarray, sr: int, fade_in_ms: float = 2.0, fade_out_ms: float = 5.0) -> np.ndarray:
    """Tiny fades at the start and end so a sample never clicks."""
    out = audio.copy()
    n_in = min(int(sr * fade_in_ms / 1000), out.shape[-1] // 2)
    n_out = min(int(sr * fade_out_ms / 1000), out.shape[-1] // 2)
    if n_in > 0:
        out[..., :n_in] *= np.linspace(0.0, 1.0, n_in, dtype=out.dtype)
    if n_out > 0:
        out[..., -n_out:] *= np.linspace(1.0, 0.0, n_out, dtype=out.dtype)
    return out


def to_wav_bytes(audio: np.ndarray, sr: int, bits: int = 24) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, np.clip(audio, -1.0, 1.0).T, sr, subtype=SUBTYPES.get(bits, "PCM_24"), format="WAV")
    return buf.getvalue()


def write_wav(path: Path, audio: np.ndarray, sr: int, bits: int = 24, tags: dict | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(to_wav_bytes(audio, sr, bits))
    if tags:
        tag_wav(path, tags)


def tag_wav(path: Path, tags: dict) -> None:
    """Embed BPM / key / title as ID3 tags inside the WAV.

    Many DAWs and sample browsers (Ableton, FL Studio, Serato, etc.) read these.
    """
    try:
        from mutagen.id3 import COMM, TBPM, TIT2, TKEY, TPE1
        from mutagen.wave import WAVE

        f = WAVE(str(path))
        if f.tags is None:
            f.add_tags()
        if tags.get("title"):
            f.tags.add(TIT2(encoding=3, text=str(tags["title"])))
        if tags.get("artist"):
            f.tags.add(TPE1(encoding=3, text=str(tags["artist"])))
        if tags.get("bpm"):
            f.tags.add(TBPM(encoding=3, text=str(int(round(float(tags["bpm"]))))))
        if tags.get("key"):
            f.tags.add(TKEY(encoding=3, text=str(tags["key"])))
        if tags.get("comment"):
            f.tags.add(COMM(encoding=3, lang="eng", desc="", text=str(tags["comment"])))
        f.save()
    except Exception:  # tags are a nice extra; never fail an export because of them
        pass


def convert_wav(path: Path, sr: int, bits: int) -> bytes:
    """Re-render a stored 44.1k/24-bit WAV at the export settings the user picked."""
    data, file_sr = sf.read(str(path), dtype="float32", always_2d=True)
    audio = data.T
    audio = resample(audio, file_sr, sr)
    return to_wav_bytes(audio, sr, bits)
