"""What the user of a camera sees: the texts, the pictures and the tree of the menu.

The tables have the same form in every camera with this menu:

- texts: 16 bytes each {width, lines, 0, pointer to a list of lines}, one block for each language,
- pictures: 16 bytes each {width, height, form, pointer to a picture that begins with GVFF},
- pages: 0x38 bytes {number, kind, setting, ..., parent, items, names, entry},
- items: 16 bytes {number, page}, up to the number 0x7ffffffe; names: 0x60 bytes for each item.
"""

import collections
import difflib
from typing import NamedTuple

from arm import Image

PICTURE = b"GVFF"
TEXT_ROW = PICTURE_ROW = ITEM = 16
PAGE, NAME = 0x38, 0x60
END_OF_LIST = 0x7FFFFFFE
LETTERS = 0xE100  # letters of the menu's own type begin here
NO_TEXT = (0, 0xFFFFFFFF)
NO_SETTING = 10  # in a page that leads to other pages; one that shows the choices of a setting has its number here


# Texts


def texts(one: Image) -> dict[str, list[str]]:
    """For each language the texts in the order of their numbers."""
    found = {}
    for language, block in one.directory["texts"].items():
        start, size, base = block["at"], block["size"], block["address"]
        content = bytes(one.data[start : start + size])

        def long(at: int, content: bytes = content) -> int:
            return int.from_bytes(content[at : at + 8], "little")

        rows = []
        at = 0
        while at + TEXT_ROW <= size:
            lines, leads = (
                int.from_bytes(content[at + 2 : at + 4], "little"),
                long(at + 8) - base,
            )
            if not 0 < lines < 100 or not 0 < leads < size:
                break
            words = []
            for line in range(lines):
                place = long(leads + 16 * line) - base
                if not 0 <= place < size:
                    break
                words.append(letters(content, place))
            rows.append(" ".join(words))
            at += TEXT_ROW
        found[language] = rows
    return found


def letters(content: bytes, at: int) -> str:
    out = []
    while at + 2 <= len(content) and len(out) < 400:
        value = int.from_bytes(content[at : at + 2], "little")
        if not value:
            break
        out.append(
            chr(value - LETTERS if LETTERS <= value < LETTERS + 0x100 else value)
        )
        at += 2
    return "".join(
        letter for letter in out if not 0xE200 <= ord(letter) < 0xF900
    ).strip()  # without symbols


# Pictures


class Picture(NamedTuple):
    width: int
    height: int
    content: int  # a hash


def pictures(one: Image, table: int) -> list[Picture]:
    rows = []
    while True:
        at = table + PICTURE_ROW * len(rows)
        address = one.long(at + 8)
        if not 0 < address < one.end or one.data[address : address + 4] != PICTURE:
            break
        rows.append((one.half(at), one.half(at + 2), address))
    places = sorted({address for *_, address in rows})
    content = {}
    for place, address in enumerate(places):
        end = places[place + 1] if place + 1 < len(places) else address + 64
        content[address] = hash(bytes(one.data[address:end]).rstrip(b"\0"))
    return [Picture(width, height, content[address]) for width, height, address in rows]


def picture_table(one: Image) -> int | None:
    """The table at the beginning of the pictures: the longest run of rows that lead to pictures."""
    best = 0, None
    for part in one.directory["parts"]:
        if part["name"] != "pictures":
            continue
        at = part["address"]
        while at < part["address"] + 0x40000:
            count = 0
            while (
                0 < (leads := one.long(at + PICTURE_ROW * count + 8)) < one.end
                and one.data[leads : leads + 4] == PICTURE
            ):
                count += 1
            if count > best[0]:
                best = count, at
            at += max(8, PICTURE_ROW * count)
    return best[1]


def aligned(ours: list, other: list) -> dict[int, tuple[int, str]]:
    """Which row of the other list is which of ours, and why: `content` (the same, and in its place), `place` (it
    changed, but it stands between the same neighbours) or `gone` (its neighbours stand side by side there; the number
    is that of the one behind it)."""
    found: dict[int, tuple[int, str]] = {}
    matcher = difflib.SequenceMatcher(None, ours, other, False)
    for kind, a0, a1, b0, b1 in matcher.get_opcodes():
        if kind == "equal":
            for step in range(a1 - a0):
                found[a0 + step] = b0 + step, "content"
        elif kind == "replace" and a1 - a0 == b1 - b0:
            for step in range(a1 - a0):
                found[a0 + step] = b0 + step, "place"
        elif kind == "delete":
            for step in range(a0, a1):
                found[step] = b0, "gone"
    return found


# The tree of the menu


class Row(NamedTuple):
    item: int
    page: int  # 0 = none
    title: int
    label: int
    inner_label: int
    hint: int


class Page(NamedTuple):
    address: int
    number: int
    kind: int
    setting: int
    parent: int
    items: int
    names: int
    entry: int
    rows: tuple[Row, ...]

    def label(self, row: Row) -> int:
        """The text that the row shows: a category has another list than a page below it."""
        first, second = (
            (row.label, row.inner_label)
            if self.kind == 0
            else (row.inner_label, row.label)
        )
        return next(
            (text for text in (first, second, row.title) if text not in NO_TEXT), 0
        )


def page_at(one: Image, address: int) -> Page | None:
    """The page at an address, or None if that is not a page."""
    if address % 8 or not one.holds(address, PAGE):
        return None
    number, kind, setting = (one.word(address + step) for step in (0, 4, 8))
    parent, items, names = (one.long(address + step) for step in (0x18, 0x20, 0x28))
    if (
        number > 0x1000
        or kind > 0x1000
        or not one.holds(items, ITEM)
        or items % 8
        or names % 4
    ):
        return None
    if not one.holds(names, NAME) or (parent and not one.holds(parent, PAGE)):
        return None
    rows = []
    while len(rows) < 100:
        at = items + ITEM * len(rows)
        if not one.holds(at, ITEM):
            return None
        item, page = one.word(at), one.long(at + 8)
        if item == END_OF_LIST:
            break
        if item > 0x2000 or (page and not one.holds(page, PAGE)):
            return None
        row = names + NAME * len(rows)
        rows.append(
            Row(item, page, *(one.word(row + step) for step in (0, 8, 0x10, 0x18)))
        )
    else:
        return None
    return Page(
        address,
        number,
        kind,
        setting,
        parent,
        items,
        names,
        one.word(address + 0x30),
        tuple(rows),
    )


def tree(one: Image, root: int) -> dict[int, Page]:
    """All pages that can be reached from a root, by address."""
    found: dict[int, Page] = {}
    waiting = collections.deque([root])
    while waiting:
        address = waiting.popleft()
        if address in found or not (page := page_at(one, address)):
            continue
        found[address] = page
        waiting.extend(row.page for row in page.rows if row.page)
    return found
