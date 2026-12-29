#!/usr/bin/env python3
"""A made-up camera that speaks the language of emulator.patch, for test_walk.py. Nothing in it comes from a camera.

It reads its menu from the file that `--camera` names: pages by their address, each with its rows, and what goes wrong.
"""

import copy
import json
import pathlib
import struct
import sys
from typing import Any

OPEN, MOTION, FADE_PAGE, FADE_NEXT = 0x1000, 0x1100, 0x2000, 0x2004
ITEMS, NAMES = 0x40, 0x400  # behind the address of a page
SLIDE = 200  # ms
FEWEST = 100  # ms from a key to what it does


class Toy:
    def __init__(self, menu: dict[str, Any]) -> None:
        self.menu = menu
        self.pages = {int(page, 16): rows for page, rows in menu["pages"].items()}
        self.root = int(menu["root"], 16)
        self.wrong = menu.get("wrong", {})  # "page/row KEY": "page/row"
        self.ours = menu["ours"]
        self.now = 0
        self.keys: list[tuple[int, str]] = []
        self.moving = 0  # until when
        self.page, self.row, self.drawn = 0, 0, 0
        self.back: list[tuple[int, int]] = []
        self.values = dict(menu.get("values", {}))  # what each page of values is set to

    def run(self, until: int) -> None:
        while self.now < until:
            self.now += 10
            while self.keys and self.keys[0][0] <= self.now:
                self.press(self.keys.pop(0)[1])
            if self.now >= self.moving:
                self.drawn = self.picture()

    def picture(self) -> int:
        """The number of the picture that belongs to the page; a page can be stuck with that of the one before."""
        if f"{self.page:x}" in self.menu.get("stuck", []):
            return self.drawn
        if f"{self.page:x}" in self.menu.get("untitled", []):
            return 0x80000000
        return 0x5000 + (self.page >> 8)

    def press(self, key: str) -> None:
        name = {"STICK_PUSH": "OK", "STICK_RIGHT": "RIGHT", "STICK_LEFT": "LEFT"}.get(
            key, key.removeprefix("STICK_")
        )
        before = self.page, self.row
        self.move(name)
        if leads := self.wrong.get(f"{before[0]:x}/{before[1]} {name}"):
            page, row = leads.split("/")
            self.page, self.row = int(page, 16), int(row)
        if self.page != before[0]:
            self.moving = self.now + SLIDE

    def move(self, key: str) -> None:
        rows = self.pages.get(self.page, [])
        inside = "OK" if self.ours else "RIGHT"
        if key == "MENU":
            self.page, self.row, self.back = self.root, 0, []
            if not self.ours:  # Fujifilm's menu opens where it was left
                self.open(rows=self.pages[self.root])
        elif not self.page:
            return
        elif self.page == self.root:
            on, off = ("RIGHT", "LEFT") if self.ours else ("DOWN", "UP")
            if key == inside:
                self.open(rows)
            elif key in (on, off):
                self.row = (self.row + (1 if key == on else -1)) % len(rows)
        elif key in ("UP", "DOWN"):
            step = 1 if key == "DOWN" else -1
            self.row = (self.row + step) % len(rows)
            while rows[self.row].get("off"):
                self.row = (self.row + step) % len(rows)
        elif key == "BACK" or (key == "LEFT" and len(self.back) == 1):
            self.page, self.row = self.back.pop() if self.back else (0, 0)
        elif key in ("OK", "RIGHT"):
            if rows[self.row].get("page"):
                self.open(rows)
            elif key == "OK":
                if f"{self.page:x}" not in self.menu.get("forgets", []):
                    self.values[f"{self.page:x}"] = self.row
                self.page, self.row = self.back.pop()

    def open(self, rows: list[dict[str, Any]]) -> None:
        self.back.append((self.page, self.row))
        self.page = int(rows[self.row]["page"], 16)
        self.row = self.values.get(f"{self.page:x}", 0)

    def memory(self, address: int, size: int) -> bytes:
        content: dict[int, bytes] = {}
        rows = self.pages.get(self.page, [])
        off = [int(bool(row.get("off"))) for row in rows]
        content[OPEN] = struct.pack(
            "<73I",
            self.page,
            0,
            0,
            self.row,
            0,
            0,
            0,
            len(rows),
            0,
            *off,
            *[0] * (64 - len(off)),
        )
        content[MOTION] = struct.pack("<I", 4 if self.now < self.moving else 0)
        content[FADE_PAGE] = struct.pack("<2I", self.drawn, self.picture())
        for page, entries in self.pages.items():
            if not page <= address < page + NAMES + 0x60 * len(entries):
                continue
            parent = 0 if page == self.root else self.root
            kind = int(page != self.root)
            leads = parent, page + ITEMS, page + NAMES, 0
            content[page] = struct.pack("<6I4Q", 1, kind, 0, 0, 0, 0, *leads)
            content[page + ITEMS] = b"".join(
                struct.pack("<IIQ", number, 0, int(row.get("page", "0"), 16))
                for number, row in enumerate(entries)
            ) + struct.pack("<IIQ", 0x7FFFFFFE, 0, 0)
            content[page + NAMES] = b"".join(
                struct.pack("<8I", *[0] * 4, row.get("text", 0), *[0] * 3) + bytes(0x40)
                for row in entries
            )
        for at, data in content.items():
            if at <= address and address + size <= at + len(data):
                return data[address - at : address - at + size]
        return bytes(size)

    def rest(self, still: int, most: int, ranges: list[str]) -> str:
        begin = since = self.now
        last = None
        while True:
            seen = [
                self.memory(int(at, 16), int(size))
                for at, size in (one.split(":") for one in ranges)
            ]
            if seen != last:
                last, since = seen, self.now
            if self.now - since >= still or self.now - begin >= most:
                return f"{since - begin} {self.now - since}"
            self.run(self.now + 20)


def main() -> None:
    menu = json.loads(
        pathlib.Path(sys.argv[sys.argv.index("--camera") + 1]).read_text()
    )
    toy = Toy(menu)
    saved: dict[str, dict[str, Any]] = {}
    print("FUJIMOD some other line", flush=True)
    print("WALK ready", flush=True)
    for line in sys.stdin:
        command, *words = line.split()
        answer = "ok"
        if command == "key":
            if menu.get("ends") == f"{toy.page:x}/{toy.row}":
                sys.exit("the toy ends here")
            toy.keys.append((toy.now + FEWEST, words[0]))
        elif command == "run":
            toy.run(toy.now + int(words[0]))
        elif command == "rest":
            answer = toy.rest(int(words[0]), int(words[1]), words[2:])
        elif command == "read":
            answer = toy.memory(int(words[0], 16), int(words[1])).hex()
        elif command == "save":
            saved[words[0]] = copy.deepcopy(toy.__dict__)
        elif command == "load":
            toy.__dict__.update(copy.deepcopy(saved[words[0]]))
        elif command == "drop":
            del saved[words[0]]
        elif command == "shot":
            pathlib.Path(words[0]).write_bytes(b"picture")
        else:
            answer = f"error unknown command {line.strip()}"
        print(f"WALK {answer}", flush=True)
    if "--save-snapshot" in sys.argv:
        pathlib.Path(sys.argv[sys.argv.index("--save-snapshot") + 1]).write_text(
            json.dumps([toy.page, toy.row])
        )


if __name__ == "__main__":
    main()
