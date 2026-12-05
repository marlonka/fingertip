#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

npm run build --workspace=@fingertip/shared
# An explicit empty environment variable takes precedence over Vite's .env files.
VITE_API_BASE_URL='' npm run build --workspace=@fingertip/web
npx --no --workspace=@fingertip/web cap sync ios

ios_project='apps/web/ios/App'
for bundled_file in index.html plates/human-heart.json; do
  asset="$ios_project/App/public/$bundled_file"
  if [[ ! -s "$asset" ]]; then
    printf 'Missing iOS asset %s\n' "$asset" >&2
    exit 1
  fi
done

node --input-type=commonjs -e '
  const config = require("./" + process.argv[1]);
  if (config.server?.url) {
    console.error("Clear server.url in the Capacitor config to use bundled iOS assets.");
    process.exitCode = 1;
  }
' "$ios_project/App/capacitor.config.json"

printf 'Open the offline iOS project with\n  open %s/App.xcodeproj\n' "$ios_project"
