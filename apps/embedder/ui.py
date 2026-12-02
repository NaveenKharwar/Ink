"""Terminal output and download progress for the embedder.

Uses Rich (spinner and slim download bars) on interactive terminals and plain
timestamped lines in Docker, CI, or redirected logs.
"""
from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone
import os
import sys

from rich.console import Console
from rich.progress import BarColumn, DownloadColumn, Progress, ProgressColumn, SpinnerColumn, TextColumn, TimeRemainingColumn, TransferSpeedColumn
from rich.text import Text

USE_COLOR = sys.stdout.isatty() and "NO_COLOR" not in os.environ
_CONSOLE = Console(highlight=False) if USE_COLOR else None
_ANSI = {"dim": "\033[2m", "bold": "\033[1m", "green": "\033[32m", "yellow": "\033[33m", "red": "\033[31m", "reset": "\033[0m"}


def paint(text: str, color: str) -> str:
    return f"{_ANSI[color]}{text}{_ANSI['reset']}" if USE_COLOR else text


def format_duration(seconds: float) -> str:
    if seconds >= 60:
        mins, secs = divmod(int(round(seconds)), 60)
        return f"{mins}m {secs}s"
    return f"{seconds:.1f}s"


def log(level: str, message: str) -> None:
    """Write one timestamped log line. Uses colour only on an interactive terminal."""
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    tone = {"INFO": "green", "WARN": "yellow", "ERROR": "red"}.get(level, "dim")
    print(f"{paint(stamp, 'dim')} {paint(f'{level:<5}', tone)} {message}", flush=True)


@contextmanager
def spinner(message: str):
    """Show a transient spinner on an interactive terminal, or a plain log line otherwise."""
    if _CONSOLE is None:
        log("INFO", message)
        yield
        return
    with _CONSOLE.status(f"[dim]{message}[/dim]", spinner="dots"):
        yield


class _SmartAmountColumn(ProgressColumn):
    """Show MB/GB for byte transfers and plain N/M counts for file lists."""

    def __init__(self):
        super().__init__()
        self._bytes = DownloadColumn()

    def render(self, task):
        if task.fields.get("is_bytes"):
            return self._bytes.render(task)
        done = int(task.completed)
        if task.total:
            return Text(f"{done}/{int(task.total)}", style="cyan")
        return Text(f"{done}", style="cyan")


class _SmartSpeedColumn(ProgressColumn):
    """Show transfer speed only for byte transfers."""

    def __init__(self):
        super().__init__()
        self._speed = TransferSpeedColumn()

    def render(self, task):
        if task.fields.get("is_bytes"):
            return self._speed.render(task)
        return Text("")


def make_download_tqdm(progress: Progress):
    """Return a tqdm-compatible class backed by a shared Rich Progress instance."""

    class RichBar:
        def __init__(self, iterable=None, *args, desc="", total=None, initial=0, unit="it", unit_scale=False, disable=False, **kwargs):
            self._iterable = iterable
            self._disable = disable
            self._progress = progress
            self._task_id = None
            self.n = initial or 0
            self._total = total or None
            self._is_bytes = unit == "B" or bool(unit_scale)
            if not disable:
                label = (desc or "downloading").strip().rstrip(":")
                self._task_id = progress.add_task(label, total=self._total, completed=self.n, is_bytes=self._is_bytes)

        @property
        def total(self):
            return self._total

        @total.setter
        def total(self, value):
            self._total = value or None
            if self._task_id is not None:
                self._progress.update(self._task_id, total=self._total)

        @property
        def format_dict(self):
            return {"n": self.n, "total": self._total, "rate": None}

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            self.close()

        def __iter__(self):
            if self._iterable is None:
                return
            for item in self._iterable:
                yield item
                self.update(1)
            self.close()

        def update(self, n=1):
            self.n += n
            if self._task_id is not None:
                self._progress.update(self._task_id, advance=n)

        def reset(self, total=None):
            self.n = 0
            if total is not None:
                self._total = total or None
            if self._task_id is not None:
                self._progress.reset(self._task_id, total=self._total)

        def set_description(self, desc="", refresh=True):
            if self._task_id is not None:
                self._progress.update(self._task_id, description=desc.strip().rstrip(":"))

        set_description_str = set_description

        def set_postfix(self, *args, **kwargs):
            pass

        def set_postfix_str(self, *args, **kwargs):
            pass

        def refresh(self):
            pass

        def clear(self):
            pass

        def close(self):
            if self._task_id is not None:
                self._progress.remove_task(self._task_id)
                self._task_id = None

    return RichBar


@contextmanager
def download_progress():
    """Context manager yielding a Rich-backed tqdm_class on a TTY, or None in non-TTY logs."""
    if _CONSOLE is None:
        with nullcontext():
            yield None
        return
    progress = Progress(
        SpinnerColumn("dots", style="cyan"),
        TextColumn("[bold]{task.description}[/bold]"),
        BarColumn(bar_width=28, complete_style="cyan", finished_style="green"),
        _SmartAmountColumn(),
        _SmartSpeedColumn(),
        TimeRemainingColumn(),
        console=_CONSOLE,
        transient=True,
    )
    with progress:
        yield make_download_tqdm(progress)
