"""Checks of the comparison of two firmwares. They need no camera and no firmware: toy.py makes both.

With FUREZ_RAM=XE5-112.ram (image.py) one more test makes an update out of the real firmware, moves everything in it by
different amounts, changes some of it and counts wrong answers. The build tests need ld.lld and clang for AArch64.
"""

import contextlib
import io
import json
import os
import pathlib
import random
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import unittest.mock
from collections.abc import Callable
from typing import Any

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "x-e5")]

import build  # noqa: E402

import check  # noqa: E402
import needs  # noqa: E402
import resolve  # noqa: E402
import room  # noqa: E402
import toy  # noqa: E402
import translate  # noqa: E402
import update  # noqa: E402

LLD = shutil.which("ld.lld") or ""
CLANG = build.find_clang()
HANDLED = ("same", "moved", "gone")


def run(program: Any, *arguments: Any) -> tuple[int, str]:
    """The exit status of a main() and what it said."""
    said = io.StringIO()
    with (
        unittest.mock.patch.object(
            sys, "argv", [program.__name__, *map(str, arguments)]
        ),
        contextlib.redirect_stdout(said),
        contextlib.redirect_stderr(said),
    ):
        try:
            return program.main(), said.getvalue()
        except SystemExit as error:
            return int(error.code or 0), said.getvalue()


class Result:
    """check.py on two toy firmwares."""

    def __init__(
        self, directory: pathlib.Path, data: dict[str, Any], status: int, said: str
    ) -> None:
        self.directory, self.data, self.status, self.said = (
            directory,
            data,
            status,
            said,
        )

    def of(self, kind: str, value: int, role: str | None = None) -> dict[str, Any]:
        found = [
            place
            for place in self.data["places"]
            if place["kind"] == kind
            and place["value"] == f"{value:#x}"
            and role in (None, place["role"])
        ]
        if not found:
            raise AssertionError(f"no {kind} {value:#x}")
        return found[0]

    @property
    def report(self) -> str:
        return (self.directory / "report.md").read_text()


