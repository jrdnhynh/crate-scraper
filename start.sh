#!/usr/bin/env bash
# Crate Scraper: one-command start for macOS and Linux.
#   ./start.sh            install what's needed (first run only) and start the app
#   ./start.sh --rebuild  force a fresh install of everything
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"
PORT="${CRATE_PORT:-8000}"

say()  { printf "\033[1;37m▸ %s\033[0m\n" "$*"; }
fail() { printf "\033[1;31m✗ %s\033[0m\n" "$*"; exit 1; }

# ---- 1. Check the tools we need --------------------------------------------
PY=""
for c in python3.12 python3.11 python3.13 python3.10 python3; do
  if command -v "$c" >/dev/null 2>&1; then PY="$c"; break; fi
done
[ -n "$PY" ] || fail "Python 3.10 or newer is needed. Install it from https://www.python.org/downloads/ and run this again."
"$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3,10) else 1)' \
  || fail "Your Python is too old ($("$PY" --version)). Install Python 3.11 or 3.12 from https://www.python.org/downloads/"
command -v node >/dev/null 2>&1 || fail "Node.js is needed. Install the LTS version from https://nodejs.org/ and run this again."
command -v ffmpeg >/dev/null 2>&1 || fail "ffmpeg is needed. Mac: 'brew install ffmpeg'. Ubuntu/Debian: 'sudo apt install ffmpeg'."

if [ "${1:-}" = "--rebuild" ]; then rm -rf backend/.venv frontend/node_modules frontend/dist; fi

# ---- 2. Python environment (first run only) ----------------------------------
VENV="$ROOT/backend/.venv"
if [ ! -f "$VENV/.installed" ]; then
  say "Setting up Python (first run only, this can take 5-10 minutes)…"
  "$PY" -m venv "$VENV"
  "$VENV/bin/python" -m pip install --upgrade pip >/dev/null
  if [ "$(uname)" = "Linux" ] && ! command -v nvidia-smi >/dev/null 2>&1; then
    say "No NVIDIA GPU found: installing the smaller CPU-only version of PyTorch."
    "$VENV/bin/pip" install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
  else
    "$VENV/bin/pip" install torch torchaudio
  fi
  "$VENV/bin/pip" install -r backend/requirements.txt
  touch "$VENV/.installed"
fi

# ---- 3. Build the web interface (every start, takes a few seconds) -----------
# Re-building each time means an updated app can never show an old page.
say "Building the web interface…"
(
  cd frontend
  if [ ! -d node_modules ] || ! cmp -s package-lock.json node_modules/.crate-lock; then
    npm install && cp package-lock.json node_modules/.crate-lock
  fi
  npm run build >/dev/null
) || fail "Building the web interface failed. Try ./start.sh --rebuild"

# ---- 4. Start --------------------------------------------------------------
export CRATE_DATA_DIR="${CRATE_DATA_DIR:-$ROOT/data}"
export TORCH_HOME="${TORCH_HOME:-$CRATE_DATA_DIR/models}"   # where the Demucs model is kept
mkdir -p "$CRATE_DATA_DIR"

if "$VENV/bin/python" -c 'import torch,sys; sys.exit(0 if torch.cuda.is_available() else 1)' 2>/dev/null; then
  say "GPU found: stem separation will be fast."
else
  say "No GPU found: stem separation runs on the CPU (slower, roughly 1-3 min per minute of music)."
fi

# Is an older copy still running? (A second copy can't start on the same port.)
if "$VENV/bin/python" -c "import socket,sys; s=socket.socket(); s.settimeout(0.5); sys.exit(0 if s.connect_ex(('127.0.0.1', $PORT)) == 0 else 1)"; then
  fail "Something is already running on port $PORT, probably an older Crate Scraper. Close its Terminal window (or press Ctrl+C in it) and run ./start.sh again."
fi

URL="http://localhost:$PORT"
say "Crate Scraper is starting at $URL  (press Ctrl+C to stop)"
( sleep 3; if command -v open >/dev/null; then open "$URL"; elif command -v xdg-open >/dev/null; then xdg-open "$URL" >/dev/null 2>&1; fi ) &
cd backend
exec "$VENV/bin/python" -m uvicorn app.main:app --host 127.0.0.1 --port "$PORT"
