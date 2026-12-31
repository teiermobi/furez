"""Builds the interface for another firmware: with the result of check.py, from a copy of the sources.

  translate.py ADDRESSES.json NEW_DIRECTORY [--interface camera/x-e5] [options of build.py ...]

This is what `build.py --firmware` runs. It reads the sources again (needs.py), writes a copy of them with the numbers of
the other firmware to NEW_DIRECTORY/sources and runs the build.py of that copy. The sources themselves stay as they are.

It refuses as long as one place is open: every number has to be the same there, found, or decided by a person
(decisions.py). It never makes the cards that install the interface in the flash. Their code is for the start-up code of
the X-E5 1.12 and is not part of the copy, but for the headers that the interface includes as well.
"""

import argparse
import collections
import json
import pathlib
import re
import shutil
import subprocess
import sys
from typing import Any

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import decisions  # noqa: E402
import needs  # noqa: E402
from decisions import NOWHERE  # noqa: E402
from needs import Need  # noqa: E402

FORMAT = 1
SHOWN = 12  # open places that a refusal names
STATES = ("same", "moved", "gone", "decided")
# Roles that are written as the distance to a base, and what is not written of it
DISTANCES = {"field": 0, "length": 0, "in the file": needs.FILE_BEGINS}
IDENTITY = re.compile(r'^(FIRMWARE_ID = b)"[^"]*"', re.M)


class Refused(Exception):
    pass


class Answers:
    """Where everything is in the other firmware."""

    def __init__(self, data: dict[str, Any]) -> None:
        if data.get("format") != FORMAT:
            raise Refused("this is not an addresses.json of check.py")
        self.id = data["to"]["id"]
        self.places: dict[tuple, dict[str, Any]] = {}
        opened = decisions.still_open(data)
        for place in data["places"]:
            value, last, at = (
                decisions.number(place[name]) or 0 for name in ("value", "last", "at")
            )
            self.places[place["kind"], value, last, at, place["role"]] = place
            if place["state"] not in STATES and place["state"] not in decisions.OPEN:
                raise Refused(f"unknown state {place['state']!r}")
        if opened:
            raise Refused(shown("a person has to decide first", opened))

    def of(self, need: Need) -> int | None:
        """The number there; NOWHERE for a text or a picture that nothing takes the place of."""
        place = self.places[need.kind, need.value, need.last, need.at, need.role]
        return NOWHERE if place["to"] == "none" else decisions.number(place["to"])


def shown(what: str, rows: list[str]) -> str:
    more = f", and {len(rows) - SHOWN} more" if len(rows) > SHOWN else ""
    return f"{what}: {', '.join(rows[:SHOWN])}{more}"


def is_installer(need: Need) -> bool:
    return need.feature == needs.INSTALLER


