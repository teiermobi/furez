"""Makes the memory image of a camera from Fujifilm's own update file.

  image.py FWUP0036.DAT XE5-112.ram

The image is what the camera has in memory after its start: a byte of the file at 0x1234 is the byte at address 0x1234.
Behind the memory lie the first part of the flash with the start-up code, the menu texts in English and German, which the
camera reads from its flash only when it needs them, and a list of what the file contains, also how much of each 128 KB of
the flash is used. check.py compares two such images.

The update file is the flash of the camera with every bit inverted. Some parts of it are packed (a byte below 0x80 is
the number of bytes to copy, otherwise two bytes give a distance and a length). Where a part belongs is not taken from a
list of known cameras but worked out from the part itself, so that this also works for a new firmware:

- a program part names its address in its first words,
- the screens (drawing code) lie where the calls into them hit the beginnings of functions,
- the pictures lie where the addresses in their own table hit the beginnings of pictures.

It holds Fujifilm's firmware: keep it to yourself.
"""

import argparse
import collections
import json
import pathlib
import re
import struct
from typing import NamedTuple

# Kind of the file: where the flash begins. Kind 6 begins at one of two places.
PAYLOAD = {4: 0x25C, 5: 0x268, 7: 0x2BC, 8: 0x2BC}
XP5_SETUP = bytes(4) + b"\xff" * 4 + b"\x55" * 4 + b"\xaa" * 4
# Page size and method in the head of a packed part
PACKED = struct.pack("<2I", 0x4000, 4)
PAGE = 0x1000
# Parts above this address are pictures for the display hardware.
MEMORY = 0x10000000
# Of the flash: the start-up code and the blank room behind it, where install/ puts its parts. The first part of the flash
# has 512 or 768 KB (see room.py).
START_SIZE = 0x100000
UNIT = 0x20000  # of the flash
MAGIC = b"FUREZRAM"
# A word that only this language has
LANGUAGES = {"en": "SELF-TIMER", "de": "SELBSTAUSL"}


class Part(NamedTuple):
    name: str
    address: int
    size: int


def flash_of(update: bytes) -> bytes:
    """The flash as the camera has it."""
    kind = int.from_bytes(update[:4], "little")
    if kind == 6:
        start = 0x274 if update[0x274:0x284] == XP5_SETUP else 0x27C
    elif kind in PAYLOAD:
        start = PAYLOAD[kind]
    else:
        raise SystemExit("this is not an update file of a Fujifilm camera")
    size = len(update) - start
    inverted = int.from_bytes(update[start:], "little") ^ ((1 << 8 * size) - 1)
    return inverted.to_bytes(size, "little")


