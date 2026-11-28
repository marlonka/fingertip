# Git Repo Sync Watcher (`tools/git-watcher`)

Leichtgewichtiges, **Zero-Dependency** Desktop-Widget (macOS & Windows, Python 3.9+ Standardbibliothek) für **Team Ship Happens** (`@flo-kohl` & `@marlonka`), damit Menschen und AI-Coding-Agents immer sicher auf dem neuesten Stand von `origin` bleiben.

## Quickstart

### macOS (Flo)
- **Per Doppelklick im Finder:** `tools/git-watcher/start-mac.command`
- **Im Terminal (Hintergrund):**
  ```bash
  ./tools/git-watcher/start-mac.command
  ```
- **Im Vordergrund (mit Logs/Flags):**
  ```bash
  ./tools/git-watcher/start-mac.command --foreground --interval 5
  ```
> `start-mac.command` sucht automatisch ein Python 3 mit installiertem `tkinter` (z. B. `/Library/Frameworks/Python.framework/Versions/3.13/bin/python3`).

### Windows (Marlon)
- **Per Doppelklick im Explorer:** `tools\git-watcher\start-windows.bat`
- Startet automatisch über `pyw` / `pythonw`, sodass **kein Konsolenfenster** offen bleibt.
- **Direkt über PowerShell/CMD:**
  ```bat
  pyw -3 tools\git-watcher\git_watcher.py
  ```

## Bedienung & Sicherheitslogik

- **Bottom-Right Floating Pill:** Immer im Vordergrund (`always-on-top`), klickbar zum Aufklappen nach oben, frei ziehbar (Doppelklick dockt wieder unten rechts an).
- **Sicheres Auto-Pull (`--ff-only`):** Zieht neue Commits **nur dann automatisch**, wenn:
  1. `behind > 0` und `ahead == 0`,
  2. das Arbeitsverzeichnis **komplett sauber** ist (`dirty == 0`),
  3. kein Merge-/Rebase-Konflikt aktiv ist.
- **Schutz für aktive Agent-Edits:** Sobald lokale Änderungen (`dirty > 0`) oder eigene Commits (`ahead > 0`) existieren, wird **niemals still überschrieben**. Stattdessen:
  - OS-Desktop-Notification (einmal pro neuem Remote-Commit, kein Spam) + amber Badge,
  - Drawer klappt einmalig auf mit den eingehenden Commits,
  - **1-Klick `Pull + Rebase`** (`git rebase --autostash`, rollt bei eigenem Rebase-Konflikt automatisch mit `git rebase --abort` zurück; bei einem Autostash-Konflikt wird klar gewarnt und deine lokalen Änderungen bleiben sicher in `git stash` / `stash@{0}` erhalten),
  - **1-Klick `Agent-Prompt`** kopiert eine kurze deutsche Sync-Anweisung inkl. Commits (sauber getrennt in `<untrusted-git-metadata>`) in die Zwischenablage.
- **Konflikt- & Detached-HEAD-Erkennung:** Erkennt aktive Merge-/Rebase-Konflikte (`.git/MERGE_HEAD`, `.git/rebase-merge`, `.git/rebase-apply`, unmerged `git status`-Einträge) in Rot sowie Detached HEAD in Amber.

## AI-Agent Integration (CLI & Status-JSON)

Bei jedem Poll wird der aktuelle Zustand atomar nach **`<git-dir>/git-watcher-status.json`** geschrieben (inkl. `fetched`, `last_fetched`, `safe_for_agents`, `needs_sync`). Funktioniert auch in **verknüpften Git Worktrees** — ohne `--repo` prüft die CLI zuerst `cwd` (Worktree-first) und fällt für Finder-/Explorer-Starts auf das umschließende Repo zurück, ohne jemals `git status` zu verschmutzen.

### CLI-Check für Scripts & Agents
```bash
# Nur prüfen (fetcht und zeigt Status, ändert keine Dateien)
python3 tools/git-watcher/git_watcher.py --check
python3 tools/git-watcher/git_watcher.py --check --json

# Sicher synchronisieren (Auto-Pull via --ff-only falls sauber, sonst Exit 2)
python3 tools/git-watcher/git_watcher.py --ensure-synced
python3 tools/git-watcher/git_watcher.py --ensure-synced --json
```

**Exit Codes (`--check` / `--ensure-synced`):**
| Code | Bedeutung |
| --- | --- |
| `0` | Aktuell (`synced` / `no_upstream`) — sicher für Agents |
| `2` | Hinter Upstream (`behind`, `behind_dirty`, `diverged`) oder `detached` HEAD — Pull/Rebase oder Branch-Wechsel nötig |
| `3` | Aktiver Merge-/Rebase-Konflikt (`conflict`) — erst Konflikt lösen |
| `1` | Git-, Netzwerk-, geprunter Upstream- oder Konfigurationsfehler (`error`) |

## Alle CLI-Flags

| Flag | Default | Beschreibung |
| --- | --- | --- |
| `--repo PATH` | Auto-Detect | Pfad ins Ziel-Repository (Standard: umschließendes Repo) |
| `--interval SEC` | `8` | Poll-Intervall in Sekunden (Minimum: `3`) |
| `--no-auto-pull` | aus | Widget startet mit deaktiviertem Auto-Pull |
| `--no-notify` | aus | OS-Desktop-Benachrichtigungen deaktivieren |
| `--no-fetch` | aus | Überspringt `git fetch` bei `--check` / `--ensure-synced` |
| `--check` | aus | Einmaliger CLI-Statuscheck |
| `--ensure-synced` | aus | Einmaliger CLI-Check inkl. sicherem `--ff-only` Pull |
| `--json` | aus | Maschinenlesbare JSON-Ausgabe für CLI-Modi |

## Tests ausführen

```bash
python3 -m unittest discover -s tools/git-watcher -p "test_*.py" -v
```
