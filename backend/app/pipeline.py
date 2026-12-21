"""The analysis pipeline: song in, sample kit out.

Stage 1: stems + song info (BPM, key, time signature).
Stage 2: drum one-shots and 808 / bass notes.
Stage 3: loops from the full mix and each stem.
Stage 4: vocal chops and phrases.
Stage 7: melodic samples (chords, notes, phrases) and FX / textures.
"""
from __future__ import annotations

from pathlib import Path
from typing import Callable

import numpy as np

from . import analysis, audio_io, bass, drums, extras, loops, separation, vocals
from .config import SAMPLE_RATE

# Bump when the pipeline gains new kinds of sounds, so older kits can offer an update.
PIPELINE_VERSION = 5

Progress = Callable[[float, str], None]

STEM_LABELS = {"vocals": "Vocals", "drums": "Drums", "bass": "Bass", "other": "Melody"}
STEM_ORDER = ["drums", "bass", "other", "vocals"]


def _rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x)))) if x.size else 0.0


def sample_record(kit_dir: Path, rel_path: str, audio: np.ndarray, sr: int, **extra) -> dict:
    return {
        "id": rel_path.replace("/", "__").removesuffix(".wav"),
        "name": Path(rel_path).name,
        "path": rel_path,
        "folder": str(Path(rel_path).parent),
        "duration": round(audio.shape[-1] / sr, 3),
        "peaks": analysis.waveform_peaks(audio, {"stem": 800, "loop": 400}.get(extra.get("kind"), 200)),
        **extra,
    }


