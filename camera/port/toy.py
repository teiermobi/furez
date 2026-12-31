"""A small made-up firmware and a small interface for it, for test_port.py. Nothing in it comes from a camera.

The firmware is described by names: functions with their steps, data with its fields. build() puts everything into an
image like the one that image.py makes, wherever the layout says, and knows the address of every name. So a test can
change something, build the firmware again, and knows what check.py has to find.
"""

import copy
import json
import pathlib
import random
import struct
import textwrap
import zlib
from typing import Any, NamedTuple

import image

FRAME, RETURN = [0xA9BE7BFD, 0x910003FD], [0xA8C27BFD, 0xD65F03C0]
BARE_RETURN = 0xD65F03C0
PROGRAM, MODULE, OVERLAY, PICTURES, TEXTS, FREE = (
    0x1100000,
    0x1200000,
    0x1300000,
    0x200000,
    0x300000,
    0x2A0000,
)
TYPE, UNIT = 0x400000, 0x20000  # where the camera reads the type of the menu to
FLASH = 0x3000000  # what the load table names comes from there on
END = 0x1400000
TEXT, PICTURE, SMALL = 15, 13, 80  # types of drawing elements
HOOK = 0x2C364


class Data(NamedTuple):
    """Fields one after the other: an int of `size` bytes, bytes, or the name of something whose address goes there."""

    fields: list[Any]


def call(name: str) -> tuple[str, str]:
    return "call", name


def lead(name: str | int, offset: int = 0) -> tuple[str, str | int, int]:
    """Two instructions that form an address: of something, or a number."""
    return "lead", name, offset


def compare(number: int) -> int:
    return 0x7100001F | number << 10


def load(offset: int) -> int:
    """ldr w9, [x9, #offset]"""
    return 0xB9400129 | offset // 4 << 10


def move(number: int) -> int:
    """mov w2, #number"""
    return 0x52800002 | number << 5


def field(offset: int) -> int:
    """ldr x20, [x21, #offset]: a field of a structure that the function was given."""
    return 0xF94002B4 | offset // 8 << 10


def filler(source: random.Random, count: int) -> list[int]:
    """Instructions as they are in real code, all without addresses."""
    kinds = [
        lambda a, b, _: 0xAA0003E0 | b << 16 | a,  # mov x, x
        lambda a, b, n: 0x91000000 | n << 10 | b << 5 | a,  # add x, x, #
        lambda a, b, n: 0xF9400000 | n << 10 | b << 5 | a,  # ldr x, [x, #]
        lambda a, b, n: 0xB9000000 | n << 10 | b << 5 | a,  # str w, [x, #]
        lambda a, b, _: 0x2A000000 | b << 16 | a << 5 | a,  # orr w, w, w
    ]
    return [
        source.choice(kinds)(
            source.randrange(19, 28), source.randrange(19, 28), source.randrange(1, 60)
        )
        for _ in range(count)
    ]