class ToyCase(unittest.TestCase):
    """A toy firmware with its interface, and the comparison with a changed one."""

    @classmethod
    def setUpClass(cls) -> None:
        temporary = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temporary.cleanup)
        cls.directory = pathlib.Path(temporary.name)
        cls.toy = toy.Toy()
        cls.at = cls.toy.build(cls.directory / "ours.ram")
        toy.interface(cls.directory / "interface", cls.toy, cls.at)
        cls.count = 0

    def check(self, other: toy.Toy, *options: Any) -> Result:
        type(self).count += 1
        image, out = (
            self.directory / f"{self.count}.ram",
            self.directory / f"out {self.count}",
        )
        self.there = other.build(image)
        self.addCleanup(image.unlink)
        status, said = run(
            check, "--from", self.directory / "ours.ram", "--to", image, "--out", out,
            "--interface", self.directory / "interface", *options,
        )  # fmt: skip
        data = json.loads((out / "addresses.json").read_text()) if out.exists() else {}
        return Result(out, data, status, said)

    def translate(self, result: Result, *options: Any) -> tuple[int, str, pathlib.Path]:
        out = self.directory / f"built {self.count}"
        self.addCleanup(shutil.rmtree, out, ignore_errors=True)
        with unittest.mock.patch.object(
            subprocess, "run", return_value=subprocess.CompletedProcess([], 0)
        ):
            status, said = run(
                translate,
                result.directory / "addresses.json",
                out,
                "--interface",
                self.directory / "interface",
                *options,
            )
        return status, said, out / "sources"

    def truth(self, other: toy.Toy, place: dict[str, Any]) -> int | None:
        """Where something really is: known by its name."""
        value = int(place["value"], 16)
        if place["kind"] in other.now:
            return other.now[place["kind"]][value]
        if place["role"] == "loaded call":
            return toy.bl(self.there["m5"] + 8, self.there["m9"])
        if place["kind"] == "field" and place["role"] in ("number", "entry"):
            return value
        if (
            place["role"] == "picture"
        ):  # the first place in the picture that is a multiple of 256
            begin = self.there[f"picture {other.now['image'][toy.HIDDEN]}"]
            return -(-begin // 256) * 256
        if place["kind"] not in ("address", "field") or place["role"] in (
            "free",
            "unused",
            "part start",
        ):
            return value
        if place["role"] == "part end":
            return next(
                self.there[name]
                for name, at in self.at.items()
                if at == value and name.startswith("end of")
            )
        name = max(
            (
                name
                for name, at in self.at.items()
                if at <= value and "end of" not in name
            ),
            key=lambda name: self.at[name],
        )
        return self.there[name] + value - self.at[name]

    def assert_true(self, other: toy.Toy, result: Result) -> None:
        """Nothing that the tool calls handled is wrong."""
        for place in result.data["places"]:
            if place["state"] in HANDLED and place["role"] in ("window", "window end"):
                value, there = int(place["value"], 16), int(place["to"], 16)
                for name in (name for name in self.at if name.startswith("element")):
                    self.assertEqual(
                        self.at[name] < value, self.there[name] < there, name
                    )
            elif place["state"] in HANDLED:
                want = self.truth(other, place)
                found = None if place["state"] == "gone" else int(place["to"], 16)
                self.assertEqual(
                    found,
                    want,
                    f"{place['kind']} {place['value']} {place['role']}: {place}",
                )


class CompareTests(ToyCase):
    def test_the_same_firmware_needs_nobody(self) -> None:
        result = self.check(self.toy)
        self.assertEqual(result.status, 0, result.said)
        self.assertEqual({place["state"] for place in result.data["places"]}, {"same"})
        self.assertIn("none need you", result.report.split("\n")[0])

    def test_everything_moves_by_different_amounts(self) -> None:
        other = self.toy.copy()
        other.room = {"f10": 0x40, "f33": 0x1234, "open_menu": 0x20, "m2": 0x2000, "m30": 8, "screen7": 0x104,
                      "state4": 0x30, "page photo": 0x48, "element9": 0xD0, "element30": 0x68, "palette": 0x10}  # fmt: skip
        result = self.check(other)
        self.assertEqual(result.data["summary"]["person"], 0, result.report)
        self.assert_true(other, result)
        self.assertEqual(
            int(result.of("address", self.at["draw"])["to"], 16), self.there["draw"]
        )
        # nothing of a real camera is in the toy
        self.assertEqual(result.data["walk"], dict.fromkeys(["open", "root", "motion"]))
        self.assertIn("`camera/walk` needs a person to find: open", result.report)

    def test_updates(self) -> None:
        """What Fujifilm does to the same camera: a bit of everything at once. Nothing may be handled wrongly."""
        for seed in range(8):
            source = random.Random(seed)
            other = self.toy.copy()
            names = [name for things in other.parts.values() for name in things]
            other.room = {
                name: 8 * source.randrange(1, 600) for name in source.sample(names, 12)
            }
            for name in source.sample(
                [name for name in names if name[0] in "fm" and name[1:].isdigit()], 6
            ):
                steps = other.function(name)
                place = source.randrange(2, len(steps) - 2)
                if isinstance(steps[place], int):
                    steps[place : place + 1] = toy.filler(
                        source, source.randrange(0, 4)
                    )
            other.insert("text", source.randrange(60), "EXTRA")
            other.insert("image", source.randrange(80))
            other.insert("item", source.randrange(40), "EXTRA")
            for n in source.sample(range(40, 60), 3):
                other.english[other.now["text"][n]] = f"Another text {n}"
            with self.subTest(seed=seed):
                result = self.check(other)
                self.assert_true(other, result)
                summary = result.data["summary"]
                self.assertGreater(
                    summary["same"] + summary["moved"],
                    0.7 * summary["places"],
                    result.report,
                )

    def test_a_function_that_we_take_over_changed(self) -> None:
        other = self.toy.copy()
        other.function("draw")[9:9] = toy.filler(random.Random(5), 3)
        result = self.check(other)
        place = result.of("address", self.at["draw"], "entry")
        self.assertEqual(place["state"], "changed")
        self.assertEqual(place["candidates"][0]["to"], f"{self.there['draw']:#x}")
        self.assertEqual(result.status, 1)
        self.assertIn("### Drawing", result.report)

    def test_a_field_moved(self) -> None:
        """The same instructions with another offset: nothing in the code tells it but the number."""
        other = self.toy.copy()
        steps = other.function("m12")
        steps[steps.index(toy.field(0x40))] = toy.field(0x48)
        place = self.check(other).of("address", self.at["m12"])
        self.assertEqual(place["state"], "changed")
        self.assertIn("0x40 is 0x48", place["note"])

    def test_a_function_is_missing(self) -> None:
        other = self.toy.copy()
        other.remove_function("m12")
        place = self.check(other).of("address", self.at["m12"])
        self.assertIn(place["state"], ("missing", "conflict", "unsure"))

    def test_the_replaced_instruction_differs(self) -> None:
        other = self.toy.copy()
        other.function("draw")[0] = 0xD10183FF
        result = self.check(other)
        self.assertEqual(result.of("word", 0xD10103FF)["state"], "changed")
        self.assertIn("entry.S repeats", result.report)

    def test_a_new_menu_row(self) -> None:
        other = self.toy.copy()
        other.insert("text", 33, "FOG")
        other.insert("item", 12, "FOG")
        other.pages["photo"]["rows"].insert(1, ("FOG", None))
        result = self.check(other)
        self.assertEqual(result.data["summary"]["person"], 0, result.report)
        self.assert_true(other, result)
        changes = result.data["menu"]["changes"]
        self.assertEqual(
            [(change["kind"], change["item"], change["text"]) for change in changes],
            [("new", "FOG", "New FOG")],
        )
        self.assertEqual(result.status, 1)

    def test_a_row_of_the_simple_menu_is_gone(self) -> None:
        other = self.toy.copy()
        del other.pages["photo"]["rows"][2]
        result = self.check(other)
        self.assertEqual(result.of("item", 12)["state"], "changed")
        self.assertEqual(
            [change["kind"] for change in result.data["menu"]["changes"]], ["gone"]
        )

    def test_texts(self) -> None:
        other = self.toy.copy()
        other.insert("text", 5, "FOG")
        other.remove("text", other.now["text"][0x33])  # a hint: it is only replaced
        other.remove(
            "text", other.now["text"][0x2E]
        )  # one that the interface shows itself
        other.english[other.now["text"][0x2D]] = "Something else"
        result = self.check(other)
        self.assert_true(other, result)
        states = {
            value: result.of("text", value)["state"]
            for value in (0x14, 0x33, 0x2E, 0x2D)
        }
        self.assertEqual(
            states, {0x14: "moved", 0x33: "gone", 0x2E: "missing", 0x2D: "changed"}
        )

    def test_pictures(self) -> None:
        other = self.toy.copy()
        other.insert("image", 3)
        other.remove(
            "image", other.now["image"][0x32]
        )  # gets a word, which is not needed any more
        other.pictures[other.now["image"][0x21]] = (99, 99, bytes(range(200)))
        result = self.check(other)
        self.assert_true(other, result)
        states = {
            value: result.of("image", value)["state"] for value in (0x30, 0x32, 0x21)
        }
        self.assertEqual(states, {0x30: "moved", 0x32: "gone", 0x21: "changed"})

    def test_pictures_that_belong_together(self) -> None:
        """Another one between them, or in front of those whose last bits the interface reads."""
        for at, value, role, note in (
            (0x26, 0x25, "range", "do not follow"),
            (0x3C, 0x3B, "base", "do not follow"),
            (0x03, 0x11, "digits", "last three bits"),
        ):
            with self.subTest(role=role):
                other = self.toy.copy()
                other.insert("image", at)
                place = self.check(other).of("image", value, role)
                self.assertEqual(place["state"], "changed")
                self.assertIn(note, place["note"])

    def test_the_first_of_a_row_is_gone(self) -> None:
        other = self.toy.copy()
        other.remove("image", 0x3B)
        place = self.check(other).of("image", 0x3B, "base")
        self.assertEqual((place["state"], place["to"]), ("missing", None))
        self.assertIn("2 of the 2 behind it do", place["note"])

    def test_the_form_of_a_page(self) -> None:
        other = self.toy.copy()
        for page in other.pages.values():
            page["kind"] += 2 * (page["kind"] == 5)
        place = self.check(other).of("page form", 5)
        self.assertEqual((place["state"], place["to"]), ("moved", "0x7"))

    def test_a_template_on_the_other_side(self) -> None:
        """Known by the name of its text alone, because the code that uses it changed too."""
        other = self.toy.copy()
        templates = other.parts[toy.OVERLAY]
        moved = templates.pop("element7")
        templates["element7"] = moved  # behind all the others
        result = self.check(other)
        place = result.of("address", self.at["element12"], "boundary")
        self.assertEqual(place["state"], "changed")
        rule = next(
            rule
            for rule in result.data["rules"]
            if rule["first"] == f"{self.at['element6']:#x}"
        )
        self.assertEqual(rule["strays"], [f"{self.at['element7']:#x}"])
        image = self.directory / "swapped.ram"
        other.build(image)
        self.addCleanup(image.unlink)
        resolver = resolve.resolve(
            self.directory / "ours.ram",
            image,
            needs.collect(self.directory / "interface"),
        )
        del resolver.elements[self.at["element7"]]
        resolver.element_list.remove(self.at["element7"])
        found = resolver.boundary(self.at["element12"])
        self.assertEqual(found.state, "changed", found)
        self.assertIn(f"{self.at['element7']:#x}", found.note)

    def test_a_template_changed(self) -> None:
        other = self.toy.copy()
        for things in other.parts.values():
            if "element8" in things:
                kind, *rest, y = things["element8"]
                things["element8"] = (kind, *rest, y + 40)
        result = self.check(other)
        # the one for some of them and the one for all
        self.assertEqual(result.data["summary"]["open_rules"], 2)
        self.assertIn("y: 1 (28 is 68)", result.report)

    def test_the_start_up_code(self) -> None:
        other = self.toy.copy()
        other.start[0x900] ^= 1
        result = self.check(other)
        states = [
            place["state"]
            for place in result.data["places"]
            if place["kind"] == "start code"
        ]
        self.assertEqual(states.count("changed"), 1)

    def test_nothing_of_the_firmware_gets_out(self) -> None:
        other = self.toy.copy()
        other.english[0x2D] = "Something else"
        result = self.check(other)
        self.assertEqual(
            sorted(path.name for path in result.directory.iterdir()),
            ["addresses.json", "decisions.json", "report.md"],
        )
        self.assertNotIn(
            "Word number 40",
            "".join(path.read_text() for path in result.directory.iterdir()),
        )


class RoomTests(ToyCase):
    """What version 1.2 needs. The toy has its places where toy.py says."""

    def room(self, other: toy.Toy) -> tuple[dict[str, Any], Result]:
        with unittest.mock.patch.object(room, "CHOOSER", self.at["f7"]):
            result = self.check(other)
        return result.data["room"], result

    def test_the_three_places(self) -> None:
        found, result = self.room(self.toy)
        self.assertEqual(found["here"], found["there"])
        there = found["there"]
        end = max(
            place for name, place in self.at.items() if name.startswith("picture ")
        )
        self.assertGreaterEqual(int(there["memory"]["from"], 16), end)
        self.assertEqual(int(there["memory"]["to"], 16), toy.TEXTS)
        gap = there["gap"]
        self.assertEqual(
            (int(gap["from"], 16), int(gap["to"], 16), gap["size"]),
            (toy.TYPE + 2 * room.UNIT, toy.TYPE + 11 * room.UNIT, 9 * room.UNIT),
        )
        self.assertEqual([row["parts"] for row in there["sets"]], self.toy.sets)
        self.assertEqual(
            (there["flash"]["from"], there["flash"]["to"]), ("0x2d000", "0x80000")
        )
        self.assertEqual(set(found["result"].values()), {"enough"})
        self.assertIn("## Room for version 1.2", result.report)
        self.assertIn(
            "So these are Arabic, Persian and Hebrew; Traditional Chinese;",
            result.report,
        )
        self.assertEqual(result.status, 0)

    def test_less_room(self) -> None:
        other = self.toy.copy()
        other.sets[1] = 7  # the largest one is smaller
        other.start[0x7F000] = 0  # the camera keeps something in the last 4 KB
        other.function("f7")[4] ^= 1 << 16
        found, result = self.room(other)
        self.assertEqual(
            found["result"],
            {"memory": "enough", "gap": "too small", "flash": "too small"},
        )
        self.assertIn("look which set each language has", result.report)
        self.assertIn("too small", result.report)
        # it is about the next version, so nothing waits for it
        self.assertEqual(result.data["summary"]["person"], 0, result.report)

    def test_a_larger_first_part_of_the_flash(self) -> None:
        other = self.toy.copy()
        other.partitions[0] = 6
        other.start[0x60000:0x80000] = bytes(0x20000)
        flash = self.room(other)[0]["there"]["flash"]
        self.assertEqual((flash["from"], flash["size"]), ("0x80000", 0x40000))
        self.assertEqual(
            [row["from"] for row in flash["blank"][-2:]], ["0x2d000", "0x80000"]
        )

    def test_who_uses_it(self) -> None:
        other = self.toy.copy()
        used, size = toy.TYPE + 3 * room.UNIT + 0x120, toy.TYPE + 0x80000
        other.function("f40")[6:6] = [toy.lead(used)]
        other.parts[toy.PROGRAM]["state1"].fields[4:6] = [struct.pack("<Q", size)]
        gap = self.room(other)[0]["there"]["gap"]
        self.assertEqual(
            (list(gap["code"]), list(gap["numbers"])), ([hex(used)], [hex(size)])
        )

    def test_nothing_is_found(self) -> None:
        other = self.toy.copy()
        other.sets, other.partitions = [], [4, 5]
        found, result = self.room(other)
        self.assertEqual(
            found["result"],
            {"memory": "enough", "gap": "not found", "flash": "not found"},
        )
        self.assertIn("| not found | not found |", result.report)


class DecisionTests(ToyCase):
    def changed(self) -> toy.Toy:
        other = self.toy.copy()
        other.room = {"f3": 0x80}
        other.function("draw")[9:9] = toy.filler(random.Random(5), 3)
        other.remove("text", 0x2E)
        return other

    def decide(self, result: Result, **answers: str) -> pathlib.Path:
        """Fills in the draft: a reason for everything, and another place where the test names one."""
        path = self.directory / "decided.json"
        content = json.loads((result.directory / "decisions.json").read_text())
        for entry in content["places"]:
            entry["reason"] = "looked at it"
            entry["to"] = (
                answers.get(f"{entry['kind']}_{entry['value']}", entry["to"]) or "0x14"
            )
        for entry in content["rules"]:
            entry["reason"] = "still fits"
        content["menu"]["reason"] = "fine"
        path.write_text(json.dumps(content))
        return path

    def test_the_build_refuses_what_is_open(self) -> None:
        result = self.check(self.changed())
        status, said, sources = self.translate(result)
        self.assertNotEqual(status, 0)
        self.assertIn("a person has to decide first", said)
        self.assertFalse(sources.exists())

    def test_a_decision_for_each_open_place(self) -> None:
        other = self.changed()
        path = self.decide(self.check(other))
        result = self.check(other, "--decisions", path)
        self.assertEqual(
            (result.status, result.data["summary"]["person"]), (0, 0), result.report
        )
        self.assertGreater(result.data["summary"]["decided"], 0)
        self.assertEqual(self.translate(result)[0], 0)

    def test_a_decision_needs_a_reason(self) -> None:
        other = self.changed()
        path = self.decide(self.check(other))
        content = json.loads(path.read_text())
        content["places"][0]["reason"] = " "
        path.write_text(json.dumps(content))
        result = self.check(other, "--decisions", path)
        self.assertGreater(result.data["summary"]["person"], 0)
        self.assertNotEqual(self.translate(result)[0], 0)

    def test_decisions_are_for_one_pair_of_images(self) -> None:
        path = self.decide(self.check(self.changed()))
        result = self.check(self.toy, "--decisions", path)
        self.assertEqual(result.data, {})
        self.assertIn("other images", result.said)

    def test_an_address_cannot_be_left_out(self) -> None:
        other = self.changed()
        path = self.decide(
            self.check(other), **{f"address_{self.at['draw']:#x}": "none"}
        )
        result = self.check(other, "--decisions", path)
        self.assertIn("cannot be left out", result.said)

    def test_the_summary_is_not_believed(self) -> None:
        result = self.check(self.changed())
        path = result.directory / "addresses.json"
        data = json.loads(path.read_text())
        data["summary"] |= {"person": 0, "open_rules": 0, "open_menu": 0}
        path.write_text(json.dumps(data))
        self.assertNotEqual(self.translate(result)[0], 0)


class TranslateTests(ToyCase):
    @staticmethod
    def numbers(directory: pathlib.Path) -> list[tuple[str, int, str, int]]:
        """What the interface needs, apart from the installer, in the order of the sources."""
        return [
            (need.file, need.line, need.kind, need.value)
            for need in needs.collect(directory).needs
            if not need.file.startswith("install/")
            and "all that is drawn" not in need.use
        ]

    def test_the_same_firmware_gives_the_same_sources(self) -> None:
        status, said, sources = self.translate(self.check(self.toy, "--id", "toy-1"))
        self.assertEqual(status, 0, said)
        for path in filter(pathlib.Path.is_file, sources.rglob("*")):
            ours = self.directory / "interface" / path.relative_to(sources)
            self.assertEqual(path.read_text(), ours.read_text(), path.name)

    def test_the_sources_get_the_other_numbers(self) -> None:
        """They are the same as sources that are written for the other firmware from the start."""
        other = self.toy.copy()
        other.room = {"f3": 0x80, "m1": 0x1238, "screen7": 0x204, "state4": 0x40}
        other.room |= {"page photo": 0x48, "element9": 0xD0}
        result = self.check(other, "--id", "toy-2")
        status, said, sources = self.translate(result)
        self.assertEqual(status, 0, said)
        written = self.directory / "written for it"
        toy.interface(written, other, self.there)
        self.assertEqual(self.numbers(sources), self.numbers(written))
        self.assertIn('b"toy-2"', (sources / "build.py").read_text())
        # `a >> 16 == 0x130` cannot stay: the templates do not begin at a multiple of 64 KB there
        drawing = (sources / "draw.c").read_text()
        first, size = re.search(r"\(a - (0x\w+) < (0x\w+)\) return 0", drawing).groups()
        for name in (name for name in self.at if name.startswith("element")):
            self.assertIn(self.there[name] - int(first, 16), range(int(size, 16)), name)

    def test_a_number_beside_another_one(self) -> None:
        """`e->image--`: nothing is written there that could be replaced."""
        other = self.toy.copy()
        other.insert("text", 0x2A, "FOG")
        status, said, _ = self.translate(self.check(other))
        self.assertNotEqual(status, 0)
        self.assertIn("text 0x29 does not follow", said)

    def test_words_follow_their_numbers(self) -> None:
        other = self.toy.copy()
        other.insert("image", 0x32)  # in the middle of a list of names
        other.insert("text", 5, "FOG")
        other.remove("text", other.now["text"][0x33])
        status, said, sources = self.translate(self.check(other))
        self.assertEqual(status, 0, said)
        words = json.loads((sources / "names.json").read_text())
        self.assertEqual(
            words["menu"],
            [{"first": "0x30", "names": ["one"]}, {"first": "0x33", "names": ["three", "four"]}],
        )  # fmt: skip
        self.assertEqual(
            words["text"], [{"first": "0x15", "names": ["twenty", "twenty-one"]}]
        )
        self.assertEqual(words["english_hints"], {"0x35": "a hint"})
        self.assertEqual(words["functions"], [["0x3b", "0x33", "a function"]])
        self.assertEqual(words["german_hints"], {})

    def test_the_installer_is_never_built(self) -> None:
        _, _, sources = self.translate(self.check(self.toy))
        self.assertTrue((sources / "build.py").exists())
        self.assertFalse((sources / "install").exists())

    def test_the_small_card_needs_the_name_of_the_firmware(self) -> None:
        status, said, _ = self.translate(self.check(self.toy), "--small-card")
        self.assertNotEqual(status, 0)
        self.assertIn("--id", said)

    def test_changed_sources_are_noticed(self) -> None:
        result = self.check(self.toy)
        path = self.directory / "interface" / "draw.c"
        text = path.read_text()
        self.addCleanup(path.write_text, text)
        path.write_text(text.replace("TEXT(0x2e)", "TEXT(0x2f)"))
        status, said, _ = self.translate(result)
        self.assertNotEqual(status, 0)
        self.assertIn("sources changed", said)


class SourceTests(ToyCase):
    def test_what_is_not_understood_is_said(self) -> None:
        """A number without a meaning, `b & 7` of nothing, and a list of names.json that is new."""
        for name, old, new, unclear in (
            ("draw.c", "return 2;", "return 0x1a7;", "0x1a7 in"),
            ("draw.c", "if (b - 0x11 < 6) return", "return", "b & 7 in"),
            ("names.json", '"english_hints"', '"french_hints"', "french_hints"),
        ):
            with self.subTest(what=unclear):
                path = self.directory / "interface" / name
                text = path.read_text()
                self.assertIn(old, text)
                path.write_text(text.replace(old, new))
                self.addCleanup(path.write_text, text)
                found = needs.collect(self.directory / "interface").unclear
                self.assertTrue(any(unclear in what for *_, what in found), found)
                path.write_text(text)


class InterfaceTests(unittest.TestCase):
    """The interface itself: check.py has to understand all of its sources, whatever is changed in them."""

    @staticmethod
    def answers(name: str, move: Callable[[needs.Need], int]) -> dict[str, Any]:
        """A result of check.py in which everything is found."""
        places = [
            {
                "kind": need.kind,
                "value": f"{need.value:#x}",
                "last": f"{need.last:#x}" if need.last else None,
                "at": f"{need.at:#x}" if need.at else None,
                "role": need.role,
                "state": "moved",
                "to": f"{move(need):#x}",
                "used": [{"file": need.file}],
            }
            for need in needs.collect().needs
        ]
        return {
            "format": check.FORMAT,
            "to": {"id": name},
            "places": places,
            "rules": [],
            "menu": {"changes": [], "reason": ""},
        }

    def test_every_number_is_understood(self) -> None:
        """If this fails, needs.py has to learn where such a number stands (NUMBERS)."""
        self.assertEqual(needs.collect().unclear, [])

    def test_every_number_can_be_replaced(self) -> None:
        """All addresses move, and all numbers of pictures and texts: then the sources have to hold the new ones."""

        def move(need: needs.Need) -> int:
            address = need.kind == "address" or (
                need.kind == "field" and need.role in ("items", "names")
            )
            step = 0x3000 if address else need.kind in ("image", "text", "item")
            return need.value + step

        with tempfile.TemporaryDirectory() as directory:
            answers = translate.Answers(self.answers("other-100", move))
            copy = pathlib.Path(directory) / "sources"
            translate.Translation(needs.INTERFACE, answers).copy(copy)
            ours = [
                need
                for need in needs.collect().needs
                if not translate.is_installer(need)
            ]
            there = needs.collect(copy).needs
        self.assertEqual(
            sorted((need.file, need.kind, move(need)) for need in ours),
            sorted((need.file, need.kind, need.value) for need in there),
        )

    @unittest.skipUnless(CLANG and LLD, "needs clang and ld.lld")
    def test_the_same_firmware_gives_the_same_build(self) -> None:
        with tempfile.TemporaryDirectory() as name:
            directory = pathlib.Path(name)
            path = directory / "addresses.json"
            path.write_text(
                json.dumps(self.answers("xe5-112", lambda need: need.value))
            )
            tools = f"--clang={CLANG}", f"--lld={LLD}"
            for kind in ([], ["--small-card"]):
                for out, more in (("ours", []), ("there", [f"--firmware={path}"])):
                    command = [
                        sys.executable,
                        needs.INTERFACE / "build.py",
                        directory / out,
                    ]
                    subprocess.run(
                        [*command, *tools, *kind, *more],
                        check=True,
                        stdout=subprocess.DEVNULL,
                    )
                for file in filter(
                    pathlib.Path.is_file, (directory / "ours").iterdir()
                ):
                    self.assertEqual(
                        file.read_bytes(),
                        (directory / "there" / file.name).read_bytes(),
                        file.name,
                    )
                for out in ("ours", "there"):
                    shutil.rmtree(directory / out)


@unittest.skipUnless(os.environ.get("FUREZ_RAM"), "needs an image of the real firmware")
class UpdateTests(unittest.TestCase):
    """An update of the real firmware (update.py). No answer may be wrong, and no change may be missed."""

    def test_updates(self) -> None:
        path = pathlib.Path(os.environ["FUREZ_RAM"]).resolve()
        collected = needs.collect()
        for seed in range(1, 4):
            with self.subTest(seed=seed), tempfile.TemporaryDirectory() as directory:
                made = update.Update(path, seed)
                made.move()
                ours, source = made.ours, random.Random(seed)
                functions = {
                    ours.function_at(need.value)
                    for need in collected.needs
                    if need.kind == "address"
                } - {None}
                texts = source.sample(
                    sorted({
                        need.value for need in collected.needs if need.kind == "text"
                    }),
                    12,
                )
                changed = made.change(
                    source.sample(ours.starts, 1500)
                    + source.sample(sorted(functions), len(functions) // 4)
                )
                texts = [number for number in texts if made.change_text(number)]
                made.write(pathlib.Path(directory) / "update.ram")
                resolver = resolve.resolve(
                    path, pathlib.Path(directory) / "update.ram", collected
                )
                handled = 0
                for need, found in resolver.answers:
                    if not found.handled:
                        continue
                    handled += 1
                    self.assertTrue(
                        self.is_right(made, resolver, need, found), f"{need} {found}"
                    )
                    if need.kind == "text":
                        self.assertNotIn(
                            need.value, texts, f"not noticed: {need} {found}"
                        )
                    if need.kind == "address" and need.role in ("", "entry", "target"):
                        self.assertNotIn(
                            ours.function_at(need.value),
                            changed,
                            f"not noticed: {need} {found}",
                        )
                stock = json.loads(check.WALK.read_text())
                for name, there in check.walk(resolver).items():
                    moved = made.there(int(stock[name], 16))
                    self.assertEqual(there, f"{moved:#x}", f"walk: {name}")
                print(
                    f"update {seed}: {handled} of {len(resolver.answers)} places handled, all of them right"
                )

    @staticmethod
    def is_right(
        made: update.Update,
        resolver: resolve.Resolver,
        need: needs.Need,
        found: resolve.Found,
    ) -> bool:
        if need.role == "loaded call":
            return True  # another distance, see find_word
        if need.role in (
            "boundary",
            "length",
            "part end",
        ):  # has to separate the same templates
            near = (
                one for one in resolver.element_list if abs(one - need.value) < 0x20000
            )
            return all(
                (one < need.value) == (made.there(one) < found.value) for one in near
            )
        moves = (need.kind == "address" and need.role != "part start") or need.role in (
            "items",
            "names",
        )
        return found.value == (made.there(need.value) if moves else need.value)


if __name__ == "__main__":
    unittest.main()
