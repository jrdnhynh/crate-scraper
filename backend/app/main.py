"""Crate Scraper API (FastAPI).

Run with:  uvicorn app.main:app --port 8000   (from the backend/ folder)
"""
from __future__ import annotations

import logging
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask

from . import analysis, audio_io, edits, jobs, pipeline, separation
from .config import ALLOWED_EXTENSIONS, DATA_DIR, FRONTEND_DIST, MAX_UPLOAD_MB, SAMPLE_RATE

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

app = FastAPI(title="Crate Scraper")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def _no_stale_pages(request, call_next):
    """Always re-check the web page itself, so an updated app is picked up on refresh.
    (Files under /assets have unique names per build and can be cached.)"""
    response = await call_next(request)
    path = request.url.path
    if not path.startswith("/assets/") and not path.startswith("/api/jobs/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.on_event("startup")
def _startup() -> None:
    jobs.start_worker()


# ---------- helpers ----------

def _job_or_404(job_id: str) -> dict:
    try:
        return jobs.load(job_id)
    except KeyError:
        raise HTTPException(404, "That song isn't in your history any more.")


def _sample_or_404(meta: dict, sample_id: str) -> tuple[dict, Path]:
    for s in meta.get("samples", []):
        if s["id"] == sample_id:
            p = (jobs.job_dir(meta["id"]) / "kit" / s["path"]).resolve()
            if not p.is_file():
                break
            return s, p
    raise HTTPException(404, "Sample not found.")


def _export_settings(sr: int, bits: int) -> tuple[int, int]:
    if sr not in (44100, 48000):
        raise HTTPException(400, "Sample rate must be 44100 or 48000.")
    if bits not in (16, 24):
        raise HTTPException(400, "Bit depth must be 16 or 24.")
    return sr, bits


def _export_bytes(meta: dict, sample: dict, path: Path, sr: int, bits: int) -> bytes:
    if sr == SAMPLE_RATE and bits == 24:
        return path.read_bytes()  # stored files are already 44.1k/24-bit with tags
    data = audio_io.convert_wav(path, sr, bits)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp.write(data)
    tmp_path = Path(tmp.name)
    try:
        info = meta.get("info") or {}
        audio_io.tag_wav(tmp_path, {"title": sample["name"], "bpm": sample.get("bpm") or info.get("bpm"),
                                    "key": sample.get("key") or info.get("key_short")})
        return tmp_path.read_bytes()
    finally:
        tmp_path.unlink(missing_ok=True)


def _summary(meta: dict) -> dict:
    """History entries without the heavy waveform data."""
    keys = ("id", "title", "song_name", "original_filename", "created_at", "status", "progress", "step", "error")
    out = {k: meta.get(k) for k in keys}
    info = meta.get("info") or {}
    out["bpm"] = info.get("bpm")
    out["key"] = info.get("key")
    out["duration"] = info.get("duration")
    out["sample_count"] = len(meta.get("samples") or [])
    out["pipeline_version"] = meta.get("pipeline_version", 1)
    return out


# ---------- API ----------

@app.get("/api/health")
def health():
    ok, why = separation.demucs_available()
    device = separation.pick_device() if ok else "cpu"
    gpu = separation.gpu_status() if ok else {"card": separation.nvidia_gpu_name(), "note": ""}
    return {
        "gpu_name": gpu.get("card"),
        "gpu_note": gpu.get("note", ""),
        "ok": True,
        "demucs": ok,
        "demucs_note": why,
        "device": device,
        "gpu": device == "cuda",
        "pipeline_version": pipeline.PIPELINE_VERSION,
        "data_dir": str(DATA_DIR),
    }


@app.post("/api/jobs")
async def upload(file: UploadFile = File(...)):
    name = file.filename or "song"
    ext = Path(name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(400, f"Crate Scraper can't open '{ext or 'this'}' files. Use WAV, FLAC, MP3, AIFF or M4A.")
    limit = MAX_UPLOAD_MB * 1024 * 1024
    size = 0
    with tempfile.NamedTemporaryFile(delete=False, suffix=ext, dir=DATA_DIR) as tmp:
        while chunk := await file.read(1 << 20):
            size += len(chunk)
            if size > limit:
                tmp.close()
                Path(tmp.name).unlink(missing_ok=True)
                raise HTTPException(413, f"That file is bigger than {MAX_UPLOAD_MB} MB.")
            tmp.write(chunk)
    return jobs.create(Path(tmp.name), name)


@app.get("/api/jobs")
def list_jobs():
    return [_summary(m) for m in jobs.list_jobs()]


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    return _job_or_404(job_id)


@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str):
    _job_or_404(job_id)
    try:
        jobs.delete(job_id)
    except RuntimeError as e:
        raise HTTPException(409, str(e))
    return {"ok": True}


class ReanalyzeOptions(BaseModel):
    vocal_options: dict[str, bool] | None = None


@app.post("/api/jobs/{job_id}/reanalyze")
def reanalyze_job(job_id: str, body: ReanalyzeOptions | None = None):
    """Run the analysis again (stems are re-used). Optionally change the vocal chop options:
    {"vocal_options": {"tune": true, "reverse": false, "shift12": true}}"""
    _job_or_404(job_id)
    opts = None
    if body and body.vocal_options is not None:
        allowed = {"tune", "reverse", "shift12"}
        opts = {k: bool(v) for k, v in body.vocal_options.items() if k in allowed}
    return jobs.reanalyze(job_id, opts)


@app.get("/api/jobs/{job_id}/mix")
def get_mix(job_id: str):
    _job_or_404(job_id)
    p = jobs.job_dir(job_id) / "mix.wav"
    if not p.is_file():
        raise HTTPException(404, "The full mix isn't ready yet.")
    return FileResponse(p, media_type="audio/wav")


@app.get("/api/jobs/{job_id}/samples/{sample_id}/audio")
def sample_audio(job_id: str, sample_id: str):
    """Stream a sample for previewing in the browser."""
    meta = _job_or_404(job_id)
    _, path = _sample_or_404(meta, sample_id)
    return FileResponse(path, media_type="audio/wav")


@app.get("/api/jobs/{job_id}/samples/{sample_id}/download")
def sample_download(job_id: str, sample_id: str, sr: int = SAMPLE_RATE, bits: int = 24):
    sr, bits = _export_settings(sr, bits)
    meta = _job_or_404(job_id)
    sample, path = _sample_or_404(meta, sample_id)
    data = _export_bytes(meta, sample, path, sr, bits)
    return Response(
        data, media_type="audio/wav",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(sample['name'])}"},
    )


