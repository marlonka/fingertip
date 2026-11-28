#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
ENV_FILE="${REPO_ROOT}/.env"
GITLEAKS_CONFIG="${REPO_ROOT}/.gitleaks.toml"

strict_keys=0
if [[ "${1:-}" == "--strict" ]]; then
  strict_keys=1
fi

fail=0

tmp_tracked="$(mktemp)"
trap 'rm -f "$tmp_tracked"' EXIT

is_forbidden_path() {
  local path_lc="$1"
  local base_lc="$2"

  case "$path_lc" in
    secrets/*|*/secrets/*|secret/*|*/secret/*|.secrets/*|*/.secrets/*|.aws/*|*/.aws/*|.cursor/mcp.json|*/.cursor/mcp.json)
      return 0
      ;;
  esac

  case "$base_lc" in
    .env.example|*.env.example)
      return 1
      ;;
    .env|.env.*|*.env|*.env.*|.env_*|.env-*|.envrc|.envrc.*|.dev.vars|.dev.vars.*|.secrets|secrets.*|*.secret|*.pem|*.key|*.p12|*.pfx|*.jks|*.keystore|*.crt|*.cer|*credentials*.json|*service-account*.json|*service_account*.json|*firebase-adminsdk*.json|client_secret*.json|google-services.json|googleservice-info.plist|.mcp.json|.gitleaksignore|*.gitleaksignore|*.har|.npmrc|.pypirc|.netrc|.pgpass|.my.cnf|.htpasswd|id_rsa|id_ed25519|id_ecdsa|id_dsa|*.ppk|*.tfvars|*.tfstate|*.tfstate.*)
      return 0
      ;;
  esac

  return 1
}

echo "=== Fingertip Environment & Secret Hygiene Check ==="

# 1. Verify no forbidden secret files are tracked by Git
git -C "$REPO_ROOT" ls-files -z > "$tmp_tracked"
tracked_forbidden=()
while IFS= read -r -d '' file; do
  file_lc="$(printf '%s' "$file" | tr '[:upper:]' '[:lower:]')"
  base_lc="${file_lc##*/}"
  if is_forbidden_path "$file_lc" "$base_lc"; then
    tracked_forbidden+=("$file")
  fi
done < "$tmp_tracked"