def unpack(flash: bytes, at: int) -> bytes:
    """A packed part: its size, its packed size, the pages, 0x4000, 4, then the stream."""
    size, packed = struct.unpack_from("<2I", flash, at)
    source = flash[at + 20 : at + packed]
    out = bytearray()
    place, end = 0, len(source)
    while place < end:
        head = source[place]
        if head < 0x80:
            out += source[place + 1 : place + 1 + head]
            place += head + 1
            continue
        tail = source[place + 1]
        place += 2
        distance, length = (head & 0x7F) << 4 | tail >> 4, tail & 15
        start = len(out) - distance
        if distance <= 0 or start < 0:
            raise ValueError("a copy from before the beginning")
        if distance >= length:
            out += out[start : start + length]
        else:
            out += (out[start:] * (length // distance + 1))[:length]
    if len(out) != size:
        raise ValueError(f"{len(out)} bytes instead of {size}")
    return bytes(out)


def packed_parts(flash: bytes) -> list[tuple[int, bytes]]:
    parts = []
    at = flash.find(PACKED)
    while at >= 0:
        head = at - 12
        after = at + 4
        if head >= 0:
            size, packed, pages = struct.unpack_from("<3I", flash, head)
            if (
                size
                and 20 < packed <= len(flash) - head
                and pages == -(-packed // 0x4000)
            ):
                try:
                    parts.append((head, unpack(flash, head)))
                    after = head + packed
                except (ValueError, IndexError):
                    pass
        at = flash.find(PACKED, after)
    return parts


def program_head(content: bytes, at: int = 0) -> tuple[int, int] | None:
    """Address and size of a program part, from its first words: 0, address, size, entry, ..., 0xaaaaffff."""
    if len(content) < at + 64:
        return None
    zero, address, size, entry, *_, mark = struct.unpack_from("<8Q", content, at)
    if zero == 0 and mark == 0xAAAAFFFF and address <= entry < address + size:
        return address, size
    return None


def raw_programs(flash: bytes) -> list[tuple[int, int, int]]:
    """Program parts that are not packed: place in the flash, address, size."""
    found = []
    mark = struct.pack("<Q", 0xAAAAFFFF)
    at = flash.find(mark)
    while at >= 0:
        if at >= 56 and (head := program_head(flash, at - 56)):
            found.append((at - 56, *head))
        at = flash.find(mark, at + 8)
    return found


def call_targets(content: bytes, address: int) -> list[int]:
    """Targets of the calls (bl) in a part."""
    top = content[3::4]
    targets = []
    for found in re.finditer(rb"[\x94-\x97]", top):
        at = 4 * found.start()
        offset = int.from_bytes(content[at : at + 4], "little") & 0x3FFFFFF
        offset -= (offset >> 25) << 26
        targets.append(address + at + 4 * offset)
    return targets


def screens_address(content: bytes, programs: list[tuple[int, bytes]]) -> int | None:
    """Where the calls of the programs hit the beginnings of functions in this part."""
    ends = [(address, address + len(code)) for address, code in programs]
    begins = collections.defaultdict(list)  # by the last 12 bits of their place
    for found in re.finditer(rb"\xfd[\x7b][\xa9-\xba\x80-\xbf]\xa9", content):
        if found.start() % 4 == 0:
            begins[found.start() % PAGE].append(found.start())
    outside = collections.Counter(
        target
        for address, code in programs
        for target in call_targets(code, address)
        if not any(start <= target < end for start, end in ends) and target > 0x100000
    )
    votes: collections.Counter[int] = collections.Counter()
    for target, _ in outside.most_common(400):
        votes.update(target - begin for begin in begins[target % PAGE])
    if not votes:
        return None
    (address, count), *others = votes.most_common(2)
    if count < 8 or (others and others[0][1] * 2 > count) or address % PAGE:
        return None
    return address


def pictures_address(content: bytes) -> int | None:
    """Where the addresses at the beginning of this part hit the pictures in it."""
    pictures = [found.start() for found in re.finditer(b"GVFF", content)][:400]
    if len(pictures) < 20:
        return None
    votes: collections.Counter[int] = collections.Counter()
    table = content[: min(len(content) & ~7, 0x40000)]
    pointers = [
        value
        for value in struct.unpack(f"<{len(table) // 8}Q", table)
        if 0x100000 < value < 0x4000000
    ]
    for value in set(pointers[:6000]):
        votes.update(
            value - at for at in pictures if value >= at and (value - at) % PAGE == 0
        )
    if not votes or votes.most_common(1)[0][1] < 10:
        return None
    return votes.most_common(1)[0][0]


def text_blocks(flash: bytes) -> dict[str, tuple[int, bytes]]:
    """The menu texts of each language we know: the address they are read to, and the block."""
    blocks = {}
    for language, word in LANGUAGES.items():
        at = flash.find(word.encode("utf-16le"))
        while at >= 0 and language not in blocks:
            first, table = 0, None
            for start in range(at & ~(PAGE - 1), max(0, at - 0x60000), -PAGE):
                if found := text_table(flash, start):  # the last one is the beginning
                    first, table = start, found
                elif table:
                    break
            if table:
                blocks[language] = (
                    table[0],
                    flash[first : first + text_size(flash, first, *table)],
                )
            at = flash.find(word.encode("utf-16le"), at + 2)
    return blocks


def text_table(flash: bytes, start: int) -> tuple[int, int] | None:
    """Address and number of the texts of a block that begins here, or None.

    It begins with 16 bytes for each text: a width, the number of its lines, 0 and the address of a list, which leads to
    the lines. The first list lies right behind the table.
    """
    lists = []
    for at in range(start, min(start + 0x40000, len(flash) - 16), 16):
        _, lines, zero, address = struct.unpack_from("<HHIQ", flash, at)
        if (
            zero
            or not 0 < lines < 100
            or not 0x100000 < address < 0x4000000
            or address % 8
        ):
            break
        lists.append(address)
    if len(lists) < 1000:
        return None
    address = (min(lists) - 16 * len(lists)) & ~(PAGE - 1)
    if (
        min(lists) - address > 16 * len(lists) + 0x100
        or max(lists) - address > 0x100000
    ):
        return None
    return address, len(lists)


def text_size(flash: bytes, start: int, address: int, count: int) -> int:
    """Up to the end of the last line that the texts lead to."""
    last = 0
    for row in range(count):
        _, lines, _, lists = struct.unpack_from("<HHIQ", flash, start + 16 * row)
        for line in range(lines):
            words, _ = struct.unpack_from(
                "<2Q", flash, start + lists - address + 16 * line
            )
            if address < words < address + 0x200000:
                last = max(last, words - address)
    end = flash.index(bytes(4), start + last)
    return end + 4 - start


def make(flash: bytes) -> tuple[bytearray, list[Part], dict[str, tuple[int, bytes]]]:
    placed: list[tuple[str, int, bytes]] = []
    unknown = []
    for at, address, size in raw_programs(flash):
        if address < MEMORY:
            placed.append(("program", address, flash[at : at + size]))
    for _, content in packed_parts(flash):
        if head := program_head(content):
            placed.append(("program", head[0], content[: head[1]]))
        elif address := pictures_address(content):
            placed.append(("pictures", address, content))
        else:
            unknown.append(content)
    programs = [
        (address, content) for _, address, content in placed if len(content) > 0x400000
    ]
    for content in sorted(unknown, key=len, reverse=True):
        if (
            content[0x10:0x14]
            and len(content) > 0x400000
            and (address := screens_address(content, programs))
        ):
            placed.append(("screens", address, content))
            break
    # A program at the place of the pictures runs at another time (it installs updates).
    pictures = [
        range(address, address + len(content))
        for name, address, content in placed
        if name == "pictures"
    ]
    placed = [
        part
        for part in placed
        if part[0] == "pictures" or not any(part[1] in place for place in pictures)
    ]
    end = max(address + len(content) for _, address, content in placed)
    memory = bytearray(-(-end // PAGE) * PAGE)
    parts = []
    for name, address, content in sorted(placed, key=lambda part: part[1]):
        memory[address : address + len(content)] = content
        parts.append(Part(name, address, len(content)))
    return memory, parts, text_blocks(flash)


def used(flash: bytes) -> list[int]:
    """For each 128 KB of the flash: its bytes up to the last one that is not blank."""
    return [
        len(flash[at : at + UNIT].rstrip(b"\xff")) for at in range(0, len(flash), UNIT)
    ]


def write(update: pathlib.Path, output: pathlib.Path) -> list[Part]:
    flash = flash_of(update.read_bytes())
    memory, parts, texts = make(flash)
    directory = {
        "parts": [part._asdict() for part in parts],
        "texts": {},
        "start": {"at": len(memory), "size": START_SIZE},
        "used": used(flash),
    }
    with output.open("wb") as file:
        file.write(memory)
        file.write(flash[:START_SIZE])
        for language, (address, block) in texts.items():
            directory["texts"][language] = {
                "address": address,
                "at": file.tell(),
                "size": len(block),
            }
            file.write(block)
        tail = json.dumps(directory).encode()
        file.write(tail + struct.pack("<Q", len(tail)) + MAGIC)
    return parts


def read_directory(image: bytes) -> dict:
    """What write() put behind the memory; empty for an image from elsewhere."""
    if image[-8:] != MAGIC:
        return {"parts": [], "texts": {}, "start": None}
    size = int.from_bytes(image[-16:-8], "little")
    return json.loads(bytes(image[-16 - size : -16]))


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "update", type=pathlib.Path, help="Fujifilm's update file (FWUP....DAT)"
    )
    parser.add_argument("image", type=pathlib.Path, help="new file for the image")
    options = parser.parse_args()
    if options.image.exists():
        parser.error(f"{options.image} exists already")
    for part in write(options.update, options.image):
        print(f"{part.name:9} {part.address:#010x} to {part.address + part.size:#010x}")
    for language, text in read_directory(options.image.read_bytes())["texts"].items():
        print(f"texts {language}  {text['address']:#010x}")


if __name__ == "__main__":
    main()
