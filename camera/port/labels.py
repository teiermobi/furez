"""The firmware's own names for its numbers.

For its log the firmware can turn numbers into words: settings (UI_SETP_...), screens (UILIB_SUB_SCR_...), texts
(MSG_...), keys (KEY_8DIR_UP), rows and pages of the menu, colours. Each kind has a function that compares its argument
with one number after the other and jumps to the place that loads the name. Reading them gives every number a name, and
the name is the same in every camera, whatever its number is there.
"""

import array
import re

from arm import Image, formed_addresses, jump_target

LEAST = 20  # names; a shorter list is something else
# What a kind of number is called here, how its names begin, and how many of a list at least have to
KINDS = {
    "setting": ("UI_SETP_", 0.4),
    "screen": ("UILIB_SUB_", 0.4),
    "text": ("MSG_", 0.4),
    "key": ("KEY_", 0.2),
    "item": ("UI_MENUCOM_ITEM_", 0.4),
    "page": ("UI_MENU_KIND_", 0.25),
    "colour": ("COL_", 0.4),
}
OTHERS = "KEY_CODE_"  # the numbers of the keys inside of the driver


def chains(one: Image) -> list[dict[int, int]]:
    """Every row of `cmp w0,#number; b.eq place` in the code, as number and place."""
    found = []
    for start, end in one.code:
        words = one.words[start]
        top = one.data[start:end][3::4]
        current: dict[int, int] = {}
        last = -100
        value = None
        for match in re.finditer(rb"\x54", top):
            place = match.start()
            if words[place] & 0xFF00001F != 0x54000000:
                continue
            value = compared(words, place)
            if value is None:
                continue
            if place - last > 6 or value in current:
                if len(current) >= LEAST:
                    found.append(current)
                current = {}
                head = words[place - 2] if place > 1 else 0
                if head >> 24 == 0x34:  # cbz: the number 0
                    current[0] = jump_target(start + 4 * place - 8, head) or 0
            last = place
            current[value] = jump_target(start + 4 * place, words[place]) or 0
        if len(current) >= LEAST:
            found.append(current)
    return found


def compared(words: array.array, place: int) -> int | None:
    """The number that the instruction before a jump compares with."""
    before = words[place - 1]
    if before & 0xFFC0001F == 0x7100001F:  # cmp w, #
        return before >> 10 & 0xFFF
    if before & 0xFFC0001F == 0x7140001F:
        return (before >> 10 & 0xFFF) << 12
    if (
        before & 0xFFE0FC1F == 0x6B00001F
    ):  # cmp w, w: the number was put into the second one
        register, value = before >> 16 & 31, None
        for at in range(max(0, place - 4), place - 1):
            word = words[at]
            if word & 31 == register and word >> 23 == 0xA5:
                value = (word >> 5 & 0xFFFF) << 16 * (word >> 21 & 3)
            elif word & 31 == register and word >> 23 == 0xE5 and value is not None:
                value |= (word >> 5 & 0xFFFF) << 16 * (word >> 21 & 3)
        return value
    return None


def named(one: Image, places: dict[int, int]) -> dict[int, str]:
    names = {}
    for number, place in places.items():
        if not one.in_code(place):
            continue
        formed = formed_addresses(array.array("I", one.data[place : place + 12]), place)
        if formed and one.holds(formed[0][1]):
            name = one.string(formed[0][1], 80)
            if len(name) > 3 and re.fullmatch(rb"[A-Za-z][A-Za-z0-9_]+", name):
                names[number] = name.decode()
    return names


def read(one: Image) -> dict[str, dict[int, str]]:
    """Number and name of everything in KINDS; the longest list of a kind counts."""
    kinds: dict[str, dict[int, str]] = {kind: {} for kind in KINDS}
    for chain in chains(one):
        names = named(one, chain)
        if len(names) < LEAST:
            continue
        for kind, (start, share) in KINDS.items():
            fitting = sum(
                name.startswith(start) and not name.startswith(OTHERS)
                for name in names.values()
            )
            if fitting >= max(LEAST, share * len(names)) and len(names) > len(
                kinds[kind]
            ):
                kinds[kind] = names
    return kinds


def settings_memory(one: Image) -> tuple[int, dict[int, int]]:
    """Where the firmware keeps its settings: the address of the structure, and the offset of each setting's number.

    One function reads a setting by its number. It jumps through a table with an entry for each number to a place that
    loads the value: `ldr w19, [settings + offset]`.
    """
    best: tuple[int, dict[int, int]] = 0, {}
    for start, end in one.code:
        words, top = one.words[start], one.data[start:end][3::4]
        for found in re.finditer(rb"\xd6", top):
            place = found.start()
            if words[place] & 0xFFFFFC1F != 0xD61F0000 or not (
                jump := jump_table(one, start, words, place)
            ):
                continue
            first, count, table, base = jump
            if count < 2000 or count <= len(best[1]):
                continue
            offsets, bases = {}, []
            for step in range(count):
                offset = one.word(table + 4 * step)
                target = base + 4 * (offset - (offset >> 31 << 32))
                if one.in_code(target) and (
                    loaded := load(
                        array.array("I", one.data[target : target + 72]), target
                    )
                ):
                    bases.append(loaded[0])
                    offsets[first + step] = loaded[1]
            if len(offsets) > max(500, len(best[1])):
                best = max(set(bases), key=bases.count), offsets
    return best


def jump_table(
    one: Image, start: int, words: array.array, place: int
) -> tuple[int, int, int, int] | None:
    """First number, count, address of the table and the place that its entries count from."""
    base = table = count = None
    first = 0
    for at in range(place - 1, max(0, place - 14), -1):
        word = words[at]
        top = word >> 24
        if base is None and top & 0x9F == 0x10:  # adr
            offset = (word >> 5 & 0x7FFFF) << 2 | word >> 29 & 3
            base = start + 4 * at + offset - (offset >> 20 << 21)
        elif (
            table is None and word & 0xFFE0FC00 == 0xB8605800
        ):  # ldr w, [x, w, uxtw #2]
            formed = formed_addresses(
                words[max(0, at - 8) : at], start + 4 * max(0, at - 8)
            )
            table = formed[-1][1] if formed else None
        elif table is not None and count is None and word >> 23 == 0xA5:  # mov w, #
            count = (word >> 5 & 0xFFFF) + 1
        elif (
            table is not None and count is None and word & 0xFFC0001F == 0x7100001F
        ):  # cmp w, #
            count = (word >> 10 & 0xFFF) + 1
        elif count is not None and word >> 22 == 0x144:  # sub w, w, #
            first = word >> 10 & 0xFFF
            break
    if (
        base is None
        or table is None
        or count is None
        or not one.holds(table, 4 * count)
    ):
        return None
    return first, count, table, base


def load(words: array.array, address: int) -> tuple[int, int] | None:
    """The structure and the offset that a stretch of code loads from, up to its end."""
    base = None
    for place, word in enumerate(words):
        if base is None and word >> 22 == 0x244 and place:  # add x, x, #
            formed = formed_addresses(words[: place + 1], address)
            base = formed[-1][1] if formed else None
        elif base is not None and word >> 24 in (0x39, 0x79, 0xB9) and word >> 22 & 3:
            return base, (word >> 10 & 0xFFF) << (word >> 30)
        elif word >> 26 == 0x05 or word == 0xD65F03C0:
            break
    return None
