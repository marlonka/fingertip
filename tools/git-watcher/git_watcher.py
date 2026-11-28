#!/usr/bin/env python3
"""CLI & GUI entrypoint for the Fingertip Git Repo Sync Watcher.

Zero external dependencies; Python 3.9+ standard library only.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import Optional

# Ensure sibling modules resolve regardless of current working directory.
_SCRIPT_DIR = Path(__file__).resolve().parent
if str(_SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPT_DIR))

from git_sync import (  # noqa: E402
    SCHEMA_VERSION,
    GitRepoError,
    GitWatcherEngine,
    SyncStatus,
    resolve_repo_root,
)


def _exit_code_for_status(status: SyncStatus) -> int:
    if status.state == "conflict" or status.has_conflict:
        return 3
    if status.state == "error":
        return 1
    if status.behind > 0 or status.state in ("behind", "behind_dirty", "diverged", "detached"):
        return 2
    return 0


def _report_error(message: str, *, gui_mode: bool) -> None:
    """Safely report startup errors even under Windows pythonw (sys.stderr is None)."""
    if sys.stderr is not None:
        print(message, file=sys.stderr)
        return
    if gui_mode:
        try:
            import tkinter as tk
            from tkinter import messagebox

            root = tk.Tk()
            root.withdraw()
            messagebox.showerror("Git Repo Sync Watcher", message)
            root.destroy()
        except Exception:
            pass


def _format_cli_status(status: SyncStatus) -> str:
    upstream = status.upstream or "no-upstream"
    lines: list[str] = []
    header = (
        f"[{status.state.upper()}] {status.repo_name} ({status.branch} -> {upstream}) "
        f"| ahead={status.ahead} behind={status.behind} dirty={status.dirty}"
    )
    lines.append(header)

    if status.auto_pulled_count > 0:
        lines.append(f"  Auto-Pulled: {status.auto_pulled_count} commit(s) via --ff-only")
    if status.has_conflict:
        lines.append(f"  Konflikt: {status.conflict_reason or 'Unmerged Dateien erkannt'}")
    if status.state == "detached":
        lines.append("  Hinweis: Detached HEAD — bitte zuerst auf einen regulären Branch wechseln.")
    if status.error_message:
        lines.append(f"  Fehler: {status.error_message}")
    if status.behind > 0 and status.incoming_commits:
        lines.append("  Eingehende Commits:")
        for commit in status.incoming_commits[:5]:
            lines.append(f"    - {commit.sha} ({commit.author}): {commit.subject}")
        if status.state in ("behind_dirty", "diverged"):
            lines.append("  Hinweis: Lokale Änderungen/Commits vorhanden — manuell `git pull --rebase --autostash` ausführen.")
    return "\n".join(lines)


def _auto_detect_repo(repo_arg: Optional[str]) -> Path:
    if repo_arg:
        return resolve_repo_root(Path(repo_arg))
    # Prefer current working directory first (so linked git worktrees invoking this script
    # by absolute/relative path inspect their own worktree), falling back to script's repo
    # for Finder/Explorer launches from $HOME or Desktop.
    try:
        return resolve_repo_root(Path.cwd())
    except GitRepoError:
        return resolve_repo_root(_SCRIPT_DIR)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="git_watcher.py",
        description="Lightweight cross-platform Git Repo Sync Watcher (macOS & Windows).",
    )
    parser.add_argument(
        "--repo",
        type=str,
        default=None,
        help="Path inside the target Git repository (auto-detected if omitted).",
    )
    parser.add_argument(
        "--interval",
        type=int,
        default=8,
        help="Polling interval in seconds for GUI mode (default: 8, minimum: 3).",
    )
    parser.add_argument(
        "--branch",
        type=str,
        default=None,
        help="Remote branch name to watch in GUI mode (default: main; pass empty string for current branch).",
    )
    parser.add_argument(
        "--no-auto-pull",
        action="store_true",
        help=argparse.SUPPRESS,
    )
    parser.add_argument(
        "--no-notify",
        action="store_true",
        help="Disable OS desktop notifications.",
    )
    parser.add_argument(
        "--no-fetch",
        action="store_true",
        help="Skip `git fetch` during --check / --ensure-synced (offline/local check).",
    )
    mode_group = parser.add_mutually_exclusive_group()
    mode_group.add_argument(
        "--check",
        action="store_true",
        help="CLI mode: fetch and print sync status (exit 0=synced, 2=behind/detached, 3=conflict, 1=error).",
    )
    mode_group.add_argument(
        "--ensure-synced",
        action="store_true",
        help="CLI mode: fetch and safely auto-pull (--ff-only) if clean (exit 0=synced, 2=behind/detached, 3=conflict, 1=error).",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="as_json",
        help="Output machine-readable JSON in --check / --ensure-synced mode.",
    )
    parser.add_argument(
        "--smoke-test-ms",
        type=int,
        default=None,
        help=argparse.SUPPRESS,
    )
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    interval = max(3, int(args.interval))
    cli_mode = bool(args.check or args.ensure_synced)

    watch_branch = args.branch
    if watch_branch is None and not cli_mode:
        watch_branch = "main"

    try:
        repo_root = _auto_detect_repo(args.repo)
        engine = GitWatcherEngine(
            repo_path=repo_root,
            notify_enabled=(not args.no_notify) and (not cli_mode),
            watch_branch=watch_branch or None,
        )
    except GitRepoError as exc:
        if cli_mode and args.as_json:
            print(
                json.dumps(
                    {
                        "schema_version": SCHEMA_VERSION,
                        "safe_for_agents": False,
                        "needs_sync": False,
                        "state": "error",
                        "error_message": str(exc),
                    },
                    ensure_ascii=False,
                )
            )
        else:
            _report_error(f"Fehler: {exc}", gui_mode=not cli_mode)
        return 1

    if cli_mode:
        auto_pull = bool(args.ensure_synced)
        do_fetch = not bool(args.no_fetch)
        status = engine.poll(auto_pull=auto_pull, do_fetch=do_fetch)
        if args.as_json:
            print(json.dumps(status.to_dict(), ensure_ascii=False, indent=2))
        else:
            print(_format_cli_status(status))
        return _exit_code_for_status(status)

    # GUI mode: lazy-import tkinter widget so headless CLI mode never requires Tk
    try:
        from widget import GitWatcherWidget
    except ImportError as exc:
        _report_error(
            "Fehler: Python-Tkinter ist in dieser Python-Installation nicht verfügbar.\n"
            "macOS: Verwende python.org Python (/Library/Frameworks/Python.framework/Versions/3.*/bin/python3) "
            "oder installiere `brew install python-tk`.\n"
            f"Detail: {exc}",
            gui_mode=False,
        )
        return 1

    try:
        app = GitWatcherWidget(
            engine=engine,
            interval=interval,
            smoke_test_ms=args.smoke_test_ms,
        )
    except Exception as exc:  # pragma: no cover - display/GUI init errors
        _report_error(f"Fehler beim Starten des Widgets: {exc}", gui_mode=True)
        return 1

    return app.run()


if __name__ == "__main__":
    raise SystemExit(main())