class Toy:
    def __init__(self) -> None:
        source = random.Random(1)
        self.parts: dict[int, dict[str, Any]] = {PROGRAM: {}, MODULE: {}, OVERLAY: {}}
        # what a number of the first version is now, for texts, pictures and rows of the menu
        self.now = {
            "text": {n: n for n in range(60)},
            "image": {n: n for n in range(80)},
            "item": {n: n for n in range(40)},
        }
        self.room: dict[str, int] = {}  # more bytes before a name
        self.names: dict[str, list[tuple[int, str]]] = {
            "text": [(n, f"MSG_WORD_{n}") for n in range(60)],
            "item": [(n, f"UI_MENUCOM_ITEM_ROW_{n}") for n in range(40)],
            "page": [(n, f"UI_MENU_KIND_PAGE_{n}") for n in range(30)],
            "key": [(n, f"KEY_BUTTON_{n}") for n in range(1, 40)],
            "setting": [(n, f"UI_SETP_VALUE_{n}") for n in range(40)],
            "screen": [(n, f"UILIB_SUB_SCR_{n}") for n in range(40)],
        }
        self.english = [f"Word number {n}" for n in range(60)]
        self.german = [f"Wort Nummer {n}" for n in range(60)]
        self.pictures = [
            (16 + n % 5, 16, bytes(source.randrange(256) for _ in range(40)))
            for n in range(80)
        ]
        self.start = bytearray(b"\xff" * image.START_SIZE)
        self.start[:0x800] = bytes(source.randrange(256) for _ in range(0x800))
        self.start[0x800:0x2C800] = zlib.compress(b"setup").ljust(0x2C000, b"\xff")
        struct.pack_into("<I", self.start, HOOK, 0xD5033FDF)
        self.partitions = [
            4,
            5,
            0x29,
            0,
            7,
            3,
            2,
            9,
        ]  # of the flash, in units of 128 KB
        self.sets = [3, 11, 7, 7, 7, 2, 1]  # of type, also in 128 KB
        self.longest = 0x135000  # bytes of type in the second of them
        self.make_program(source)
        self.make_drawing(source)
        self.make_menu()
        self.make_names()

    def copy(self) -> "Toy":
        return copy.deepcopy(self)

    # What is in it

    def make_program(self, source: random.Random) -> None:
        """Functions that call each other and use the same data, so that there is something to compare."""
        for part, count in ((PROGRAM, 60), (MODULE, 60)):
            name = "f" if part == PROGRAM else "m"
            for n in range(count):
                steps: list[Any] = [*FRAME, *filler(source, source.randrange(6, 14))]
                for _ in range(3):
                    steps += [
                        call(f"{name}{source.randrange(count)}"),
                        *filler(source, source.randrange(2, 9)),
                    ]
                steps += [
                    lead(f"state{n % 12}", 4 * (n % 5)),
                    load(8),
                    lead(f"state{n * 7 % 12}"),
                    0xF9000009,
                ]
                steps += [
                    compare(source.randrange(0x100, 0x900)),
                    *filler(source, 4),
                    *RETURN,
                ]
                self.parts[part][f"{name}{n}"] = steps
        # what the interface takes over in the first part
        self.parts[PROGRAM]["f20"][2:2] = [call("f30")]
        self.parts[MODULE]["m5"][2:2] = [call("m9")]
        self.parts[MODULE]["m12"][2:2] = [field(0x40)]
        # numbers that stand in a function only: one in one instruction, one in two
        far = [lead("state5"), 0xF9400129, 0x91400000 | 0x74 << 10 | 9 << 5 | 9, load(0x1EC)]  # fmt: skip
        self.parts[PROGRAM]["check"] = [
            *FRAME, *filler(source, 5), move(0x6D4), *filler(source, 3), *far, *filler(source, 3), *RETURN,
        ]  # fmt: skip
        for n in range(12):
            words = [source.randrange(1, 1 << 31) for _ in range(16)]
            self.parts[PROGRAM if n % 2 else MODULE][f"state{n}"] = Data(words)

    def make_drawing(self, source: random.Random) -> None:
        part = self.parts[OVERLAY]
        part["draw"] = [
            0xD10103FF,
            0xA9037BFD,
            load(0x18),
            compare(TEXT),
            *filler(source, 9),
            compare(PICTURE),
            *filler(source, 7),
        ]
        part["draw"] += [
            compare(SMALL),
            *filler(source, 5),
            0xA9437BFD,
            0x910103FF,
            BARE_RETURN,
        ]
        for n in range(48):
            steps = [*FRAME, *filler(source, source.randrange(5, 12))]
            for place in (n, (n * 5 + 1) % 48):
                steps += [lead(f"element{place}"), call("draw"), *filler(source, 3)]
            steps += [
                lead("palette"),
                load(8),
                *filler(source, 3),
                lead("pictures"),
                0xF9400529,
                *RETURN,
            ]
            part[f"screen{n}"] = steps
        colors = [n << 16 | (255 - n) << 8 | n // 2 | 0x64000000 for n in range(64)]
        part["palette"] = Data(colors)
        for n in range(48):
            kind = (PICTURE, TEXT, SMALL)[n % 3]
            part[f"element{n}"] = ("element", kind, n, 10 + 7 * n % 300, 20 + n)

    def element(self, kind: int, shown: int, x: int, y: int) -> Data:
        row = bytearray(0x68)
        number = self.now["image" if kind == PICTURE else "text"][shown]
        struct.pack_into("<I", row, 8, number or 0)
        struct.pack_into("<I6H", row, 0x18, kind, x, y, x + 90, y + 30, 90, 30)
        row[0x48] = 3
        return Data([bytes(row)])

    def make_menu(self) -> None:
        self.pages: dict[str, dict[str, Any]] = {
            "root": {
                "number": 1,
                "kind": 0,
                "rows": [(1, "photo"), (2, "setup"), (3, "more")],
            },
            "photo": {
                "number": 2,
                "kind": 0,
                "rows": [(10, None), (11, "size"), (12, None), (13, "zoom")],
            },
            "size": {"number": 3, "kind": 5, "rows": [(20, None), (21, None)]},
            "zoom": {"number": 6, "kind": 5, "rows": [(22, None), (23, None)]},
            "setup": {
                "number": 4,
                "kind": 0,
                "rows": [(14, None), (15, None), (16, None)],
            },
            "more": {"number": 5, "kind": 0, "rows": [(17, None), (18, None)]},
        }
        self.parts[PROGRAM]["open_menu"] = [
            *FRAME, lead("page root"), 0xF9400008, lead("by number"), 0xF9400108, lead("by entry"), 0xF9400529,
            *[lead(f"page {name}") for name in self.pages], *RETURN,
        ]  # fmt: skip

    def menu_data(self) -> dict[str, Data]:
        """Pages with their rows and names, and the two tables that lead to the pages."""
        found = {}
        for name, page in self.pages.items():
            rows: list[Any] = []
            names: list[Any] = []
            for item, leads in page["rows"]:
                rows += [
                    self.number("item", item),
                    0,
                    f"page {leads}" if leads else bytes(8),
                ]
                text = self.number("text", item + 20 if isinstance(item, int) else item)
                names += [
                    bytes(8) + struct.pack("<4I", text, 0, text, 0) + bytes(0x60 - 24)
                ]
            found[f"rows {name}"] = Data([*rows, 0x7FFFFFFE, 0, bytes(8)])
            found[f"names {name}"] = Data(names)
            parent = {"root": bytes(8)}.get(name, "page root")
            head = struct.pack("<4I2I", page["number"], page["kind"], 10, 8, 0, 0)
            entry = struct.pack("<2I", page["number"], 0)
            found[f"page {name}"] = Data(
                [
                    head,
                    parent,
                    f"rows {name}",
                    f"names {name}",
                    entry,
                ]
            )
        by_number, by_entry = [], [bytes(8)]
        for name, page in sorted(self.pages.items(), key=lambda row: row[1]["number"]):
            by_number += [struct.pack("<Q", page["number"]), f"page {name}"]
            by_entry += [f"page {name}"]
        # the first row of the table has the number 0 and leads nowhere
        found["table"] = Data([struct.pack("<Q", 0)])
        found["by number"] = Data(["page root", *by_number, struct.pack("<Q", 0x5000)])
        found["by entry"] = Data(by_entry)
        return found

    def make_names(self) -> None:
        for kind in self.names:
            self.parts[PROGRAM][f"name of {kind}"] = ("names", kind)

    def flash_tables(self) -> Data:
        """What goes from the flash into memory: a program part, the sets of type and the texts. Then the partitions."""
        blocks = [(13, 0xE00000), *((count, TYPE) for count in self.sets)]
        blocks += [(3, TEXTS)] * 4
        rows = b""
        for count, address in blocks:
            rows += struct.pack("<3Q", FLASH + len(rows) * UNIT, count, address)
        first = 0
        rows += bytes(range(1, 65))
        for count in self.partitions:
            rows += struct.pack("<3I", count, first, 0)
            first += count
        return Data([rows])

    def used(self) -> list[int]:
        """How much of each 128 KB of the flash is not blank; only the second set of type counts."""
        first = FLASH // UNIT + 2 * 24
        return [
            min(max(self.longest - (at - first) * UNIT, 0), UNIT)
            if at >= first
            else UNIT
            for at in range(first + 24)
        ]

    # Changes, as an update brings them

    def insert(self, kind: str, at: int, name: str = "") -> None:
        """A new number; those from there on move up."""
        self.now[kind] = {
            ours: now + (now >= at) if now is not None else None
            for ours, now in self.now[kind].items()
        }
        if kind == "image":
            self.pictures.insert(at, (30, 30, bytes(range(at, at + 90))))
            return
        self.names[kind] = [
            (number + (number >= at), text) for number, text in self.names[kind]
        ]
        self.names[kind].insert(
            at, (at, {"text": "MSG_", "item": "UI_MENUCOM_ITEM_"}[kind] + name)
        )
        if kind == "text":
            self.english.insert(at, f"New {name}")
            self.german.insert(at, f"Neu {name}")

    def remove(self, kind: str, at: int) -> None:
        self.now[kind] = {
            ours: None if now in (at, None) else now - (now > at)
            for ours, now in self.now[kind].items()
        }
        lists: tuple[list[Any], ...] = (
            (self.pictures,) if kind == "image" else (self.english, self.german)
        )
        for one in lists:
            del one[at]
        if kind == "text":
            self.names[kind] = [
                (number - (number > at), name)
                for number, name in self.names[kind]
                if number != at
            ]

    def number(self, kind: str, what: int | str) -> int:
        """Of a text or a row: one of the first version by its number then, a new one by its name."""
        if isinstance(what, int):
            return self.now[kind][what]
        return next(
            number for number, name in self.names[kind] if name.endswith(f"_{what}")
        )

    def function(self, name: str) -> list[Any]:
        return next(things[name] for things in self.parts.values() if name in things)

    def remove_function(self, name: str) -> None:
        """What called it does something else instead."""
        for things in self.parts.values():
            things.pop(name, None)
            for steps in things.values():
                if isinstance(steps, list):
                    steps[:] = [
                        0xD503201F if step == call(name) else step for step in steps
                    ]

    # Building

    def build(self, path: pathlib.Path) -> dict[str, int]:
        """Writes the image and returns the address of every name."""
        symbols: dict[str, int] = {}
        contents = {}
        for part, things in self.parts.items():
            everything = {
                name: self.element(*thing[1:]) if thing[0] == "element" else thing
                for name, thing in things.items()
            }
            if part == PROGRAM:
                everything |= self.menu_data() | {"flash tables": self.flash_tables()}
            code = {
                name: self.steps(thing)
                for name, thing in everything.items()
                if not isinstance(thing, Data)
            }
            at, fresh = part + 0x40, {}
            for name, steps in code.items():
                if count := self.room.get(name, 0) // 4:
                    symbols[f"new {name}"] = at
                    fresh[f"new {name}"] = self.new_function(count)
                    at += 4 * count
                symbols[name] = at
                at += 4 * sum(
                    2 if isinstance(step, tuple) and step[0] == "lead" else 1
                    for step in steps
                )
            code |= fresh
            at = -(-at // 0x1000) * 0x1000
            data = {
                name: thing
                for name, thing in everything.items()
                if isinstance(thing, Data)
            }
            for rows in self.names.values() if part == PROGRAM else ():
                for _, text in rows:
                    data[text] = Data([text.encode() + bytes(8 - len(text) % 8)])
            for name, thing in data.items():
                at = -(-(at + self.room.get(name, 0)) // 8) * 8
                symbols[name] = at
                at += sum(self.size(field) for field in thing.fields)
            contents[part] = code, data, -(-at // 0x100) * 0x100
        tables = self.picture_part(symbols)
        directory: dict[str, Any] = {
            "parts": [{"name": "pictures", "address": PICTURES, "size": len(tables)}],
            "texts": {},
        }
        with path.open("wb") as file:
            file.seek(PICTURES)
            file.write(tables)
            for part, (code, data, end) in contents.items():
                file.seek(part)
                file.write(self.linked(part, end, code, data, symbols))
                directory["parts"].append(
                    {
                        "name": "program",
                        "address": part,
                        "size": end - part,
                    }
                )
            directory["start"] = {"at": END, "size": image.START_SIZE}
            directory["used"] = self.used()
            file.seek(END)
            file.write(self.start)
            for language, words in (("en", self.english), ("de", self.german)):
                block = self.text_block(words)
                directory["texts"][language] = {
                    "address": TEXTS,
                    "at": file.tell(),
                    "size": len(block),
                }
                file.write(block)
            tail = json.dumps(directory).encode()
            file.write(tail + struct.pack("<Q", len(tail)) + image.MAGIC)
        symbols |= {
            "end of program": contents[PROGRAM][2],
            "end of module": contents[MODULE][2],
            "end of overlay": contents[OVERLAY][2],
        }
        return symbols

    @staticmethod
    def size(field: Any) -> int:
        return (
            len(field)
            if isinstance(field, bytes)
            else 8
            if isinstance(field, str)
            else 4
        )

    @staticmethod
    def new_function(count: int) -> list[int]:
        """New code that takes up this many instructions."""
        source = random.Random(count)
        return (
            [*FRAME, *filler(source, count - 4), *RETURN]
            if count > 4
            else [0xD503201F] * count
        )

    def steps(self, thing: Any) -> list[Any]:
        """A function that turns a number into its name: a row of comparisons, then a place for each of them."""
        if thing[0] != "names":
            return thing
        rows = self.names[thing[1]]
        ends = [
            ("jump", len(rows) * 2 + 1 + 4 * place - 2 * place - 1)
            for place in range(len(rows))
        ]
        steps = [
            step
            for (number, _), end in zip(rows, ends, strict=True)
            for step in (compare(number), end)
        ]
        steps.append(BARE_RETURN)
        for _, name in rows:
            steps += [lead(name), 0xF9400000, BARE_RETURN]
        return steps

    def linked(
        self, part: int, end: int, code: dict, data: dict, symbols: dict[str, int]
    ) -> bytes:
        out = bytearray(end - part)
        for name, steps in code.items():
            at = symbols[name]
            for step in steps:
                words = (
                    [step]
                    if isinstance(step, int)
                    else self.instructions(step, at, symbols)
                )
                for word in words:
                    struct.pack_into("<I", out, at - part, word)
                    at += 4
        for name, thing in data.items():
            at = symbols[name] - part
            for field in thing.fields:
                if isinstance(field, str):
                    field = struct.pack("<Q", symbols[field])
                elif isinstance(field, int):
                    field = struct.pack("<I", field)
                out[at : at + len(field)] = field
                at += len(field)
        return bytes(out)

    @staticmethod
    def instructions(step: tuple, at: int, symbols: dict[str, int]) -> list[int]:
        if step[0] == "jump":  # b.eq, a number of instructions ahead
            return [0x54000000 | step[1] << 5]
        target = step[1] if isinstance(step[1], int) else symbols[step[1]]
        if step[0] == "call":
            return [0x94000000 | (target - at) // 4 & 0x3FFFFFF]
        target += step[2]
        pages = (target >> 12) - (at >> 12)
        return [
            0x90000009 | (pages & 3) << 29 | (pages >> 2 & 0x7FFFF) << 5,
            0x91000129 | (target & 0xFFF) << 10,
        ]

    def picture_part(self, symbols: dict[str, int]) -> bytes:
        table, content = b"", b""
        first = PICTURES + 16 * len(self.pictures) + 16
        for number, (width, height, drawing) in enumerate(self.pictures):
            symbols[f"picture {number}"] = first + len(content)
            table += struct.pack("<2HIQ", width, height, 1, first + len(content))
            content += (b"GVFF" + drawing).ljust(
                -(-(len(drawing) + 4) // 16) * 16, b"\0"
            )
        symbols["pictures"] = PICTURES
        return table + bytes(16) + content

    @staticmethod
    def text_block(words: list[str]) -> bytes:
        rows, lists, letters = b"", b"", b""
        lists_at = TEXTS + 16 * len(words)
        letters_at = lists_at + 16 * len(words)
        for text in words:
            rows += struct.pack("<2HIQ", 100, 1, 0, lists_at + len(lists))
            lists += struct.pack("<2Q", letters_at + len(letters), 0)
            letters += text.encode("utf-16le") + bytes(2)
        return rows + lists + letters + bytes(16)


# The interface


def interface(directory: pathlib.Path, toy: Toy, at: dict[str, int]) -> None:
    """Sources in the form of camera/x-e5 for the toy firmware."""
    (directory / "install").mkdir(parents=True)
    start = bytes(toy.start)
    page = {name: at[f"page {name}"] for name in toy.pages}
    rows = {name: (at[f"rows {name}"], at[f"names {name}"]) for name in toy.pages}
    files = {
        "build.py": f"""
            FREE_AREA = {FREE:#x}
            FREE_AREA_END = {TEXTS - 0x100:#x}
            KEY_LOG = {TEXTS - 0x180:#x}
            RESIDENT_END = {TEXTS:#x}
            CORE_SIZE, WORK_SIZE = 0x6400, 0x2200
            FONT_BLOCKS = {{"address": {at["flash tables"] + 2 * 24 + 8:#x}, "old": 11, "new": 10}}
            UNPACKED, UNPACKED_SIZE = {TYPE + 10 * UNIT:#x}, 0x20000
            SLOT, SLOT_SIZE = {TYPE + 7 * UNIT:#x}, 0x20000
            COPY0, COPY_SIZE = {TYPE + 0x11F000:#x}, 0x20000
            HOOK, STUB, BLOCK, STORE = {HOOK:#x}, 0x2C900, 0x2D000, 0x60000
            CONTINUE = {{"draw_continue": {at["draw"] + 4:#x}, "motion_firmware": {at["f30"]:#x}}}
            ENTRIES = [({at["draw"]:#x}, 0xD10103FF, "_start")]
            CALLS = [({at["f20"] + 8:#x}, {at["f30"]:#x}, "hook_motion")]
            LOADED = [({at["m9"]:#x}, 0xA9BE7BFD, "hook_module", False), ({at["m5"] + 8:#x}, {bl(at["m5"] + 8, at["m9"]):#x}, "hook_overlay", True)]
            POINTERS = []
            LIMITS = []
            PALETTES = ({at["palette"]:#x},)
            COLORS = [(5, 0x{5:02X}{250:02X}{2:02X}, 0xC9A86A)]
            FIRMWARE_ID = b"toy-1"
            PROGRAM = range({PROGRAM:#x}, {at["end of program"]:#x})
            MODULE = range({MODULE:#x}, {at["end of module"]:#x})
            OVERLAY = range({OVERLAY:#x}, {at["end of overlay"]:#x})
            """,
        "menu.py": f"""
            from typing import NamedTuple
            class Page(NamedTuple):
                address: int
                number: int
                kind: int
                parent: int
                items: int
                names: int
                entry: int
            ROOT = {page["root"]:#x}
            ROOT_ITEMS, ROOT_WORDS = {rows["root"][0]:#x}, 16
            SETUP = {page["setup"]:#x}
            PAGES = {{
                "photo": Page({page["photo"]:#x}, 0x2, 0, ROOT, {rows["photo"][0]:#x}, {rows["photo"][1]:#x}, 0x2),
                "setup": Page(SETUP, 0x4, 0, ROOT, {rows["setup"][0]:#x}, {rows["setup"][1]:#x}, 0x4),
                "more": Page({page["more"]:#x}, 0x5, 0, ROOT, {rows["more"][0]:#x}, {rows["more"][1]:#x}, 0x5),
            }}
            FIRST_PART = {{"photo": {page["photo"]:#x}}}
            SOURCES = {{"photo": FIRST_PART, "setup": {{"setup": SETUP}}, "screen": {{}}, "user": {{}}}}
            BY_NUMBER = {at["by number"]:#x}
            BY_ENTRY = {at["by entry"]:#x}
            def copied():
                return list(PAGES.values())
            """,
        "names.py": "",
        "images.py": f"""
            FIRST_CATEGORY = 0x46
            IMAGES = [("DOT", 0x44, 16, 16, b""), ("HOME", FIRST_CATEGORY, 16, 16, b""), ("NEXT", FIRST_CATEGORY + 1, 16, 16, b"")]
            REGISTER = "ImageEntry* t = (ImageEntry*){PICTURES:#x};"
            """,
        "icons.py": 'ICONS = {"flash": ([], (0x20, 0x21)), "timer": ([], (0x22,))}\n',
        "interface.ld": "SECTIONS { . = FREE_AREA; }\n",
        "parts.py": "SUMMED = (0, 0x6D4)\nANSWER_AT = 0x10\n",
        "entry.S": ".global hook_motion // the first one\n",
        "install/cards.py": f"""
            import build
            COPY0, COPY1, COPY_SIZE = build.COPY0, 0x13A0000, 0x20000
            SETUP_AT, SETUP_SIZE = 0x800, 0x2C000
            HEAD_SUM, STOCK_SUM = {zlib.crc32(start[:0x800]):#x}, {zlib.crc32(start[0x800:0x2C800]):#x}
            HOOK, OLD_WORD = build.HOOK, 0xD5033FDF
            STUB, TAIL, BLOCK, BLOCK_END, STORE = build.STUB, 0x2C840, build.BLOCK, 0x3FF00, build.STORE
            """,
        "install/install.c": f"""
            #include "page.h"
            #define installer ((int (*)(void)){at["f8"]:#x})
            """,
        "install/page.h": f"""
            #define flash_read ((int (*)(void)){at["f9"]:#x})
            """,
        "draw.c": f"""
            #include "install/page.h"
            #define STATE {at["state3"]:#x}
            #define SETTINGS {at["state7"]:#x}
            #define ANSWER_AT 16
            #define check_settings ((int (*)(void)){at["check"]:#x})
            #define LEAST_SIZE 1748
            #define POINTER (*(const u8* const volatile*){at["state5"]:#x})
            #define FROM_LIST(lr) ((lr) - {at["f11"]:#x} < {at["f17"] - at["f11"]:#x})  // from those functions
            #define BLOCKS(scene) ((scene) - 21u < 3)
            #define LISTED(a) (((a) >= {at["element31"]:#x} && (a) < {at["element33"]:#x}))
            #define FIRST_TURN 0xff000040  // four symbols
            #define VALUE() ((int (*)(void)){at["m12"]:#x}UL)()  // reads a value
            #define SCENE_MENU 0x15
            static int rule(Element* e, u64 a, u32 b, int what) {{
              if (a >= {at["element6"]:#x} && a < {at["element12"]:#x}) return VALUE();  // the bar
              if (e->type == 15 || e->type == 13) return *(u32*)(STATE + 8);
              if (b == 0x19 || b >= 0x1a && b <= 0x1e) return read_setting(0x11);
              if (what == 0x2d) e->image = TEXT(0x2e);
              if (e->image == 0x2a) e->image--;
              if (b - 0x11 < 6) return b & 7;
              if (b - 0x24 < 3) return image(e, 0x3b + b - 0x24);
              if (a >> 16 == {OVERLAY >> 16:#x}) return 0;  // all that is drawn
              if ((u32)(u64)e - {at["element20"]:#x} < {at["element30"] - at["element20"]:#x}) return 1;
              if (i->page->kind == 5) return 2;
              return *(u32*)({at["state4"]:#x}UL + 0x10);
            }}
            static int press(u32 event, u32 id) {{
              const u32 key = event & ~0xc00u, turn = id - FIRST_TURN;
              if (turn > 3 || id == 0x26) return POINTER[0x741ec];
              if (key != 7 && (key < 12 || key > 14)) return 0;
              return 1;
            }}
            static void sent(const u32* m, u32 pressed) {{
              if (pressed - 20 < 3 || m[0] == 24) press(!id ? 25 : rule(id) ? 26 : 27);
            }}
            """,
        "keyboard.h": """
            static const struct {
              u32 image;
              u16 first;
              u8 count;
            } KEYS[] = {{0x25, 'a', 3}, {0x29, '{', 1}};
            """,
        "names.json": json.dumps(
            {
                "menu": [{"first": "0x30", "names": ["one", "", "three", "four"]}],
                "tile": [],
                "info": [],
                "text": [{"first": "0x14", "names": ["twenty", "twenty-one"]}],
                "functions": [["0x3a", "0x32", "a function"]],
                "german": {},
                "german_text": {"Wort Nummer 7": "Sieben"},
                "german_hints": {"0x33": "ein Hinweis"},
                "english_hints": {"0x35": "a hint"},
            },
            indent=1,
        ),
        "menu.json": json.dumps(
            {
                "pages": {
                    "photo": {
                        "names": ["Foto", "Photo"],
                        "items": [
                            ["photo", "0xb", "Größe", "Size"],
                            ["photo", "0xc", "Zwölf", "Twelve"],
                        ],
                    },
                    "setup": {
                        "names": ["Setup", "Setup"],
                        "items": [["setup", "0xe", "Vierzehn", "Fourteen"]],
                    },
                }
            },
            indent=1,
            ensure_ascii=False,
        ),
    }
    for name, text in files.items():
        (directory / name).write_text(textwrap.dedent(text).lstrip("\n"))


def bl(at: int, target: int) -> int:
    return 0x94000000 | (target - at) // 4 & 0x3FFFFFF
