"""Cross-platform frameless dark floating Tkinter desktop widget for Git Sync Watcher.

Uses only Python standard library (`tkinter`, `ctypes` on Windows) and custom styled
Frames/Labels so rendering is crisp and uniform on both macOS Tk 8.6 and Windows Tk 8.6.
"""

from __future__ import annotations

import ctypes
import queue
import signal
import sys
import threading
import time
import tkinter as tk
from typing import Callable, Optional

from git_sync import (
    GitWatcherEngine,
    PullResult,
    SyncStatus,
    build_agent_sync_prompt,
    sanitize_notification_text,
)

# Dark theme tokens
BG_SURFACE = "#141416"
BG_ELEVATED = "#1E1E22"
BG_HOVER = "#27272C"
BORDER = "#2E2E34"
TEXT_PRIMARY = "#F4F4F5"
TEXT_MUTED = "#A1A1AA"
TEXT_SUBTLE = "#71717A"

COLOR_SYNCED = "#22C55E"
COLOR_SYNCING = "#3B82F6"
COLOR_WARN = "#F59E0B"
COLOR_ERROR = "#EF4444"
COLOR_NEUTRAL = "#71717A"

BG_WARN_TINT = "#2B2212"
BG_WARN_HOVER = "#3B2E16"
BORDER_WARN = "#785314"

BG_SYNCED_TINT = "#12261A"
BG_SYNCED_HOVER = "#183323"
BORDER_SYNCED = "#1D5E36"

BORDER_ERROR = "#7F1D1D"

COMPACT_WIDTH = 272
COMPACT_HEIGHT = 44
EXPANDED_WIDTH = 352

_NON_SYNCABLE_STATES = frozenset({"conflict", "detached", "no_upstream"})


def _ui_font_family() -> str:
    if sys.platform == "darwin":
        return "Helvetica Neue"
    if sys.platform == "win32":
        return "Segoe UI"
    return "TkDefaultFont"


def _mono_font_family() -> str:
    if sys.platform == "darwin":
        return "Menlo"
    if sys.platform == "win32":
        return "Consolas"
    return "TkFixedFont"


def _truncate(text: str, max_len: int) -> str:
    return sanitize_notification_text(text, max_len=max_len)


def _is_pointer_inside(widget: tk.Widget, event: tk.Event) -> bool:  # type: ignore[type-arg]
    try:
        target = event.widget.winfo_containing(event.x_root, event.y_root)
    except tk.TclError:
        return False
    cur = target
    while cur is not None:
        if cur is widget:
            return True
        cur = getattr(cur, "master", None)
    return False


def _pin_window_topmost_win32(root: tk.Tk) -> None:
    """Force WS_EX_TOPMOST via Win32 SetWindowPos without stealing focus on Windows."""
    if sys.platform != "win32":
        return
    try:
        user32 = ctypes.windll.user32  # type: ignore[attr-defined]
        wid = root.winfo_id()
        hwnd = user32.GetParent(wid) or wid
        hwnd_topmost = ctypes.c_void_p(-1)
        swp_flags = 0x0001 | 0x0002 | 0x0010 | 0x0040  # NOSIZE | NOMOVE | NOACTIVATE | SHOWWINDOW
        user32.SetWindowPos.argtypes = [
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_uint,
        ]
        user32.SetWindowPos(ctypes.c_void_p(hwnd), hwnd_topmost, 0, 0, 0, 0, swp_flags)
    except (AttributeError, OSError, tk.TclError, ValueError):
        pass


def _get_work_area(root: tk.Tk) -> tuple[int, int, int, int]:
    """Return usable desktop work area (left, top, right, bottom) accounting for Windows taskbar."""
    screen_w = root.winfo_screenwidth()
    screen_h = root.winfo_screenheight()

    if sys.platform == "win32":
        try:
            class _Rect(ctypes.Structure):
                _fields_ = [
                    ("left", ctypes.c_long),
                    ("top", ctypes.c_long),
                    ("right", ctypes.c_long),
                    ("bottom", ctypes.c_long),
                ]

            rect = _Rect()
            spi_getworkarea = 0x0030
            ok = ctypes.windll.user32.SystemParametersInfoW(  # type: ignore[attr-defined]
                spi_getworkarea,
                0,
                ctypes.byref(rect),
                0,
            )
            if ok and rect.right > rect.left and rect.bottom > rect.top:
                return int(rect.left), int(rect.top), int(rect.right), int(rect.bottom)
        except (AttributeError, OSError, ValueError):
            pass
        return 0, 0, screen_w, max(100, screen_h - 56)

    if sys.platform == "darwin":
        return 0, 28, screen_w, max(100, screen_h - 40)

    return 0, 0, screen_w, max(100, screen_h - 40)


