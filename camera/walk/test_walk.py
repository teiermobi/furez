"""Tests of the walk through the menu; they need neither a firmware nor the emulator. toy_camera.py plays both."""

import contextlib
import io
import json
import pathlib
import re
import shlex
import struct
import subprocess
import sys
import tempfile
import unittest
from typing import Any

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "port")]
import camera  # noqa: E402
import compare  # noqa: E402
import tour  # noqa: E402
import toy_camera  # noqa: E402

TOY = [sys.executable, str(HERE / "toy_camera.py")]
WHERE = camera.Places(toy_camera.OPEN, 0x10000, toy_camera.MOTION)
TEXTS = ["", "Size", "Film", "Grain", "Large", "Small", "Lens"]
# The root with two categories; the first has a page of values, a list with one more, and a row that cannot be selected
MENU = {
    "root": "0x10000",
    "pages": {
        "0x10000": [{"page": "0x11000"}, {"page": "0x12000"}],
        "0x11000": [
            {"page": "0x13000", "text": 1},
            {"off": True},
            {"page": "0x14000", "text": 2},
            {"text": 6},
        ],
        "0x12000": [{"text": 6}, {"text": 1}],
        "0x13000": [{"text": 4}, {"text": 5}],
        "0x14000": [{"page": "0x15000", "text": 3}, {"text": 6}],
        "0x15000": [{"text": 4}, {"text": 5}, {"text": 6}],
    },
}


def program(names: dict[str, int]) -> bytes:
    """An ELF file with nothing but a table of symbols."""
    text, table = b"\0", bytes(24)
    for name, value in names.items():
        table += struct.pack("<IBBHQQ", len(text), 0, 0, 0, value, 0)
        text += name.encode() + b"\0"
    head = b"\x7fELF\x02\x01" + bytes(0x3A)
    start = len(head) + len(table) + len(text)
    head = bytearray(head)
    struct.pack_into("<Q", head, 0x28, start)
    struct.pack_into("<H", head, 0x3C, 3)
    sections = bytes(0x40)
    sections += struct.pack("<IIQQQQIIQQ", 0, 2, 0, 0, 0x40, len(table), 2, 0, 8, 24)
    sections += struct.pack(
        "<IIQQQQIIQQ", 0, 3, 0, 0, 0x40 + len(table), len(text), 0, 0, 1, 0
    )
    return bytes(head) + table + text + sections


