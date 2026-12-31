"""Collects from the sources of the interface everything in them that belongs to one firmware.

  needs.py [INTERFACE_DIRECTORY]

There is no list to keep up to date: the sources are read each time. A number counts as an address if it lies where the
firmware has its memory and is written as one (seven digits, or behind a cast to a pointer). The numbers of texts,
images, screens and rows of the menu look like any other number, so the place where they stand decides (NUMBERS below).
Numbers that only stand inside of a function of the firmware are known by their name in our sources (INSIDE).
What fits nowhere is counted and named, not passed over in silence.
"""

import ast
import bisect
import collections
import importlib
import json
import pathlib
import re
import sys
from collections.abc import Callable, Iterator
from types import ModuleType
from typing import NamedTuple

HERE = pathlib.Path(__file__).resolve().parent
INTERFACE = HERE.parent / "x-e5"
LOWEST, HIGHEST = 0x1000000, 0x10000000  # seven digits: an address of the firmware
# The feature of what only the cards need that write to the flash. They are for one firmware and never built for another.
INSTALLER = "install in the flash"

# The feature of a file; one that is not named here counts under its own name.
FEATURES = {
    "accent.h": "accent colour",
    "build.py": "build",
    "busy.h": "saving and cleaning",
    "bye.h": "goodbye",
    "change.h": "transitions",
    "core.c": "memory",
    "core.h": "drawing",
    "element.h": "drawing",
    "fade.h": "transitions",
    "film.h": "start picture and film simulations",
    "focus_area.h": "focus area",
    "frames.h": "focus frame",
    "grid.h": "access points",
    "icons.py": "icons",
    "images.py": "icons",
    "info.h": "information display",
    "interface.ld": "memory",
    "keyboard.h": "text entry",
    "list.h": "menu lists",
    "menu.c": "menu",
    "menu.json": "simple menu",
    "menu.py": "simple menu",
    "movie.h": "movie display",
    "movie_list.h": "movie display",
    "names.json": "words",
    "parts.py": "update from an app",
    "photo.h": "photo screen",
    "playback.h": "playback",
    "quick.h": "quick menu",
    "receive.c": "update from an app",
    "receive.h": "update from an app",
    "simple.h": "simple menu",
    "sliders.h": "value pages",
    "start.h": "start page",
    "text.c": "type",
    "toolkit.h": "drawing",
    "unpack.c": "memory",
    "update.h": "update from an app",
    "values.h": "words",
    "wheels.h": "wheels",
    "install/flash.h": "update from an app",
    "install/page.h": "update from an app",
}
# The feature of a hook (build.py), by a part of its symbol
HOOKS = {
    "focus_frame": "focus frame",
    "outline": "focus frame",
    "param": "type",
    "measure": "type",
    "render": "type",
    "present": "transitions",
    "motion": "transitions",
    "step": "transitions",
    "finish": "goodbye",
    "scene": "goodbye",
    "wheel": "saving and cleaning",
    "key": "keys",
    "planes": "start picture and film simulations",
    "write_register": "start picture and film simulations",
    "module": "small card",
    "overlay": "small card",
    "entry": "simple menu",
    "page": "simple menu",
    "category": "simple menu",
    "place": "simple menu",
    "origin": "simple menu",
    "search": "simple menu",
    "root_items": "simple menu",
    "grid": "access points",
    "settings": "update from an app",
    "PROGRAM": "small card",
    "MODULE": "small card",
    "OVERLAY": "small card",
}
HEX = r"0x[0-9a-fA-F]+"
SUM = re.compile(rf"\b({HEX})(?:UL|U|u)?((?:\s*\+\s*{HEX}(?:UL|U|u)?\b)*)")
CAST = re.compile(r"(?:\*\s*\)\s*\(?|\(u64\)\s*\(?|\bW(?:32|64)\()$")
# Where a small number stands, and what it is the number of. @ is the number.
NUMBERS = {
    "image": [
        r"\bb\s*(?:[<>=!]=|<|>|-|=)\s*@",
        r"\b@\s*\+\s*b\b",
        r"& 0xffffff\) - @",
        r"\bsymbol\s*(?:==|-)\s*@",
        r"\brate\s*(?:>=|-)\s*@",
        r"\bsize\s*-\s*@",
        r"image & 0xffffff\)\s*==\s*@",
        r"name\(NAMES_\w+,\s*@",
        r"value_name\(@",
        r"->image\s*=\s*@\s*\+(?![^}]{0,250}\bread_text\()",
        r"\(b >= 0x\w+ \? @ :",
        r"\(b >= 0x\w+ \? 0x\w+ : @",
        r"\| \(\w+ \? @ :",
        r"\| \(\w+ \? 0x\w+ : @",
        r"\bsymbol = @",
        r"UL \+ 16 \* @",
        r"== SETUP\s*\? @",
    ],
    "text": [
        r"\b(?:TEXT|LINES)\(@",
        r"\btext\s*[=!]=\s*@",
        r"\bline_element\([^()]*(?:, |: )@",
        r"\bwhat\s*==\s*@",
        r"\blabel\s*(?:!=|-)\s*@",
        r"\.(?:title|label)\s*=\s*@",
        r"_text\s*=\s*@",
        r"\?\s*@\s*:\s*busy_text",
        r"->image\s*[!=]=\s*@",
        r"->image\s*=\s*@\s*\+(?=[^}]{0,250}\bread_text\()",
    ],
    "count of texts": [
        r"(?:->image|\btext_id|\bid)\s*(?:<|>=|-)\s*@",
    ],
    "free text": [
        r"->image\s*(?:<|>=)\s*@",
        r"\bid\)?\s*[=!]=\s*@",
        r"return\s+@\s*\+\s*tn",
        r"_LABEL @",
    ],
    "count of images": [r"\b[bi]\s*(?:<|>=)\s*@"],
    "page form": [r"->kind\s*[=!]=\s*@", r"->more\[0\]\s*[=!]=\s*@"],
    "screen": [
        r"\bSCENE_\w+ @",
        r"\bscene\s*==\s*@",
        r"\bSCENE\s*==\s*@",
        r"\(scene\) - @(?=u? < \d)",
    ],
    "setting": [r"\b(?:read_setting|write_setting|SETTING)\(@", r"_SETTING @"],
    "item": [r"_(?:CATEGORY|ITEM) @", r"\{@,\s*(?:&menu_pages|PAGE|\w+_PAGE)"],
    "page": [r"number\s*\?\s*@", r"\.number\s*\?\s*@"],
    "key": [
        r"\b(?:t|key)\s*(?:[=!<>]=|<|>)\s*@",
        r"\b(?:press|tab_key|send_step)\((?:[^()]*[?:] )?@",
        r"\btab_key\(t == \d+ \? @",
        r"\bstep = t == @",
        r"\bpending\s*[=!]=\s*@",
        r"#define (?:BACK|\w+_KEY) @",
        r"\bqueue\[queued\+\+\] = @",
        # each of several, and behind a call as well: `press(!a ? 62 : b(c) ? 60 : 64)`
        r"\bpress\([^;?]*\? @",
        r"\bpress\([^;]*\? @(?= :)",
        r"\bpress\([^;]*: @(?=\))",
        r"\bm\[0\] [=!]= @",
        r"\bpressed - @(?= < \d)",
    ],
    "element type": [r"\btype\s*(?:[=!]=|=)\s*@", r"\bt\s*[=!]=\s*@"],
}
SHORT = ("key", "element type", "page form")  # these are written as one or two digits
# What the variables `t` and `key` are, by the last place that gives them a value
MEANING = {
    "t": re.compile(
        r"(?P<type>\bt = \(?e->type|\bint t = \(e->type|\bint t,)|(?P<key>\bt = ev\b|\bu32 t\)|\bt = queue)|(?P<other>\b(?:u32|int|char\*|u16\*|u8\*|s32|s64) t\b)"
    ),
    "key": re.compile(r"(?P<key>\bkey = event\b)|(?P<other>\bkey = )"),
}
# From here on a number is not a text of the firmware, and not an image.
FEWEST_TEXTS, FEWEST_IMAGES = 0x1300, 0x1200
ARROWS = range(0x2190, 0x2200)  # letters
FOLLOWING = 4  # numbers that have to follow a base such as `0x95d + i` if the sources do not say how many
# Numbers that stand nowhere but inside of a function of the firmware, by their name in our sources: that function, or a
# #define with its address
CHOOSER = 0x1450878  # gives the number of a set of type for a language (room.py)
INSIDE: dict[str, str | int] = {
    "LEAST_SIZE": "check_settings",
    "SUM_AT": "check_settings",
    "SUMMED": "check_settings",
    "GRID_STRING": "TEXT",
    "TRADITIONAL_CHINESE": CHOOSER,
}
# Places in a settings file. It begins this many bytes behind the beginning of the settings in memory
IN_THE_FILE = {"ANSWER_AT": "SETTINGS"}
FILE_BEGINS = 8
# Numbers from here on at the top of a Python file have to be known. These belong to ourselves, or to the cards alone
LARGE = 0x10000
OURS = (
    "COLORS",
    "UNPACKED_SIZE",
    "SLOT_SIZE",
    "COPY_SIZE",
    "PIECE_MARK",
    "BLOCK_MARK",
    "STORE_MARK",
    "NAME_MARK",
    "PART_MARK",
    "ANSWER_MARK",
    "LARGEST",
    "HOOK",
    "STUB",
    "BLOCK",
    "STORE",
)
WORDS = ("menu", "tile", "info", "text")  # names.json: lists of names from a number on
HINTS = ("german_hints", "english_hints")
OTHER_WORDS = ("functions", "german", "german_text")