class PillButton(tk.Frame):
    """Custom dark clickable pill button (avoids macOS native tk.Button white Chrome)."""

    def __init__(
        self,
        parent: tk.Widget,
        text: str,
        command: Callable[[], None],
        *,
        font: tuple[str, int, str] | tuple[str, int],
        bg: str = BG_ELEVATED,
        fg: str = TEXT_PRIMARY,
        hover_bg: str = BG_HOVER,
        border_color: str = BORDER,
        padx: int = 10,
        pady: int = 5,
    ) -> None:
        super().__init__(parent, bg=border_color, bd=0, highlightthickness=0, cursor="hand2")
        self._command = command
        self._bg = bg
        self._fg = fg
        self._hover_bg = hover_bg
        self._border_color = border_color
        self._enabled = True

        self._inner = tk.Frame(self, bg=bg, bd=0, highlightthickness=0, cursor="hand2")
        self._inner.pack(fill="both", expand=True, padx=1, pady=1)

        self._label = tk.Label(
            self._inner,
            text=text,
            font=font,
            bg=bg,
            fg=fg,
            padx=padx,
            pady=pady,
            cursor="hand2",
        )
        self._label.pack(fill="both", expand=True)

        for widget in (self, self._inner, self._label):
            widget.bind("<Enter>", self._on_enter)
            widget.bind("<Leave>", self._on_leave)
            widget.bind("<ButtonRelease-1>", self._on_click)

    def _on_enter(self, _event: tk.Event) -> None:  # type: ignore[type-arg]
        if not self._enabled:
            return
        self._inner.configure(bg=self._hover_bg)
        self._label.configure(bg=self._hover_bg)

    def _on_leave(self, _event: tk.Event) -> None:  # type: ignore[type-arg]
        self._inner.configure(bg=self._bg)
        self._label.configure(bg=self._bg)

    def _on_click(self, event: tk.Event) -> None:  # type: ignore[type-arg]
        if self._enabled and _is_pointer_inside(self, event):
            self._command()

    def set_text(self, text: str) -> None:
        self._label.configure(text=text)

    def set_style(
        self,
        *,
        bg: str,
        fg: str,
        hover_bg: str,
        border_color: str,
    ) -> None:
        self._bg = bg
        self._fg = fg
        self._hover_bg = hover_bg
        self._border_color = border_color
        self.configure(bg=border_color)
        self._inner.configure(bg=bg)
        self._label.configure(bg=bg, fg=fg if self._enabled else TEXT_SUBTLE)

    def set_enabled(self, enabled: bool) -> None:
        self._enabled = enabled
        cursor = "hand2" if enabled else "arrow"
        fg = self._fg if enabled else TEXT_SUBTLE
        for widget in (self, self._inner, self._label):
            widget.configure(cursor=cursor)
        self._inner.configure(bg=self._bg)
        self._label.configure(bg=self._bg, fg=fg)


