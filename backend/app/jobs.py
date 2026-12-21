"""Background job queue. One worker thread processes songs one at a time (stem separation
uses all the CPU/GPU it can get, so running two at once would only slow both down).

Every job lives in data/jobs/<id>/ :
    source.<ext>   the uploaded song
    meta.json      status, progress, song info and the list of samples
    kit/           the sample kit, laid out exactly like the downloaded zip
"""
from __future__ import annotations

import hashlib
import json
import logging
import queue
import re
import shutil
import threading
import time
import traceback
import uuid
from pathlib import Path

from . import pipeline
from .config import JOBS_DIR

log = logging.getLogger("crate.jobs")

_lock = threading.RLock()
_queue: "queue.Queue[str]" = queue.Queue()
_cache: dict[str, dict] = {}


def job_dir(job_id: str) -> Path:
    if not re.fullmatch(r"[a-f0-9]{12}", job_id or ""):
        raise KeyError(job_id)
    return JOBS_DIR / job_id


def _meta_path(job_id: str) -> Path:
    return job_dir(job_id) / "meta.json"


def load(job_id: str) -> dict:
    with _lock:
        if job_id in _cache:
            return _cache[job_id]
        p = _meta_path(job_id)
        if not p.exists():
            raise KeyError(job_id)
        meta = json.loads(p.read_text())
        _cache[job_id] = meta
        return meta


def save(meta: dict) -> None:
    with _lock:
        _cache[meta["id"]] = meta
        p = _meta_path(meta["id"])
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(meta))
        tmp.replace(p)


def update(job_id: str, persist: bool = True, **fields) -> dict:
    with _lock:
        meta = load(job_id)
        meta.update(fields)
        meta["updated_at"] = time.time()
        if persist:
            save(meta)
        else:
            _cache[job_id] = meta
        return meta


def song_name_from_filename(filename: str) -> str:
    """'03 - My Favourite Song (Remastered).flac' -> 'MyFavouriteSongRemastered'."""
    stem = Path(filename).stem
    stem = re.sub(r"^\s*\d{1,3}[\s._-]+", "", stem)  # leading track number
    words = re.findall(r"[A-Za-z0-9]+", stem)
    name = "".join(w[:1].upper() + w[1:] for w in words)
    return (name or "Song")[:40]


def display_title_from_filename(filename: str) -> str:
    stem = Path(filename).stem
    stem = re.sub(r"^\s*\d{1,3}[\s._-]+", "", stem)
    return stem.replace("_", " ").strip() or "Untitled"


def file_hash(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def find_by_hash(digest: str) -> dict | None:
    for meta in list_jobs():
        if meta.get("hash") == digest and meta.get("status") in ("queued", "running", "done"):
            return meta
    return None


def create(upload_path: Path, original_filename: str) -> dict:
    """Register an uploaded file. Re-uploading a song that was already processed returns
    the existing kit instead of analyzing it again."""
    digest = file_hash(upload_path)
    existing = find_by_hash(digest)
    if existing:
        upload_path.unlink(missing_ok=True)
        return existing

    job_id = uuid.uuid4().hex[:12]
    d = job_dir(job_id)
    (d / "kit").mkdir(parents=True)
    ext = Path(original_filename).suffix.lower()
    shutil.move(str(upload_path), d / f"source{ext}")
    now = time.time()
    meta = {
        "id": job_id,
        "hash": digest,
        "original_filename": original_filename,
        "source_file": f"source{ext}",
        "title": display_title_from_filename(original_filename),
        "song_name": song_name_from_filename(original_filename),
        "created_at": now,
        "updated_at": now,
        "status": "queued",
        "progress": 0.0,
        "step": "Waiting in line…",
        "error": None,
        "info": None,
        "separation": None,
        "samples": [],
    }
    save(meta)
    _queue.put(job_id)
    return meta


def reanalyze(job_id: str, vocal_options: dict | None = None) -> dict:
    """Run the pipeline again on a finished (or failed) song, e.g. after an app update.
    Demucs stems are re-used, so this is much quicker than the first time."""
    with _lock:
        meta = load(job_id)
        if meta["status"] in ("queued", "running"):
            return meta
        extra = {"vocal_options": vocal_options} if vocal_options is not None else {}
        meta = update(job_id, status="queued", progress=0.0, step="Waiting in line…", error=None, **extra)
    _queue.put(job_id)
    return meta


def add_sample(job_id: str, record: dict) -> dict:
    with _lock:
        meta = load(job_id)
        meta["samples"] = [s for s in meta["samples"] if s["id"] != record["id"]] + [record]
        save(meta)
        return meta


def remove_sample(job_id: str, sample_id: str) -> None:
    with _lock:
        meta = load(job_id)
        meta["samples"] = [s for s in meta["samples"] if s["id"] != sample_id]
        save(meta)


def list_jobs() -> list[dict]:
    out = []
    for p in sorted(JOBS_DIR.glob("*/meta.json")):
        try:
            out.append(load(p.parent.name))
        except Exception:
            continue
    out.sort(key=lambda m: m.get("created_at", 0), reverse=True)
    return out


def delete(job_id: str) -> None:
    with _lock:
        meta = load(job_id)
        if meta["status"] == "running":
            raise RuntimeError("This song is still being processed.")
        _cache.pop(job_id, None)
        shutil.rmtree(job_dir(job_id), ignore_errors=True)


def _run(job_id: str) -> None:
    meta = load(job_id)
    started = time.time()

    def progress(pct: float, step: str):
        # Persist to disk only now and then; the API reads from memory.
        update(job_id, persist=False, progress=round(float(pct), 1), step=step)

    update(job_id, status="running", progress=0.0, step="Reading your track…", error=None)
    try:
        result = pipeline.run(job_dir(job_id), meta, progress)
        update(
            job_id,
            status="done",
            progress=100.0,
            step="Done",
            info=result["info"],
            separation=result["separation"],
            samples=result["samples"],
            mix=result.get("mix"),
            pipeline_version=result.get("pipeline_version", 1),
            vocal_options=result.get("vocal_options"),
            elapsed=round(time.time() - started, 1),
        )
    except Exception as e:
        log.error("Job %s failed: %s\n%s", job_id, e, traceback.format_exc())
        update(job_id, status="error", step="Something went wrong", error=str(e) or e.__class__.__name__)


def _worker() -> None:
    while True:
        job_id = _queue.get()
        try:
            _run(job_id)
        except Exception:
            log.exception("worker crashed on %s", job_id)
        finally:
            _queue.task_done()


def start_worker() -> None:
    # Pick up songs that were waiting or half-done when the app was last closed.
    for meta in reversed(list_jobs()):
        if meta.get("status") in ("queued", "running"):
            update(meta["id"], status="queued", progress=0.0, step="Waiting in line…")
            _queue.put(meta["id"])
    threading.Thread(target=_worker, name="crate-worker", daemon=True).start()
