"""One emulated camera that is driven key by key, and what its menu shows.

The emulator is that of FujiMod, built with emulator.patch: it takes a command per line and answers each with one line.
"""

import contextlib
import json
import os
import pathlib
import shutil
import struct
import subprocess
import sys
from typing import NamedTuple

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "port"))
import menus  # noqa: E402

MEMORY = 0x8000000  # the menu lies below
KEYS = {
    "U": "STICK_UP",
    "D": "STICK_DOWN",
    "L": "STICK_LEFT",
    "R": "STICK_RIGHT",
    "P": "STICK_PUSH",
    "B": "BACK",
}
HOLD = 80  # ms, as long as a key is held
FADE = (
    "fade_page",
    "fade_next",
)  # of the interface: the page on the screen, and the one that is being built
OWN = (*FADE, "selected", "title", "front")
# What the firmware keeps about the open page, in words
PAGE, ROW, ROWS, OFF = 0, 3, 7, 9
MOST_ROWS = 64


class Fault(Exception):
    """The walk cannot go on."""


class Places(NamedTuple):
    """Where the firmware keeps the state of its menu."""

    open: int  # the open page
    root: int  # the page whose rows are the categories
    motion: int  # not 0 while a page slides in or out; 0 = not known


def places(addresses: pathlib.Path | None = None) -> Places:
    """Those of the X-E5 1.12, or of another firmware as check.py found them."""
    if addresses:
        found = json.loads(addresses.read_text()).get("walk", {})
        source = addresses
    else:
        source = HERE / "firmware.json"
        found = json.loads(source.read_text())
    for name in ("open", "root"):
        if not found.get(name):
            raise Fault(f"{source.name} does not say where to find {name!r}")
    return Places(*(int(found.get(name) or "0", 16) for name in Places._fields))


def symbols(program: pathlib.Path) -> dict[str, int]:
    """The addresses of the variables and functions in an ELF file."""
    data = program.read_bytes()
    if data[:6] != b"\x7fELF\x02\x01":
        raise Fault(f"{program} is not an ELF file")
    (start,), (count,) = (
        struct.unpack_from("<Q", data, 0x28),
        struct.unpack_from("<H", data, 0x3C),
    )
    sections = [
        struct.unpack_from("<IIQQQQIIQQ", data, start + 0x40 * index)
        for index in range(count)
    ]
    found = {}
    for _, kind, _, _, at, size, link, _, _, _ in sections:
        if kind != 2:  # a table of symbols
            continue
        names = sections[link][4]
        for symbol in range(at, at + size, 24):
            name, _, _, _, value, _ = struct.unpack_from("<IBBHQQ", data, symbol)
            begin = names + name
            found[data[begin : data.index(b"\0", begin)].decode()] = value
    return found


class State(NamedTuple):
    """What the camera shows."""

    page: int
    row: int
    count: int
    off: tuple[int, ...]  # rows that cannot be selected
    drawn: int  # by our interface: number of the picture
    next: int  # number of the picture that it goes to
    motion: int
    took: int  # ms until nothing changed any more
    calm: bool

    def __str__(self) -> str:
        return f"{self.page:x}/{self.row}"

    @property
    def place(self) -> tuple[int, int]:
        return self.page, self.row

    @property
    def free(self) -> list[int]:
        return [row for row in range(self.count) if row not in self.off]


