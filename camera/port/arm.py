"""Reads the AArch64 code of a memory image: functions, calls, and the addresses that instructions form.

Two builds of the same source differ in every address, so instructions are compared in a normal form without them. All
of a program part is brought into that form at once: `& mask` on numbers as long as the part, one for each of the four
bytes of an instruction, which is a hundred times faster than a loop.
"""

import array
import bisect
import mmap
import pathlib
import re
from collections.abc import Iterator

import image

BLOCK, PIECE = 0x1000, 0x100
MEMORY = 0x8000000  # nothing that we need lies above
RET, NOP = 0xD65F03C0, 0xD503201F
CALLER_SAVED = tuple(range(19))


def lane_masks() -> tuple[bytes, bytes, bytes, bytes, bytes]:
    """For each value of the top byte: what of the four bytes of an instruction does not depend on addresses.

    The fifth table is for those that are a move of a constant if bit 23 is set: bit 21 and 22 stay.
    """
    masks = [[0xFF] * 256 for _ in range(4)]

    def put(tops: Iterator[int] | list[int], mask: int) -> None:
        for top in tops:
            for lane in range(4):
                masks[lane][top] = mask >> 8 * lane & 0xFF

    put([*range(0x14, 0x18), *range(0x94, 0x98)], 0xFC000000)  # b, bl
    put([top for top in range(256) if top & 0x1F == 0x10], 0x9F00001F)  # adr, adrp
    put([0x54], 0xFF00001F)  # b.cond
    put([0x34, 0x35, 0xB4, 0xB5], 0xFF00001F)  # cbz, cbnz
    put([0x36, 0x37, 0xB6, 0xB7], 0xFFF8001F)  # tbz, tbnz
    put([0x18, 0x58, 0x98, 0x1C, 0x5C, 0x9C], 0xFF00001F)  # ldr of a literal
    # add and sub with a constant, ldr and str with an offset
    put([0x11, 0x31, 0x51, 0x71, 0x91, 0xB1, 0xD1, 0xF1], 0xFFC003FF)
    put([0x39, 0x79, 0xB9, 0xF9, 0x3D, 0x7D, 0xBD, 0xFD], 0xFFC003FF)
    return tuple(bytes(lane) for lane in masks)  # type: ignore[return-value]


MASKS = lane_masks()
MOVES = bytes(
    0xFF if top in (0x12, 0x52, 0x72, 0x92, 0xD2, 0xF2) else 0 for top in range(256)
)
BIT_23 = bytes(0xFF if value & 0x80 else 0 for value in range(256))
USUAL = b"\x94\x97\x90\xb0\xd0\xf0\xf9\xb9\x91\x54\xaa\x52\x2a\xd6\xa9\xa8\x39\x34\x71"
COMMON = bytes(1 if top in USUAL else 2 if not top else 0 for top in range(256))
MOVE_MASK = (0x1F, 0x00, 0xE0, 0xFF)  # of movn, movz, movk: register, shift, kind


def normal_form(code: bytes) -> bytes:
    """The instructions without addresses and constants."""
    size = len(code) // 4
    lanes = [code[lane::4] for lane in range(4)]
    top = lanes[3]

    def number(content: bytes) -> int:
        return int.from_bytes(content, "little")

    moves = number(top.translate(MOVES)) & number(lanes[2].translate(BIT_23))
    everything = (1 << 8 * size) - 1
    out = bytearray(4 * size)
    for lane in range(4):
        mask = number(top.translate(MASKS[lane]))
        keep = number(bytes([MOVE_MASK[lane]]) * size)
        mask &= (everything ^ moves) | keep
        out[lane::4] = (number(lanes[lane]) & mask).to_bytes(size, "little")
    return bytes(out)


def constant(word: int) -> tuple[int, int] | None:
    """Kind and value of the constant that the normal form leaves out, if it is not part of a jump."""
    top = word >> 24
    if top in (0x11, 0x31, 0x51, 0x71, 0x91, 0xB1, 0xD1, 0xF1):
        return top, (word >> 10 & 0xFFF) << (12 if word >> 22 & 1 else 0)
    if top in (0x39, 0x79, 0xB9, 0xF9):
        return top, (word >> 10 & 0xFFF) << (word >> 30)
    if top in (0x3D, 0x7D, 0xBD, 0xFD):
        size = 4 if top == 0x3D and word >> 23 & 1 else word >> 30
        return top, (word >> 10 & 0xFFF) << size
    if top in (0x12, 0x52, 0x72, 0x92, 0xD2, 0xF2) and word >> 23 & 1:
        return top, (word >> 5 & 0xFFFF) << 16 * (word >> 21 & 3)
    return None


def jump_target(address: int, word: int) -> int | None:
    """Target of b, bl, b.cond, cbz and tbz."""
    top = word >> 24
    if top >> 2 in (0x05, 0x25):
        offset, bits = word & 0x3FFFFFF, 26
    elif top in (0x54, 0x34, 0x35, 0xB4, 0xB5):
        offset, bits = word >> 5 & 0x7FFFF, 19
    elif top in (0x36, 0x37, 0xB6, 0xB7):
        offset, bits = word >> 5 & 0x3FFF, 14
    else:
        return None
    return address + 4 * (offset - (offset >> bits - 1 << bits))


