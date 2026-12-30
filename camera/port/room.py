"""How much room is there for version 1.2 of the interface?

  room.py XE5-112.ram [OTHER.ram ...]

Version 1.1 has to fit between the pictures and the texts of the menu. Version 1.2 puts only a small part there. The rest
is unpacked into the memory behind the type of the menu, and its file goes into the blank end of the first part of the flash.
All three places are found from the tables of the firmware itself:

- the load table has a row for each block that goes from the flash into memory: place in the flash, size in units of
  128 KB, address. The rows of the texts are known by their address; those right before them are the sets of type.
- the partition table lies right behind it and says where the first part of the flash ends.

Every language uses one of the sets of type, and all of them go to the same address. So the memory behind a small set is
free only as long as nobody chooses a language with a large one, such as Japanese.

Nothing here proves that a place is free: a camera may write there through an address that it works out or into a blank
part of its flash. What the program says about each place is counted; whether it is used only a camera can tell.
"""

import argparse
import array
import collections
import pathlib
import re
import struct
from typing import Any

from arm import Image

UNIT, PAGE = 0x20000, 0x1000
ROW = struct.Struct("<3Q")
# As planned on 30 December 2026. When 1.2 is finished, these have to follow its build.py.
CORE = 0x6400  # what stays between the pictures and the texts
UNPACKED = 0x100000  # reserved for the unpacked program
PIECE = 0x20000  # and for its packed copy
FILE = 0x20000  # FUREZ.BIN in the flash
NEEDED = {"memory": CORE, "gap": UNPACKED + PIECE, "flash": FILE}
# Whose type each set is on the X-E5 1.12, seen in the emulator; this function chooses it.
SETS = (
    "Arabic, Persian and Hebrew",
    "Traditional Chinese",
    "Simplified Chinese",
    "Japanese",
    "Korean",
    "all languages with Latin, Greek or Cyrillic letters",
    "Thai",
)
LATIN = 5
CHOOSER = 0x1450878
MOST = 6  # addresses that the report names

Places = dict[int, list[int]]  # an address, and where it stands


def measure(one: Image) -> dict[str, Any]:
    """The three places in one firmware. What cannot be found is None."""
    parts = one.directory["parts"]
    texts = one.directory["texts"].get("en", {}).get("address")
    pictures = [
        part["address"] + part["size"] for part in parts if part["name"] == "pictures"
    ]
    memory = None
    if texts and pictures:
        memory = place(one, -(-max(pictures) // PAGE) * PAGE, texts)
    table = load_table(one, texts) if texts else None
    sets = type_sets(one, table, texts) if table else []
    gap = None
    if len(sets) > LATIN:
        ends = [int(row["to"], 16) for row in sets]
        gap = place(one, ends[LATIN], max(ends))
    return {
        "memory": memory,
        "sets": sets,
        "gap": gap,
        "flash": blank_flash(one, table) if table else None,
    }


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


def type_sets(one: Image, table: tuple[int, int], texts: int) -> list[dict[str, Any]]:
    """The rows right before the texts that all go to one other address."""
    sets: list[dict[str, Any]] = []
    at = table[0] - ROW.size
    if not is_row(one, at) or (address := one.long(at + 16)) == texts:
        return sets
    while is_row(one, at, address):
        count = one.long(at + 8)
        end = address + count * UNIT
        sets.insert(0, {"from": hex(address), "to": hex(end), "parts": count})
        at -= ROW.size
    return sets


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


def verdict(name: str, found: dict[str, Any]) -> str:
    """`enough`, `too small` or `not found`."""
    if not (one := found[name]):
        return "not found"
    return "enough" if one["size"] >= NEEDED[name] else "too small"


def compare(ours: Image, other: Image, chooser: str) -> dict[str, Any]:
    """Both firmwares, and whether the other one chooses the type for a language in the same way."""
    here, there = measure(ours), measure(other)
    return {
        "needed": NEEDED,
        "here": here,
        "there": there,
        "result": {name: verdict(name, there) for name in NEEDED},
        "chooser": chooser,
    }


NAMES = {
    "memory": "Memory between the pictures and the texts",
    "gap": "Memory behind the type of the menu",
    "flash": "Blank end of the first part of the flash",
}


def kilobytes(size: int) -> str:
    return f"{size // 1024:,} KB"


def cell(found: dict[str, Any], name: str) -> str:
    one = found[name]
    return f"{kilobytes(one['size'])} at `{one['from']}`" if one else "not found"


def report(data: dict[str, Any]) -> list[str]:
    """For report.md."""
    here, there = data["here"], data["there"]
    lines = [
        "## Room for version 1.2",
        "",
        "Version 1.2 will need three places. This says how large they are, not that nothing else uses them; it does not count above.",
        "",
        "| Place | 1.2 needs | Here | There | |",
        "| --- | ---: | --- | --- | --- |",
    ]
    lines += [
        f"| {NAMES[name]} | {kilobytes(NEEDED[name])} | {cell(here, name)} | {cell(there, name)} | {data['result'][name]} |"
        for name in NEEDED
    ]
    lines.append("")
    if there["gap"]:
        lines += type_of_languages(there, data["chooser"])
    whole = NEEDED["memory"] + NEEDED["gap"]
    if there["memory"] and there["memory"]["size"] >= whole:
        lines.append(
            f"- All of version 1.2 ({kilobytes(whole)}) would fit between the pictures and the texts there, whatever the language."
        )
    for name in ("memory", "gap"):
        if one := there[name]:
            lines += [f"- {line}" for line in mentioned(NAMES[name], one)]
    return [*lines, ""]


def type_of_languages(found: dict[str, Any], chooser: str) -> list[str]:
    """Which languages write over the gap."""
    start, sets = int(found["gap"]["from"], 16), found["sets"]
    large = [number for number, row in enumerate(sets) if int(row["to"], 16) > start]
    lines = [
        f"- The camera reads the type of the menu to `{sets[0]['from']}`, one of {len(sets)} sets for each language, and the place behind it "
        f"begins where set {LATIN} ends. **A language with a larger set writes over it:** {', '.join(map(str, large))}."
    ]
    if chooser in ("same", "moved") and len(sets) == len(SETS):
        lines.append(
            f"- The function that chooses the set is the same there. So these are {'; '.join(SETS[number] for number in large)}."
        )
    else:
        lines.append(
            f"- The function that chooses the set (`{CHOOSER:#x}` here) was not found unchanged there: look which set each language has."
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
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("image", type=pathlib.Path, nargs="+", help="memory image")
    print(
        f"needed: {', '.join(f'{name} {kilobytes(size)}' for name, size in NEEDED.items())}"
    )
    for path in parser.parse_args().image:
        one = Image(path)
        one.analyse()
        found = measure(one)
        print(path.name)
        for name, title in NAMES.items():
            print(
                f"  {title:42} {cell(found, name).replace('`', '')}: {verdict(name, found)}"
            )
            for line in (
                mentioned("", found[name]) if name != "flash" and found[name] else ()
            ):
                print(f"    {line.removeprefix(': ').replace('`', '')}")
        print(
            "  type:",
            ", ".join(f"{row['from']} to {row['to']}" for row in found["sets"]),
        )
        for row in found["flash"]["blank"] if found["flash"] else ():
            print(f"  blank in the flash: {row['from']} to {row['to']}")


if __name__ == "__main__":
    main()