@app.get("/api/jobs/{job_id}/kit.zip")
def kit_zip(
    job_id: str,
    sr: int = SAMPLE_RATE,
    bits: int = 24,
    ids: str | None = Query(None, description="Comma-separated sample ids (e.g. favorites). Omit for the whole kit."),
    cats: str | None = Query(None, description="Comma-separated categories to include (e.g. kicks,loops). Omit for all."),
):
    sr, bits = _export_settings(sr, bits)
    meta = _job_or_404(job_id)
    if meta["status"] != "done":
        raise HTTPException(409, "This kit isn't finished yet.")
    wanted = set(ids.split(",")) if ids else None
    cat_set = set(cats.split(",")) if cats else None
    samples = [s for s in meta["samples"]
               if (wanted is None or s["id"] in wanted) and (cat_set is None or s["category"] in cat_set)]
    if not samples:
        raise HTTPException(400, "Nothing to download.")

    root = f"{meta['song_name']}_Kit"
    tmp = tempfile.NamedTemporaryFile(suffix=".zip", delete=False, dir=DATA_DIR)
    tmp.close()
    with zipfile.ZipFile(tmp.name, "w", compression=zipfile.ZIP_STORED) as zf:
        for s in samples:
            _, path = _sample_or_404(meta, s["id"])
            zf.writestr(f"{root}/{s['path']}", _export_bytes(meta, s, path, sr, bits))
        info = meta.get("info") or {}
        zf.writestr(
            f"{root}/README.txt",
            f"{meta['title']} - sample kit made with Crate Scraper\n"
            f"BPM: {info.get('bpm')}\nKey: {info.get('key')}\nTime signature: {info.get('time_signature')}\n"
            f"Format: WAV {sr} Hz / {bits}-bit\n\n"
            "Made from a CD you own, for use in your own beats.\n",
        )
    suffix = "_Favorites" if wanted else ""
    return FileResponse(
        tmp.name, media_type="application/zip", filename=f"{root}{suffix}.zip",
        background=BackgroundTask(lambda: Path(tmp.name).unlink(missing_ok=True)),
    )


# ---------- editing ----------

class EditRequest(BaseModel):
    source: str  # a sample id, or "mix" for the full song
    start: float = 0.0
    end: float | None = None
    reverse: bool = False
    normalize: bool = False
    fade_in_ms: float = 0.0
    fade_out_ms: float = 0.0
    semitones: float = 0.0
    target_bpm: float | None = None


def _edit_source(meta: dict, source: str) -> tuple[dict | None, Path]:
    if source == "mix":
        p = jobs.job_dir(meta["id"]) / "mix.wav"
        if not p.is_file():
            raise HTTPException(404, "The full song isn't available for this kit.")
        return None, p
    sample, path = _sample_or_404(meta, source)
    return sample, path


