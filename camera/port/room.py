"""How much room is there for the interface, version 1.2?

  room.py XE5-112.ram [OTHER.ram ...]

It takes three places, and all three are found from the tables of the firmware itself:

- memory: the core and the words lie between the pictures and the texts of the menu.
- type: the rest lies behind the type of the menu: the packed second piece, an update from an app while it arrives, and
  the unpacked drawing code (SLOT, COPY0 and UNPACKED in build.py).
- flash: once it is installed, FUREZ.BIN lies in the blank end of the first part of the flash.

The load table has a row for each block that goes from the flash into memory: place in the flash, size in units of 128 KB,
address. The rows of the texts are known by their address; those right before them are the sets of type. Every language
uses one of the sets, and all of them go to the same address. So the memory behind a small set is free until somebody
chooses a language with a larger one. The partition table lies right behind the load table and says where the first part
of the flash ends.

Nothing here proves that a place is free: a camera may write there through an address that it works out or into a blank
part of its flash. What the program says about each place is counted; whether it is used only a camera can tell.
"""

import argparse
import array
import collections
import pathlib
import re
import struct
from types import ModuleType
from typing import Any, NamedTuple

from arm import Image

UNIT, PAGE = 0x20000, 0x1000
ROW = struct.Struct("<3Q")
# The words behind the core (.more in interface.ld). build.py does not say their size, only the finished interface has it;
# test_port.py builds one and compares.
WORDS = 0x9600
# Whose type each set is on the X-E5 1.12: read from the function that chooses it (needs.CHOOSER), seen in the emulator
SETS = (
    "Arabic, Persian and Hebrew",
    "traditional Chinese",
    "simplified Chinese",
    "Japanese",
    "Korean",
    "all languages with Latin, Greek or Cyrillic letters",
    "Thai",
)
MOST = 6  # addresses that the report names

Places = dict[int, list[int]]  # an address, and where it stands


class Set(NamedTuple):
    """The type of the menu for one group of languages."""

    row: int  # its place in the load table
    flash: int
    blocks: int
    address: int
    used: int | None  # bytes of type in these blocks, if the image says so

    @property
    def end(self) -> int:
        return self.address + self.blocks * UNIT


def needed(build: ModuleType) -> dict[str, int]:
    """What the interface takes of each place, by its build.py."""
    end = build.RESIDENT_END - build.FREE_AREA_END
    return {
        "memory": build.CORE_SIZE + WORDS + build.WORK_SIZE + end,
        "type": build.UNPACKED + build.UNPACKED_SIZE - build.SLOT,
        "flash": build.COPY_SIZE,
    }