def run(job_dir: Path, meta: dict, progress: Progress) -> dict:
    kit = job_dir / "kit"
    song = meta["song_name"]

    progress(1, "Reading your track…")
    mix = audio_io.load_audio(job_dir / meta["source_file"], SAMPLE_RATE)
    duration = mix.shape[-1] / SAMPLE_RATE
    if duration > 20 * 60:
        raise ValueError("This track is longer than 20 minutes. Try a single song rather than a whole mix.")

    # 1) Stem separation: 3% -> 70%. Re-use stems saved by an earlier run (makes updating a kit fast).
    sep = _load_saved_stems(kit, meta)
    if sep is None:
        progress(3, "Loading the stem separation model…")

        def sep_progress(frac: float):
            progress(3 + 67 * frac, "Separating vocals, drums, bass and melody…")

        sep = separation.separate(mix, sep_progress)
    else:
        progress(70, "Re-using the stems from last time…")
    stems = sep.stems

    # Sounds you made yourself in the editor are kept through re-analysis.
    user_samples = [s for s in meta.get("samples") or [] if s.get("user") and (kit / s["path"]).is_file()]
    user_files = {s["path"]: (kit / s["path"]).read_bytes() for s in user_samples}

    # Start the kit fresh (keep only the stems we just loaded or made).
    import shutil

    for d in kit.iterdir() if kit.exists() else []:
        if d.is_dir() and d.name != "Stems":
            shutil.rmtree(d, ignore_errors=True)

    # 2) Song info: 70% -> 78%
    def info_step(label: str, frac: float):
        progress(70 + 8 * frac, label)

    info = analysis.analyze(mix, stems, SAMPLE_RATE, on_step=info_step)
    bpm_tag = f"{int(round(info.bpm))}bpm"
    key_tag = info.key_short

    # 3) Write stems: 78% -> 84%
    progress(78, "Saving stems…")
    samples = []
    mix_rms = _rms(mix)
    for i, name in enumerate(STEM_ORDER):
        audio = stems[name]
        label = STEM_LABELS[name]
        rel = f"Stems/{song}_Stem_{label}_{bpm_tag}_{key_tag}.wav"
        audio = audio_io.apply_edge_fades(audio, SAMPLE_RATE, 5, 20)
        audio_io.write_wav(
            kit / rel, audio, SAMPLE_RATE, 24,
            tags={"title": f"{meta['title']} ({label} stem)", "bpm": info.bpm, "key": info.key_short,
                  "comment": f"Crate Scraper stem. Key {info.key}, {info.time_signature}"},
        )
        samples.append(sample_record(
            kit, rel, audio, SAMPLE_RATE,
            kind="stem", category="stems", stem=name, label=label,
            bpm=info.bpm, key=info.key_short,
            silent=_rms(audio) < 0.02 * mix_rms,
        ))
        progress(78 + 1.5 * (i + 1), "Saving stems…")

    tags_base = {"bpm": info.bpm, "key": info.key_short}

    # 4) Drum one-shots: 84% -> 90%
    def drum_step(label: str, frac: float):
        progress(84 + 6 * frac, label)

    others = stems["bass"] + stems["other"] + stems["vocals"]
    hits = drums.extract(stems["drums"], others, SAMPLE_RATE, on_step=drum_step)
    for cat, items in hits.items():
        folder, label, _ = drums.DRUM_CATEGORIES[cat]
        for n, (audio, hit) in enumerate(items, 1):
            rel = f"{folder}/{song}_{label}_{n:02d}.wav"
            audio = _finish_oneshot(audio)
            audio_io.write_wav(kit / rel, audio, SAMPLE_RATE, 24,
                               tags={**tags_base, "title": f"{song} {label} {n:02d}", "comment": "Crate Scraper one-shot"})
            samples.append(sample_record(
                kit, rel, audio, SAMPLE_RATE, kind="oneshot", category=cat, label=f"{label} {n:02d}",
                clean=round(1 - hit.bleed, 2), source_time=round(hit.start / SAMPLE_RATE, 3),
            ))

    # 5) 808s / bass notes: 90% -> 92%
    progress(90, "Pulling 808 and bass notes…")
    seen: dict[str, int] = {}
    for audio, note in bass.extract(stems["bass"], stems["drums"], SAMPLE_RATE):
        seen[note.note] = seen.get(note.note, 0) + 1
        suffix = "" if seen[note.note] == 1 else f"_{seen[note.note]}"
        rel = f"808s/{song}_808_{note.note}{suffix}.wav"
        audio = _finish_oneshot(audio, fade_out_ms=30)
        octave = note.midi // 12 - 1
        audio_io.write_wav(kit / rel, audio, SAMPLE_RATE, 24,
                           tags={**tags_base, "key": note.note, "title": f"{song} 808 {note.note}{octave}",
                                 "comment": f"Crate Scraper 808, note {note.note}{octave}"})
        samples.append(sample_record(
            kit, rel, audio, SAMPLE_RATE, kind="oneshot", category="808s", label=f"808 {note.note}{octave}",
            key=note.note, note=f"{note.note}{octave}", source_time=round(note.start / SAMPLE_RATE, 3),
        ))

    # Keep a copy of the full mix for previews and the (later) "pick a section yourself" tool.
    audio_io.write_wav(job_dir / "mix.wav", mix, SAMPLE_RATE, 16)
    mix_record = {
        "path": "mix.wav",
        "duration": round(duration, 3),
        "peaks": analysis.waveform_peaks(mix, 1200),
    }

    # 6) Loops: 92% -> 94%
    def loop_step(label: str, frac: float):
        progress(92 + 2 * frac, label)

    found = loops.find_loops(mix, stems, SAMPLE_RATE, info.bpm, info.beats, info.downbeats, info.beats_per_bar, loop_step)
    counts: dict[tuple, int] = {}
    for audio, lp in found:
        k = (lp.source, lp.bars)
        counts[k] = counts.get(k, 0) + 1
        n = counts[k]
        idx = "" if n == 1 else f"_{n:02d}"
        rel = f"Loops/{song}_Loop_{lp.label}_{lp.bars}bar{idx}_{bpm_tag}_{key_tag}.wav"
        audio_io.write_wav(kit / rel, audio, SAMPLE_RATE, 24,
                           tags={**tags_base, "title": f"{song} {lp.label} loop {lp.bars} bar{'s' if lp.bars > 1 else ''}",
                                 "comment": f"Crate Scraper loop, {lp.bars} bar(s), {info.time_signature}"})
        samples.append(sample_record(
            kit, rel, audio, SAMPLE_RATE, kind="loop", category="loops",
            label=f"{lp.label} / {lp.bars} bar{'s' if lp.bars > 1 else ''}", source=lp.source, bars=lp.bars,
            bpm=info.bpm, key=info.key_short, loopable=round(lp.score, 2), source_time=round(lp.start / SAMPLE_RATE, 3),
        ))

    # 7) Vocal chops and phrases: 94% -> 96%
    opts = {**vocals.DEFAULT_OPTIONS, **(meta.get("vocal_options") or {})}

    def vox_step(label: str, frac: float):
        progress(94 + 2 * frac, label)

    vox = vocals.extract(stems["vocals"], stems["bass"] + stems["other"], SAMPLE_RATE, vox_step)
    for n, (audio, piece) in enumerate(vox.get("chops", []), 1):
        midi = piece.midi
        if opts["tune"] and midi is not None:
            audio, midi = vocals.tune_to_key(audio, midi, info.key, SAMPLE_RATE)
        note = None if midi is None else analysis.NOTE_NAMES[int(round(midi)) % 12]
        octave = None if midi is None else int(round(midi)) // 12 - 1
        base = f"{song}_VoxChop_{n:02d}" + (f"_{note}" if note else "")
        variants = [("", audio, 0)]
        if opts["reverse"]:
            variants.append(("_Rev", audio[..., ::-1].copy(), 0))
        if opts["shift12"]:
            variants.append(("_Up12", vocals.pitch_shift(audio, 12, SAMPLE_RATE), 12))
            variants.append(("_Down12", vocals.pitch_shift(audio, -12, SAMPLE_RATE), -12))
        for suffix, a, shift in variants:
            rel = f"Vocals/Chops/{base}{suffix}.wav"
            a = _finish_oneshot(a, fade_out_ms=10)
            note_full = None if note is None else f"{note}{octave + shift // 12}"
            audio_io.write_wav(kit / rel, a, SAMPLE_RATE, 24,
                               tags={**tags_base, "key": note or info.key_short, "title": f"{song} vox chop {n:02d}{suffix}",
                                     "comment": "Crate Scraper vocal chop" + (f", note {note_full}" if note_full else "")})
            samples.append(sample_record(
                kit, rel, a, SAMPLE_RATE, kind="chop", category="vocals",
                label=f"Chop {n:02d}" + {"": "", "_Rev": " reversed", "_Up12": " +12", "_Down12": " -12"}[suffix],
                note=note_full, key=note, rank=n, variant=suffix.strip("_").lower() or None,
                clean=piece.extra.get("clean"), source_time=round(piece.start / SAMPLE_RATE, 3),
                tuned=bool(opts["tune"] and note),
            ))
    for n, (audio, piece) in enumerate(vox.get("phrases", []), 1):
        base = f"{song}_VoxPhrase_{n:02d}_{key_tag}"
        variants = [("", audio)] + ([("_Rev", audio[..., ::-1].copy())] if opts["reverse"] else [])
        for suffix, a in variants:
            rel = f"Vocals/Phrases/{base}{suffix}.wav"
            a = _finish_oneshot(a, fade_out_ms=25)
            audio_io.write_wav(kit / rel, a, SAMPLE_RATE, 24,
                               tags={**tags_base, "title": f"{song} vocal phrase {n:02d}{suffix}", "comment": "Crate Scraper vocal phrase"})
            samples.append(sample_record(
                kit, rel, a, SAMPLE_RATE, kind="phrase", category="vocals",
                label=f"Phrase {n:02d}" + (" reversed" if suffix else ""), key=info.key_short, bpm=info.bpm, rank=n,
                variant="rev" if suffix else None, clean=piece.extra.get("clean"),
                source_time=round(piece.start / SAMPLE_RATE, 3),
            ))

    # 8) Melodies: 96% -> 98%
    def mel_step(label: str, frac: float):
        progress(96 + 2 * frac, label)

    mel = extras.melodies(stems["other"], stems["drums"], stems["vocals"], SAMPLE_RATE, np.asarray(info.beats),
                          np.asarray(info.downbeats), info.beats_per_bar, info.key_short, mel_step)
    best_chord = None
    counts = {}
    for audio, p in mel["chords"]:
        kind = p.extra["kind"]  # chord | note
        word = "Chord" if kind == "chord" else "Note"
        counts[word] = counts.get(word, 0) + 1
        n = counts[word]
        rel = f"Melodies/{song}_{word}_{n:02d}_{p.label}.wav"
        audio = _finish_oneshot(audio, fade_out_ms=25)
        # the longest ringing chord makes the best pad
        if kind == "chord" and (best_chord is None or audio.shape[-1] > best_chord[0].shape[-1]):
            best_chord = (audio, p.label)
        audio_io.write_wav(kit / rel, audio, SAMPLE_RATE, 24,
                           tags={**tags_base, "key": p.label, "title": f"{song} {word.lower()} {p.label}",
                                 "comment": f"Crate Scraper melodic {word.lower()}, {p.label}"})
        samples.append(sample_record(
            kit, rel, audio, SAMPLE_RATE, kind="melodyhit", category="melodies",
            label=f"{word} {n:02d} ({p.label})", key=p.label, chord=kind == "chord",
            clean=p.extra.get("clean"), source_time=round(p.start / SAMPLE_RATE, 3),
        ))
    for n, (audio, p) in enumerate(mel["phrases"], 1):
        rel = f"Melodies/{song}_MelodyPhrase_{n:02d}_2bar_{bpm_tag}_{p.label}.wav"
        audio = audio_io.apply_edge_fades(audio.astype(np.float32), SAMPLE_RATE, 2, 15)
        audio_io.write_wav(kit / rel, audio, SAMPLE_RATE, 24,
                           tags={**tags_base, "key": p.label, "title": f"{song} melody phrase {n:02d}",
                                 "comment": f"Crate Scraper melodic phrase, 2 bars, {p.label}"})
        samples.append(sample_record(
            kit, rel, audio, SAMPLE_RATE, kind="melodyphrase", category="melodies",
            label=f"Phrase {n:02d} / 2 bars" + (f" ({' - '.join(p.extra['chords'])})" if p.extra.get("chords") else ""),
            key=p.label, chords=p.extra.get("chords"), bpm=info.bpm, bars=2,
            clean=p.extra.get("clean"), source_time=round(p.start / SAMPLE_RATE, 3),
        ))
    if best_chord is None and mel["chords"]:
        best_chord = (mel["chords"][0][0], mel["chords"][0][1].label)

    # 9) FX and textures: 98% -> 99%
    def fx_step(label: str, frac: float):
        progress(98 + 1 * frac, label)

    cym = hits.get("cymbals") or hits.get("openhats") or []
    fx_list = extras.fx(mix, stems, SAMPLE_RATE, info.bpm, np.asarray(info.beats), np.asarray(info.downbeats),
                        info.beats_per_bar, cym[0][0] if cym else None, best_chord, fx_step)
    FX_NAMES = {"intro": "Intro", "outro": "Outro", "build": "Build", "revcymbal": "RevCymbal",
                "swell": "NoiseSwell", "fall": "NoiseFall", "ambience": "Ambience", "padfreeze": "PadFreeze"}
    FX_LABELS = {"intro": "Intro", "outro": "Outro", "build": "Build-up", "revcymbal": "Reverse cymbal",
                 "swell": "Noise swell (riser)", "fall": "Noise fall (downlifter)", "ambience": "Ambience",
                 "padfreeze": "Pad freeze"}
    for audio, kind, extra in fx_list:
        bars_n = extra.get("bars")
        key = extra.get("key") or (None if kind in ("swell", "fall", "revcymbal") else key_tag)
        tempo = kind not in ("padfreeze", "ambience")
        rel = (f"FX/{song}_{FX_NAMES[kind]}" + (f"_{bars_n}bar" if bars_n else "")
               + (f"_{bpm_tag}" if tempo else "") + (f"_{key}" if key else "") + ".wav")
        audio_io.write_wav(kit / rel, audio, SAMPLE_RATE, 24,
                           tags={**tags_base, "key": key or "", "title": f"{song} {FX_LABELS[kind].lower()}",
                                 "comment": "Crate Scraper FX"})
        samples.append(sample_record(
            kit, rel, audio, SAMPLE_RATE, kind="fx", category="fx", fx=kind,
            label=FX_LABELS[kind] + (f" / {bars_n} bar{'s' if bars_n > 1 else ''}" if bars_n else ""),
            key=key, bpm=info.bpm if tempo else None, bars=bars_n,
        ))

    for rec in user_samples:
        (kit / rec["path"]).parent.mkdir(parents=True, exist_ok=True)
        (kit / rec["path"]).write_bytes(user_files[rec["path"]])
        samples.append(rec)

    progress(99, "Packing your kit…")
    return {
        "info": info.to_dict(),
        "separation": {"method": sep.method, "device": sep.device, "note": sep.note},
        "samples": samples,
        "mix": mix_record,
        "pipeline_version": PIPELINE_VERSION,
        "vocal_options": opts,
    }


def _finish_oneshot(audio: np.ndarray, fade_out_ms: float = 8.0) -> np.ndarray:
    """Peak-normalize to -1 dBFS and add tiny fades so a one-shot never clicks."""
    peak = float(np.abs(audio).max())
    if peak > 1e-6:
        audio = audio * (0.891 / peak)
    return audio_io.apply_edge_fades(audio.astype(np.float32), SAMPLE_RATE, 1.0, fade_out_ms)


def _load_saved_stems(kit: Path, meta: dict):
    """Stems from a previous run of this job, if they were made by Demucs."""
    import soundfile as sf

    prev = meta.get("separation") or {}
    if prev.get("method") != "demucs":
        return None
    stems = {}
    for s in meta.get("samples") or []:
        if s.get("kind") == "stem" and s.get("stem") and (kit / s["path"]).is_file():
            data, sr = sf.read(str(kit / s["path"]), dtype="float32", always_2d=True)
            if sr != SAMPLE_RATE:
                return None
            stems[s["stem"]] = data.T.copy()
    if set(stems) != set(STEM_LABELS):
        return None
    return separation.SeparationResult(stems=stems, method="demucs", device=prev.get("device", "cpu"), note=prev.get("note", ""))
