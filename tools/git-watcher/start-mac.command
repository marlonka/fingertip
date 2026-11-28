#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
WATCHER_SCRIPT="${SCRIPT_DIR}/git_watcher.py"

FOREGROUND=0
PASS_ARGS=()
for arg in "$@"; do
  if [[ "$arg" == "--foreground" ]]; then
    FOREGROUND=1
  else
    PASS_ARGS+=("$arg")
  fi
done

collect_candidates() {
  local py=""
  local fw_list=()
  local hb_list=()

  shopt -s nullglob
  fw_list=(/Library/Frameworks/Python.framework/Versions/3.*/bin/python3)
  hb_list=(/opt/homebrew/bin/python3.*)
  shopt -u nullglob

  if (( ${#fw_list[@]} > 0 )); then
    while IFS= read -r py; do
      [[ -n "$py" ]] && printf '%s\n' "$py"
    done < <(printf '%s\n' "${fw_list[@]}" | sort -V -r)
  fi

  if (( ${#hb_list[@]} > 0 )); then
    while IFS= read -r py; do
      [[ -n "$py" && "$py" != *-config ]] && printf '%s\n' "$py"
    done < <(printf '%s\n' "${hb_list[@]}" | sort -V -r)
  fi

  local path_py=""
  path_py="$(command -v python3 || true)"
  [[ -n "$path_py" ]] && printf '%s\n' "$path_py"

  printf '%s\n' "/opt/homebrew/bin/python3"
  printf '%s\n' "/usr/local/bin/python3"
  printf '%s\n' "/usr/bin/python3"
}

find_tk_python() {
  local candidates=()
  local py=""

  while IFS= read -r py; do
    [[ -n "$py" ]] && candidates+=("$py")
  done < <(collect_candidates)

  # Pass 1: prefer Python with Tk >= 8.6 (required for clean dark rendering on macOS)
  for py in "${candidates[@]}"; do
    if [[ -n "$py" && -x "$py" ]]; then
      if "$py" -I -c "import tkinter, sys; sys.exit(0 if tkinter.TkVersion >= 8.6 else 1)" >/dev/null 2>&1; then
        printf '%s\n' "$py"
        return 0
      fi
    fi
  done

  # Pass 2: fallback to any Python with Tkinter
  for py in "${candidates[@]}"; do
    if [[ -n "$py" && -x "$py" ]]; then
      if "$py" -I -c "import tkinter" >/dev/null 2>&1; then
        printf '%s\n' "$py"
        return 0
      fi
    fi
  done

  return 1
}

PYTHON_BIN=""
if ! PYTHON_BIN="$(find_tk_python)"; then
  echo "Fehler: Kein Python 3 mit Tkinter (>= 8.6 empfohlen) gefunden." >&2
  echo "Installiere Python 3 von https://www.python.org/downloads/macos/ (enthält Tk 8.6)" >&2
  echo "oder führe 'brew install python-tk' aus." >&2
  exit 1
fi

if (( FOREGROUND == 1 )); then
  exec "$PYTHON_BIN" -I "$WATCHER_SCRIPT" ${PASS_ARGS[@]+"${PASS_ARGS[@]}"}
fi

ERR_LOG="$(mktemp -t git_watcher_start)"
cleanup() {
  rm -f -- "$ERR_LOG"
}
trap cleanup EXIT

nohup "$PYTHON_BIN" -I "$WATCHER_SCRIPT" ${PASS_ARGS[@]+"${PASS_ARGS[@]}"} >/dev/null 2>"$ERR_LOG" &
PID=$!
disown "$PID" 2>/dev/null || true

sleep 0.7
if ! kill -0 "$PID" 2>/dev/null; then
  echo "Fehler: Git Repo Sync Watcher wurde beim Start beendet." >&2
  if [[ -s "$ERR_LOG" ]]; then
    cat -- "$ERR_LOG" >&2
  else
    echo "Starte mit '--foreground' für detaillierte Ausgabe." >&2
  fi
  exit 1
fi

echo "Git Repo Sync Watcher gestartet (PID ${PID}) mit ${PYTHON_BIN}."