class Translation:
    def __init__(self, directory: pathlib.Path, answers: Answers) -> None:
        self.directory, self.answers = directory, answers
        collected = needs.collect(directory)
        if collected.unclear:
            raise Refused(
                shown(
                    "numbers whose meaning is not known",
                    [f"{file}:{line}" for file, line, _ in collected.unclear],
                )
            )
        self.needs = [need for need in collected.needs if not is_installer(need)]
        self.shared = collected.shared
        if unknown := [
            f"{need.file}:{need.line} {need.kind} {need.value:#x}"
            for need in self.needs
            if (need.kind, need.value, need.last, need.at, need.role)
            not in answers.places
        ]:
            raise Refused(shown("the sources changed since check.py ran", unknown))
        self.bases = {
            need.value: answers.of(need)
            for need in self.needs
            if need.kind == "address" and need.length
        }

    def copy(self, output: pathlib.Path) -> None:
        shutil.copytree(
            self.directory,
            output,
            ignore=shutil.ignore_patterns(
                "__pycache__", "install", "*.generated.h.tmp"
            ),
        )
        for name in self.shared:
            (output / name).parent.mkdir(exist_ok=True)
            shutil.copyfile(self.directory / name, output / name)
        files: dict[str, list[Need]] = collections.defaultdict(list)
        for need in self.needs:
            files[need.file].append(need)
        for name, wanted in files.items():
            path = output / name
            text = path.read_text()
            if path.suffix == ".json":
                change = self.names if name == "names.json" else self.menu
                content = change(json.loads(text), wanted)
                if content != json.loads(text):
                    text = json.dumps(content, ensure_ascii=False, indent=1) + "\n"
                path.write_text(text)
            else:
                path.write_text(self.source(name, text, wanted))
        path = output / "build.py"
        text, count = IDENTITY.subn(rf'\1"{self.answers.id}"', path.read_text())
        if count != 1:
            raise Refused("build.py does not name its firmware in one place")
        path.write_text(text)

    # Numbers in C, Python and the linker script

    def source(self, name: str, text: str, wanted: list[Need]) -> str:
        lines = text.split("\n")
        spots: dict[tuple[int, int], tuple[int, str, Need]] = {}
        for need in wanted:
            if not need.length:
                self.same_as_written(need, wanted)
                continue
            old = lines[need.line - 1][need.column : need.column + need.length]
            new = self.written(need, old)
            before = spots.setdefault(
                (need.line, need.column), (need.length, new, need)
            )
            if before[1] != new:
                raise Refused(
                    f"{name}:{need.line}: {old} means two things that are apart there ({before[1]} and {new})"
                )
        for (line, column), (length, new, _) in sorted(spots.items(), reverse=True):
            row = lines[line - 1]
            lines[line - 1] = row[:column] + new + row[column + length :]
        return "\n".join(lines)

    def written(self, need: Need, old: str) -> str:
        """The number there, in the form in which ours is written."""
        value = self.answers.of(need)
        if old.startswith(">>"):
            return self.window(need, old, value)
        parts = [needs.number(part.strip()) for part in old.split("+")]
        distance = DISTANCES.get(need.role)  # to a base that is an address of its own
        ours = need.value if distance is None else need.value - need.at - distance
        upper = parts[0] & ~0xFFFF if old.startswith("0xff00") else 0
        if value is None or sum(parts) - upper != ours:
            raise Refused(
                f"{need.file}:{need.line}: {old} is not {need.kind} {need.value:#x}"
            )
        if distance is not None:
            value -= self.base(need) + distance
            if value < 0:
                raise Refused(
                    f"{need.file}:{need.line}: {need.value:#x} lies before {need.at:#x} there"
                )
        if value + upper == sum(parts):
            return old
        suffix = re.search(r"[uUlL]*$", old.split("+")[0].strip())
        digits = (
            str(value + upper) if not old.startswith("0x") else f"{value + upper:#x}"
        )
        return digits + (suffix[0] if suffix else "")

    def window(self, need: Need, old: str, first: int | None) -> str:
        """`>> 16 == 0x674` stands for all that begins like that, which is no such round number there."""
        if need.kind == "image":  # as many as here: they follow each other
            count = need.last - need.value + 1
            return old if first == need.value else f"- {first:#x} < {count}"
        end = self.answers.of(
            need._replace(value=need.last, last=0, at=need.value, role="window end")
        )
        if (first, end) == (need.value, need.last):
            return old
        if first is None or end is None or end <= first:
            raise Refused(f"{need.file}:{need.line}: {old} has no two ends there")
        return f"- {first:#x} < {end - first:#x}"

    def base(self, need: Need) -> int:
        if (there := self.bases.get(need.at)) is None:
            raise Refused(
                f"{need.file}:{need.line}: the base {need.at:#x} of {need.value:#x} is not known"
            )
        return there

    def same_as_written(self, need: Need, wanted: list[Need]) -> None:
        """A number that is worked out from one that is written, such as FIRST + 3: it has to move by the same."""
        if need.role == "window end":
            return  # it goes with the first one
        near = [
            one
            for one in wanted
            if one.length
            and one.kind == need.kind
            and (one.value <= need.value or need.role == "beside")
        ]
        base = min(near, key=lambda one: abs(one.value - need.value), default=None)
        if base is None or self.moves(base) != self.moves(need):
            raise Refused(
                f"{need.file}:{need.line}: {need.kind} {need.value:#x} does not follow the number it is worked out from"
            )

    def moves(self, need: Need) -> int:
        return (self.answers.of(need) or 0) - need.value

    # Words and rows. Both files are read as JSON by the generators, so their form does not matter

    def names(self, words: dict[str, Any], wanted: list[Need]) -> dict[str, Any]:
        there = {
            (need.kind, need.value, need.at): self.answers.of(need) for need in wanted
        }
        for key in needs.WORDS:
            kind = "text" if key == "text" else "image"
            words[key] = [
                row for one in words[key] for row in self.ranges(one, kind, there)
            ]
        functions = []
        for image, text, name in words["functions"]:
            symbol = there["image", int(image, 16), 0]
            number = there["text", int(text, 16), int(image, 16)]
            if NOWHERE not in (symbol, number):
                functions.append([f"{symbol:#x}", f"{number:#x}", name])
        words["functions"] = functions
        for key in needs.HINTS:
            hints = {
                there["text", int(text, 16), 0]: hint
                for text, hint in words.get(key, {}).items()
            }
            if key in words:
                words[key] = {
                    f"{number:#x}": hint
                    for number, hint in hints.items()
                    if number != NOWHERE
                }
        return words

    @staticmethod
    def ranges(
        row: dict[str, Any], kind: str, there: dict[tuple, int | None]
    ) -> list[dict[str, Any]]:
        """A list of names from a number on: moved as a whole, or in as many parts as the numbers lie apart there."""
        first = int(row["first"], 16)
        numbers = {
            there[kind, first + place, 0]: name
            for place, name in enumerate(row["names"])
            if name
        }
        shifts = {
            (there[kind, first + place, 0] or 0) - first - place
            for place, name in enumerate(row["names"])
            if name
        }
        if len(shifts) == 1 and NOWHERE not in numbers:
            return [{"first": f"{first + shifts.pop():#x}", "names": row["names"]}]
        rows: list[dict[str, Any]] = []
        behind = None
        for number, name in sorted(
            (number, name)
            for number, name in numbers.items()
            if number not in (None, NOWHERE)
        ):
            if number != behind:
                rows.append({"first": f"{number:#x}", "names": []})
            rows[-1]["names"].append(name)
            behind = number + 1
        return rows

    def menu(self, menu: dict[str, Any], wanted: list[Need]) -> dict[str, Any]:
        """The rows of the simple menu in the order in which needs.py read them."""
        rows = iter(sorted(wanted, key=lambda need: (need.line, need.column)))
        for page in menu["pages"].values():
            kept = []
            for source, _, *names in page["items"]:
                number = self.answers.of(next(rows))
                if number != NOWHERE:
                    kept.append([source, f"{number:#x}", *names])
            page["items"] = kept
        return menu


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "addresses", type=pathlib.Path, help="addresses.json of check.py"
    )
    parser.add_argument(
        "directory", type=pathlib.Path, help="new directory for the results"
    )
    parser.add_argument(
        "--interface",
        type=pathlib.Path,
        default=needs.INTERFACE,
        help="sources (default: camera/x-e5)",
    )
    options, further = parser.parse_known_args()
    if options.directory.exists():
        parser.error(f"{options.directory} exists already")
    try:
        answers = Answers(json.loads(options.addresses.read_text()))
        if "--small-card" in further and not answers.id:
            raise Refused(
                "the small card carries the name that FujiMod has for the firmware; give it to check.py with --id"
            )
        translation = Translation(options.interface.resolve(), answers)
        translation.copy(options.directory / "sources")
    except Refused as error:
        shutil.rmtree(options.directory, ignore_errors=True)
        print(f"not built: {error}", file=sys.stderr)
        return 2
    command = [
        sys.executable,
        "-I",
        options.directory.resolve() / "sources" / "build.py",
        options.directory,
        *further,
    ]
    return subprocess.run(command, check=False).returncode


if __name__ == "__main__":
    sys.exit(main())
