"""Makes an update out of a real memory image, to measure check.py: test_port.py runs it with FUREZ_RAM=IMAGE.

Fujifilm's next firmware for the same camera is the same program with some of it changed, and all of it somewhere else.
That can be made from the present one. New code goes in at some places, whole pages of it, and what lies behind moves up;
every call, every address and every pointer is changed to match. Then some functions get other instructions or other
offsets, and some texts other words. The result does not run on a camera, but here it is known where everything went.
"""

import array
import bisect
import copy
import itertools
import json
import pathlib
import random
import re
import struct

import image
import room
from arm import BLOCK, Image, constant, jump_target
from toy import FRAME, RETURN, filler

CUTS, DATA_CUTS = 9, 4  # for each program part
MOST = 24  # pages that go in at one place
ADDRESSES = rb"[\x10\x30\x50\x70\x90\xb0\xd0\xf0]"


class Update:
    def __init__(self, path: pathlib.Path, seed: int) -> None:
        self.ours = Image(path)
        self.ours.analyse()
        self.source = random.Random(seed)
        self.parts = [
            (
                part["address"],
                part["address"] + part["size"],
                part["name"] == "pictures",
            )
            for part in self.ours.directory["parts"]
        ]
        # sorted: from this address on, everything in the part is so much further
        self.cuts: list[tuple[int, int]] = []
        begins = [start for start in self.ours.starts if start % BLOCK == 0]
        # something begins there, so nothing is cut in two
        used = {
            address
            for start in self.ours.starts
            for _, address in self.ours.references(start, self.ours.end_of(start))
            if address % BLOCK == 0 and not self.ours.in_code(address)
        }
        for start, end, fixed in self.parts:
            room = (
                min((one for one, *_ in self.parts if one >= end), default=image.MEMORY)
                - end
            )
            code = [at for at in begins if start < at < end]
            data = [at for at in sorted(used) if start < at < end]
            if fixed or not code:
                continue
            places = self.source.sample(
                code, min(CUTS, len(code))
            ) + self.source.sample(data, min(DATA_CUTS, len(data)))
            shift = 0
            for at in sorted(places):
                more = BLOCK * self.source.randrange(1, MOST)
                if shift + more < room:
                    shift += more
                    self.cuts.append((at, shift))
            self.cuts.append((end + 1, 0))
        self.cuts.sort()
        self.directory = copy.deepcopy(self.ours.directory)
        # behind the memory in the file
        blocks = [self.directory["start"], *self.directory["texts"].values()]
        end = blocks[0]["at"]
        more = max(
            0,
            -(-(self.there(max(end for _, end, _ in self.parts)) - end) // BLOCK)
            * BLOCK,
        )
        for block in blocks:
            block["at"] += more
        size = int.from_bytes(self.ours.data[-16:-8], "little")
        self.memory = bytearray(self.ours.data[: -16 - size])
        self.memory[end:end] = bytes(more)

    def there(self, address: int) -> int:
        """Where something is in the update."""
        at = bisect.bisect_right(self.cuts, (address, 1 << 40)) - 1
        part = next(
            (start for start, end, _ in self.parts if start <= address <= end), None
        )
        return (
            address
            if at < 0 or part is None or self.cuts[at][0] < part
            else address + self.cuts[at][1]
        )

    def move(self) -> None:
        data = self.ours.data
        for start, end, fixed in self.parts:
            if fixed:
                continue
            content = bytearray(data[start:end])
            self.pointers(start, content)
            for low, high in self.ours.code:
                if start <= low < end:
                    self.relocate(low, high, start, content)
            self.memory[start : self.there(end)] = bytes(self.there(end) - start)
            edges = [start, *(at for at, _ in self.cuts if start < at < end), end]
            for low, high in itertools.pairwise(edges):
                to = self.there(low)
                self.memory[to : to + high - low] = content[low - start : high - start]
                before = self.there(low - 1) + 1 if low > start else to
                if to > before and self.ours.in_code(low):
                    self.memory[before:to] = self.new_code((to - before) // 4)

    def new_code(self, count: int) -> bytes:
        words: list[int] = []
        while count - len(words) > 60:
            words += [
                *FRAME,
                *filler(self.source, self.source.randrange(10, 50)),
                *RETURN,
            ]
        return array.array(
            "I", [*words, *[0xD503201F] * (count - len(words))]
        ).tobytes()

    def load_table(self) -> range:
        """The table of what is loaded where: its places in the flash look like addresses, and the parts still begin
        where they did."""
        first, last = room.load_table(self.ours, room.first_text(self.ours) or 0) or (
            0,
            0,
        )
        while room.is_row(self.ours, first - room.ROW.size):
            first -= room.ROW.size
        return range(first, last)

    def pointers(self, start: int, content: bytearray) -> None:
        """Every eight bytes outside of the code that hold an address of a program part."""
        table = self.load_table()
        low, high = (
            min(start for start, _, fixed in self.parts if not fixed),
            max(end for _, end, _ in self.parts),
        )
        for found in re.finditer(rb"(?=[\x01-\x0f]\x00\x00\x00\x00)", content):
            at = found.start() - 3
            if at < 0 or at % 8 or self.ours.in_code(start + at) or start + at in table:
                continue
            (value,) = struct.unpack_from("<Q", content, at)
            if low <= value <= high:
                struct.pack_into("<Q", content, at, self.there(value))

    def relocate(self, low: int, high: int, start: int, content: bytearray) -> None:
        """Calls, jumps and the first halves of addresses of one stretch of code."""
        words, top = self.ours.words[low], self.ours.data[low:high][3::4]
        for found in re.finditer(
            rb"[\x14-\x17\x94-\x97\x54\x34-\x37\xb4-\xb7]|" + ADDRESSES, top
        ):
            place = found.start()
            at, word = low + 4 * place, words[place]
            to = self.there(at)
            if word >> 24 & 0x1F == 0x10:
                paged = word >> 31
                offset = (word >> 5 & 0x7FFFF) << 2 | word >> 29 & 3
                offset -= offset >> 20 << 21
                target = (at & -BLOCK) + (offset << 12) if paged else at + offset
                away = (
                    (self.there(target) >> 12) - (to >> 12)
                    if paged
                    else self.there(target) - to
                )
                new = word & 0x9F00001F | (away & 3) << 29 | (away >> 2 & 0x7FFFF) << 5
            else:
                target = jump_target(at, word)
                away = (self.there(target) - to) // 4
                bits, first = (
                    (26, 0)
                    if word >> 26 & 0x1F == 5
                    else (14, 5)
                    if word >> 25 & 0x3F == 0x1B
                    else (19, 5)
                )
                mask = ((1 << bits) - 1) << first
                new = word & ~mask | away << first & mask
            if new != word:
                struct.pack_into("<I", content, at - start, new)

    # Changes

    def change(self, functions: list[int]) -> tuple[set[int], set[int]]:
        """Other instructions in the first half of these functions of ours, another number in the second half."""
        half = len(functions) // 2
        rewritten = {start for start in functions[:half] if self.rewrite(start)}
        return rewritten, {
            start for start in functions[half:] if self.other_number(start)
        }

    def rewrite(self, start: int) -> bool:
        size = (self.ours.end_of(start) - start) // 4
        if size < 16:
            return False
        at = self.there(start) + 4 * self.source.randrange(3, size - 8)
        new = array.array("I", filler(self.source, 5)).tobytes()
        self.memory[at : at + len(new)] = new
        return True

    def other_number(self, start: int) -> bool:
        """A field of a structure lies elsewhere: `ldr x, [x, #offset]`, not through an address."""
        words, _ = self.ours.content(start, self.ours.end_of(start))
        formed = {
            place for place, _ in self.ours.references(start, self.ours.end_of(start))
        }
        loads = [
            place
            for place, word in enumerate(words)
            if word >> 24 in (0xB9, 0xF9)
            and place not in formed
            and word >> 5 & 31 != 31
            and constant(word)
        ]
        if not loads:
            return False
        place = self.source.choice(loads)
        at = self.there(start) + 4 * place
        struct.pack_into("<I", self.memory, at, words[place] ^ 1 << 12)
        return True

    def change_text(self, number: int) -> bool:
        """Another last letter, in every language. False if the text has only symbols."""
        changed = True
        for block in self.directory["texts"].values():
            row = block["at"] + 16 * number
            (lists,) = struct.unpack_from("<Q", self.memory, row + 8)
            (words,) = struct.unpack_from(
                "<Q", self.memory, block["at"] + lists - block["address"]
            )
            at, last = block["at"] + words - block["address"], None
            while letter := int.from_bytes(self.memory[at : at + 2], "little"):
                last = at if 0x41 <= letter & 0xFF <= 0x7A and letter < 0xE200 else last
                at += 2
            if last is None:
                changed = False
            else:
                self.memory[last] = 0x51 if self.memory[last] != 0x51 else 0x52
        return changed

    def write(self, path: pathlib.Path) -> None:
        """The update as an image, with the parts as long as they are now."""
        for part, (start, end, fixed) in zip(
            self.directory["parts"], self.parts, strict=True
        ):
            part["size"] = end - start if fixed else self.there(end) - start
        tail = json.dumps(self.directory).encode()
        path.write_bytes(
            self.memory + tail + struct.pack("<Q", len(tail)) + image.MAGIC
        )
