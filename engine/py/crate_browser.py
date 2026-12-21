"""Entry points the browser engine (engine.worker.ts) calls into.

Files live in Pyodide's in-memory file system only while a job runs: the worker copies the
inputs in from the browser's storage, and copies the results out again afterwards.
"""
from __future__ import annotations

import json
import os
import random
import re
import tempfile
from pathlib import Path

os.environ.setdefault("CRATE_DATA_DIR", "/tmp/crate")

import numpy as np  # noqa: E402

import crate_compat  # noqa: E402

crate_compat.install()

from app import analysis, audio_io, demucs_np, edits, pipeline, separation  # noqa: E402
from app.config import SAMPLE_RATE  # noqa: E402

PIPELINE_VERSION = pipeline.PIPELINE_VERSION


class UserError(ValueError):
    """A problem to show the user as it is."""


# ---------- analysis ----------

async def _separate(mix: np.ndarray, progress) -> separation.SeparationResult:
    from js import crateEngine
    from pyodide.ffi import to_js

    shift = random.randint(0, demucs_np.SR // 2)
    ref = mix.mean(0)
    mean, std = float(ref.mean()), float(ref.std(ddof=1)) + 1e-8
    x = (mix - mean) / std
    acc = demucs_np.Accumulator(x.shape[-1], shift)
    total = demucs_np.segment_count(x.shape[-1], shift)
    for i, (seg, place) in enumerate(demucs_np.plan(x, shift)):
        a, mag = demucs_np.run_segment(seg, None)
        res = await crateEngine.infer(to_js(a.ravel()), to_js(mag.ravel()))
        spec = np.frombuffer(res.spec.to_py(), dtype=np.float32).reshape(1, 4, 4, mag.shape[-2], mag.shape[-1])
        wave = np.frombuffer(res.wave.to_py(), dtype=np.float32)
        acc.add(place, demucs_np.finish_segment(spec, wave))
        progress(3 + 67 * (i + 1) / total, "Separating vocals, drums, bass and melody…")
    out = acc.result()
    out *= std
    out += mean
    stems = {name: np.ascontiguousarray(out[k]) for k, name in enumerate(demucs_np.SOURCES)}
    del out, acc
    device = str(crateEngine.device)
    note = "" if device == "webgpu" else (
        "Your browser can't use the graphics card (WebGPU), so stems were split on the CPU, which is slower.")
    return separation.SeparationResult(stems=stems, method="demucs", device=device, note=note)


async def process(job_dir: str, meta_json: str) -> str:
    """Run the whole pipeline for one job. Returns the result as JSON."""
    from js import crateEngine

    meta = json.loads(meta_json)
    jd = Path(job_dir)

    def progress(pct: float, step: str):
        crateEngine.progress(float(pct), step)

    separation.PRECOMPUTED = None
    if pipeline._load_saved_stems(jd / "kit", meta) is None:
        progress(1, "Reading your track…")
        mix = audio_io.load_audio(jd / meta["source_file"], SAMPLE_RATE)
        # WebAssembly can use at most 4 GB of memory, which a song of about 8 minutes fills.
        if mix.shape[-1] / SAMPLE_RATE > 7.5 * 60:
            raise UserError("This track is longer than 7½ minutes, the most the app can hold in memory. "
                            "Trim it to the part you want to sample first.")
        progress(3, "Loading the stem separation model…")
        await crateEngine.ready_model()
        separation.PRECOMPUTED = await _separate(mix, progress)
        del mix
    result = pipeline.run(jd, meta, progress)
    return json.dumps(result)


# ---------- export ----------

def export_wav(path: str, sample_json: str, info_json: str, sr: int, bits: int) -> bytes:
    """The stored 44.1 kHz / 24-bit file at the export settings, with tags."""
    sample, info = json.loads(sample_json), json.loads(info_json or "{}")
    p = Path(path)
    if sr == SAMPLE_RATE and bits == 24:
        return p.read_bytes()
    data = audio_io.convert_wav(p, sr, bits)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp.write(data)
    tmp_path = Path(tmp.name)
    try:
        audio_io.tag_wav(tmp_path, {"title": sample["name"], "bpm": sample.get("bpm") or info.get("bpm"),
                                    "key": sample.get("key") or info.get("key_short")})
        return tmp_path.read_bytes()
    finally:
        tmp_path.unlink(missing_ok=True)


# ---------- editing (same rules as the server version in backend/app/main.py) ----------

def _source_bpm(meta: dict, sample: dict | None):
    info = meta.get("info") or {}
    if sample is None or sample.get("kind") in ("stem", "loop", "pick", "phrase"):
        return sample.get("bpm") if sample and sample.get("bpm") else info.get("bpm")
    return sample.get("bpm")


def _find_sample(meta: dict, sid: str) -> dict | None:
    if sid == "mix":
        return None
    for s in meta.get("samples", []):
        if s["id"] == sid:
            return s
    raise UserError("Sample not found.")


def _render(meta: dict, req: dict, path: str):
    if meta["status"] != "done":
        raise UserError("This kit isn't finished yet.")
    sample = _find_sample(meta, req["source"])
    src_bpm = _source_bpm(meta, sample)
    ratio = 1.0
    target = req.get("target_bpm")
    if target and src_bpm:
        if not 30 <= target <= 300:
            raise UserError("BPM must be between 30 and 300.")
        ratio = target / src_bpm
    params = edits.EditParams(
        start=req.get("start", 0.0), end=req.get("end"), reverse=bool(req.get("reverse")),
        normalize=bool(req.get("normalize")), fade_in_ms=req.get("fade_in_ms", 0.0),
        fade_out_ms=req.get("fade_out_ms", 0.0), semitones=req.get("semitones", 0.0), stretch_ratio=ratio,
    )
    try:
        audio, sr = edits.load_region(path, params.start, params.end)
    except ValueError as e:
        raise UserError(str(e))
    return sample, edits.render(audio, sr, params), sr, (target if ratio != 1.0 else src_bpm)


def _transpose(key, semis):
    if not key or abs(semis) < 0.5:
        return key
    minor = key.endswith("m")
    root = key[:-1] if minor else key
    if root not in analysis.NOTE_NAMES:
        return key
    return analysis.NOTE_NAMES[(analysis.NOTE_NAMES.index(root) + int(round(semis))) % 12] + ("m" if minor else "")


def edit_preview(meta_json: str, req_json: str, path: str) -> bytes:
    _, audio, sr, _ = _render(json.loads(meta_json), json.loads(req_json), path)
    return audio_io.to_wav_bytes(audio, sr, 16)


def edit_save(meta_json: str, req_json: str, path: str, out_dir: str) -> str:
    """Writes the new sound under out_dir/<kit path> and returns its sample record as JSON."""
    meta, req = json.loads(meta_json), json.loads(req_json)
    sample, audio, sr, bpm = _render(meta, req, path)
    info = meta.get("info") or {}
    song = meta["song_name"]
    kit = Path(out_dir)
    existing = {s["path"] for s in meta["samples"]}
    semis = req.get("semitones", 0.0)
    key = _transpose(sample.get("key") if sample else info.get("key_short"), semis)
    is_pick = sample is None or sample.get("kind") == "stem"

    def bars_tag(dur: float) -> str:
        if not bpm:
            return ""
        bars = dur / (info.get("beats_per_bar", 4) * 60.0 / bpm)
        return f"_{round(bars)}bar" if round(bars) >= 1 and abs(bars - round(bars)) < 0.03 else ""

    dur = audio.shape[-1] / sr
    n = 1 + sum(1 for s in meta["samples"] if s.get("kind") == "pick") if is_pick else 1
    while True:
        if is_pick:
            src_label = "Full" if sample is None else sample.get("label", "Stem")
            name = f"{song}_Pick_{n:02d}_{src_label}{bars_tag(dur)}"
            name += (f"_{int(round(bpm))}bpm" if bpm else "") + (f"_{key}" if key else "") + ".wav"
            rel = f"Picks/{name}"
        else:
            base = re.sub(r"_Edit\d+$", "", Path(sample["name"]).stem)
            rel = f"{sample['folder']}/{base}_Edit{n:02d}.wav"
        if rel not in existing:
            break
        n += 1

    audio_io.write_wav(kit / rel, audio, sr, 24, tags={
        "title": Path(rel).stem, "bpm": bpm, "key": key, "comment": "Crate Scraper edit"})
    note = sample.get("note") if sample else None
    if note and abs(semis) >= 0.5:
        m = re.match(r"([A-G]#?)(-?\d+)", note)
        if m:
            midi = analysis.NOTE_NAMES.index(m.group(1)) + 12 * (int(m.group(2)) + 1) + int(round(semis))
            note = f"{analysis.NOTE_NAMES[midi % 12]}{midi // 12 - 1}"
    full_req = {"source": req["source"], "start": req.get("start", 0.0), "end": req.get("end"),
                "reverse": bool(req.get("reverse")), "normalize": bool(req.get("normalize")),
                "fade_in_ms": req.get("fade_in_ms", 0.0), "fade_out_ms": req.get("fade_out_ms", 0.0),
                "semitones": semis, "target_bpm": req.get("target_bpm")}
    record = pipeline.sample_record(
        kit, rel, audio, sr,
        kind="pick" if is_pick else sample["kind"],
        category="picks" if is_pick else sample["category"],
        label=(f"Pick {n:02d} ({'Full song' if sample is None else sample.get('label')})" if is_pick
               else f"{sample.get('label', 'Sound')} edit {n}"),
        bpm=bpm, key=key, note=note, user=True, source_id=req["source"], edit=full_req,
    )
    return json.dumps(record)