class Walk(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = pathlib.Path(temporary.name)
        self.count = 0
        self.interface = self.directory / "interface"
        (self.interface / "work").mkdir(parents=True)
        (self.interface / "work" / "interface.elf").write_bytes(
            program({
                "main": 1,
                "fade_page": toy_camera.FADE_PAGE,
                "fade_next": toy_camera.FADE_NEXT,
            })
        )

    def describe(self, ours: bool, **changes: Any) -> pathlib.Path:
        self.count += 1
        path = self.directory / f"camera{self.count}.json"
        path.write_text(json.dumps({**MENU, "ours": ours, **changes}))
        return path

    def walk(
        self,
        ours: bool = True,
        category: int = 0,
        options: tour.Options | None = None,
        **changes: Any,
    ) -> pathlib.Path:
        description = self.describe(ours, **changes)
        out = self.directory / f"walk{self.count}"
        out.mkdir()
        one = camera.Camera(
            TOY,
            description,
            out,
            WHERE,
            interface=self.interface if ours else None,
        )
        with contextlib.redirect_stdout(io.StringIO()):
            tour.Tour(one, out, TEXTS, options or tour.Options("Image")).run(category)
            one.close()
        return out

    def record(self, directory: pathlib.Path) -> dict[str, Any]:
        return json.loads((directory / tour.RECORD).read_text())

    def faults(self, directory: pathlib.Path) -> list[str]:
        return [
            f"{one['place']} {one['key']}: {one['what']}"
            for one in self.record(directory)["faults"]
        ]

    def compared(self, ours: pathlib.Path, theirs: pathlib.Path) -> tuple[bool, str]:
        walks = compare.read([ours]), compare.read([theirs])
        result = compare.compare(*walks)
        return compare.passed(result, *walks), "\n".join(compare.shown(result, *walks))

    def test_a_good_menu(self) -> None:
        ours, theirs = self.walk(), self.walk(ours=False)
        for out in ours, theirs:
            record = self.record(out)
            self.assertEqual(record["faults"], [])
            self.assertTrue(record["complete"])
            self.assertEqual(
                record["pages"],
                {
                    "11000": "Image",
                    "13000": "Image > Size",
                    "14000": "Image > Film",
                    "15000": "Image > Film > Grain",
                },
            )
            self.assertEqual(
                record["ways"]["11000/0"],
                {
                    "OK": "13000/0",
                    "BACK": "11000/0",
                    "RIGHT": "13000/0",
                    "DOWN": "11000/2",
                },
            )
            self.assertEqual(record["ways"]["13000/1"], {"TAKE": "11000/0"})
            self.assertEqual(record["ways"]["11000/2"]["UP"], "11000/0")
        good, text = self.compared(ours, theirs)
        self.assertTrue(good, text)
        self.assertTrue(any((ours / tour.PICTURES).iterdir()))
        self.assertFalse((ours / "emulator").exists())

    def test_the_other_category(self) -> None:
        for ours in True, False:
            self.assertEqual(list(self.record(self.walk(ours, 1))["pages"]), ["12000"])

    def test_a_key_that_leads_elsewhere(self) -> None:
        wrong = {"14000/0 RIGHT": "13000/1"}
        ours, theirs = self.walk(wrong=wrong), self.walk(ours=False)
        self.assertIn(
            "14000/0 RIGHT: leads to 13000/1, OK to 15000/0", self.faults(ours)
        )
        good, text = self.compared(ours, theirs)
        self.assertFalse(good)
        self.assertIn("RIGHT: ours leads to 13000/1, Fujifilm's to 15000/0", text)
        # Fujifilm's own menu does the same: nothing to do
        good, text = self.compared(ours, self.walk(ours=False, wrong=wrong))
        self.assertTrue(good, text)
        self.assertIn("In both menus: Image > Film > Grain RIGHT", text)

    def test_a_row_that_cannot_be_reached(self) -> None:
        ours = self.walk(wrong={"11000/0 DOWN": "11000/0"})
        self.assertIn(
            "11000/0 DOWN: leads to 11000/0 instead of 11000/2", self.faults(ours)
        )
        good, text = self.compared(ours, self.walk(ours=False))
        self.assertFalse(good)
        self.assertIn("a row that ours never reached", text)

    def test_the_picture_of_another_page(self) -> None:
        ours = self.walk(stuck=["15000"])
        self.assertTrue(
            any(
                "is shown with the picture of page 14000" in one
                for one in self.faults(ours)
            ),
            self.faults(ours),
        )

    def test_pages_without_a_title_share_a_number(self) -> None:
        self.assertEqual(self.faults(self.walk(untitled=["13000", "15000"])), [])

    def test_a_value_that_is_not_kept(self) -> None:
        ours = self.walk(forgets=["13000"])
        self.assertEqual(
            self.faults(ours),
            ["13000/1 TAKE: is not marked on reopening, but 13000/0"],
        )

    def test_the_emulator_ends(self) -> None:
        ours = self.walk(ends="15000/0")
        self.assertFalse(self.record(ours)["complete"])
        self.assertIn("the toy ends here", self.faults(ours)[-1])
        self.assertTrue(self.record(ours)["ways"])
        good, text = self.compared(ours, self.walk(ours=False))
        self.assertFalse(good)
        self.assertIn("Our menu was not walked to the end", text)

    def test_the_options(self) -> None:
        options = tour.Options("Image", rows=(2,), skip=(0x15000,), pictures=False)
        record = self.record(self.walk(options=options))
        self.assertEqual(list(record["pages"]), ["11000", "14000"])
        options = tour.Options("Image", depth=1, values=False, quick=False)
        record = self.record(self.walk(options=options))
        self.assertEqual(list(record["pages"]), ["11000", "13000"])
        self.assertNotIn("13000/1", record["ways"])

    def test_two_walks_of_the_same_menu_are_no_comparison(self) -> None:
        ours = self.walk()
        good, text = self.compared(ours, ours)
        self.assertFalse(good)
        self.assertIn("not a walk of ours and one of Fujifilm's own menu", text)

    def test_where_the_firmware_keeps_the_menu(self) -> None:
        stock = camera.places()
        source = (HERE.parent / "x-e5" / "simple.h").read_text().lower()
        self.assertIn(f"define open_page (*(volatile u32*){stock.open:#x})", source)
        self.assertIn(f"define root page({stock.root:#x})", source)
        path = self.directory / "addresses.json"
        path.write_text(
            json.dumps({"walk": {"open": "0x10", "root": "0x20", "motion": None}})
        )
        self.assertEqual(camera.places(path), (0x10, 0x20, 0))
        path.write_text(json.dumps({"walk": {"open": None, "root": "0x20"}}))
        with self.assertRaises(camera.Fault):
            camera.places(path)

    def test_the_names_in_the_interface(self) -> None:
        found = camera.symbols(self.interface / "work" / "interface.elf")
        self.assertEqual(found["fade_next"], toy_camera.FADE_NEXT)
        sources = "".join(
            path.read_text() for path in (HERE.parent / "x-e5").glob("*.[ch]")
        )
        for name in camera.FADE:
            self.assertTrue(re.search(rf"static u32 (\w+, )*{name}\b", sources), name)

    def test_the_command_line(self) -> None:
        emulator = self.directory / "emulator.sh"
        emulator.write_text(f'#!/bin/sh\nexec {shlex.join(TOY)} "$@"\n')
        emulator.chmod(0o755)
        addresses = self.directory / "addresses.json"
        addresses.write_text(
            json.dumps({
                "walk": {name: hex(value) for name, value in WHERE._asdict().items()}
            })
        )

        def run(command: str, out: str, *further: str) -> subprocess.CompletedProcess:
            device = ["--emulator", emulator, "--firmware", addresses]
            device += ["--camera", self.describe(ours="--interface" in further)]
            device += ["--out", self.directory / out]
            return subprocess.run(
                [sys.executable, HERE / "walk.py", command, *device, *further],
                capture_output=True,
                text=True,
            )

        ours = "--interface", self.interface
        done = run("state", "live.snap", "MENU")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(
            json.loads((self.directory / "live.snap").read_text()), [0x11000, 0]
        )
        done = run("keys", "keys", *ours, "MENU", "P!", "D", "=", "+500")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("D      11000/2, 4 rows, cannot be selected: [1]", done.stdout)
        self.assertTrue((self.directory / "keys" / "01.png").exists())
        for name, further in ("ours", ours), ("theirs", ()):
            done = run("menu", name, *further, "--category", "0", "--title", "Image")
            self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        done = subprocess.run(
            [
                sys.executable,
                HERE / "walk.py",
                "compare",
                "--ours",
                self.directory / "ours",
                "--theirs",
                self.directory / "theirs",
            ],
            capture_output=True,
            text=True,
        )
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertIn(" 0 different", done.stdout)
        self.assertEqual(run("menu", "none").returncode, 2)


if __name__ == "__main__":
    unittest.main()