class GitWatcherWidget:
    """Always-on-top bottom-right floating Git Repo Sync Watcher."""

    def __init__(
        self,
        engine: GitWatcherEngine,
        *,
        interval: int = 8,
        auto_pull: bool = True,
        smoke_test_ms: Optional[int] = None,
    ) -> None:
        self.engine = engine
        self.interval = max(3, int(interval))
        self.auto_pull = bool(auto_pull)
        self.smoke_test_ms = smoke_test_ms

        self._expanded = False
        self._anchor_mode = True
        self._custom_right: Optional[int] = None
        self._custom_bottom: Optional[int] = None
        self._drag_origin: Optional[tuple[int, int]] = None
        self._win_origin: Optional[tuple[int, int]] = None
        self._did_drag = False

        self._busy = False
        self._status: Optional[SyncStatus] = None
        self._feedback_msg = ""
        self._feedback_color = TEXT_MUTED
        self._feedback_at = 0.0
        self._last_auto_pull_at = 0.0
        self._last_auto_pull_count = 0
        self._last_auto_expanded_key = ""
        self._copy_reset_after_id: Optional[str] = None
        self._shutdown_called = False
        self._sigint_received = False

        self._stop_event = threading.Event()
        self._cmd_queue: queue.Queue[str] = queue.Queue()
        self._ui_queue: queue.Queue[tuple[str, object]] = queue.Queue()

        self._ui_font = _ui_font_family()
        self._mono_font = _mono_font_family()

        self.root = tk.Tk()
        self.root.title(f"Git Watcher · {self.engine.repo_root.name}")
        self.root.overrideredirect(True)
        self.root.configure(bg=BORDER)
        try:
            self.root.attributes("-topmost", True)
        except tk.TclError:
            pass
        try:
            self.root.attributes("-alpha", 0.96)
        except tk.TclError:
            pass
        self.root.protocol("WM_DELETE_WINDOW", self.shutdown)
        self.root.bind("<Escape>", self._on_escape)

        self._build_ui()
        self._reposition()

    def _build_ui(self) -> None:
        # Negative pixel sizes ensure consistent rendering on macOS 72 DPI & Windows 96 DPI.
        font_bold = (self._ui_font, -12, "bold")
        font_regular = (self._ui_font, -12)
        font_small = (self._ui_font, -10)
        font_small_bold = (self._ui_font, -10, "bold")
        font_tiny = (self._ui_font, -9, "bold")
        font_close = (self._ui_font, -14, "bold")

        self._outer = tk.Frame(self.root, bg=BORDER, bd=0, highlightthickness=0)
        self._outer.pack(fill="both", expand=True)

        self._container = tk.Frame(self._outer, bg=BG_SURFACE, bd=0, highlightthickness=0)
        self._container.pack(fill="both", expand=True, padx=1, pady=1)

        # --- Expanded Drawer (packed above pill only when expanded) ---
        self._drawer = tk.Frame(self._container, bg=BG_SURFACE, bd=0, highlightthickness=0)
        self._divider = tk.Frame(self._container, bg=BORDER, height=1, bd=0, highlightthickness=0)

        # Drawer Header
        header = tk.Frame(self._drawer, bg=BG_SURFACE, bd=0, highlightthickness=0)
        header.pack(fill="x", padx=12, pady=(10, 4))

        self._repo_label = tk.Label(
            header,
            text=self.engine.repo_root.name,
            font=font_bold,
            bg=BG_SURFACE,
            fg=TEXT_PRIMARY,
            anchor="w",
        )
        self._repo_label.pack(side="left", fill="x", expand=True)

        self._close_btn = tk.Label(
            header,
            text="×",
            font=font_close,
            bg=BG_SURFACE,
            fg=TEXT_MUTED,
            padx=6,
            pady=0,
            cursor="hand2",
        )
        self._close_btn.pack(side="right")
        self._close_btn.bind("<Enter>", lambda _e: self._close_btn.configure(fg=COLOR_ERROR, bg=BG_HOVER))
        self._close_btn.bind("<Leave>", lambda _e: self._close_btn.configure(fg=TEXT_MUTED, bg=BG_SURFACE))
        self._close_btn.bind("<ButtonRelease-1>", self._on_close_click)

        self._bind_drag(header, toggle_on_click=False)
        self._bind_drag(self._repo_label, toggle_on_click=False)

        # Meta line (branch -> upstream | interval · timestamp)
        meta_row = tk.Frame(self._drawer, bg=BG_SURFACE, bd=0, highlightthickness=0)
        meta_row.pack(fill="x", padx=12, pady=(0, 8))

        self._branch_meta = tk.Label(
            meta_row,
            text="Prüfe Repository…",
            font=font_small,
            bg=BG_SURFACE,
            fg=TEXT_MUTED,
            anchor="w",
        )
        self._branch_meta.pack(side="left", fill="x", expand=True)

        self._time_meta = tk.Label(
            meta_row,
            text=f"{self.interval}s · --:--:--",
            font=font_small,
            bg=BG_SURFACE,
            fg=TEXT_SUBTLE,
            anchor="e",
        )
        self._time_meta.pack(side="right")

        # Working tree & status strip
        self._status_card_border = tk.Frame(self._drawer, bg=BORDER, bd=0, highlightthickness=0)
        self._status_card_border.pack(fill="x", padx=12, pady=(0, 8))

        status_card = tk.Frame(self._status_card_border, bg=BG_ELEVATED, bd=0, highlightthickness=0)
        status_card.pack(fill="x", padx=1, pady=1)

        self._status_accent = tk.Frame(status_card, bg=COLOR_SYNCING, width=3, bd=0, highlightthickness=0)
        self._status_accent.pack(side="left", fill="y")

        status_text_col = tk.Frame(status_card, bg=BG_ELEVATED, bd=0, highlightthickness=0)
        status_text_col.pack(side="left", fill="both", expand=True, padx=9, pady=6)

        self._tree_label = tk.Label(
            status_text_col,
            text="Initialisiere Sync-Check…",
            font=font_small_bold,
            bg=BG_ELEVATED,
            fg=TEXT_PRIMARY,
            anchor="w",
            justify="left",
            wraplength=EXPANDED_WIDTH - 56,
        )
        self._tree_label.pack(fill="x")

        self._detail_label = tk.Label(
            status_text_col,
            text="",
            font=font_small,
            bg=BG_ELEVATED,
            fg=TEXT_MUTED,
            anchor="w",
            justify="left",
            wraplength=EXPANDED_WIDTH - 56,
        )
        self._detail_label.pack(fill="x")

        # Commits list card
        self._commits_border = tk.Frame(self._drawer, bg=BORDER, bd=0, highlightthickness=0)
        self._commits_border.pack(fill="x", padx=12, pady=(0, 8))

        commits_card = tk.Frame(self._commits_border, bg=BG_ELEVATED, bd=0, highlightthickness=0)
        commits_card.pack(fill="x", padx=1, pady=1)

        self._commits_header = tk.Label(
            commits_card,
            text="Letzte Commits",
            font=font_tiny,
            bg=BG_ELEVATED,
            fg=TEXT_SUBTLE,
            anchor="w",
        )
        self._commits_header.pack(fill="x", padx=9, pady=(6, 3))

        self._commits_body = tk.Frame(commits_card, bg=BG_ELEVATED, bd=0, highlightthickness=0)
        self._commits_body.pack(fill="x", padx=9, pady=(0, 6))

        # Other remote branches card (dynamically shown only when updates exist)
        self._branches_border = tk.Frame(self._drawer, bg=BORDER, bd=0, highlightthickness=0)
        branches_card = tk.Frame(self._branches_border, bg=BG_ELEVATED, bd=0, highlightthickness=0)
        branches_card.pack(fill="x", padx=1, pady=1)

        tk.Label(
            branches_card,
            text="Andere Remote-Branches",
            font=font_tiny,
            bg=BG_ELEVATED,
            fg=COLOR_SYNCING,
            anchor="w",
        ).pack(fill="x", padx=9, pady=(6, 3))

        self._branches_body = tk.Frame(branches_card, bg=BG_ELEVATED, bd=0, highlightthickness=0)
        self._branches_body.pack(fill="x", padx=9, pady=(0, 6))

        # Feedback line (optional transient message)
        self._feedback_label = tk.Label(
            self._drawer,
            text="",
            font=font_small,
            bg=BG_SURFACE,
            fg=TEXT_MUTED,
            anchor="w",
            justify="left",
            wraplength=EXPANDED_WIDTH - 24,
        )

        # Action Buttons (2 compact rows)
        self._actions_row1 = tk.Frame(self._drawer, bg=BG_SURFACE, bd=0, highlightthickness=0)
        self._actions_row1.pack(fill="x", padx=12, pady=(2, 6))
        self._actions_row1.columnconfigure(0, weight=1, uniform="act1")
        self._actions_row1.columnconfigure(1, weight=1, uniform="act1")

        self._sync_btn = PillButton(
            self._actions_row1,
            "Sync",
            self._on_manual_sync,
            font=font_small_bold,
            bg=BG_SYNCED_TINT,
            fg=TEXT_PRIMARY,
            hover_bg=BG_SYNCED_HOVER,
            border_color=BORDER_SYNCED,
        )
        self._sync_btn.grid(row=0, column=0, sticky="ew", padx=(0, 4))

        self._prompt_btn = PillButton(
            self._actions_row1,
            "Agent-Prompt",
            self._on_copy_agent_prompt,
            font=font_small_bold,
            bg=BG_ELEVATED,
            fg=TEXT_PRIMARY,
            hover_bg=BG_HOVER,
            border_color=BORDER,
        )
        self._prompt_btn.grid(row=0, column=1, sticky="ew", padx=(4, 0))

        actions_row2 = tk.Frame(self._drawer, bg=BG_SURFACE, bd=0, highlightthickness=0)
        actions_row2.pack(fill="x", padx=12, pady=(0, 10))
        actions_row2.columnconfigure(0, weight=1, uniform="act2")
        actions_row2.columnconfigure(1, weight=1, uniform="act2")

        self._auto_btn = PillButton(
            actions_row2,
            "Auto: AN" if self.auto_pull else "Auto: AUS",
            self._on_toggle_auto,
            font=font_small,
            bg=BG_ELEVATED,
            fg=COLOR_SYNCED if self.auto_pull else TEXT_MUTED,
            hover_bg=BG_HOVER,
            border_color=BORDER,
        )
        self._auto_btn.grid(row=0, column=0, sticky="ew", padx=(0, 4))

        self._check_btn = PillButton(
            actions_row2,
            "Check",
            self._on_force_check,
            font=font_small,
            bg=BG_ELEVATED,
            fg=TEXT_PRIMARY,
            hover_bg=BG_HOVER,
            border_color=BORDER,
        )
        self._check_btn.grid(row=0, column=1, sticky="ew", padx=(4, 0))

        # --- Compact Bottom Pill (always visible) ---
        self._pill = tk.Frame(
            self._container,
            bg=BG_SURFACE,
            height=COMPACT_HEIGHT,
            bd=0,
            highlightthickness=0,
            cursor="hand2",
        )
        self._pill.pack(side="bottom", fill="x")
        self._pill.pack_propagate(False)

        self._dot_canvas = tk.Canvas(
            self._pill,
            width=12,
            height=12,
            bg=BG_SURFACE,
            bd=0,
            highlightthickness=0,
            cursor="hand2",
        )
        self._dot_canvas.pack(side="left", padx=(12, 8))
        self._dot_oval = self._dot_canvas.create_oval(1, 1, 11, 11, fill=COLOR_SYNCING, outline="")

        self._pill_label = tk.Label(
            self._pill,
            text="Syncing…",
            font=font_regular,
            bg=BG_SURFACE,
            fg=TEXT_PRIMARY,
            anchor="w",
            cursor="hand2",
        )
        self._pill_label.pack(side="left", fill="x", expand=True)

        self._chevron_label = tk.Label(
            self._pill,
            text="▲",
            font=(self._ui_font, -10),
            bg=BG_SURFACE,
            fg=TEXT_MUTED,
            padx=8,
            cursor="hand2",
        )
        self._chevron_label.pack(side="right", padx=(0, 4))

        self._auto_badge_border = tk.Frame(self._pill, bg=BORDER, bd=0, highlightthickness=0, cursor="hand2")
        self._auto_badge_border.pack(side="right", padx=(4, 2))
        self._auto_badge = tk.Label(
            self._auto_badge_border,
            text="Auto",
            font=font_tiny,
            bg=BG_ELEVATED,
            fg=COLOR_SYNCED if self.auto_pull else TEXT_SUBTLE,
            padx=5,
            pady=1,
            cursor="hand2",
        )
        self._auto_badge.pack(padx=1, pady=1)

        for widget in (
            self._pill,
            self._dot_canvas,
            self._pill_label,
            self._chevron_label,
            self._auto_badge_border,
            self._auto_badge,
        ):
            self._bind_drag(widget, toggle_on_click=True)

    def _on_close_click(self, event: tk.Event) -> None:  # type: ignore[type-arg]
        if _is_pointer_inside(self._close_btn, event):
            self.shutdown()

    def _bind_drag(self, widget: tk.Widget, *, toggle_on_click: bool) -> None:
        widget.bind("<ButtonPress-1>", self._on_drag_start)
        widget.bind("<B1-Motion>", self._on_drag_motion)
        widget.bind(
            "<ButtonRelease-1>",
            lambda e, tog=toggle_on_click: self._on_drag_end(e, toggle_on_click=tog),
        )
        widget.bind("<Double-Button-1>", self._on_double_click)

    def _on_drag_start(self, event: tk.Event) -> None:  # type: ignore[type-arg]
        self._drag_origin = (event.x_root, event.y_root)
        self._win_origin = (self.root.winfo_x(), self.root.winfo_y())
        self._did_drag = False

    def _on_drag_motion(self, event: tk.Event) -> None:  # type: ignore[type-arg]
        if self._drag_origin is None or self._win_origin is None:
            return
        dx = event.x_root - self._drag_origin[0]
        dy = event.y_root - self._drag_origin[1]
        if not self._did_drag and abs(dx) < 4 and abs(dy) < 4:
            return
        self._did_drag = True
        self._anchor_mode = False

        w = self.root.winfo_width()
        h = self.root.winfo_height()
        work_left, work_top, work_right, work_bottom = _get_work_area(self.root)

        nx = max(work_left + 8, min(work_right - w - 8, self._win_origin[0] + dx))
        ny = max(work_top + 4, min(work_bottom - h - 4, self._win_origin[1] + dy))
        self.root.geometry(f"{w}x{h}+{nx}+{ny}")
        self._custom_right = nx + w
        self._custom_bottom = ny + h

    def _on_drag_end(self, _event: tk.Event, *, toggle_on_click: bool) -> None:  # type: ignore[type-arg]
        was_drag = self._did_drag
        self._drag_origin = None
        self._win_origin = None
        self._did_drag = False
        if not was_drag and toggle_on_click:
            self._set_expanded(not self._expanded)

    def _on_double_click(self, _event: tk.Event) -> None:  # type: ignore[type-arg]
        self._anchor_mode = True
        self._custom_right = None
        self._custom_bottom = None
        self._reposition()

    def _on_escape(self, _event: tk.Event) -> None:  # type: ignore[type-arg]
        if self._expanded:
            self._set_expanded(False)

    def _set_expanded(self, expanded: bool) -> None:
        if self._expanded == expanded:
            return
        self._expanded = expanded
        if expanded:
            self._drawer.pack(side="top", fill="x")
            self._divider.pack(side="top", fill="x")
            self._chevron_label.configure(text="▼")
        else:
            self._divider.pack_forget()
            self._drawer.pack_forget()
            self._chevron_label.configure(text="▲")
        self._reposition()

    def _reposition(self) -> None:
        self.root.update_idletasks()
        target_w = EXPANDED_WIDTH if self._expanded else COMPACT_WIDTH
        req_w = self.root.winfo_reqwidth()
        w = max(target_w, req_w) if self._expanded else target_w
        h = max(COMPACT_HEIGHT + 2, self.root.winfo_reqheight())

        work_left, work_top, work_right, work_bottom = _get_work_area(self.root)
        margin_right = 16
        margin_bottom = 12

        if self._anchor_mode or self._custom_right is None or self._custom_bottom is None:
            x = work_right - w - margin_right
            y = work_bottom - h - margin_bottom
        else:
            x = self._custom_right - w
            y = self._custom_bottom - h

        x = max(work_left + 8, min(work_right - w - 8, x))
        y = max(work_top + 4, min(work_bottom - h - 4, y))
        self.root.geometry(f"{w}x{h}+{x}+{y}")
        self._assert_topmost()

    def _assert_topmost(self) -> None:
        try:
            self.root.attributes("-topmost", True)
            self.root.lift()
        except tk.TclError:
            pass
        _pin_window_topmost_win32(self.root)

    def _topmost_heartbeat(self) -> None:
        if self._shutdown_called or self._stop_event.is_set():
            return
        self._assert_topmost()
        try:
            self.root.after(1500, self._topmost_heartbeat)
        except tk.TclError:
            pass

    def _sync_allowed_for_current_status(self) -> bool:
        if self._status is None:
            return True
        return self._status.state not in _NON_SYNCABLE_STATES

    def _set_busy(self, busy: bool, label: str = "Syncing…") -> None:
        self._busy = busy
        self._sync_btn.set_enabled((not busy) and self._sync_allowed_for_current_status())
        self._check_btn.set_enabled(not busy)
        if busy:
            self._dot_canvas.itemconfig(self._dot_oval, fill=COLOR_SYNCING)
            self._pill_label.configure(text=label)

    def _on_toggle_auto(self) -> None:
        self.auto_pull = not self.auto_pull
        self._auto_btn.set_text("Auto: AN" if self.auto_pull else "Auto: AUS")
        self._auto_btn.set_style(
            bg=BG_ELEVATED,
            fg=COLOR_SYNCED if self.auto_pull else TEXT_MUTED,
            hover_bg=BG_HOVER,
            border_color=BORDER,
        )
        self._auto_badge.configure(fg=COLOR_SYNCED if self.auto_pull else TEXT_SUBTLE)
        if self.auto_pull and not self._busy:
            self._set_busy(True, "Prüfe…")
            self._enqueue_cmd("check")

    def _on_force_check(self) -> None:
        if not self._busy:
            self._set_busy(True, "Prüfe…")
            self._enqueue_cmd("check")

    def _on_manual_sync(self) -> None:
        if not self._busy and self._sync_allowed_for_current_status():
            self._set_busy(True, "Pull + Rebase…")
            self._enqueue_cmd("pull")

    def _on_copy_agent_prompt(self) -> None:
        if self._status is None:
            return
        prompt = build_agent_sync_prompt(self._status)
        try:
            self.root.clipboard_clear()
            self.root.clipboard_append(prompt)
            self.root.update_idletasks()
            self._prompt_btn.set_text("Kopiert!")
            self._prompt_btn.set_style(
                bg=BG_SYNCED_TINT,
                fg=COLOR_SYNCED,
                hover_bg=BG_SYNCED_HOVER,
                border_color=BORDER_SYNCED,
            )
            if self._copy_reset_after_id is not None:
                try:
                    self.root.after_cancel(self._copy_reset_after_id)
                except tk.TclError:
                    pass
            self._copy_reset_after_id = self.root.after(2000, self._reset_copy_button)
        except tk.TclError:
            self._set_feedback("Zwischenablage nicht verfügbar.", COLOR_ERROR)

    def _reset_copy_button(self) -> None:
        self._copy_reset_after_id = None
        self._prompt_btn.set_text("Agent-Prompt")
        self._prompt_btn.set_style(
            bg=BG_ELEVATED,
            fg=TEXT_PRIMARY,
            hover_bg=BG_HOVER,
            border_color=BORDER,
        )

    def _set_feedback(self, message: str, color: str) -> None:
        self._feedback_msg = _truncate(message, 150)
        self._feedback_color = color
        if self._feedback_msg:
            self._feedback_at = time.monotonic()
            self._feedback_label.configure(text=self._feedback_msg, fg=self._feedback_color)
            if self._feedback_label.winfo_manager() != "pack":
                self._feedback_label.pack(fill="x", padx=12, pady=(0, 6), before=self._actions_row1)
        else:
            self._feedback_at = 0.0
            self._feedback_label.pack_forget()
        if self._expanded:
            self._reposition()

    def _enqueue_cmd(self, cmd: str) -> None:
        self._cmd_queue.put(cmd)

    def _worker_loop(self) -> None:
        self._execute_poll()

        while not self._stop_event.is_set():
            try:
                cmd = self._cmd_queue.get(timeout=self.interval)
            except queue.Empty:
                if self._stop_event.is_set():
                    break
                self._execute_poll()
                continue

            if cmd == "stop" or self._stop_event.is_set():
                break
            if cmd == "check":
                self._execute_poll()
            elif cmd == "pull":
                self._execute_manual_pull()

    def _execute_poll(self) -> None:
        self._ui_queue.put(("busy", "Prüfe…"))
        try:
            status = self.engine.poll(auto_pull=self.auto_pull, do_fetch=True)
            self._ui_queue.put(("status", status))
        except Exception as exc:
            self._ui_queue.put(("worker_error", f"Sync-Check fehlgeschlagen: {_truncate(str(exc), 110)}"))

    def _execute_manual_pull(self) -> None:
        self._ui_queue.put(("busy", "Pull + Rebase…"))
        try:
            result = self.engine.manual_pull(rebase_autostash=True)
            status = result.status if result.status is not None else self.engine.poll(auto_pull=False, do_fetch=False)
            self._ui_queue.put(("pull_result", result))
            self._ui_queue.put(("status", status))
        except Exception as exc:
            self._ui_queue.put(("worker_error", f"Pull fehlgeschlagen: {_truncate(str(exc), 110)}"))

    def _drain_queue(self) -> None:
        if self._shutdown_called:
            return
        if self._sigint_received or self._stop_event.is_set():
            self.shutdown()
            return

        try:
            while True:
                kind, payload = self._ui_queue.get_nowait()
                if kind == "busy":
                    self._set_busy(True, str(payload))
                elif kind == "worker_error":
                    self._set_busy(False)
                    self._set_feedback(str(payload), COLOR_ERROR)
                    if self._status is None:
                        self._dot_canvas.itemconfig(self._dot_oval, fill=COLOR_ERROR)
                        self._pill_label.configure(text="Sync-Fehler")
                elif kind == "pull_result" and isinstance(payload, PullResult):
                    color = COLOR_SYNCED if payload.ok else COLOR_ERROR
                    self._set_feedback(payload.message, color)
                elif kind == "status" and isinstance(payload, SyncStatus):
                    self._status = payload
                    self._set_busy(False)
                    self._render_status(payload)
        except queue.Empty:
            pass

        if not self._shutdown_called:
            self.root.after(120, self._drain_queue)

    def _render_status(self, status: SyncStatus) -> None:
        self._status = status
        now = time.monotonic()

        if status.auto_pulled_count > 0:
            self._last_auto_pull_at = now
            self._last_auto_pull_count = status.auto_pulled_count
            self._set_feedback(status.notice, COLOR_SYNCED)
        elif status.state == "synced":
            # Reset alert expansion memory once repo returns to synced so future alerts re-expand
            self._last_auto_expanded_key = ""
            if self._feedback_msg and (now - self._feedback_at) > 8.0:
                self._set_feedback("", TEXT_MUTED)

        # Determine semantic color + compact pill label
        dot_color = COLOR_SYNCED
        pill_text = f"{_truncate(status.branch, 16)} · aktuell"

        if status.state == "conflict":
            dot_color = COLOR_ERROR
            pill_text = "Konflikt!"
        elif status.state == "error":
            dot_color = COLOR_ERROR
            pill_text = "Sync-Fehler"
        elif status.state == "detached":
            dot_color = COLOR_WARN
            pill_text = "Detached HEAD"
        elif status.state in ("behind_dirty", "diverged", "behind"):
            dot_color = COLOR_WARN
            lead_author = status.incoming_commits[0].author if status.incoming_commits else ""
            if lead_author:
                pill_text = f"↓{status.behind} neu · {_truncate(lead_author, 13)}"
            else:
                pill_text = f"↓{status.behind} neu"
        elif status.state == "no_upstream":
            dot_color = COLOR_NEUTRAL
            pill_text = f"{_truncate(status.branch, 16)} · lokal"
        else:
            dot_color = COLOR_SYNCED
            if self._last_auto_pull_count > 0 and (now - self._last_auto_pull_at) < 15.0:
                pill_text = f"Synced ↓{self._last_auto_pull_count}"
            elif status.dirty > 0:
                pill_text = f"{_truncate(status.branch, 14)} · {status.dirty} geänd."
            elif status.ahead > 0:
                pill_text = f"{_truncate(status.branch, 15)} · ↑{status.ahead}"
            else:
                pill_text = f"{_truncate(status.branch, 16)} · aktuell"

        self._dot_canvas.itemconfig(self._dot_oval, fill=dot_color)
        self._pill_label.configure(text=_truncate(pill_text, 27))

        # Drawer header & meta
        self._repo_label.configure(text=_truncate(status.repo_name, 26))
        upstream_display = status.upstream if status.upstream else "kein Upstream"
        self._branch_meta.configure(text=_truncate(f"{status.branch} → {upstream_display}", 34))
        self._time_meta.configure(text=f"{self.interval}s · {status.last_checked_local or '--:--:--'}")

        # Status card accent & text
        self._status_accent.configure(bg=dot_color)
        if status.state == "conflict":
            self._tree_label.configure(text="Konflikt aktiv — Agents pausieren!", fg=COLOR_ERROR)
            self._detail_label.configure(
                text=_truncate(status.conflict_reason or "Merge/Rebase-Konflikt erkannt.", 110),
                fg=TEXT_MUTED,
            )
            self._status_card_border.configure(bg=BORDER_ERROR)
        elif status.state == "error":
            self._tree_label.configure(text="Git Fetch/Check fehlgeschlagen", fg=COLOR_ERROR)
            self._detail_label.configure(
                text=_truncate(status.error_message or "Remote nicht erreichbar.", 110),
                fg=TEXT_MUTED,
            )
            self._status_card_border.configure(bg=BORDER_ERROR)
        elif status.state == "detached":
            self._tree_label.configure(text="Detached HEAD — auf Branch wechseln", fg=COLOR_WARN)
            self._detail_label.configure(
                text="Auto-Pull pausiert (z. B. `git switch main` ausführen).",
                fg=TEXT_MUTED,
            )
            self._status_card_border.configure(bg=BORDER_WARN)
        elif status.state == "behind_dirty":
            self._tree_label.configure(
                text=f"{status.dirty} geändert · ↓{status.behind} neue Commit(s)",
                fg=COLOR_WARN,
            )
            self._detail_label.configure(
                text="Auto-Pull pausiert (Arbeitsverzeichnis nicht sauber).",
                fg=TEXT_MUTED,
            )
            self._status_card_border.configure(bg=BORDER_WARN)
        elif status.state == "diverged":
            self._tree_label.configure(
                text=f"Divergiert: ↑{status.ahead} lokal · ↓{status.behind} remote",
                fg=COLOR_WARN,
            )
            self._detail_label.configure(
                text="Auto-Pull pausiert — Pull + Rebase ausführen.",
                fg=TEXT_MUTED,
            )
            self._status_card_border.configure(bg=BORDER_WARN)
        elif status.state == "behind":
            self._tree_label.configure(
                text=f"Sauber · ↓{status.behind} neue Commit(s) verfügbar",
                fg=COLOR_WARN,
            )
            self._detail_label.configure(
                text="Auto-Pull ist deaktiviert — klicke Sync zum Laden.",
                fg=TEXT_MUTED,
            )
            self._status_card_border.configure(bg=BORDER_WARN)
        elif status.state == "no_upstream":
            tree_txt = "Sauber" if status.dirty == 0 else f"{status.dirty} geändert"
            self._tree_label.configure(text=f"Arbeitsverzeichnis: {tree_txt}", fg=TEXT_PRIMARY)
            self._detail_label.configure(text="Kein Remote-Tracking-Branch gesetzt.", fg=TEXT_MUTED)
            self._status_card_border.configure(bg=BORDER)
        else:
            tree_txt = "Sauber" if status.dirty == 0 else f"{status.dirty} geändert"
            ahead_txt = f" · ↑{status.ahead} voraus" if status.ahead > 0 else ""
            self._tree_label.configure(text=f"Arbeitsverzeichnis: {tree_txt}{ahead_txt}", fg=TEXT_PRIMARY)
            detail_txt = (
                "Auto-Pull aktiv — lädt neue Commits automatisch."
                if (self.auto_pull and status.dirty == 0 and status.ahead == 0)
                else "Synchron mit Upstream."
            )
            self._detail_label.configure(text=detail_txt, fg=TEXT_MUTED)
            self._status_card_border.configure(bg=BORDER)

        # Update Sync / Pull+Rebase primary CTA style & enabled state
        if status.state in _NON_SYNCABLE_STATES:
            self._sync_btn.set_text("Sync")
            self._sync_btn.set_style(
                bg=BG_ELEVATED,
                fg=TEXT_SUBTLE,
                hover_bg=BG_ELEVATED,
                border_color=BORDER,
            )
            self._sync_btn.set_enabled(False)
        elif status.state in ("behind_dirty", "diverged"):
            self._sync_btn.set_text("Pull + Rebase")
            self._sync_btn.set_style(
                bg=BG_WARN_TINT,
                fg=COLOR_WARN,
                hover_bg=BG_WARN_HOVER,
                border_color=BORDER_WARN,
            )
            self._sync_btn.set_enabled(not self._busy)
        elif status.state == "behind":
            self._sync_btn.set_text(f"Pull ↓{status.behind}")
            self._sync_btn.set_style(
                bg=BG_WARN_TINT,
                fg=COLOR_WARN,
                hover_bg=BG_WARN_HOVER,
                border_color=BORDER_WARN,
            )
            self._sync_btn.set_enabled(not self._busy)
        else:
            self._sync_btn.set_text("Sync")
            self._sync_btn.set_style(
                bg=BG_SYNCED_TINT,
                fg=TEXT_PRIMARY,
                hover_bg=BG_SYNCED_HOVER,
                border_color=BORDER_SYNCED,
            )
            self._sync_btn.set_enabled(not self._busy)

        # Rebuild commits list
        for child in self._commits_body.winfo_children():
            child.destroy()

        show_incoming = status.behind > 0 and bool(status.incoming_commits)
        commits = status.incoming_commits[:3] if show_incoming else status.recent_commits[:3]
        self._commits_header.configure(
            text="Eingehende Commits" if show_incoming else "Letzte Commits",
            fg=COLOR_WARN if show_incoming else TEXT_SUBTLE,
        )

        if not commits:
            tk.Label(
                self._commits_body,
                text="Keine Commits gefunden.",
                font=(self._ui_font, -10),
                bg=BG_ELEVATED,
                fg=TEXT_SUBTLE,
                anchor="w",
            ).pack(fill="x")
        else:
            for idx, commit in enumerate(commits):
                row = tk.Frame(self._commits_body, bg=BG_ELEVATED, bd=0, highlightthickness=0)
                row.pack(fill="x", pady=(0 if idx == 0 else 4, 0))

                top = tk.Frame(row, bg=BG_ELEVATED, bd=0, highlightthickness=0)
                top.pack(fill="x")
                tk.Label(
                    top,
                    text=commit.sha[:7],
                    font=(self._mono_font, -10),
                    bg=BG_ELEVATED,
                    fg=COLOR_WARN if show_incoming else TEXT_MUTED,
                    anchor="w",
                ).pack(side="left", padx=(0, 6))
                tk.Label(
                    top,
                    text=_truncate(commit.subject, 36),
                    font=(self._ui_font, -10),
                    bg=BG_ELEVATED,
                    fg=TEXT_PRIMARY,
                    anchor="w",
                ).pack(side="left", fill="x", expand=True)

                meta = (
                    f"{_truncate(commit.author, 22)} · {commit.relative_time}"
                    if commit.relative_time
                    else commit.author
                )
                tk.Label(
                    row,
                    text=_truncate(meta, 46),
                    font=(self._ui_font, -9),
                    bg=BG_ELEVATED,
                    fg=TEXT_SUBTLE,
                    anchor="w",
                ).pack(fill="x")

        # Rebuild other remote branches card
        for child in self._branches_body.winfo_children():
            child.destroy()
        if status.other_branch_updates:
            for idx, upd in enumerate(status.other_branch_updates[:2]):
                line = f"{_truncate(upd.branch, 22)} · {_truncate(upd.author, 14)}: {_truncate(upd.subject, 28)}"
                tk.Label(
                    self._branches_body,
                    text=line,
                    font=(self._ui_font, -9),
                    bg=BG_ELEVATED,
                    fg=TEXT_MUTED,
                    anchor="w",
                ).pack(fill="x", pady=(0 if idx == 0 else 2, 0))
            if self._branches_border.winfo_manager() != "pack":
                self._branches_border.pack(fill="x", padx=12, pady=(0, 8), after=self._commits_border)
        else:
            self._branches_border.pack_forget()

        # Auto-expand ONCE on a new alert (conflict, detached, or behind without auto-pull)
        alert_key = ""
        if status.state == "conflict":
            alert_key = f"conflict:{status.conflict_reason}"
        elif status.state == "detached":
            alert_key = f"detached:{status.local_head}"
        elif status.state in ("behind_dirty", "diverged", "behind"):
            alert_key = f"behind:{status.remote_head}"
        if alert_key and alert_key != self._last_auto_expanded_key:
            self._last_auto_expanded_key = alert_key
            self._set_expanded(True)
        elif self._expanded:
            self._reposition()

    def shutdown(self) -> None:
        if self._shutdown_called:
            return
        self._shutdown_called = True
        self._stop_event.set()
        self._cmd_queue.put("stop")
        try:
            self.root.quit()
            self.root.destroy()
        except tk.TclError:
            pass

    def run(self) -> int:
        # Strictly lock-free SIGINT handler: only flips a plain Python boolean.
        def _handle_sigint(_signum: int, _frame: object) -> None:
            self._sigint_received = True

        try:
            signal.signal(signal.SIGINT, _handle_sigint)
        except (ValueError, OSError):
            pass

        worker = threading.Thread(target=self._worker_loop, name="git-watcher-poller", daemon=True)
        worker.start()

        self.root.after(120, self._drain_queue)
        if sys.platform == "win32":
            self.root.after(250, self._topmost_heartbeat)
        if self.smoke_test_ms is not None and self.smoke_test_ms > 0:
            self.root.after(self.smoke_test_ms, self.shutdown)

        try:
            self.root.mainloop()
        except KeyboardInterrupt:
            self.shutdown()
        finally:
            self._stop_event.set()
            self._cmd_queue.put("stop")
            worker.join(timeout=1.5)
        return 0
