# Crate Scraper

Turn any song into a ready-to-use sample kit. Drag in a track you ripped from a CD you own, wait a moment, then preview and download a sorted kit of sounds for your own beats.

Everything runs on your own computer. Nothing is uploaded to the internet, not even on the website version.

> **Build status:** complete (all 7 stages), now also as a website and a desktop app. Crate Scraper splits a song into 4 stems (drums, bass, melody, vocals), finds the BPM, key and time signature, and builds a sorted kit: drum one-shots, 808 notes, loops on the beat, vocal chops and phrases, chords and melodic phrases labeled with their key, and FX (intro, outro, build-up, risers, noise swells, ambience). It also has a pad player, an editor for trimming, pitching and time-stretching any sound, sample flip ideas, and batch mode for several songs at once.

## Three ways to use it

| | What it is | Best for |
| --- | --- | --- |
| **Desktop app** | A normal Windows program with an icon. Install once with `CrateScraper-Setup.exe`, then open it like any app. No batch file, no server, no waiting. | Everyday use on your own PC |
| **Website** | The same app as a website (on Vercel). It runs entirely inside the visitor's browser: the AI model runs on their graphics card through WebGPU, and kits are saved in their browser. | Sharing it, or using it on another computer |
| **Local server** (the original) | `start.bat` / `start.sh` / Docker, with Python and PyTorch. | Tinkering with the Python code |

The desktop app and the website are the same code (`frontend/`), with the analysis from `backend/app` running in the browser through Pyodide (Python compiled to WebAssembly) and the stem splitter running through ONNX Runtime. **[DEPLOY.md](DEPLOY.md)** has step-by-step directions for putting the website online (GitHub, Vercel and a Cloudflare domain) and for building and installing the desktop app.

**Speed (website and desktop app):** with a graphics card that supports WebGPU (any recent NVIDIA, AMD or Intel card in Chrome, Edge or the desktop app), stems take seconds; the analysis after that takes roughly 30–60 seconds per minute of music. Without WebGPU, everything runs on the CPU and a 4-minute song takes several minutes. The first song downloads the AI model (about 90 MB), which is then saved for next time.

**Where are the kits?** In the desktop app and on the website, kits are saved in that app's or browser's private storage and listed in **HISTORY**. Clearing the site's data (or uninstalling the app and deleting `%APPDATA%\Crate Scraper`) deletes them, so download the kits you want to keep. Kits made with the local server version stay in its `data` folder; to move one over, drop the same song into the new app (it takes a minute).

---

# The local server version

## What you need

You need three free programs. You only install them once.

| Program | What it's for | Where to get it |
| --- | --- | --- |
| **Python 3.11 or 3.12** | Runs the audio analysis | <https://www.python.org/downloads/> (Windows: tick **"Add python.exe to PATH"** in the installer) |
| **Node.js (LTS)** | Builds the web page you use | <https://nodejs.org/> |
| **ffmpeg** | Opens MP3, FLAC, M4A and AIFF files | Mac: `brew install ffmpeg` · Windows: `winget install Gyan.FFmpeg` · Ubuntu: `sudo apt install ffmpeg` |