def measure(one: Image) -> dict[str, Any]:
    """The three places in one firmware. What cannot be found is None."""
    parts = one.directory["parts"]
    texts = first_text(one)
    pictures = [
        part["address"] + part["size"] for part in parts if part["name"] == "pictures"
    ]
    memory = None
    if texts and pictures:
        memory = place(one, -(-max(pictures) // PAGE) * PAGE, texts)
    sets = type_sets(one)
    behind = None
    if len(sets) > 1:  # between the end of the largest set and that of all others
        *_, before, last = sorted(row.end for row in sets)
        behind = place(one, before, last)
    table = load_table(one, texts) if texts else None
    return {
        "memory": memory,
        "sets": [
            {
                "from": hex(row.address),
                "to": hex(row.end),
                "blocks": row.blocks,
                "used": row.used,
            }
            for row in sets
        ],
        "type": behind,
        "flash": blank_flash(one, table) if table else None,
    }


def first_text(one: Image) -> int | None:
    return one.directory["texts"].get("en", {}).get("address")


def place(one: Image, start: int, end: int) -> dict[str, Any]:
    code, numbers = mentions(one, start, end)
    return {
        "from": hex(start),
        "to": hex(end),
        "size": max(0, end - start),
        "code": written(code),
        "numbers": written(numbers),
    }


def written(places: Places) -> dict[str, list[str]]:
    return {
        hex(address): [hex(at) for at in places[address]] for address in sorted(places)
    }


# The tables


def load_table(one: Image, texts: int) -> tuple[int, int] | None:
    """The rows of the texts in the load table: the place of the first one, and of the end."""
    for start, end in one.parts:
        at = one.data.find(struct.pack("<Q", texts), start, end)
        while at >= 0:
            first = at - 16
            if first % 8 == 0 and is_row(one, first, texts):
                last = first
                while is_row(one, last, texts):
                    last += ROW.size
                if last - first > ROW.size:
                    return first, last
            at = one.data.find(struct.pack("<Q", texts), at + 1, end)
    return None


def is_row(one: Image, at: int, address: int | None = None) -> bool:
    if not one.holds(at, ROW.size):
        return False
    flash, count, to = ROW.unpack_from(one.data, at)
    return bool(
        flash
        and flash % UNIT == 0
        and 0 < count < 0x400
        and (to == address if address else to and to % PAGE == 0)
    )


def type_sets(one: Image) -> list[Set]:
    """The rows right before the texts that all go to one other address."""
    texts = first_text(one)
    table = load_table(one, texts) if texts else None
    sets: list[Set] = []
    at = table[0] - ROW.size if table else 0
    if not table or not is_row(one, at) or (address := one.long(at + 16)) == texts:
        return sets
    while is_row(one, at, address):
        flash, blocks, _ = ROW.unpack_from(one.data, at)
        sets.insert(0, Set(at, flash, blocks, address, used(one, flash, blocks)))
        at -= ROW.size
    return sets


def used(one: Image, flash: int, blocks: int) -> int | None:
    """Up to where a stretch of the flash is not blank. image.py has counted it for each 128 KB."""
    counts = one.directory.get("used", [])[flash // UNIT :][:blocks]
    if len(counts) < blocks:
        return None
    return max(
        (UNIT * at + count for at, count in enumerate(counts) if count), default=0
    )


def blank_flash(one: Image, table: tuple[int, int]) -> dict[str, Any] | None:
    """The first part of the flash, with the start-up code: its size, and where it is blank."""
    start = one.directory["start"]
    end = first_partition(one, table[1])
    if (
        not start or not end or start["size"] < end
    ):  # an older image has less of the flash
        return None
    content = one.data[start["at"] : start["at"] + end]
    blank: list[list[int]] = []
    for at in range(0, end, PAGE):
        if content[at : at + PAGE].strip(b"\xff"):
            continue
        if blank and blank[-1][1] == at:
            blank[-1][1] = at + PAGE
        else:
            blank.append([at, at + PAGE])
    first = blank[-1][0] if blank and blank[-1][1] == end else end
    return {
        "from": hex(first),
        "to": hex(end),
        "size": end - first,
        "blank": [
            {"from": hex(low), "to": hex(high), "size": high - low}
            for low, high in blank
        ],
    }


def first_partition(one: Image, behind: int) -> int | None:
    """Rows of three numbers: size and beginning in units of 128 KB, and a kind. Each begins where the one before ends."""
    rows = array.array("I", bytes(one.data[behind : behind + 0x2000]))
    for at in range(len(rows) - 24):
        size = rows[at]
        if rows[at + 1] or not 0 < size < 0x40:
            continue
        ends = 0
        for row in range(at, at + 24, 3):
            if rows[row + 1] != ends or rows[row] >= 0x1000:
                break
            ends += rows[row]
        else:
            return size * UNIT
    return None


# Who uses it


def mentions(one: Image, start: int, end: int) -> tuple[Places, Places]:
    """Addresses in this memory that the code forms, and eight bytes in the data that look like one but may be a size.

    A constant counts only if the code reads, writes or works on from there. The X-E5 has a hundred more, which it adds to
    something or gives to a function as the number of a message.
    """
    functions = set()
    for low, high in one.code:
        words = one.words[low]
        for found in re.finditer(
            rb"[\x90\xb0\xd0\xf0\x72\xf2]", one.data[low:high][3::4]
        ):
            at = low + 4 * found.start()
            word = words[found.start()]
            if word >> 24 in (0x72, 0xF2):
                near = start >> 16 <= (word >> 5 & 0xFFFF) <= end >> 16
            else:
                pages = (word >> 5 & 0x7FFFF) << 2 | word >> 29 & 3
                pages -= pages >> 20 << 21
                near = start <= (at & -PAGE) + pages * PAGE < end
            if near and (function := one.function_at(at)) is not None:
                functions.add(function)
    code: Places = collections.defaultdict(list)
    for function in sorted(functions):
        words, _ = one.content(function, one.end_of(function))
        for place, address in one.references(function, one.end_of(function)):
            if start <= address < end and words[place] >> 24 not in (0x72, 0xF2):
                code[address].append(function + 4 * place)
    numbers: Places = collections.defaultdict(list)
    upper = b"|".join(  # its third and fourth byte, and four that are zero
        re.escape(half.to_bytes(2, "little"))
        for half in range(start >> 16, (end - 1 >> 16) + 1)
    )
    for low, high in one.parts:
        for found in re.finditer(rb"(?=(?:%s)\0{4})" % upper, one.data[low:high]):
            at = low + found.start() - 2
            if at < low or at % 8 or one.in_code(at):
                continue
            if start <= (value := one.long(at)) < end and value % 8 == 0:
                numbers[value].append(at)
    return code, numbers


# For check.py


def verdict(size: int, one: dict[str, Any] | None) -> str:
    """`enough`, `too small` or `not found`."""
    if not one:
        return "not found"
    return "enough" if one["size"] >= size else "too small"


def compare(
    ours: Image, other: Image, build: ModuleType, chooser: str
) -> dict[str, Any]:
    """Both firmwares, and whether the other one chooses the type for a language in the same way (`same` or `moved`)."""
    here, there = measure(ours), measure(other)
    sizes = needed(build)
    return {
        "needed": sizes,
        "here": here,
        "there": there,
        "result": {name: verdict(size, there[name]) for name, size in sizes.items()},
        "left": build.FONT_BLOCKS["new"],  # blocks of the largest set of type
        "chooser": chooser,
    }


NAMES = {
    "memory": "Memory between the pictures and the texts",
    "type": "Memory behind the type of most languages",
    "flash": "Blank end of the first part of the flash, to install it",
}


def kilobytes(size: int) -> str:
    return f"{-(-size // 1024):,} KB"


def cell(one: dict[str, Any] | None) -> str:
    return f"{one['size'] // 1024:,} KB at `{one['from']}`" if one else "not found"


def report(data: dict[str, Any]) -> list[str]:
    """For report.md."""
    here, there = data["here"], data["there"]
    lines = [
        "## Room for version 1.2",
        "",
        "How large the places are that it takes. The single addresses in them count above, under Memory. That nothing else uses these",
        "places while the camera runs only a camera can tell.",
        "",
        "| Place | Needed | Here | There | |",
        "| --- | ---: | --- | --- | --- |",
    ]
    lines += [
        f"| {NAMES[name]} | {kilobytes(size)} | {cell(here[name])} | {cell(there[name])} | {data['result'][name]} |"
        for name, size in data["needed"].items()
    ]
    lines.append("")
    if there["sets"]:
        lines += type_of_languages(data)
    for name in ("memory", "type"):
        if one := there[name]:
            lines += [f"- {line}" for line in mentioned(NAMES[name], one)]
    return [*lines, ""]


def type_of_languages(data: dict[str, Any]) -> list[str]:
    """In which languages the camera writes over the place behind the type."""
    here, there = data["here"]["sets"], data["there"]["sets"]
    sizes = [row["blocks"] for row in there]
    if sizes != [row["blocks"] for row in here]:
        return [
            (
                f"- The {len(sizes)} sets of type have {', '.join(map(str, sizes))} blocks of 128 KB there. That is not as "
                "here, so look which languages write over the place behind the type."
            )
        ]
    largest = there[sizes.index(max(sizes))]
    number, left = sizes.index(max(sizes)), data["left"]
    lines = [
        (
            f"- The {len(sizes)} sets of type are as large as here. Only set {number} reaches the place behind the type. "
            "With this set an update from an app has no room, and the interface refuses it."
        )
    ]
    if data["chooser"] in ("same", "moved") and len(sizes) == len(SETS):
        lines.append(
            f"- The function that chooses the set for a language is the same there. So set {number} is that of {SETS[number]}."
        )
    else:
        lines.append(
            f"- The function that chooses the set for a language was not found unchanged there: look whose set {number} is."
        )
    if (size := largest["used"]) is not None:
        fits = size <= left * UNIT
        lines.append(
            f"- The type in set {number} has {kilobytes(size)} there. {left} blocks, {kilobytes(left * UNIT)}, are "
            + (
                "enough for it, so the last 128 KB are free in every language."
                if fits
                else "not enough."
            )
        )
    return lines


def mentioned(name: str, one: dict[str, Any]) -> list[str]:
    """`0x10e1000` at 3 places, ..."""
    lines = []
    for key, what in (
        ("code", "The program works with addresses in it"),
        (
            "numbers",
            "Its data has numbers that look like addresses in it, and may be sizes",
        ),
    ):
        if places := one[key]:
            most = sorted(places, key=lambda address: -len(places[address]))
            some = ", ".join(
                f"`{address}`"
                + (
                    f" ({len(places[address])} times)"
                    if len(places[address]) > 1
                    else ""
                )
                for address in most[:MOST]
            )
            more = f" and {len(most) - MOST} others" if len(most) > MOST else ""
            lines.append(f"{name}: {what}: {some}{more}.")
    return lines


def main() -> None:
    import needs  # it is only here that nobody has collected the sources already

    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("image", type=pathlib.Path, nargs="+", help="memory image")
    options = parser.parse_args()
    sizes = needed(needs.collect().build)
    for path in options.image:
        one = Image(path)
        one.analyse()
        found = measure(one)
        print(path.name)
        for name, title in NAMES.items():
            print(
                f"  {title:56} {cell(found[name]).replace('`', '')}, needed {kilobytes(sizes[name])}: "
                f"{verdict(sizes[name], found[name])}"
            )
            for line in (
                mentioned("", found[name]) if name != "flash" and found[name] else ()
            ):
                print(f"    {line.removeprefix(': ').replace('`', '')}")
        for row in found["sets"]:
            size = (
                "" if row["used"] is None else f", {kilobytes(row['used'])} of it used"
            )
            print(f"  type: {row['from']} to {row['to']}{size}")
        for row in found["flash"]["blank"] if found["flash"] else ():
            print(f"  blank in the flash: {row['from']} to {row['to']}")


if __name__ == "__main__":
    main()