if (( ${#tracked_forbidden[@]} > 0 )); then
  echo "[FAIL] Forbidden secret file(s) tracked by Git:"
  for f in "${tracked_forbidden[@]}"; do
    echo "       - $f"
  done
  fail=1
else
  echo "[OK]   No forbidden secret/environment files tracked by Git"
fi

if git -C "$REPO_ROOT" check-ignore -q .env; then
  echo "[OK]   .env is matched by .gitignore"
else
  echo "[FAIL] .env is NOT ignored by .gitignore!"
  fail=1
fi

# 2. Verify Git pre-commit & pre-push hooks are activated (fail closed)
hooks_path="$(git -C "$REPO_ROOT" config --get core.hooksPath || true)"
hooks_path_norm="${hooks_path%/}"
if [[ "$hooks_path_norm" != ".githooks" && "$hooks_path_norm" != "./.githooks" && "$hooks_path_norm" != "${REPO_ROOT}/.githooks" ]]; then
  echo "[FAIL] Git hooks not activated locally (core.hooksPath='${hooks_path:-unset}'). Run: git config core.hooksPath .githooks"
  fail=1
elif [[ ! -x "${REPO_ROOT}/.githooks/pre-commit" || ! -x "${REPO_ROOT}/.githooks/pre-push" ]]; then
  echo "[FAIL] Hook scripts in .githooks/ are missing or not executable. Run: chmod +x .githooks/pre-commit .githooks/pre-push"
  fail=1
else
  echo "[OK]   Git hooks active (${hooks_path}: pre-commit, pre-push)"
fi

# 3. Verify .env presence, non-symlink status, and strict 600/400 permissions
if [[ -L "$ENV_FILE" ]]; then
  echo "[FAIL] .env must be a regular file, not a symlink."
  fail=1
elif [[ ! -f "$ENV_FILE" ]]; then
  echo "[FAIL] .env does not exist. Run: install -m 600 .env.example .env"
  fail=1
else
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
      env_file_win="$(cygpath -w "$ENV_FILE" 2>/dev/null || printf '%s' "$ENV_FILE")"
      if ! command -v powershell.exe >/dev/null 2>&1; then
        echo "[FAIL] Cannot verify .env NTFS ACLs (powershell.exe not found)."
        fail=1
      elif acl_err="$(CHECK_ENV_FILE="$env_file_win" powershell.exe -NoProfile -NonInteractive -Command '
        $ErrorActionPreference = "Stop"
        $acl = Get-Acl -LiteralPath $env:CHECK_ENV_FILE
        $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $allowed = @($me, "S-1-5-18", "S-1-5-32-544")
        $bad = @()
        foreach ($rule in $acl.Access) {
          if ($rule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { continue }
          $sid = $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value
          if ($allowed -notcontains $sid) {
            $bad += "$($rule.IdentityReference) ($sid)"
          }
        }
        if ($bad.Count -gt 0) {
          Write-Output ($bad -join ", ")
          exit 1
        }
        exit 0
      ' 2>&1)"; then
        echo "[OK]   .env NTFS ACLs are owner-only (current user / SYSTEM / Administrators)"
      else
        echo "[FAIL] .env NTFS ACLs allow non-owner access (${acl_err}). Run: icacls .env /inheritance:r /grant:r \"\$(whoami):(F)\" \"*S-1-5-18:(F)\" \"*S-1-5-32-544:(F)\""
        fail=1
      fi
      ;;
    *)
      perms="$(stat -c '%a' "$ENV_FILE" 2>/dev/null || stat -f '%Lp' "$ENV_FILE" 2>/dev/null || echo unknown)"
      if [[ "$perms" == "600" || "$perms" == "400" ]]; then
        echo "[OK]   .env permissions are ${perms} (owner-only)"
      else
        echo "[FAIL] .env permissions are ${perms} (expected 600 or 400). Run: chmod 600 .env"
        fail=1
      fi
      ;;
  esac

  # 4. Validate required keys inside awk ONLY (secret values never enter shell variables or stdout)
  required_keys=(
    ESPRESSO_BASE_URL
    ESPRESSO_API_KEY
    GRADIUM_API_KEY
    GEMINI_API_KEY
    TAVILY_API_KEY
  )

  for key in "${required_keys[@]}"; do
    if awk -v k="$key" '
      BEGIN { found = 0; v = "" }
      {
        line = $0
        sub(/^[[:space:]]*(export[[:space:]]+)?/, "", line)
        if (index(line, k "=") == 1 || match(line, "^" k "[[:space:]]*=")) {
          sub("^" k "[[:space:]]*=", "", line)
          v = line
          gsub(/^[[:space:]]+|[[:space:]]+$/, "", v)
          if (substr(v, 1, 1) == "\"" && match(v, /^"([^"]*)"([[:space:]]*#.*)?$/)) {
            v = substr(v, 2)
            sub(/"([[:space:]]*#.*)?$/, "", v)
          } else if (substr(v, 1, 1) == "\047" && match(v, /^\047([^\047]*)\047([[:space:]]*#.*)?$/)) {
            v = substr(v, 2)
            sub(/\047([[:space:]]*#.*)?$/, "", v)
          } else {
            sub(/[[:space:]]*#.*$/, "", v)
            gsub(/^[[:space:]]+|[[:space:]]+$/, "", v)
          }
          found = 1
        }
      }
      END {
        lv = tolower(v)
        if (!found || lv == "" || lv ~ /^(replace[_-]with[_-]|your[_-]|changeme|example[_-])/) {
          exit 1
        }
        exit 0
      }
    ' "$ENV_FILE"; then
      echo "[SET]  ${key}"
    else
      echo "[MISS] ${key} (not configured yet)"
      if (( strict_keys == 1 )); then
        fail=1
      fi
    fi
  done
fi

# 5. Run gitleaks across Git history, staged changes, and unstaged tracked diffs (fail closed)
if ! command -v gitleaks >/dev/null 2>&1; then
  echo "[FAIL] gitleaks is not installed (install via: brew install gitleaks | winget install --id Gitleaks.Gitleaks -e)"
  fail=1
elif [[ ! -f "$GITLEAKS_CONFIG" ]]; then
  echo "[FAIL] Missing ${GITLEAKS_CONFIG}"
  fail=1
else
  run_gitleaks() {
    local label="$1"
    shift
    local rc=0
    local out
    out="$(gitleaks git "$@" --redact --verbose --ignore-gitleaks-allow --max-archive-depth=2 --config "$GITLEAKS_CONFIG" "$REPO_ROOT" 2>&1)" || rc=$?
    if (( rc == 0 )); then
      echo "[OK]   gitleaks (${label}): 0 leaks found"
    elif (( rc == 1 )); then
      echo "[FAIL] gitleaks (${label}) detected potential secret(s):"
      printf '%s\n' "$out"
      fail=1
    else
      echo "[FAIL] gitleaks (${label}) failed with exit code ${rc}:"
      printf '%s\n' "$out"
      fail=1
    fi
  }

  run_gitleaks "git history"
  run_gitleaks "staged changes" --staged
  run_gitleaks "unstaged tracked diffs" --pre-commit
fi

exit "$fail"