class Need(NamedTuple):
    """One place in the sources that holds something of the firmware."""

    kind: str  # "address", "word" (the instruction or value that the firmware has there) or a key of NUMBERS
    value: int
    file: str
    line: int
    column: int
    length: (
        int  # of the number in the source; 0 = it is not written there but worked out
    )
    use: str
    feature: str
    last: int = 0  # of a range of numbers
    at: int = 0  # of a word: its address; of a field: that of its structure; of a sum: its first part
    role: str = ""  # of an address: what it is for, e.g. entry, call, boundary, free


class Group(NamedTuple):
    """`a >= first && a < end`: the templates of the elements that a rule of the interface is for."""

    first: int
    end: int
    file: str
    line: int
    feature: str


class Source:
    """A C file without its comments, and what the comments and the code around a place say about it."""

    def __init__(self, name: str, text: str) -> None:
        self.name, self.text = name, text
        self.starts = [0, *(found.end() for found in re.finditer("\n", text))]
        self.code = re.sub(r"//[^\n]*|/\*.*?\*/", self.blank, text, flags=re.S)

    @staticmethod
    def blank(found: re.Match) -> str:
        return re.sub(r"[^\n]", " ", found.group())

    def place(self, at: int) -> tuple[int, int]:
        line = bisect.bisect_right(self.starts, at)
        return line, at - self.starts[line - 1]

    def line(self, number: int) -> str:
        return self.text[self.starts[number - 1] :].split("\n", 1)[0]

    def use(self, at: int) -> str:
        """The name in a #define, the comment behind the line, or the line itself."""
        number, _ = self.place(at)
        line = first = self.line(number)
        while number > 1 and (before := self.line(number - 1)).endswith("\\"):
            number, first = number - 1, before
        words = []
        if found := re.match(r"\s*#define (\w+)", first):
            words.append(found[1])
        elif found := re.match(
            r"\s*(?:static |extern )*(?:const |volatile )*\w+ [*]*(\w+)\(", line
        ):
            words.append(found[1] + "()")
        if "//" in line:
            words.append(line.split("//", 1)[1].strip())
        elif "#define" not in first:  # what follows that is something else
            block = self.block(at)
            if "//" in block:
                words.append(block.split("//", 1)[1].split("\n")[0].strip())
        return ": ".join(words) or " ".join(line.split())[:90]

    def block(self, at: int) -> str:
        """The rest of the statement: up to its semicolon, or to the brace that closes it."""
        depth, end = 0, at
        while end < len(self.code):
            letter = self.code[end]
            if letter == "{":
                depth += 1
            elif letter == "}":
                depth -= 1
                if depth <= 0:
                    break
            elif letter == ";" and depth <= 0:
                break
            end += 1
        # with the comment behind it, but not with one that belongs to something else
        stop = self.text.find("\n", end)
        return self.text[at : stop if stop >= 0 else end]


def number(text: str) -> int:
    return int(re.sub(r"[uUlL]+$", "", text), 0)


def is_mask(value: int) -> bool:
    return value & (value + 1) == 0