class Camera:
    def __init__(
        self,
        emulator: list[str],
        description: pathlib.Path,
        directory: pathlib.Path,
        where: Places,
        *,
        interface: pathlib.Path | None = None,
        state: pathlib.Path | None = None,
        keep: pathlib.Path | None = None,
    ) -> None:
        """interface: directory that build.py made, none = Fujifilm's own menu; state: a snapshot to begin with;
        keep: where the state at the end is kept."""
        self.where = where
        self.own: dict[str, int] = {}
        if interface:
            found = symbols(interface / "work" / "interface.elf")
            self.own = {name: found[name] for name in OWN if name in found}
            if not set(FADE) <= set(self.own):
                raise Fault(f"{interface}: no variables {' and '.join(FADE)}")
        self.time = 0  # ms that the camera ran
        self.log = directory / "emulator.log"
        self.output = directory / "emulator"
        self.output.mkdir()
        command = [*emulator, "boot", "--camera", str(description.resolve())]
        command += ["--output", str(self.output.resolve()), "--status-every", "0"]
        if state:
            command += ["--load-snapshot", str(state.resolve())]
        if keep:
            command += ["--save-snapshot", str(keep.resolve())]
        with self.log.open("w") as log:
            self.run = subprocess.Popen(
                command,
                env={**os.environ, "EMULATOR_WALK": "1"},
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=log,
                text=True,
            )
        self.answer()

    # The emulator

    def answer(self) -> str:
        for line in self.run.stdout:
            if line.startswith("WALK "):
                line = line.removeprefix("WALK ").strip()
                if line.startswith("error"):
                    raise Fault(line)
                return line
        self.run.wait()
        raise Fault(
            f"the emulator ended, see {self.log}: {self.log.read_text()[-300:].strip()}"
        )

    def ask(self, command: str) -> str:
        try:
            self.run.stdin.write(command + "\n")
            self.run.stdin.flush()
        except BrokenPipeError:
            pass  # answer() says why
        return self.answer()

    def wait(self, length: int) -> None:
        self.time += length
        self.ask(f"run {length}")

    def read(self, address: int, length: int) -> bytes:
        return bytes.fromhex(self.ask(f"read {address:#x} {length}"))

    def save(self, name: str) -> None:
        self.ask(f"save {name}")

    def load(self, name: str) -> None:
        self.ask(f"load {name}")

    def drop(self, name: str) -> None:
        self.ask(f"drop {name}")

    def picture(self, path: pathlib.Path) -> None:
        self.ask(f"shot {path.resolve()}")

    def close(self) -> int:
        """Ends the run; the emulator writes the snapshot then. Its own records are kept only if it failed."""
        with contextlib.suppress(OSError):
            self.run.stdin.close()
        self.run.stdout.read()
        status = self.run.wait()
        self.run.stdout.close()
        if not status:
            shutil.rmtree(self.output, ignore_errors=True)
        return status

    # The memory, as menus.page_at() reads it

    def word(self, address: int) -> int:
        return int.from_bytes(self.read(address, 4), "little")

    def long(self, address: int) -> int:
        return int.from_bytes(self.read(address, 8), "little")

    def holds(self, address: int, size: int = 4) -> bool:
        return address > 0 and address + size <= MEMORY

    def page(self, address: int) -> menus.Page | None:
        """The page as the camera has it now: the interface changes some."""
        return menus.page_at(self, address)

    # The menu

    def press(self, key: str, hold: int = HOLD) -> None:
        self.ask(f"key {KEYS.get(key, key)} {hold}")

    def rest(self, still: int = 300, most: int = 3500) -> State:
        """Runs until the page, the row, the motion of the firmware and our fade do not change any more."""
        ranges = [f"{self.where.open:#x}:{4 * OFF}"]
        ranges += [
            f"{address:#x}:4"
            for address in (self.where.motion, *self.own.values())
            if address
        ]
        took, stood = map(
            int, self.ask(f"rest {still} {most} {' '.join(ranges)}").split()
        )
        self.time += took + stood
        return self.state(took, stood >= still)

    def settle(self, state: State | None = None) -> State:
        """A page that slides may stand still in between, and some pages answer only after half a second."""
        state = state or self.rest()
        for _ in range(3):
            if state.took and not state.motion and state.drawn == state.next:
                break
            state = self.rest(600)
            if not state.took and not state.motion:
                break
        return state

    def tap(self, key: str, hold: int = HOLD) -> State:
        """Presses a key and waits for what it does."""
        self.press(key, hold)
        return self.settle()

    def state(self, took: int = 0, calm: bool = True) -> State:
        words = struct.unpack(
            f"<{OFF + MOST_ROWS}I", self.read(self.where.open, 4 * (OFF + MOST_ROWS))
        )
        count = min(words[ROWS], MOST_ROWS)
        drawn, following = (
            self.word(self.own[name]) if self.own else 0 for name in FADE
        )
        return State(
            words[PAGE],
            words[ROW],
            count,
            tuple(row for row in range(count) if words[OFF + row]),
            drawn,
            following,
            self.word(self.where.motion) if self.where.motion else 0,
            took,
            calm,
        )