def _source_bpm(meta: dict, sample: dict | None) -> float | None:
    info = meta.get("info") or {}
    if sample is None or sample.get("kind") in ("stem", "loop", "pick", "phrase"):
        return sample.get("bpm") if sample and sample.get("bpm") else info.get("bpm")
    return sample.get("bpm")


def _render(meta: dict, req: EditRequest):
    if meta["status"] != "done":
        raise HTTPException(409, "This kit isn't finished yet.")
    sample, path = _edit_source(meta, req.source)
    src_bpm = _source_bpm(meta, sample)
    ratio = 1.0
    if req.target_bpm and src_bpm:
        if not 30 <= req.target_bpm <= 300:
            raise HTTPException(400, "BPM must be between 30 and 300.")
        ratio = req.target_bpm / src_bpm
    params = edits.EditParams(
        start=req.start, end=req.end, reverse=req.reverse, normalize=req.normalize,
        fade_in_ms=req.fade_in_ms, fade_out_ms=req.fade_out_ms, semitones=req.semitones, stretch_ratio=ratio,
    )
    try:
        audio, sr = edits.load_region(path, req.start, req.end)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return sample, edits.render(audio, sr, params), sr, (req.target_bpm if ratio != 1.0 else src_bpm)


def _transpose(key: str | None, semis: float) -> str | None:
    """'Am' + 3 -> 'Cm', 'F#' - 1 -> 'F'."""
    if not key or abs(semis) < 0.5:
        return key
    minor = key.endswith("m")
    root = key[:-1] if minor else key
    if root not in analysis.NOTE_NAMES:
        return key
    return analysis.NOTE_NAMES[(analysis.NOTE_NAMES.index(root) + int(round(semis))) % 12] + ("m" if minor else "")


@app.post("/api/jobs/{job_id}/edit/preview")
def edit_preview(job_id: str, req: EditRequest):
    meta = _job_or_404(job_id)
    _, audio, sr, _ = _render(meta, req)
    return Response(audio_io.to_wav_bytes(audio, sr, 16), media_type="audio/wav")


@app.post("/api/jobs/{job_id}/edit/save")
def edit_save(job_id: str, req: EditRequest):
    """Save the edited sound as a new sample in the kit. The original stays as it was."""
    import re

    meta = _job_or_404(job_id)
    sample, audio, sr, bpm = _render(meta, req)
    info = meta.get("info") or {}
    song = meta["song_name"]
    kit = jobs.job_dir(job_id) / "kit"
    existing = {s["path"] for s in meta["samples"]}
    key = _transpose(sample.get("key") if sample else info.get("key_short"), req.semitones)
    is_pick = sample is None or sample.get("kind") == "stem"

    def bars_tag(dur: float) -> str:
        if not bpm:
            return ""
        bars = dur / (info.get("beats_per_bar", 4) * 60.0 / bpm)
        return f"_{round(bars)}bar" if round(bars) >= 1 and abs(bars - round(bars)) < 0.03 else ""

    dur = audio.shape[-1] / sr
    # Picks are numbered across the kit (Pick 01, Pick 02…); edits per original sound.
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
        if rel not in existing and not (kit / rel).exists():
            break
        n += 1

    audio_io.write_wav(kit / rel, audio, sr, 24, tags={
        "title": Path(rel).stem, "bpm": bpm, "key": key, "comment": "Crate Scraper edit"})
    note = sample.get("note") if sample else None
    if note and abs(req.semitones) >= 0.5:
        m = re.match(r"([A-G]#?)(-?\d+)", note)
        if m:
            midi = analysis.NOTE_NAMES.index(m.group(1)) + 12 * (int(m.group(2)) + 1) + int(round(req.semitones))
            note = f"{analysis.NOTE_NAMES[midi % 12]}{midi // 12 - 1}"
    record = pipeline.sample_record(
        kit, rel, audio, sr,
        kind="pick" if is_pick else sample["kind"],
        category="picks" if is_pick else sample["category"],
        label=(f"Pick {n:02d} ({'Full song' if sample is None else sample.get('label')})" if is_pick
               else f"{sample.get('label', 'Sound')} edit {n}"),
        bpm=bpm, key=key, note=note, user=True, source_id=req.source,
        edit=req.model_dump(),
    )
    jobs.add_sample(job_id, record)
    return record


@app.delete("/api/jobs/{job_id}/samples/{sample_id}")
def delete_sample(job_id: str, sample_id: str):
    """Delete a sound you made in the editor (sounds made by the analysis can't be deleted)."""
    meta = _job_or_404(job_id)
    sample, path = _sample_or_404(meta, sample_id)
    if not sample.get("user"):
        raise HTTPException(400, "Only sounds you made in the editor can be deleted.")
    path.unlink(missing_ok=True)
    jobs.remove_sample(job_id, sample_id)
    return {"ok": True}


# ---------- frontend (built files) ----------

if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