class Collector:
    def __init__(self, directory: pathlib.Path) -> None:
        self.directory = directory
        self.needs: list[Need] = []
        # small numbers whose meaning is not known
        self.unclear: list[tuple[str, int, str]] = []
        self.constants: dict[str, int] = {}  # addresses by the name of their #define
        self.macros: dict[str, int] = {}  # the same for functions and pointers
        self.homes: dict[str, str] = {}  # the file in which a function is defined
        self.groups: list[Group] = []
        self.seen: set[tuple[str, int]] = set()  # numbers that are done, by their place
        self.digits: set[tuple[str, int]] = set()  # ranges whose last bits are read

    def run(self) -> "Collector":
        paths = [
            path
            for pattern in ("*.h", "*.c", "install/*.h", "install/*.c")
            for path in sorted(self.directory.glob(pattern))
            if ".generated." not in path.name
        ]
        sources = [Source(self.name(path), path.read_text()) for path in paths]
        # what lies beside the installer but is a part of the interface as well
        self.shared = {
            f"install/{name}"
            for source in sources
            if not source.name.startswith("install/")
            for name in re.findall(r'#include "install/(\w+\.h)"', source.text)
        }
        for source in sources:
            for found in re.finditer(
                r"^(?:static |inline )*[\w ]+[ *](\w+)\([^;{]*\)\s*\{",
                source.code,
                re.M,
            ):
                self.homes.setdefault(found[1], source.name)
            for found in re.finditer(rf"#define (\w+) ({HEX})\b", source.code):
                self.constants.setdefault(found[1], number(found[2]))
            for found in re.finditer(
                r"#define (\w+)[^\n]*?\)(0x[0-9a-f]{7})\b", source.code
            ):
                self.macros.setdefault(found[1], number(found[2]))
        self.macros |= self.constants
        for source in sources:
            self.addresses(source)
            self.inside(source)
            self.numbers(source, sources)
            self.element_groups(source)
        self.python()
        self.linker_script()
        self.cards()
        self.names()
        self.menu()
        self.needs.sort(key=lambda need: (need.file, need.line, need.column))
        return self

    def name(self, path: pathlib.Path) -> str:
        return path.relative_to(self.directory).as_posix()

    def feature_of(self, name: str) -> str:
        """Of a file."""
        if name.startswith("install/") and name not in self.shared:
            return INSTALLER
        return FEATURES.get(name, name)

    def feature(self, source: Source, at: int) -> str:
        """That of the file; in the big dispatch of menu.c that of the function that takes the part over."""
        own = self.feature_of(source.name)
        if source.name != "menu.c":
            return own
        code = Source.block(source, at)
        for called in re.findall(r"\breturn \(?(\w+)\(", code):
            home = self.homes.get(called)
            if (
                home
                and home != source.name
                and called not in ("box", "text", "image", "copy", "text_element")
            ):
                return FEATURES.get(home, home)
        for called in re.findall(r"\breturn \(?(\w+)\(", code):
            if "wheel" in called:
                return "wheels"
            if called in (
                "sliders",
                "steps",
                "grain",
                "white_balance",
                "movie_format",
                "flash",
                "level",
                "tracking",
            ):
                return "value pages"
        return own

    # C

    def addresses(self, source: Source) -> None:
        code = source.code
        for found in SUM.finditer(code):
            first, rest = found.groups()
            base = number(first)
            digits = len(first) - 2
            if digits == 7:
                if is_mask(base):
                    continue
            elif digits not in (5, 6) or not (
                CAST.search(code[: found.start()])
                or re.match("UL", code[found.end(1) :])
            ):
                continue
            if "base_char" in code[max(0, found.start() - 12) : found.start()]:
                continue
            if code[: found.start()].endswith("* "):  # the factor of a checksum
                continue
            steps = [number(step) for step in re.findall(HEX, rest)]
            end = found.end()
            # base + a structure's offset is one address; a size that is taken away again is not part of it
            if steps and re.match(r"\s*-", code[end:]):
                steps, end = (
                    [],
                    found.end(1) + len(re.match(r"[uUlL]*", code[found.end(1) :])[0]),
                )
            before = code[max(0, found.start() - 40) : found.start()]
            bound = re.search(
                r"[\w)] (?:<|>|<=|>=) (?:\([\w!]+ \? (?:0x\w+ : )?)?$", before
            )
            window = re.search(r"[\w)] - $", before)
            limit = re.match(rf"\s*<\s*({HEX})", code[end:]) if window else None
            role = (
                "unused"
                if self.only_for_the_emulator(code, found.start())
                else "boundary"
                if bound or limit
                else "sum"
                if steps
                else ""
            )
            self.seen.add((source.name, found.start()))
            self.add(
                source,
                found.start(),
                end,
                "address",
                base + sum(steps),
                base + 0x10000 if role == "unused" else 0,
                role,
                base if steps else 0,
            )
            if limit:
                self.seen.add((source.name, end + limit.start(1)))
                self.add(
                    source,
                    end + limit.start(1),
                    end + limit.end(1),
                    "address",
                    base + number(limit[1]),
                    role="length",
                    at=base,
                )
        # the upper half of an address: 64 KB of templates or of pages
        for found in re.finditer(r">> 16 == (0x[0-9a-f]{3,4})\b", code):
            base = number(found[1]) << 16
            self.seen.add((source.name, found.start(1)))
            self.add(
                source,
                found.start(),
                found.end(),
                "address",
                base,
                base + 0x10000,
                "window",
            )
            self.add(
                source,
                found.end(),
                found.end(),
                "address",
                base + 0x10000,
                role="window end",
                at=base,
            )
        # a named base plus a number, or plus one of two: a field of that structure
        for found in re.finditer(
            rf"\b([A-Z_]{{5,}}) \+ (?:({HEX}|\d+)\b|\(\w+ \? ({HEX}) : ({HEX})\))", code
        ):
            base = self.constants.get(found[1], 0)
            if not LOWEST <= base < HIGHEST:
                continue
            for group in (2, 3, 4):
                if found[group]:
                    self.seen.add((source.name, found.start(group)))
                    self.add(
                        source,
                        found.start(group),
                        found.end(group),
                        "address",
                        base + number(found[group]),
                        role="field",
                        at=base,
                    )
        # a named base that is taken away: how much of what lies behind it is meant
        for found in re.finditer(rf"\b\w+(?:\[\d\])? - ([A-Z_]+) < ({HEX})\b", code):
            base = self.constants.get(found[1], 0)
            if LOWEST <= base < HIGHEST:
                self.seen.add((source.name, found.start(2)))
                self.add(
                    source,
                    found.start(2),
                    found.end(2),
                    "address",
                    base + number(found[2]),
                    role="length",
                    at=base,
                )

    @staticmethod
    def only_for_the_emulator(code: str, at: int) -> bool:
        """Inside of `#ifdef ELEMENT_LOG`."""
        start = code.rfind("#ifdef ELEMENT_LOG", 0, at)
        return (
            start >= 0
            and code.find("#endif", start) > at
            and code.find("#else", start, at) < 0
        )

    def element_groups(self, source: Source) -> None:
        """Two values where the viewfinder has its own templates: `a >= (finder ? 0x... : 0x...)`."""
        one = rf"(?:\(\w+ \? )?({HEX})(?: : ({HEX})\))?"
        name = r"(?:\ba|\(a\))"
        for found in re.finditer(
            rf"{name} >= {one}\)? && \(?{name} < {one}", source.code
        ):
            first, second, end, other_end = (
                number(value) if value else 0 for value in found.groups()
            )
            line, _ = source.place(found.start())
            feature = self.feature(source, found.start())
            for start, stop in {(first, end), (second or first, other_end or end)}:
                self.groups.append(Group(start, stop, source.name, line, feature))
        for found in re.finditer(
            rf"(?:\ba|\(u32\)\(u64\)e) (?:- ({HEX}) < ({HEX})|>> 16 == ({HEX}))",
            source.code,
        ):
            start = number(found[1]) if found[1] else number(found[3]) << 16
            size = number(found[2]) if found[2] else 0x10000
            line, _ = source.place(found.start())
            feature = self.feature(source, found.start())
            self.groups.append(Group(start, start + size, source.name, line, feature))

    def inside(self, source: Source) -> None:
        """Numbers that only a function of the firmware knows, and places in a settings file."""
        for name, home in INSIDE.items():
            at = home if isinstance(home, int) else self.macros.get(home, 0)
            for found in re.finditer(rf"#define {name} ({HEX}|\d+)\b", source.code):
                self.seen.add((source.name, found.start(1)))
                value = number(found[1])
                self.add(source, *found.span(1), "constant", value, at=at)
        for name, home in IN_THE_FILE.items():
            for found in re.finditer(rf"#define {name} ({HEX}|\d+)\b", source.code):
                base = self.constants[home]
                value = base + FILE_BEGINS + number(found[1])
                self.seen.add((source.name, found.start(1)))
                self.add(
                    source,
                    *found.span(1),
                    "address",
                    value,
                    role="in the file",
                    at=base,
                )
        # behind a pointer of the firmware: the functions that use this pointer have the number, too
        for macro in re.finditer(
            r"#define (\w+) \(\*\([^()]*\*[^()]*\*\)(0x[0-9a-f]{7})\)", source.code
        ):
            for found in re.finditer(rf"\b{macro[1]}(?: \+ |\[)({HEX})\b", source.code):
                self.seen.add((source.name, found.start(1)))
                value, at = number(found[1]), number(macro[2])
                self.add(source, *found.span(1), "constant", value, at=at)

    def add(
        self,
        source: Source,
        start: int,
        end: int,
        kind: str,
        value: int,
        last: int = 0,
        role: str = "",
        at: int = 0,
    ) -> None:
        line, column = source.place(start)
        self.needs.append(
            Need(
                kind,
                value,
                source.name,
                line,
                column,
                end - start,
                source.use(start),
                self.feature(source, start),
                last,
                at,
                role,
            )
        )

    def numbers(self, source: Source, sources: list[Source]) -> None:
        """Small numbers by the place where they stand."""
        code = source.code
        spots: dict[int, tuple[int, str]] = {}  # start: end, kind
        literal = r"(0x[0-9a-fA-F]{2,4}|\d{2,3})(?=u?\b)(?!UL)"
        for kind, patterns in NUMBERS.items():
            for pattern in patterns:
                digits = r"(\d{1,2})\b" if kind in SHORT else literal
                for found in re.finditer(pattern.replace("@", digits), code):
                    if (
                        kind in SHORT
                        and (variable := re.match(r"(?:step = )?(t|key)\b", found[0]))
                        and self.meaning(code, found.start(), variable[1]) != kind
                    ):
                        continue
                    spots.setdefault(found.start(1), (found.end(1), kind))
        for found in re.finditer(r"(?<!\w)0xff00([0-9a-f]{4})\b", code):
            if number(found[0]) & 0xFFFF:
                spots.setdefault(found.start(), (found.end(), "image"))
        # lists of image numbers
        for found in re.finditer(
            r"\bconst u16 \w+(?:\[\w*\])+\s*=\s*(\{.*?\});", code, re.S
        ):
            for value in re.finditer(r"\b0x[0-9a-f]{3,4}\b", found[1]):
                spots.setdefault(
                    found.start(1) + value.start(),
                    (found.start(1) + value.end(), "image"),
                )
        # a name for a number counts as what the name is used for
        for found in re.finditer(r"#define (\w+) (0x[0-9a-fA-F]{2,4}|\d{2,3})\b", code):
            if found.start(2) in spots:
                continue
            for kind, patterns in NUMBERS.items():
                if kind not in SHORT and any(
                    re.search(p.replace("@", rf"{found[1]}\b"), one.code)
                    for one in sources
                    for p in patterns
                ):
                    spots[found.start(2)] = found.end(2), kind
                    break
        self.tables(source)
        self.steps(source, spots)
        spans = self.spans(source, spots, sources)
        for start, (end, kind) in sorted(spots.items()):
            written = code[start:end]
            value = number(written)
            if written.startswith("0xff00"):
                value &= 0xFFFF
            elif not written.startswith("0x") and kind not in (
                "screen",
                "setting",
                *SHORT,
            ):
                continue
            if (
                value < 0x10 and (kind not in SHORT or not value)
            ) or value >= 0xE000:  # letters of the menu's type
                continue
            if kind in ("image", "count of images"):
                if value >= FEWEST_TEXTS:
                    kind = "text"
                else:
                    kind = "count of images" if value == FEWEST_IMAGES else "image"
            elif (
                kind in ("text", "count of texts", "free text")
                and value >= FEWEST_TEXTS
            ):
                kind = "text" if kind == "text" else self.above_the_texts(value)
            elif kind in ("count of texts", "free text"):
                kind = "text"
            role = (
                "compared"
                if kind in ("image", "text")
                and re.search(r"[=!]=\s*$", code[max(0, start - 4) : start])
                else ""
            )
            first, last, how = (
                spans.get(start, (0, 0, ""))
                if kind in ("image", "text", "screen", "key")
                else (0, 0, "")
            )
            if how == "range end":
                self.add(source, start, end, kind, value, role=how, at=first)
            elif kind == "page form":
                more = "more" in code[max(0, start - 12) : start]
                self.add(source, start, end, kind, value, at=0xC if more else 4)
            else:
                self.add(source, start, end, kind, value, last, how or role)
        self.leftover(source, spots)

    @staticmethod
    def meaning(code: str, at: int, variable: str) -> str:
        """Whether the variable holds a key or the type of an element here."""
        given = list(MEANING[variable].finditer(code, max(0, at - 6000), at + 3))
        last = given[-1] if given else None
        return (
            {"type": "element type", "key": "key"}.get(last.lastgroup or "", "")
            if last
            else ""
        )

    @staticmethod
    def above_the_texts(value: int) -> str:
        return "count of texts" if value == 0x1379 else "free text"

    def tables(self, source: Source) -> None:
        """Rows that begin with the number of an image and end with a count (keyboard.h)."""
        for found in re.finditer(
            r"struct \{([^}]*)\} \w+\[\w*\] = \{(.*?)\};", source.code, re.S
        ):
            fields = re.findall(r"\b(\w+)\s*[,;]", found[1])
            if not fields or (fields[0], fields[-1]) != ("image", "count"):
                continue
            for row in re.finditer(rf"\{{({HEX}),.*?(\d+)\}}", found[2]):
                start, end = (found.start(2) + at for at in row.span(1))
                value, count = number(row[1]), number(row[2])
                last = value + count - 1 if count > 1 else 0
                role = "range" if last else "compared"
                self.add(source, start, end, "image", value, last, role)
                self.seen.add((source.name, start))

    def steps(self, source: Source, spots: dict[int, tuple[int, str]]) -> None:
        """`e->image--` behind `e->image == 0x4ba`: the number beside it is needed too, and nothing else names it."""
        code = source.code
        for found in re.finditer(r"\be->image(--|\+\+);", code):
            tests = [
                at for at in spots if found.start() - 400 < at < found.start()
                and code[:at].endswith("e->image == ")
            ]  # fmt: skip
            if not tests:
                self.not_clear(source, found.start(), found[0])
                continue
            end, kind = spots[max(tests)]
            value = number(code[max(tests) : end]) + (1 if found[1] == "++" else -1)
            self.add(source, found.start(), found.start(), kind, value, role="beside")

    def spans(
        self,
        source: Source,
        spots: dict[int, tuple[int, str]],
        sources: list[Source],
    ) -> dict[int, tuple[int, int, str]]:
        """Numbers that stand for several: by the place of each its first and its last one, and its role.

        `b >= X && b <= Y` and `b - X < N` are ranges. `b - X` and `X + b` are bases: what is added or taken away has to
        lead to the same there. Where a range is read by its last three bits (`b & 7`), these have to stay.
        """
        code = source.code
        found: dict[int, tuple[int, int, str]] = {}
        whole = []
        for match in re.finditer(rf"\bb >= ({HEX}) && b <= ({HEX})\b", code):
            first, last = number(match[1]), number(match[2])
            found[match.start(1)] = first, last, "range"
            found[match.start(2)] = first, last, "range end"
            whole.append((first, last))
        whole += [
            (number(match[1]), number(match[2]))
            for match in re.finditer(rf"\bb > ({HEX}) && b <= ({HEX})\b", code)
        ]
        for match in re.finditer(rf"[b)] - ({HEX}) ([<>]) ({HEX}|\d+)\b", code):
            first = number(match[1])
            last = first + number(match[3]) - (match[2] == "<")
            if match.start(1) in spots:
                found[match.start(1)] = first, last, "range"
                whole.append((first, last))
        for match in re.finditer(r"(?:\(scene\)|\bpressed) - (\d+)u? < (\d+)\b", code):
            first = number(match[1])
            found[match.start(1)] = first, first + number(match[2]) - 1, "range"
        for match in re.finditer(r"\((t|key) < (\d+) \|\| \1 > (\d+)\)", code):
            first, last = number(match[2]), number(match[3])
            found[match.start(2)] = first, last, "range"
            found[match.start(3)] = first, last, "range end"
        # `n = id - FIRST;` and then `n > 3`
        for match in re.finditer(
            r"\b(\w+) = \w+ - ([A-Z_]+);[^{}]*?\b\1 > (\d+)\b", code
        ):
            for macro in re.finditer(
                rf"#define {match[2]} (0xff00[0-9a-f]{{4}})\b", code
            ):
                first = number(macro[1]) & 0xFFFF
                found[macro.start(1)] = first, first + number(match[3]), "range"
        self.last_bits(source, sources, found)
        for match in re.finditer(
            rf"(?<!\* )\b({HEX}) \+ (?:\(\w+\) ?)?[a-z_]\w*(?: - ({HEX}))?", code
        ):
            if match.start(1) in spots:
                first = number(match[1])
                size = FOLLOWING - 1
                if match[2]:  # another name for what the range before it holds
                    base = number(match[2])
                    size = next((end - base for one, end in whole if one == base), size)
                found.setdefault(match.start(1), (first, first + size, "base"))
        for match in re.finditer(rf"\b(?:b|symbol|label|rate|size) - ({HEX})\b", code):
            first = number(match[1])
            if match.start(1) not in spots or any(
                one <= first <= last for one, last in whole
            ):
                continue
            last = next((end for one, end in whole if 0 < one - first <= 16), None)
            found.setdefault(
                match.start(1), (first, last or first + FOLLOWING - 1, "base")
            )
        return found

    def last_bits(
        self,
        source: Source,
        sources: list[Source],
        found: dict[int, tuple[int, int, str]],
    ) -> None:
        """`b & 7`: which range is meant stands before it, or in a #define that is used there."""
        code = source.code
        macros = {}  # name: the file and the place of the number
        for one in sources:
            for match in re.finditer(
                rf"#define (\w+)\(e\) .*& 0xffffff\) - ({HEX}) <", one.code
            ):
                macros[match[1]] = one.name, match.start(2)
        used = "|".join(rf"\b{name}\(" for name in macros) or "(?!)"
        test = re.compile(
            rf"(?P<macro>{used})|\bb - ({HEX}) [<>]|\bb (>> 4 == {HEX})\b"
        )
        halves = {
            match.start(1): False
            for match in re.finditer(rf"\bb (>> 4 == {HEX})", code)
        }
        for match in re.finditer(r"\b(?:b|e->image) & 7\b", code):
            tests = list(
                test.finditer(code, max(0, match.start() - 500), match.start())
            )
            if not tests:
                self.not_clear(source, match.start(), match[0])
            elif name := tests[-1]["macro"]:
                file, at = macros[name[:-1]]
                self.digits.add((file, at))
            elif tests[-1][3]:
                halves[tests[-1].start(3)] = True
            else:
                self.digits.add((source.name, tests[-1].start(2)))
        for at, (first, last, _) in found.items():
            if (source.name, at) in self.digits:
                found[at] = first, last, "digits"
        for start, digits in halves.items():
            end = re.compile(rf">> 4 == {HEX}").match(code, start).end()
            first = 16 * number(code[start + 8 : end])
            self.seen.add((source.name, start + 8))
            if digits:  # the numbers 1 to 7
                self.add(source, start, end, "image", first + 1, first + 7, "digits")
            else:
                self.add(source, start, end, "image", first, first + 15, "range")

    def not_clear(self, source: Source, at: int, what: str) -> None:
        line, _ = source.place(at)
        self.unclear.append(
            (
                source.name,
                line,
                f"{what} in {source.line(line).strip()[:80]}",
            )
        )

    def leftover(self, source: Source, spots: dict[int, tuple[int, str]]) -> None:
        """Numbers of three to five digits that no pattern knows. Letters, bits and sizes are known by their form."""
        for found in re.finditer(r"\b(0x[0-9a-fA-F]{3,5})[uUlL]*\b", source.code):
            value = number(found[1])
            before = source.code[max(0, found.start() - 14) : found.start()]
            if re.search(r"(?:\+ |UL \+ |- |[*] )$", before) or re.search(
                r"0x21, $|&& c == $", before
            ):  # offsets; a clock's
                continue
            if (
                found.start() in spots
                or (source.name, found.start()) in self.seen
                or value in ARROWS
                or is_mask(value)
                or value & (value - 1) == 0
                or value % 0x100 == 0
                or 0x10100 < value < 0x10200  # our own versions, 1.1.1 and on
            ):
                continue
            if 0xE000 <= value < 0xFA00 or value in (
                0x3000,
                0xCCCC,
            ):  # letters of the menu's type, a grey
                continue
            if "log_key" in source.code[max(0, found.start() - 30) : found.start()]:
                continue
            self.not_clear(source, found.start(), found[0])

    # Python

    def load(self, *names: str) -> list[ModuleType]:
        """Modules of this interface, even if those of another one with the same names are loaded."""
        directories = [self.directory, self.directory / "install"]
        own = {path.stem for one in directories for path in one.glob("*.py")}
        before = (
            list(sys.path),
            {name: sys.modules.pop(name) for name in own & sys.modules.keys()},
        )
        sys.path[:0] = map(str, directories)
        try:
            return [importlib.import_module(name) for name in names]
        finally:
            for name in own & sys.modules.keys():
                del sys.modules[name]
            sys.path[:] = before[0]
            sys.modules.update(before[1])

    def python(self) -> None:
        build, menu = self.load("build", "menu")
        self.build, self.menu_module = build, menu
        text = (self.directory / "build.py").read_text()
        places = Literals(text)
        comments = {}
        for line in (self.directory / "entry.S").read_text().split("\n"):
            if found := re.match(r"\.global (hook_\w+)\s*//\s*(.*)", line):
                comments[found[1]] = found[2]

        def put(
            kind: str,
            value: int,
            name: str,
            role: str,
            use: str = "",
            at: int = 0,
            last: int = 0,
            within: str = "",
            feature: str = "",
        ) -> None:
            line, column, length = places.take(value, within)
            feature = feature or next(
                (feature for part, feature in HOOKS.items() if part in name), "drawing"
            )
            self.needs.append(
                Need(
                    kind,
                    value,
                    "build.py",
                    line,
                    column,
                    length,
                    use or name,
                    feature,
                    last,
                    at,
                    role,
                )
            )

        self.memory(build, put)
        for name, address in build.CONTINUE.items():
            put("address", address, name, "continue")
        for address, word, name in build.ENTRIES:
            put(
                "address",
                address,
                name,
                "entry",
                f"{name}: {comments.get(name, 'draws every element')}",
            )
            put("word", word, name, "entry", at=address)
        for address, target, name in build.CALLS:
            put(
                "address",
                address,
                name,
                "call",
                f"{name}: {comments.get(name, '')}".rstrip(": "),
            )
            put("address", target, name, "target")
        for address, word, name, link in build.LOADED:
            put("address", address, name, "loaded", f"{name}: {comments.get(name, '')}")
            put("word", word, name, "loaded call" if link else "loaded", at=address)
        for address, word, _ in build.LIMITS:
            use = "settings_pieces: how large a piece over Bluetooth may be"
            put("address", address, "settings_pieces", "instruction", use)
            put("word", word, "settings_pieces", "instruction", at=address)
        for address, target, name, _ in build.POINTERS:
            if name == "root_items":
                put(
                    "address",
                    address,
                    name,
                    "pointer",
                    "root_items: the list of the categories",
                )
                put(
                    "address",
                    target,
                    name,
                    "target",
                    "the firmware's own list of the categories",
                )
        for place, address in enumerate(build.PALETTES):
            put(
                "address",
                address,
                "palette",
                "table",
                f"palette {place + 1} of the menu",
            )
        for number_, *stock, _ in build.COLORS:
            for place, color in enumerate(stock):
                line, column, length = places.take(color, "COLORS")
                self.needs.append(
                    Need(
                        "colour",
                        color,
                        "build.py",
                        line,
                        column,
                        length,
                        f"colour {number_} of palette {place + 1}",
                        "accent colour",
                        at=build.PALETTES[place] + 4 * number_,
                    )
                )
        for name in ("PROGRAM", "MODULE", "OVERLAY"):
            part = getattr(build, name)
            put(
                "address",
                part.start,
                name,
                "part start",
                f"{name}: a part of the program",
            )
            put(
                "address", part.stop, name, "part end", f"{name}: a part of the program"
            )
        self.unknown("build.py", places)
        self.menu_tables(menu)
        self.parts_of_an_update()
        self.pictures()

    @staticmethod
    def memory(build: ModuleType, put: Callable[..., None]) -> None:
        """build.py: where the interface lies in the memory of the camera, and how it gets the place behind the type."""
        for name, use in (
            ("FREE_AREA", "memory that the firmware does not use"),
            ("FREE_AREA_END", "end of what the core and the words may use"),
            ("KEY_LOG", "log of a --log build, at the end of the free area"),
            ("RESIDENT_END", "end of what the small card may use"),
        ):
            put(
                "address",
                getattr(build, name),
                name,
                "free",
                f"{name}: {use}",
                within=name,
                feature="memory",
            )
        blocks = build.FONT_BLOCKS
        use = "how many blocks of 128 KB the largest set of type has"
        name = "FONT_BLOCKS"
        put("address", blocks["address"], name, "type table", f"{name}: {use}", feature="memory")  # fmt: skip
        put("type blocks", blocks["old"], name, "", f"{name}: {use}", blocks["address"], within=name, feature="memory")  # fmt: skip
        for name, size, use in (
            ("SLOT", build.SLOT_SIZE, "the packed second piece"),
            ("COPY0", build.COPY_SIZE, "an update from an app, while it arrives"),
            ("UNPACKED", build.UNPACKED_SIZE, "the unpacked drawing code, type and icons"),
        ):  # fmt: skip
            address = getattr(build, name)
            put(
                "address",
                address,
                name,
                "type memory",
                f"{name}: {use}",
                last=address + size,
                within=name,
                feature="memory",
            )

    def unknown(self, name: str, places: "Literals") -> None:
        """Large numbers at the top of a Python file that nobody has asked for."""
        for line, value in places.left(OURS):
            self.unclear.append((name, line, f"{value:#x} at the top of the file"))

    def menu_tables(self, menu: ModuleType) -> None:
        places = Literals((self.directory / "menu.py").read_text())

        def put(kind: str, value: int, use: str, role: str = "", at: int = 0) -> None:
            line, column, length = places.take(value)
            self.needs.append(
                Need(
                    kind,
                    value,
                    "menu.py",
                    line,
                    column,
                    length,
                    use,
                    "simple menu",
                    at=at,
                    role=role,
                )
            )

        put(
            "address", menu.ROOT, "ROOT: the page whose rows are the categories", "page"
        )
        use = "the rows of that page"
        put("field", menu.ROOT_ITEMS, f"ROOT_ITEMS: {use}", "items", menu.ROOT)
        put("field", menu.ROOT_WORDS, f"ROOT_WORDS: size of {use}", "size", menu.ROOT)
        put("address", menu.SETUP, "SETUP: the page of that name", "page")
        for name, page in menu.PAGES.items():
            if page.address != menu.SETUP:
                put("address", page.address, f"page {name}", "page")
            for field in ("number", "items", "names", "entry"):
                put(
                    "field",
                    getattr(page, field),
                    f"page {name}: {field}",
                    field,
                    at=page.address,
                )
        for name, address in {
            **menu.FIRST_PART,
            **menu.SOURCES["setup"],
            **menu.SOURCES["screen"],
            **menu.SOURCES["user"],
        }.items():
            put("address", address, f"rows from {name}", "page")
        put(
            "address",
            menu.BY_NUMBER,
            "BY_NUMBER: table that leads from a number to a page",
            "table",
        )
        put(
            "address",
            menu.BY_ENTRY,
            "BY_ENTRY: table that leads from an entry to a page",
            "table",
        )
        self.unknown("menu.py", places)

    def parts_of_an_update(self) -> None:
        """parts.py makes the files that receive.c reads, so it has the same numbers."""
        path = self.directory / "parts.py"
        if not path.exists():
            return
        places = Literals(path.read_text())
        rows = [
            ("constant", value, name, home, "")
            for name, home in INSIDE.items()
            for value in places.of(name)
            if value
        ]
        rows += [
            ("address", value, name, home, "in the file")
            for name, home in IN_THE_FILE.items()
            for value in places.of(name)
        ]
        for kind, value, name, home, role in rows:
            line, column, length = places.take(value, name)
            at = home if isinstance(home, int) else self.macros[home]
            if role:
                value += at + FILE_BEGINS
            use, feature = f"{name}, as in receive.c", FEATURES[path.name]
            self.needs.append(
                Need(kind, value, path.name, line, column, length, use, feature, at=at, role=role)
            )  # fmt: skip
        self.unknown(path.name, places)

    def pictures(self) -> None:
        """images.py: C inside of Python, and the pictures of the firmware that ours replace."""
        text = (self.directory / "images.py").read_text()
        source = Source("images.py", re.sub(r"(?m)^(\s*)#", r"\1 ", text))
        for found in SUM.finditer(source.text):
            if len(found[1]) in (7, 8) and CAST.search(source.text[: found.start()]):
                self.add(
                    source,
                    found.start(),
                    found.end(1),
                    "address",
                    number(found[1]),
                    role="table",
                )
        places = Literals(text)
        module, icons = self.load("images", "icons")
        for name, value, *_ in module.IMAGES:
            line, column, length = places.take(value)
            role = "replaced"
            if not length and value != module.FIRST_CATEGORY:
                line = places.line_of("FIRST_CATEGORY")
            self.needs.append(
                Need(
                    "image",
                    value,
                    "images.py",
                    line,
                    column,
                    length,
                    f"becomes {name}",
                    "icons",
                    role=role,
                )
            )
        line, column, length = places.take(module.FIRST_CATEGORY)
        if length:
            count = sum(
                value >= module.FIRST_CATEGORY for _, value, *_ in module.IMAGES
            )
            self.needs.append(
                Need(
                    "image",
                    module.FIRST_CATEGORY,
                    "images.py",
                    line,
                    column,
                    length,
                    "FIRST_CATEGORY",
                    "icons",
                    module.FIRST_CATEGORY + count - 1,
                    role="replaced",
                )
            )
        drawn = Literals((self.directory / "icons.py").read_text())
        self.unknown("images.py", places)
        for name, (_, numbers) in icons.ICONS.items():
            for value in numbers:
                line, column, length = drawn.take(value)
                self.needs.append(
                    Need(
                        "image",
                        value,
                        "icons.py",
                        line,
                        column,
                        length,
                        f"icon {name}",
                        "icons",
                    )
                )

    def linker_script(self) -> None:
        text = (self.directory / "interface.ld").read_text()
        source = Source("interface.ld", text)
        for found in re.finditer(rf"(?:\. = |<= )({HEX})", source.code):
            self.add(source, *found.span(1), "address", number(found[1]), role="free")

    def cards(self) -> None:
        """install/cards.py: what the installer expects of the start-up code in the flash. Some of it is in build.py."""
        name = "install/cards.py"
        if not (self.directory / name).exists():
            return  # an interface that is only started from a card
        (cards,) = self.load("cards")
        files = {
            file: Literals((self.directory / file).read_text())
            for file in (name, "build.py")
        }
        size = cards.COPY_SIZE

        def put(
            kind: str, value: int, use: str, role: str, at: int = 0, last: int = 0
        ) -> None:
            file, line, column, length = name, 0, 0, 0
            for one, places in files.items():
                if not line:
                    file, (line, column, length) = one, places.take(value)
            self.needs.append(
                Need(
                    kind,
                    value,
                    file if line else name,
                    line,
                    column,
                    length,
                    use,
                    INSTALLER,
                    last,
                    at,
                    role,
                )
            )

        put(
            "start code",
            cards.HEAD_SUM,
            "checksum of the first 0x800 bytes of the flash",
            "sum",
            0,
            cards.SETUP_AT,
        )
        put(
            "start code",
            cards.STOCK_SUM,
            "checksum of the setup",
            "sum",
            cards.SETUP_AT,
            cards.SETUP_AT + cards.SETUP_SIZE,
        )
        put(
            "start code",
            cards.OLD_WORD,
            "the setup's instruction that becomes a branch",
            "word",
            cards.HOOK,
        )
        put(
            "start code",
            cards.STUB,
            "room for stub.S",
            "blank",
            cards.STUB,
            cards.TAIL + 0x400,
        )
        put(
            "start code",
            cards.BLOCK,
            "room for the starter and start.S",
            "blank",
            cards.BLOCK,
            cards.BLOCK_END,
        )
        put(
            "start code",
            cards.STORE,
            "room for the interface",
            "blank",
            cards.STORE,
            cards.STORE + size,
        )
        for copy in (cards.COPY0, cards.COPY1):
            put(
                "address",
                copy,
                "a place for FUREZ.BIN that nothing uses during the start",
                "unused",
                last=copy + size,
            )

    # Words and rows

    def names(self) -> None:
        path = self.directory / "names.json"
        text = path.read_text()
        words = json.loads(text)
        finder = Strings(text)

        def put(kind: str, value: int, written: str, use: str, at: int = 0) -> None:
            line, column, length = finder.take(written)
            self.needs.append(
                Need(
                    kind,
                    value,
                    "names.json",
                    line,
                    column,
                    length,
                    use,
                    "words",
                    at=at,
                    role="named",
                )
            )

        for key in words.keys() - {*WORDS, *HINTS, *OTHER_WORDS}:
            self.unclear.append(("names.json", 1, f"{key}: what its numbers are"))
        for key in WORDS:  # in the order of the file
            for row in words[key]:
                finder.take(row["first"])
                for place, name in enumerate(row["names"]):
                    if name:  # an empty one leaves the symbol alone
                        written = json.dumps(name, ensure_ascii=False)[1:-1]
                        put(
                            "text" if key == "text" else "image",
                            int(row["first"], 16) + place,
                            written,
                            f"{key}: {name!r}",
                        )
        for image, text_number, name in words["functions"]:
            put("image", int(image, 16), image, f"function {name}")
            put(
                "text",
                int(text_number, 16),
                text_number,
                f"function {name}",
                at=int(image, 16),
            )
        for key in HINTS:
            for text_number, hint in words.get(key, {}).items():
                put("text", int(text_number, 16), text_number, f"hint: {hint[:40]}")
        self.german: dict[str, str] = words["german_text"]

    def menu(self) -> None:
        text = (self.directory / "menu.json").read_text()
        finder = Strings(text)
        self.rows = []
        for key, page in json.loads(text)["pages"].items():
            for source, item, german, english in page["items"]:
                line, column, length = finder.take(item)
                self.rows.append((key, source, int(item, 16), german, english))
                self.needs.append(
                    Need(
                        "item",
                        int(item, 16),
                        "menu.json",
                        line,
                        column,
                        length,
                        f"{key}: {english}",
                        "simple menu",
                        at=self.menu_module.SOURCES[key][source],
                    )
                )