class Image:
    """A memory image and, once looked at, its functions."""

    def __init__(self, path: pathlib.Path) -> None:
        self.path = path
        with path.open("rb") as file:
            self.data = mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ)
        tail = self.data[-0x10000:]
        self.directory = image.read_directory(tail)
        end = min(len(self.data), MEMORY)
        if start := self.directory["start"]:
            end = start["at"]
        self.end = end
        self.parts = self.find_parts()
        self.code: list[tuple[int, int]] = []  # start and end of each stretch of code
        self.starts: list[int] = []  # of the functions
        self.calls_at = array.array("I")
        self.calls_to = array.array("I")
        self.words: dict[int, array.array] = {}
        self.normal: dict[int, bytes] = {}
        # what references() has found, by function
        self.formed: dict[int, list[tuple[int, int]]] = {}

    def find_parts(self) -> list[tuple[int, int]]:
        """Stretches of memory that are not zero, 128 KB apart."""
        if self.directory["parts"]:
            return [
                (part["address"], part["address"] + part["size"])
                for part in self.directory["parts"]
            ]
        parts: list[list[int]] = []
        zero = bytes(BLOCK)
        for at in range(0, self.end, BLOCK):
            if self.data[at : at + BLOCK] == zero[: self.end - at]:
                continue
            if parts and at - parts[-1][1] <= 0x20000:
                parts[-1][1] = at + BLOCK
            else:
                parts.append([at, at + BLOCK])
        return [(start, min(end, self.end)) for start, end in parts]

    def word(self, address: int) -> int:
        return int.from_bytes(self.data[address : address + 4], "little")

    def long(self, address: int) -> int:
        return int.from_bytes(self.data[address : address + 8], "little")

    def half(self, address: int) -> int:
        return int.from_bytes(self.data[address : address + 2], "little")

    def string(self, address: int, most: int = 200) -> bytes:
        return bytes(self.data[address : address + most]).split(b"\0")[0]

    def holds(self, address: int, size: int = 1) -> bool:
        """The address lies in a part that came with the firmware, not in memory that is empty at the start."""
        return any(
            start <= address and address + size <= end for start, end in self.parts
        )

    # Functions

    def analyse(self) -> None:
        """Finds stretches of code, calls and the beginnings of functions."""
        for start, end in self.parts:
            marks = self.data[start:end][3::4].translate(COMMON)

            def is_code(
                at: int, stop: int, marks: bytes = marks, start: int = start
            ) -> bool:
                """Four of ten are instructions of the usual kind, and not more than four of ten are zero."""
                part = marks[(at - start) // 4 : (stop - start) // 4]
                return bool(part) and part.count(1) >= 0.4 * len(part) >= part.count(2)

            found: list[tuple[int, int]] = []
            for at in range(start, end, BLOCK):
                stop = min(at + BLOCK, end)
                if not is_code(at, stop):
                    continue
                if found and at - found[-1][1] <= BLOCK:
                    found[-1] = found[-1][0], stop
                else:
                    found.append((at, stop))
            for at, stop in found:  # the blocks at both ends are code in part
                while at - PIECE >= start and is_code(at - PIECE, at):
                    at -= PIECE
                while stop + PIECE <= end and is_code(stop, stop + PIECE):
                    stop += PIECE
                self.code.append((at, stop))
        self.code = [(start & ~3, end & ~3) for start, end in self.code]
        begins = set()
        inside = self.in_code
        for start, end in self.code:
            content = self.data[start:end]
            words = array.array("I", content)
            self.words[start] = words
            self.normal[start] = normal_form(content)
            top = content[3::4]
            for found in re.finditer(rb"[\x94-\x97]", top):
                place = found.start()
                offset = words[place] & 0x3FFFFFF
                target = start + 4 * (place + offset - (offset >> 25 << 26))
                if inside(target):
                    self.calls_at.append(start + 4 * place)
                    self.calls_to.append(target)
                    begins.add(target)
            # behind the end of a function: a new frame on the stack
            for found in re.finditer(rb"[\xa9\xd1]", top):
                place = found.start()
                word = words[place]
                if word & 0xFFC07FFF != 0xA9807BFD and word & 0xFFC003FF != 0xD10003FF:
                    continue
                before = words[place - 1] if place else RET
                if (
                    before in (RET, NOP, 0)
                    or before >> 26 == 0x05
                    or before & 0xFFFFFC1F == 0xD61F0000
                ):
                    begins.add(start + 4 * place)
            begins.add(start)
        self.starts = sorted(begins)

    def in_code(self, address: int) -> bool:
        at = bisect.bisect_right(self.code, (address, 1 << 40)) - 1
        return at >= 0 and self.code[at][0] <= address < self.code[at][1]

    def function_at(self, address: int) -> int | None:
        """Beginning of the function that holds an address."""
        if not self.in_code(address):
            return None
        at = bisect.bisect_right(self.starts, address) - 1
        return self.starts[at] if at >= 0 else None

    def end_of(self, start: int) -> int:
        at = bisect.bisect_right(self.starts, start)
        stretch = bisect.bisect_right(self.code, (start, 1 << 40)) - 1
        end = self.code[stretch][1]
        return min(self.starts[at], end) if at < len(self.starts) else end

    def content(self, start: int, end: int) -> tuple[array.array, bytes]:
        """Instructions of a function, as they are and in their normal form."""
        stretch = self.code[bisect.bisect_right(self.code, (start, 1 << 40)) - 1][0]
        first, last = start - stretch, end - stretch
        return self.words[stretch][first // 4 : last // 4], self.normal[stretch][
            first:last
        ]

    def calls_in(self, start: int, end: int) -> tuple[int, int]:
        """The calls of a function as a stretch of calls_at and calls_to."""
        return bisect.bisect_left(self.calls_at, start), bisect.bisect_left(
            self.calls_at, end
        )

    def references(self, start: int, end: int) -> list[tuple[int, int]]:
        """Which addresses the instructions of a function form: (place of the instruction, address)."""
        if start not in self.formed:
            words, _ = self.content(start, end)
            self.formed[start] = formed_addresses(words, start)
        return self.formed[start]


def formed_addresses(words: array.array, start: int) -> list[tuple[int, int]]:
    """Follows constants through the registers, straight down.

    That is not what a processor does, but compilers keep the base of a structure in a register that calls leave alone,
    so it is right nearly everywhere, and a few wrong ones do not matter where votes are counted.
    """
    known: dict[int, int] = {}
    found = []
    for place, word in enumerate(words):
        top = word >> 24
        target = word & 31
        if top & 0x9F == 0x90:  # adrp
            pages = (word >> 5 & 0x7FFFF) << 2 | word >> 29 & 3
            known[target] = ((start + 4 * place) & ~0xFFF) + (
                (pages - (pages >> 20 << 21)) << 12
            )
            continue
        if not known:
            if top in (0x52, 0xD2) and word >> 23 & 1:
                known[target] = (word >> 5 & 0xFFFF) << 16 * (word >> 21 & 3)
            continue
        base = word >> 5 & 31
        if top == 0x91:  # add
            if base in known:
                address = known[base] + (
                    (word >> 10 & 0xFFF) << (12 if word >> 22 & 1 else 0)
                )
                known[target] = address
                found.append((place, address))
            else:
                known.pop(target, None)
        elif top in (0x39, 0x79, 0xB9, 0xF9, 0x3D, 0x7D, 0xBD, 0xFD):
            if base in known:
                size = 4 if top == 0x3D and word >> 23 & 1 else word >> 30
                found.append((place, known[base] + ((word >> 10 & 0xFFF) << size)))
            if top & 4 == 0 and word >> 22 & 3:
                known.pop(target, None)
        elif top in (0x52, 0xD2) and word >> 23 & 1:
            known[target] = (word >> 5 & 0xFFFF) << 16 * (word >> 21 & 3)
        elif top in (0x72, 0xF2) and word >> 23 & 1:
            if target in known:
                shift = 16 * (word >> 21 & 3)
                known[target] = (
                    known[target] & ~(0xFFFF << shift) | (word >> 5 & 0xFFFF) << shift
                )
                found.append((place, known[target]))
        elif word & 0xFFE0FFE0 in (0xAA0003E0, 0x2A0003E0):  # mov
            source = word >> 16 & 31
            if source in known:
                known[target] = known[source]
            else:
                known.pop(target, None)
        elif word & 0xFFE0FC00 == 0x8B000000:  # add of two registers
            other = word >> 16 & 31
            if base in known and other in known:
                known[target] = known[base] + known[other]
                found.append((place, known[target]))
            else:
                known.pop(target, None)
        elif (
            word & 0x3B200C00 == 0x38200800 and top & 4 == 0
        ):  # ldr, str with a register as offset
            other = word >> 16 & 31
            if base in known and other in known and word >> 13 & 7 in (2, 3, 6):
                found.append((
                    place,
                    known[base]
                    + (known[other] << ((word >> 30) if word >> 12 & 1 else 0)),
                ))
            if word >> 22 & 3:
                known.pop(target, None)
        elif top >> 2 == 0x25 or word & 0xFFFFFC1F == 0xD63F0000:  # bl, blr
            for register in CALLER_SAVED:
                known.pop(register, None)
        elif top & 0x3E == 0x28:  # ldp, stp
            if word >> 22 & 1:
                known.pop(target, None)
                known.pop(word >> 10 & 31, None)
        elif (
            top in (0x54, 0x34, 0x35, 0xB4, 0xB5, 0x36, 0x37, 0xB6, 0xB7)
            or top >> 2 == 0x05
        ):
            pass  # jumps change no register
        elif top & 0x3B == 0x38 and not word >> 22 & 3:
            pass  # str
        else:
            known.pop(target, None)
    return found