(Mac users without Homebrew: install it first from <https://brew.sh>.)

You also need about **3 GB of free disk space** (mostly for the AI library) and an internet connection the **first time** you run it.

## Start it (one command)

1. Download or copy this `crate-scraper` folder anywhere on your computer.
2. Open it and start the app:
   - **Mac / Linux:** open Terminal, type `cd ` (with a space), drag the folder into the Terminal window, press Enter, then run:
     ```
     ./start.sh
     ```
   - **Windows:** double-click **`start.bat`**.
3. The first run sets everything up, which takes **5–10 minutes**. Later runs start in a few seconds.
4. Your browser opens **<http://localhost:8000>**. If it doesn't, type that address in yourself.
5. To stop Crate Scraper, press **Ctrl+C** in the Terminal (or close the black window on Windows).

**NVIDIA graphics card on Windows?** The first run finds it and installs the GPU version of PyTorch by itself. It tries the newest CUDA builds first and keeps the first one that really runs on your card, so RTX 50-series cards (5070, 5080, 5090) work too. If Crate Scraper was installed before your card was picked up, `start.bat` notices and offers to switch over. Or close Crate Scraper and double-click **`gpu-setup.bat`** at any time. The footer of the app shows `GPU (RTX 5070)` once it's working.

### Or with Docker

If you already use Docker Desktop:

```
docker compose up --build
```

Then open <http://localhost:8000>. Have an NVIDIA graphics card on Linux or Windows (WSL2)? Use the GPU version instead:

```
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up --build
```

## How to use it

1. **Drop a song** on the big "drop a track." box (or click it to pick a file). WAV, FLAC, MP3, AIFF and M4A all work. **Batch mode:** drop (or pick) several songs at once. They're queued and done one after another, and a BATCH list shows each one's progress with an **▸ OPEN KIT** link when it's ready.
2. **Wait.** A progress bar shows each step: separating the stems, finding the tempo, working out the key.
3. **Preview** every sound. In the ONE-SHOTS list, click a row to hear it instantly and use the up/down arrow keys to flip through hits. For stems, click anywhere on a waveform to jump there. In LOOPS, click a loop to hear it repeat (that's the best way to judge a loop); the FROM and BARS links narrow the list. In VOX CHOPS, **+ OPTIONS** has three extras: tune chops to the song's key, add reversed versions, and add versions one octave up and down. Tick what you want and click **▸ REMAKE VOX CHOPS**. The grey icon tiles on the right filter the page to one kind of sound.
4. **Download** the whole kit with **▸ DOWNLOAD KIT (.ZIP)**, or one sound at a time with **▸ WAV**. Star (☆) sounds you like, then use **Download favorites only**.

### The pad player (PADS tab)

Try sounds out before you download them. Open a kit, then click **PADS**.

- **Play** with the computer keys printed on the pads, laid out like the pads: `1 2 3 4` / `Q W E R` / `A S D F` / `Z X C V`. Or click the pads.
- **Load a pad:** drag any sound from the SOUNDS list onto a pad. Or click **+ PAD** next to a sound, then click a pad. Drag one pad onto another to swap them. Hover a pad and click **×** to empty it.
- **CHOP MODE** puts the 16 best vocal chops on the pads in one click. **DRUM KIT** fills them with kicks, snares, claps, hats, percussion and 808s.
- **▸ METRONOME** clicks along at the song's BPM (beat 1 is higher). Change the BPM box to practice slower.
- Your pad layout is saved for each kit.

Hover over any dotted-underlined word (like *BPM* or *Key*) for a plain-English explanation.

**+ ADVANCED** (top of the kit, hidden until you open it) has the export settings (WAV at 44.1 kHz / 24-bit by default, with 48 kHz and 16-bit options), **Include in the kit download** to leave out kinds of sounds (for example the stems, which are the biggest files), and a button to re-analyze the song.

### Melodies, FX and flip ideas

- **MELODIES** come from the melody stem. **Chords** are short stabs named by chord (`Am` = A minor, `C` = C major), **Single notes** by note, and **Phrases** are 2-bar melodic bits from different parts of the song, showing the chords they play.
- **FX** has **risers and swells** (the song's own build-up, a reversed cymbal, a noise swell and a noise fall, all ending right on a bar line), the song's **intro and outro**, and **textures** (the calmest stretch of the melody stem, and a "pad freeze" made by smearing one of the song's chords into a long pad).
- **SAMPLE FLIP IDEAS** (bottom of the kit, or **★ FLIP IDEAS** at the top) suggests concrete ways to flip this song, using its own BPM, key and sounds. **▸ HEAR THE ORIGINAL** plays the sound; **✎ TRY IT IN THE EDITOR** opens the editor with the idea already set up. **↻ MORE IDEAS** shows the next few.

### The editor (✎ EDIT and ✎ PICK A SECTION)

Every sound has a **✎ EDIT** link. The FULL SONG panel has **✎ PICK A SECTION** for grabbing any part of the song yourself. Both open the EDITOR panel near the top of the kit.

- **Trim:** drag the grey handles at either end of the selection. Drag anywhere else on the waveform to select a new part.
- **Pick a section:** the thin strip on top shows the whole song. Drag across it to choose roughly, then fine-tune in the close-up below. **FROM** switches between the full song and each stem (pick just the drums, just the vocals…). **BARS 1 2 4 8** sets an exact length from the start handle.
- **Snap to beat** (on by default) makes the edges jump to the nearest beat, so a pick loops in time. Turn it off to cut anywhere. One-shots and chops have no beat grid, so snap is off for them.
- **Reverse, Normalize** (make it loud), **Fade in / Fade out**, **Pitch** up or down in semitones (the new key or note is shown), and **Stretch to BPM**: type a tempo and the sound speeds up or slows down without changing pitch (loops, stems, phrases and picks only).
- **▸ PREVIEW** plays the result once. **↻ LOOP PREVIEW** repeats it; while it loops, every change you make is heard a moment later.
- **+ SAVE AS NEW SOUND** adds a copy to the kit. The original is never changed. Edits of a sound land next to it (`SongName_Kick_03_Edit01.wav`); sections you picked go in `Picks/`. Sounds you made have a **✕** link to delete them, and they survive **Update kit** and **Re-analyze**.

### How long does it take?

- **With an NVIDIA GPU:** usually under 30 seconds per song.
- **Without a GPU (most laptops, and all Macs for now):** roughly 1–3 minutes per minute of music. A 4-minute song takes about 5–10 minutes. The very first song also downloads the AI model (about 80 MB).

### Where are my kits?

In the `data` folder inside `crate-scraper`. The **HISTORY** tab lists every song you've processed so you never need to re-analyze one. Dropping the same file again opens the kit you already have. Delete a kit from HISTORY to free up space.

## The kit (zip) layout

```
SongName_Kit/
  Kicks/       SongName_Kick_01.wav ... (3-8 of each kind, the cleanest ones)
  Snares/  Claps/  Hats/  Open Hats/  Cymbals/  Percussion/
  808s/        SongName_808_C#.wav, SongName_808_F.wav ...
  Loops/       SongName_Loop_Drums_4bar_92bpm_Am.wav, SongName_Loop_Full_8bar_92bpm_Am.wav ...
  Vocals/
    Chops/     SongName_VoxChop_07_F#.wav (+ _Rev, _Up12, _Down12 if you turned those on)
    Phrases/   SongName_VoxPhrase_03_Am.wav
  Stems/       SongName_Stem_Drums_92bpm_Am.wav, ..._Bass_..., ..._Melody_..., ..._Vocals_...
  Melodies/    SongName_Chord_01_Am.wav, SongName_Note_02_E.wav, SongName_MelodyPhrase_01_2bar_92bpm_Am.wav
  FX/          SongName_Intro_4bar_92bpm_Am.wav, ..._Build_2bar_..., ..._RevCymbal_1bar_..., ..._NoiseSwell_2bar_...,
               ..._NoiseFall_2bar_..., ..._Outro_..., ..._Ambience_2bar_Am.wav, ..._PadFreeze_Am.wav
  Picks/       SongName_Pick_01_Full_2bar_92bpm_Am.wav (sections you picked in the editor)
  README.txt   BPM, key and time signature
```

A folder only appears if the song has that kind of sound (no claps in the song, no Claps folder).

Vocal chops are numbered best first (clearest, most in-tune, least bleed), so `VoxChop_01` is usually the most usable. The note in the name is the chop's pitch. Instrumentals simply get no Vocals folder.

Loops are cut exactly to the song's BPM (a 4-bar loop at 92 BPM is exactly 10.43 s), so they snap to the grid in your DAW. Their last few milliseconds are blended with the sound that leads into the loop's start in the original song, so they repeat without a click. "% loopable" ranks how naturally the end flows back into the start.

One-shots are peak-normalized to -1 dB and get tiny fades at both ends so they never click. "% clean" in the app shows how little of the other instruments bleeds into a hit.

**Kits made with an older version** show an **+ UPDATE KIT** button. It re-uses the stems already on disk, so updating takes seconds instead of minutes.

BPM and key are also written into each WAV file's tags, which many DAWs and sample browsers can read.

## Troubleshooting

**"Stems sound rough" / a red ROUGH STEMS note on the kit.**
Crate Scraper couldn't load the Demucs AI model, so it used a much simpler built-in splitter. This almost always means the model download failed on first use. Check your internet connection, then delete that song from HISTORY and drop it in again. The model is saved in `data/models` after the first successful download.

**Windows blocked PyTorch (a red "ROUGH STEMS" or "AI stem separation is off" note, or a Windows Security pop-up saying part of an app was blocked).**
Windows 11's **Smart App Control** blocks files it can't verify, and it sometimes blocks the files of PyTorch, the AI library that Demucs uses. Crate Scraper itself is fine. Windows just won't let that library load. Smart App Control has no "allow this one file" button, so you have two choices:

1. **Turn Smart App Control off** (simplest): open **Windows Security → App & browser control → Smart App control settings** and choose **Off**. Microsoft Defender antivirus keeps protecting your PC. On some versions of Windows you can't switch Smart App Control back on afterwards without resetting Windows, so read the message Windows shows before you confirm.
2. **Keep it on and use Docker instead:** install Docker Desktop and run `docker compose up --build` in the `crate-scraper` folder (see *Or with Docker* above). Everything runs inside Docker's own Linux system, which Smart App Control doesn't check.

Then close the Crate Scraper window and start it again. Open any kit that shows ROUGH STEMS and click **+ REDO STEMS WITH DEMUCS**.

**"Your graphics card isn't being used" / the footer says CPU, but you have an NVIDIA card.**
Close Crate Scraper and double-click **`gpu-setup.bat`**. It downloads the GPU version of PyTorch (2–3 GB) and checks that it really runs on your card. If no version works, update your NVIDIA driver (NVIDIA App or nvidia.com/drivers), restart the PC and run `gpu-setup.bat` again. RTX 50-series cards need a recent driver and a PyTorch built for CUDA 12.8 or newer, which the setup picks for you. AMD and Intel graphics aren't supported by the AI model on Windows, so those run on the CPU.

**"ffmpeg is needed" / "Could not read this audio file".**
Install ffmpeg (see *What you need*), then close and reopen Terminal so it's found.

**"Can't reach the Crate Scraper server".**
The Terminal window running `start.sh` was closed or crashed. Start it again and look at its last lines for an error.

**Something broke after an update.** Run `./start.sh --rebuild` (Mac/Linux) to reinstall everything from scratch. On Windows, delete the `backend\.venv` and `frontend\dist` folders, then run `start.bat` again.

**Port 8000 is already in use.** Start on another port: `CRATE_PORT=8010 ./start.sh` (Windows: `set CRATE_PORT=8010` then `start.bat`).

## For tinkerers

| Setting (environment variable) | Default | What it does |
| --- | --- | --- |
| `CRATE_DEVICE` | `auto` | `cuda`, `cpu`, or `mps` (Apple Silicon, experimental) |
| `CRATE_DEMUCS_MODEL` | `htdemucs` | Any Demucs model name, e.g. `htdemucs_ft` (slower, slightly better) |
| `CRATE_ALLOW_ROUGH_STEMS` | `1` | Set to `0` to fail instead of falling back to the rough splitter |
| `CRATE_DATA_DIR` | `./data` | Where kits and history are stored |
| `CRATE_MAX_UPLOAD_MB` | `400` | Largest file you can drop in |

**Developing the interface:** run the backend (`cd backend && .venv/bin/python -m uvicorn app.main:app --reload`) and, in a second Terminal, `cd frontend && npm run dev`. Then open <http://localhost:5173>; changes appear instantly.

### How it works

- **Backend:** Python + FastAPI (`backend/app`). Uploaded songs go into a background job queue (`jobs.py`) that runs the pipeline (`pipeline.py`) one song at a time. The browser polls for progress.
- **Stem separation:** Demucs `htdemucs` (`separation.py`).
- **Drum one-shots:** onset detection on the drum stem, then each hit is described by its spectrum (sub / low-mid / mid / high energy, with the sound already ringing before the hit subtracted), how long it rings, and whether it starts with several quick bursts (claps). Hand-tuned rules sort hits into categories; MFCC fingerprints remove near-duplicates; the energy of the other stems in the same moment measures bleed (`drums.py`).
- **Loops:** every N-bar span starting on a downbeat is scored by how much the bar after it sounds like its first bar, how well the sound before its end matches the sound before its start, and how steady its loudness is. The best non-overlapping, non-repeating spans are kept (`loops.py`).
- **Vocal chops:** silence detection finds the sung stretches (phrases); onsets inside them, merged when the pitch holds and the loudness doesn't dip, give syllable chops. pYIN gives each chop's pitch. The octave versions are plain pitch shifts, so +12 sounds chipmunk-like and -12 deep. That's the classic effect, but it isn't formant-preserving (`vocals.py`).
- **808s:** pYIN pitch tracking on the bass stem finds steady notes of 0.25 s or more (`bass.py`).
- **Song info:** librosa beat tracking on the drum stem for BPM, accent patterns for the time signature, and chroma key profiles (Krumhansl) over the non-drum stems for the key (`analysis.py`).
- **Melodies and FX:** onsets in the melody stem give chord/note hits, named by matching their chroma (pitch-class energy) against major and minor triads. Phrases are 2-bar windows on bar lines picked to differ from each other. Builds are bars where the high frequencies climb beat by beat into a loud bar; intro and outro are cut where the drums come in and stop. Noise swells are synthesized at the song's tempo; the pad freeze is a chord time-stretched about 5x (`extras.py`).
- **Editor:** the browser draws the waveform and handles the selection; the server renders the edit (`edits.py`): trim, reverse, librosa time-stretch and pitch-shift, fades, normalize. Saved edits are flagged as yours in the kit's `meta.json`, so re-analysis keeps them.
- **Frontend:** React + Vite + TypeScript + Tailwind, with wavesurfer.js for waveforms (`frontend/src`).
- **Website and desktop app (browser engine):** `frontend/src/engine/`. A service worker (`frontend/public/sw.js`) answers the same `/api` routes as the Python server by passing them to `backend.ts`, which runs in the page and keeps kits in the browser's private file storage (OPFS). Heavy work happens in a Web Worker (`engine.worker.ts`): Pyodide runs the unchanged analysis code from `backend/app`, packed by `frontend/scripts/build-engine.mjs` together with librosa and a small numba stand-in (`engine/py/stubs`, checked to give identical kits), and ONNX Runtime Web runs Demucs on the GPU through WebGPU, or on the CPU when there is none. Demucs was exported to ONNX without its spectrogram steps, which run in numpy (`engine/py/app/demucs_np.py`) exactly as in the PyTorch version. The first time a graphics card is used, one chunk is checked against the CPU result. The desktop app (`desktop/`) is Electron serving the same built site from 127.0.0.1.

## A note on sampling

Owning a CD lets you make samples for your own use and practice. If you release a track that uses them, you may need permission (a "sample clearance") from the rights holders.