class Literals:
    """The numbers of a Python file in their order; take() gives the place of the next one with a value."""

    def __init__(self, text: str) -> None:
        self.places: dict[int, list[tuple[int, int, int]]] = collections.defaultdict(
            list
        )
        # by the name that gets it: beginning and end of an expression at the top of the file
        self.names: dict[str, tuple[tuple[int, int], tuple[int, int]]] = {}
        tree = ast.parse(text)
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and type(node.value) is int:
                self.places[node.value].append(
                    (
                        node.lineno,
                        node.col_offset,
                        (node.end_col_offset or 0) - node.col_offset,
                    )
                )
        for node in tree.body:
            if not isinstance(node, ast.Assign):
                continue
            targets, value = node.targets[0], node.value
            pairs = [(targets, value)]
            if isinstance(targets, ast.Tuple) and isinstance(value, ast.Tuple):
                pairs = list(zip(targets.elts, value.elts, strict=True))
            for target, one in pairs:
                if isinstance(target, ast.Name):
                    end = one.end_lineno or 0, one.end_col_offset or 0
                    self.names[target.id] = (one.lineno, one.col_offset), end
        for places in self.places.values():
            places.sort()
        self.last: dict[tuple[int, str], tuple[int, int, int]] = {}

    def inside(self, place: tuple[int, int, int], name: str) -> bool:
        first, end = self.names.get(name, ((0, 0), (0, 0)))
        return first <= place[:2] < end

    def take(self, value: int, name: str = "") -> tuple[int, int, int]:
        """The next one, or the next in what `name` gets. The last one stands for all further uses, which are not
        written again (length 0)."""
        for place in self.places[value]:
            if not name or self.inside(place, name):
                self.places[value].remove(place)
                self.last[value, name] = place
                return place
        line, column, _ = self.last.get((value, name), (0, 0, 0))
        return line, column, 0

    def of(self, name: str) -> list[int]:
        """The numbers in what a name gets."""
        rows = [(place, value) for value, places in self.places.items() for place in places]  # fmt: skip
        return [value for place, value in sorted(rows) if self.inside(place, name)]

    def left(self, names: tuple[str, ...]) -> list[tuple[int, int]]:
        """Large numbers at the top of the file that nobody took, but for those of these names."""
        return sorted(
            (place[0], value)
            for value, places in self.places.items()
            for place in places
            if value >= LARGE
            and any(self.inside(place, name) for name in self.names)
            and not any(self.inside(place, name) for name in names)
        )

    def line_of(self, name: str) -> int:
        return self.names.get(name, ((0, 0), (0, 0)))[0][0]


class Strings:
    """The strings of a JSON file in their order."""

    def __init__(self, text: str) -> None:
        self.starts = [0, *(found.end() for found in re.finditer("\n", text))]
        self.places: dict[str, list[int]] = collections.defaultdict(list)
        for found in re.finditer(r'"((?:[^"\\]|\\.)*)"', text):
            self.places[found[1]].append(found.start(1))

    def take(self, value: str) -> tuple[int, int, int]:
        if not self.places[value]:
            return 0, 0, 0
        at = self.places[value].pop(0)
        line = bisect.bisect_right(self.starts, at)
        return line, at - self.starts[line - 1], len(value)


def collect(directory: pathlib.Path = INTERFACE) -> Collector:
    return Collector(directory).run()


def shown(found: Collector) -> Iterator[str]:
    for need in found.needs:
        last = f" to {need.last:#x}" if need.last else ""
        yield f"{need.file}:{need.line}: {need.kind} {need.value:#x}{last} [{need.feature}] {need.use}"
    yield f"{len(found.needs)} places"
    for file, line, what in found.unclear:
        yield f"{file}:{line}: not clear: {what}"


def main() -> None:
    for line in shown(
        collect(pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else INTERFACE)
    ):
        print(line)


if __name__ == "__main__":
    main()
