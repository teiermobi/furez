"""Says for every need of the interface (needs.py) where it is in the other firmware, and how sure that is.

Every answer names the ways that lead to it. Ways are independent of each other: for a function its content, its place
between its neighbours, who calls it and what it calls; for data the instructions that form its address, the distance
to what lies around it and its content; for a number its name in the firmware, the text or picture itself and the
drawing templates that use it. One way alone is not enough: such an answer counts as "unsure" and a person looks.
"""

import bisect
import collections
import difflib
import functools
import itertools
import pathlib
import re
import zlib
from collections.abc import Callable
from typing import NamedTuple

import labels
import menus
import room
from arm import Image, constant
from match import Matcher, changed_constants, constants, likeness, longest_rising
from needs import Collector, Group, Need

ELEMENT = 0x68  # size of the template of an element (x-e5/element.h)
IMAGE_TYPES, TEXT_TYPES = (13, 14), (15, 80)
NEAR = 0x4000  # templates further away belong to another group
FAR = 0x10000  # and what lies further away than this says nothing about a place
FIELDS = {
    "x": 0x1C,
    "y": 0x1E,
    "x2": 0x20,
    "y2": 0x22,
    "w": 0x24,
    "h": 0x26,
    "type": 0x18,
    "layer": 0x48,
}
CLOSE = 6  # instructions around a place that have to be the same
PAIR = 16  # instructions between the two parts of a number that takes two of them
HANDLED = ("same", "moved", "gone")
NOWHERE = 0xFFFF  # the number of a text or picture that is gone: none has it, so what is for it never happens
# What the firmware calls its numbers (labels.py)
NAMED = {
    "setting": "setting",
    "screen": "screen",
    "text": "text",
    "item": "item",
    "page": "page",
}


class Found(NamedTuple):
    # same, moved: nothing to do. gone: there is no such text or picture any more, and the interface only names it or
    # looks for it, so nothing is left to do either. changed, unsure, conflict, missing: a person has to look
    state: str
    value: int | None = None
    ways: tuple[str, ...] = ()
    note: str = ""
    last: int = 0  # of a range

    @property
    def handled(self) -> bool:
        return self.state in HANDLED


class ChangedElement(NamedTuple):
    ours: int
    other: int
    fields: dict[str, tuple[int, int]]


class GroupResult(NamedTuple):
    count: int
    missing: list[int]
    changed: list[ChangedElement]
    new: list[int]
    strays: list[int]  # between the limits in one image only


class MenuChange(NamedTuple):
    root: int
    ways: tuple[str, ...]  # to the pages
    kind: str  # new, gone, renamed, moved, order
    item: str
    text: str
    note: str


def most(votes: collections.Counter[int] | None) -> tuple[int, int, int] | None:
    """The value with the most votes, their number, and the number of all votes."""
    if not votes:
        return None
    best, count = votes.most_common(1)[0]
    return best, count, votes.total()


def by_name(ours: dict[int, str], other: dict[int, str]) -> dict[int, int]:
    """Number to number, for names that exist once on both sides."""
    counts = collections.Counter(other.values())
    numbers = {name: number for number, name in other.items() if counts[name] == 1}
    once = collections.Counter(ours.values())
    return {
        number: numbers[name]
        for number, name in ours.items()
        if once[name] == 1 and name in numbers
    }


class Resolver:
    def __init__(self, ours: Image, other: Image, collected: Collector) -> None:
        self.ours, self.other, self.collected = ours, other, collected
        self.matcher = Matcher(ours, other)
        self.known: dict[tuple, Found] = {}

    def run(self) -> "Resolver":
        self.matcher.run()
        self.callers = collections.Counter(self.ours.calls_to)
        self.names = labels.read(self.ours), labels.read(self.other)
        self.numbers = {
            kind: by_name(self.names[0][kind], self.names[1][kind])
            for kind in labels.KINDS
        }
        self.texts = menus.texts(self.ours), menus.texts(self.other)
        self.settings = (
            labels.settings_memory(self.ours),
            labels.settings_memory(self.other),
        )
        self.read_data()
        self.count_users()
        self.read_pictures()
        self.read_elements()
        self.read_menu()
        self.count_constants()
        self.answers = [(need, self.answer(need)) for need in self.collected.needs]
        self.groups = [(group, self.group(group)) for group in self.collected.groups]
        self.menu = self.menu_changes()
        german = set(self.texts[1].get("de", []))
        self.idle = [
            text
            for text in self.collected.german
            if text in self.texts[0].get("de", []) and text not in german
        ]
        return self

    # What both images hold

    def read_data(self) -> None:
        """Data with a clear majority of votes, and of it the longest part that is in the same order."""
        clear = []
        for address in self.matcher.known_data:
            best, count, total = most(self.matcher.data[address]) or (0, 0, 0)
            if count * 2 > total:
                clear.append((address, best))
        self.anchors = dict(clear)
        self.anchor_list = [address for address, _ in clear]
        ordered = longest_rising(clear)
        self.ordered = [address for address, _ in ordered]

    def count_users(self) -> None:
        """How many functions of ours form each address that we need."""
        wanted = {need.value for need in self.collected.needs if need.kind == "address"}
        self.users: collections.Counter[int] = collections.Counter()
        for start in self.ours.starts:
            formed = {
                address
                for _, address in self.ours.references(start, self.ours.end_of(start))
            }
            self.users.update(formed & wanted)

    def read_pictures(self) -> None:
        tables = menus.picture_table(self.ours), menus.picture_table(self.other)
        self.pictures = tuple(
            menus.pictures(one, table) if table else []
            for one, table in zip((self.ours, self.other), tables, strict=True)
        )
        self.same_picture = menus.aligned(*self.pictures)
        self.once = tuple(collections.Counter(rows) for rows in self.pictures)
        single = {
            one: two
            for one, (two, why) in self.same_picture.items()
            if why == "content"
            and self.once[0][self.pictures[0][one]] == 1
            and self.once[1][self.pictures[1][two]] == 1
        }
        self.single = single, {two: two for two in single.values()}

    def read_elements(self) -> None:
        """Templates of elements that code of both images refers to, and the numbers in them."""
        self.elements: dict[int, int] = {}
        self.used: dict[str, dict[int, collections.Counter[int]]] = {
            "image": collections.defaultdict(collections.Counter),
            "text": collections.defaultdict(collections.Counter),
        }
        for address, there in self.anchors.items():
            if self.is_element(self.ours, address) and self.is_element(
                self.other, there
            ):
                self.elements[address] = there
        self.read_types()
        # Code that changed may name another one of a row of templates: the picture in it decides
        for address, there in list(self.elements.items()):
            shown = self.look(0, address)[-1], self.look(1, there)[-1]
            if None not in shown and shown[0] != shown[1]:
                del self.elements[address]
        self.pair_elements()
        for address, there in self.elements.items():
            kind, other_kind = (
                self.ours.word(address + 0x18),
                self.other.word(there + 0x18),
            )
            if self.types.get(kind) != other_kind:
                continue
            name = (
                "image" if kind in IMAGE_TYPES else "text" if kind in TEXT_TYPES else ""
            )
            image, second = self.ours.word(address + 8), self.other.word(there + 8)
            if name == "image":  # the upper byte says how it is drawn
                image, second = image & 0xFFFFFF, second & 0xFFFFFF
            if name and 0 < image < 0x2000 and 0 < second < 0x2000:
                self.used[name][image][second] += 1
        self.element_list = sorted(self.elements)

    def read_types(self) -> None:
        """The numbers of the types of elements: from the templates, and from the function that draws them."""
        self.type_votes: dict[int, collections.Counter[int]] = collections.defaultdict(
            collections.Counter
        )
        for address, there in self.elements.items():
            self.type_votes[self.ours.word(address + 0x18)][
                self.other.word(there + 0x18)
            ] += 1
        self.types = {}
        for kind, votes in self.type_votes.items():
            best, count, total = most(votes) or (0, 0, 0)
            if count > 2 and count * 4 >= total * 3:
                self.types[kind] = best
        self.drawn: dict[int, set[int]] = collections.defaultdict(set)
        for address, _, name in self.collected.build.ENTRIES:
            if name == "_start" and address in self.matcher.functions:
                for _, _, one, two in constants(self.matcher, address):
                    self.drawn[one].add(two)

    def pair_elements(self) -> None:
        """Also those that only changed functions use: by their content, between two that are known. A picture that both
        images have only once has to be the same."""
        low, high = min(self.elements, default=0), max(self.elements, default=0)
        first, last = (
            min(self.elements.values(), default=0),
            max(self.elements.values(), default=0),
        )
        taken = set(self.elements.values())
        rest = (
            self.templates(self.ours, low, high),
            self.templates(self.other, first, last),
        )
        self.all_templates = rest
        ours = [address for address in rest[0] if address not in self.elements]
        other = [address for address in rest[1] if address not in taken]
        known = longest_rising(sorted(self.elements.items()))
        for (before, begin), (after, end) in itertools.pairwise(known):
            here = ours[
                bisect.bisect_right(ours, before) : bisect.bisect_left(ours, after)
            ]
            there = other[
                bisect.bisect_right(other, begin) : bisect.bisect_left(other, end)
            ]
            if not here or not there or len(here) * len(there) > 4_000_000:
                continue
            keys = (
                [self.look(0, address) for address in here],
                [self.look(1, address) for address in there],
            )
            for at, to, size in difflib.SequenceMatcher(
                None, *keys, False
            ).get_matching_blocks():
                for step in range(size):
                    self.elements[here[at + step]] = there[to + step]
        taken = set(self.elements.values())
        self.only = (
            [one for one in ours if one not in self.elements],
            [one for one in other if one not in taken],
        )

    def templates(self, one: Image, low: int, high: int) -> list[int]:
        """Addresses of templates that the code uses."""
        formed = set()
        for start in one.starts:
            for _, address in one.references(start, one.end_of(start)):
                if low <= address <= high:
                    formed.add(address)
        return sorted(address for address in formed if self.is_element(one, address))

    def look(self, side: int, address: int) -> tuple[int, bytes, bytes, int | None]:
        """Of a template: what it is and where, and its picture if both images have that only once."""
        one = (self.ours, self.other)[side]
        kind = one.word(address + 0x18)
        kind = kind if side else self.types.get(kind, kind)
        shows = {self.types.get(kind, kind) for kind in IMAGE_TYPES}
        return (
            kind,
            bytes(one.data[address + 0x1C : address + 0x34]),
            bytes(one.data[address + 0x48 : address + 0x54]),
            self.single[side].get(one.word(address + 8) & 0xFFFFFF)
            if kind in shows
            else None,
        )

    @staticmethod
    def is_element(one: Image, address: int) -> bool:
        if address % 8 or not one.holds(address, ELEMENT) or one.in_code(address):
            return False
        kind, layer = one.word(address + 0x18), one.word(address + 0x48)
        size = one.half(address + 0x24), one.half(address + 0x26)
        place = one.half(address + 0x1C), one.half(address + 0x1E)
        return (
            0 < kind < 200
            and layer < 0x100
            and max(size) <= 2000
            and all(one < 2000 or one > 0xF000 for one in place)
        )

    def read_menu(self) -> None:
        """The menu from each of its roots, and which page is which: the rows that lead to them have the same names."""
        module = self.collected.menu_module
        roots = {module.ROOT}
        for need in self.collected.needs:
            if (
                need.kind == "address"
                and not need.role
                and (page := menus.page_at(self.ours, need.value))
                and (page.kind, page.parent) == (0, 0)
                and len(page.rows) > 1
            ):
                roots.add(need.value)
        self.roots = {root: self.anchors.get(root) for root in sorted(roots)}
        self.pages: dict[int, collections.Counter[int]] = collections.defaultdict(
            collections.Counter
        )
        # with the root and the way to it
        self.page_pairs: list[tuple[int, menus.Page, menus.Page, str]] = []
        self.trees: dict[int, tuple[dict[int, menus.Page], dict[int, menus.Page]]] = {}
        # an address that belongs to a page: the page, which field
        self.fields: dict[int, tuple[int, str]] = {}
        for root, there in self.roots.items():
            ours = menus.tree(self.ours, root)
            other = menus.tree(self.other, there) if there else {}
            self.trees[root] = ours, other
            self.pair_pages(root, there, ours, other)
            for address, page in ours.items():
                self.fields |= {
                    page.items: (address, "items"),
                    page.names: (address, "names"),
                    address + 0x20: (address, "list of items"),
                }
        self.by_number = (
            self.numbered_pages(self.ours, module.BY_NUMBER),
            self.numbered_pages(self.other, self.anchors.get(module.BY_NUMBER, 0)),
        )

    @staticmethod
    def numbered_pages(one: Image, at: int) -> dict[int, int]:
        """The table that leads from the number of a page to the page."""
        found = {}
        while (
            at
            and (number := one.long(at - 8)) < 0x1000
            and one.holds(page := one.long(at), menus.PAGE)
        ):
            if one.word(page) == number:
                found[number] = page
            at += 16
        return found

    def pair_pages(
        self,
        root: int,
        there: int | None,
        ours: dict[int, menus.Page],
        other: dict[int, menus.Page],
    ) -> None:
        if there not in other or root not in ours:
            return
        done = set()
        waiting = collections.deque([(root, there, "")])
        while waiting:
            one, two, way = waiting.popleft()
            if (one, two) in done or one not in ours or two not in other:
                continue
            done.add((one, two))
            self.page_pairs.append((root, ours[one], other[two], way))
            for row, place in self.pair_rows(ours[one], other[two]):
                second = other[two].rows[place]
                if row.page and second.page:
                    self.pages[row.page][second.page] += 1
                    name = self.row_text(0, ours[one], row) or self.item_name(
                        0, row.item
                    )
                    waiting.append(
                        (
                            row.page,
                            second.page,
                            f"{way} > {name}" if way else name,
                        )
                    )

    def row_text(self, side: int, page: menus.Page, row: menus.Row) -> str:
        """The English text of a row."""
        texts = self.texts[side].get("en", [])
        number = page.label(row)
        return texts[number] if number < len(texts) else ""

    def menu_changes(self) -> list[MenuChange]:
        """Rows of the menu that are new, gone, renamed or at another place; what is the same on many pages, once."""
        found: dict[tuple, list[str]] = collections.defaultdict(list)
        homes = []  # by the name of a row, the ways to the pages that have it
        for side in (0, 1):
            where = collections.defaultdict(list)
            for root, *pages, way in self.page_pairs:
                for row in pages[side].rows:
                    where[root, self.row_name(side, pages[side], row)].append(way)
            homes.append(where)
        for root, one, two, way in self.page_pairs:
            pairs = self.pair_rows(one, two)
            paired = {id(row) for row, _ in pairs}, {place for _, place in pairs}
            for row in one.rows:
                if id(row) not in paired[0]:
                    name = self.row_name(0, one, row)
                    now = [
                        place
                        for place in homes[1][root, name]
                        if place not in homes[0][root, name]
                    ]
                    note = f"now in {now[0] or 'the categories'}" if now else ""
                    found[
                        root,
                        "moved" if now else "gone",
                        name,
                        self.row_text(0, one, row),
                        note,
                    ].append(way)
            for place, row in enumerate(two.rows):
                if place not in paired[1]:
                    name = self.row_name(1, two, row)
                    if all(
                        place in homes[1][root, name] for place in homes[0][root, name]
                    ):
                        found[root, "new", name, self.row_text(1, two, row), ""].append(
                            way
                        )
            for row, place in pairs:
                words = (
                    self.row_text(0, one, row),
                    self.row_text(1, two, two.rows[place]),
                )
                if words[0] != words[1] and all(words):
                    found[
                        root,
                        "renamed",
                        self.row_name(0, one, row),
                        words[0],
                        f"now {words[1]}",
                    ].append(way)
            order = [place for _, place in pairs]
            if order != sorted(order):
                found[root, "order", "", "", "its rows are in another order"].append(
                    way
                )
        return [
            MenuChange(root, tuple(dict.fromkeys(ways)), *rest)
            for (root, *rest), ways in found.items()
        ]

    def pair_rows(
        self, one: menus.Page, two: menus.Page
    ) -> list[tuple[menus.Row, int]]:
        """Rows with the same name; the n-th of a name belongs to the n-th."""
        places = collections.defaultdict(list)
        for place, row in enumerate(two.rows):
            places[self.row_name(1, two, row)].append(place)
        pairs = []
        for row in one.rows:
            if there := places.get(self.row_name(0, one, row)):
                pairs.append((row, there.pop(0)))
        return pairs

    def row_name(self, side: int, page: menus.Page, row: menus.Row) -> str:
        """In a page with the choices of a setting the rows have the numbers of the choices, so their text counts."""
        if page.setting != menus.NO_SETTING and (
            name := self.names[side]["text"].get(page.label(row))
        ):
            return name
        return self.item_name(side, row.item)

    def item_name(self, side: int, item: int) -> str:
        return self.names[side]["item"].get(item, f"number {item:#x}")

    def count_constants(self) -> None:
        """Constants of matched functions, for the numbers we need."""
        wanted = {
            need.value
            for need in self.collected.needs
            if need.kind not in ("address", "field", "word", "colour", "constant")
        }
        wanted |= {
            need.value - 1
            for need in self.collected.needs
            if need.kind == "count of texts"
        }
        for need in self.collected.needs:
            if need.kind in ("screen", "key") and need.last:
                wanted.update(range(need.value, need.last + 1))
        self.constants: dict[int, collections.Counter[int]] = collections.defaultdict(
            collections.Counter
        )
        ours, other = self.ours, self.other
        for start in self.matcher.functions:
            there = self.matcher.functions[start]
            words, normal = ours.content(start, ours.end_of(start))
            second = None
            for found in re.finditer(rb"[\x52\x71]", normal[3::4]):
                place = found.start()
                word = words[place]
                value = word >> 5 & 0xFFFF if word >> 24 == 0x52 else word >> 10 & 0xFFF
                if (
                    value not in wanted
                    or word >> 21 == 0x295
                    or word & 0xFFC0001F not in (0x7100001F, word & 0xFFC0001F)
                ):
                    continue
                at = self.matcher.instruction(start + 4 * place)
                if at is None:
                    continue
                if second is None:
                    second, _ = other.content(there, other.end_of(there))
                facing = constant(second[(at - there) // 4])
                if facing:
                    self.constants[value][facing[1]] += 1

    # Answers

    def answer(self, need: Need) -> Found:
        key = need.kind, need.value, need.last, need.at, need.role
        if key not in self.known:
            self.known[key] = getattr(self, "find_" + need.kind.replace(" ", "_"))(need)
        return self.known[key]

    # What a person can choose from

    def candidates(self, need: Need, found: Found) -> list[tuple[int, str]]:
        """For an answer that is not handled: the places it could be, the best first, and why."""
        rows = (
            [(found.value, ", ".join(found.ways) or "read there")]
            if found.value is not None
            else []
        )
        if need.kind == "address":
            rows += (
                self.other_functions(need.value)
                if self.ours.in_code(need.value)
                else self.other_data(need.value)
            )
        elif need.kind == "image":
            votes = self.used["image"].get(need.value, collections.Counter())
            rows += [
                (value, f"{count} of {votes.total()} templates show it")
                for value, count in votes.most_common(2)
            ]
            rows += self.between_pictures(need.value) if not rows else []
        elif need.kind == "text":
            rows += self.like_words(need.value)
        elif need.kind == "element type":
            rows += [
                (value, "compared in the function that draws")
                for value in sorted(self.drawn.get(need.value, ()))
            ]
        elif need.kind == "constant":
            rows += [
                (value, f"stands there where {places[0]:#x} has it here")
                for value, places in self.inside(need).items()
            ]
        elif need.kind in ("setting", "screen", "page", "key", "item"):
            votes = self.constants.get(need.value, collections.Counter())
            rows += [
                (value, f"{count} of {votes.total()} constants in the code")
                for value, count in votes.most_common(2)
            ]
        once: dict[int, str] = {}
        for value, why in rows:
            once.setdefault(value, why)
        return list(once.items())[:3]

    def other_functions(self, address: int) -> list[tuple[int, str]]:
        matcher, start = self.matcher, self.ours.function_at(address)
        votes = matcher.called.get(start, collections.Counter())
        rows = [
            (value + address - start, f"{count} of {votes.total()} calls lead there")
            for value, count in votes.most_common(2)
            if count * 10 >= votes.total()
        ]
        if start in matcher.functions:
            return rows
        why = "% of the instructions are the same, near its place"
        return rows + [
            (other + address - start, f"{100 * like:.0f} {why}")
            for like, other in self.like(start)[:2]
            if like >= 0.4
        ]

    def other_data(self, address: int) -> list[tuple[int, str]]:
        votes = self.matcher.data.get(address, collections.Counter())
        rows = [
            (value, f"{count} of {votes.total()} instructions lead there")
            for value, count in votes.most_common(2)
        ]
        before, after = self.around(address)
        rows += [
            (value, f"distance to what lies {side} it")
            for value, side in ((before, "before"), (after, "behind"))
            if value is not None
        ]
        return rows

    def between_pictures(self, value: int) -> list[tuple[int, str]]:
        """The pictures between those that are known before and behind it."""
        known = [
            one
            for one in range(max(0, value - 60), value + 60)
            if self.same_picture.get(one, (0, ""))[1] == "content"
        ]
        before = max((one for one in known if one < value), default=None)
        after = min((one for one in known if one > value), default=None)
        if before is None or after is None:
            return []
        first, end = self.same_picture[before][0] + 1, self.same_picture[after][0]
        size = self.pictures[0][value][:2]
        fitting = [
            one for one in range(first, end) if self.pictures[1][one][:2] == size
        ]
        return [
            (
                one,
                f"between the same pictures ({first:#x} to {end - 1:#x}), the same size",
            )
            for one in fitting[:2]
        ]

    def like_words(self, value: int) -> list[tuple[int, str]]:
        ours, other = self.texts[0].get("en", []), self.texts[1].get("en", [])
        if value >= len(ours) or len(ours[value]) < 4:
            return []
        close = difflib.get_close_matches(ours[value], set(other), 2, 0.75)
        return [(other.index(words), f'its text is "{words[:40]}"') for words in close]

    def near(self, start: int) -> list[int]:
        """Functions around the place where one of ours should be, without those that belong to another."""
        starts, others = self.ours.starts, self.other.starts
        at = bisect.bisect_left(starts, start)
        near = sorted(
            self.matcher.functions[one]
            for one in starts[max(0, at - 20) : at + 20]
            if one in self.matcher.functions
        )
        if not near:
            return []
        middle = bisect.bisect_left(others, near[len(near) // 2])
        return [
            other
            for other in others[max(0, middle - 80) : middle + 80]
            if other not in self.matcher.back
        ]

    def like(self, start: int) -> list[tuple[float, int]]:
        """The same, with the most similar one first."""
        ours, found = self.matcher.count_words(self.ours, start), []
        for other in self.near(start):
            words = self.matcher.count_words(self.other, other)
            found.append((likeness(ours, words, ours.total() + words.total()), other))
        return sorted(found, reverse=True)

    # Addresses

    def find_address(self, need: Need) -> Found:
        module = self.collected.build
        if need.role == "free" or module.FREE_AREA <= need.value < module.RESIDENT_END:
            return self.free_memory(need)
        if need.role == "type table":
            return self.type_table(need)
        if need.role == "type memory":
            return self.type_memory(need)
        if need.role == "length" and need.at in module.PALETTES:
            return self.palettes(need)
        if need.role == "unused":
            return self.unused(need)
        if need.role in ("part start", "part end"):
            return self.part(need)
        if need.role in ("window", "window end"):
            return self.window(need)
        limit = need.role in ("boundary", "length")
        if limit and self.ours.function_at(need.value) == need.value:
            return self.between_functions(need.value)
        if self.ours.in_code(need.value) and need.role != "table" and not limit:
            return self.code(need.value, whole=need.role not in ("call", "loaded"))
        if need.value in (
            self.collected.menu_module.BY_NUMBER,
            self.collected.menu_module.BY_ENTRY,
        ):
            return self.page_table(need)
        if need.role == "page" or need.value in self.pages or need.value in self.roots:
            return self.page(need.value)
        if need.value in self.fields:
            return self.page_field(need)
        found = self.boundary(need.value) if limit else self.data(need.value)
        inside = need.at and need.role != "length"  # of a structure or a buffer
        found = self.in_buffer(need) if found.value is None and inside else found
        if (
            inside
            and found.state == "unsure"
            and found.value
            and (base := self.data(need.at)).handled
            and found.value - (base.value or 0) == need.value - need.at
        ):
            ways = (*found.ways, f"distance to {need.at:#x}, the beginning")
            found = found._replace(
                ways=ways, state=self.state(need.value, found.value, list(ways))
            )
        if (
            found.handled
            and self.users[need.value]
            and need.value not in self.matcher.data
            and need.role not in ("boundary", "length")
        ):
            count = self.users[need.value]
            note = (
                f"{count} functions use it here, and none of them does there"
                if count > 1
                else "the function that uses it here does not there"
            )
            return found._replace(state="unsure", note=note)
        return found

    def state(self, ours: int, other: int, ways: list[str], least: int = 2) -> str:
        if len(ways) < least:
            return "unsure"
        return "same" if ours == other else "moved"

    # Code

    def ways_to(self, start: int) -> tuple[list[str], str]:
        """What says that a function is the one we take it for, and what says otherwise."""
        matcher, there = self.matcher, self.matcher.functions[start]
        ways = [
            name
            for how, name in (("code", "content"), ("order", "neighbours"))
            if how in matcher.how[start]
        ]
        against = ""
        if votes := most(matcher.called.get(start)):
            best, count, total = votes
            if best == there and count * 2 > total:
                ways.append("callers")
            elif count > 1:
                against = f"its callers lead to {best:#x}"
        first, last = self.ours.calls_in(start, self.ours.end_of(start))
        same = other = 0
        for place in range(first, last):
            at = matcher.instruction(self.ours.calls_at[place])
            inner = matcher.functions.get(self.ours.calls_to[place])
            if at is None or inner is None or self.other.word(at) >> 26 != 0x25:
                continue
            word = self.other.word(at) & 0x3FFFFFF
            if at + 4 * (word - (word >> 25 << 26)) != inner:
                other += 1
            elif (
                self.callers[self.ours.calls_to[place]] <= 40
            ):  # what everybody calls says nothing
                same += 1
        if same and same >= 4 * other:
            ways.append("calls")
        if "content" not in ways and (
            matcher.likeness_of(start) > 0.9 and self.ours.end_of(start) - start >= 64
        ):
            ways.append(
                "content"
            )  # not the only one of its kind, but nearly the same and in this place
        return ways, against

    def code(self, address: int, whole: bool) -> Found:
        """A function, or a place in one. `whole`: the interface calls it or takes it over, so all of it counts."""
        matcher = self.matcher
        start = self.ours.function_at(address)
        if start not in matcher.functions and not self.candidate(start):
            return Found("missing", note=self.gone(start))
        there = matcher.functions[start]
        ways, against = self.ways_to(start)
        likeness = matcher.likeness_of(start)
        percent = (
            f"{100 * likeness:.1f} %"
            if likeness < 0.9995
            else "all but a few instructions"
        )
        value = matcher.instruction(address)
        if against or start in matcher.conflicts:
            return Found(
                "conflict",
                value,
                tuple(ways),
                against or "content and callers lead to different functions",
            )
        if value is None:
            return Found(
                "changed",
                None,
                tuple(ways),
                f"the function is at {there:#x}, {percent} equal; not this place",
            )
        if address != start or not whole:
            place, count = (
                (address - start) // 4,
                (self.ours.end_of(start) - start) // 4,
            )
            if not any(
                (
                    at <= max(0, place - CLOSE)
                    and min(place + CLOSE + 1, count) <= at + size
                )
                or (at <= place < at + size and size > 2 * CLOSE)
                for at, _, size in matcher.matching(start)
            ):
                return Found(
                    "changed",
                    value,
                    tuple(ways),
                    f"the code around it changed; the function is {percent} equal",
                )
            if address - start > 8:
                note = (
                    f"the function changed elsewhere, {percent} equal"
                    if likeness < 1
                    else ""
                )
                return Found(self.state(address, value, ways), value, tuple(ways), note)
        numbers = self.unexplained(start)
        if likeness < 1 or numbers:
            differing = ", ".join(
                f"{one:#x} is {two:#x}" for one, two in numbers[:8]
            ) + (", ..." if len(numbers) > 8 else "")
            note = f"{percent} equal" if likeness < 1 else "the same instructions"
            if numbers:
                note += f"; other numbers: {differing}"
            return Found("changed", value, tuple(ways), note)
        return Found(self.state(address, value, ways), value, tuple(ways))

    def gone(self, start: int) -> str:
        """What is known about a function without a counterpart."""
        first, last = self.ours.calls_in(start, self.ours.end_of(start))
        inner = {
            self.matcher.functions.get(self.ours.calls_to[place])
            for place in range(first, last)
        }
        votes = self.matcher.called.get(start)
        note = f"the function at {start:#x} has no counterpart"
        if votes and (there := votes.most_common(1)[0][0]) in inner:
            callers = {
                self.ours.function_at(at)
                for at, to in zip(self.ours.calls_at, self.ours.calls_to, strict=True)
                if to == start
            }
            places = sorted(
                self.matcher.functions[one]
                for one in callers
                if one in self.matcher.functions
            )
            note += f"; what called it calls {there:#x} itself there, so it seems to be built into its callers: "
            note += ", ".join(f"{place:#x}" for place in places[:6])
        return note

    def candidate(self, start: int) -> bool:
        """For a function that has changed a lot: the most similar one near its place that belongs to no other."""
        matcher = self.matcher
        found = self.like(start)
        if (
            not found
            or found[0][0] < 0.4
            or (len(found) > 1 and found[1][0] > 0.8 * found[0][0])
        ):
            return False
        matcher.pair(start, found[0][1], "similar")
        return True

    def numbers_that_differ(self, start: int) -> list[tuple[int, int]]:
        if start not in self.matcher.functions:
            return []
        return [(one, two) for _, _, one, two in changed_constants(self.matcher, start)]

    def equal_code(self, start: int) -> bool:
        return start in self.matcher.functions and self.matcher.likeness_of(start) == 1

    def unexplained(self, start: int) -> list[tuple[int, int]]:
        """Constants of a function that differ and are not a number we can translate by its name."""
        found = []
        counts = {
            len(one) - step: len(two) - step
            for one, two in (
                self.pictures,
                [next(iter(texts.values()), []) for texts in self.texts],
            )
            for step in (0, 1)
        }
        drawing = any(
            address == start and name == "_start"
            for address, _, name in self.collected.build.ENTRIES
        )
        for one, two in self.numbers_that_differ(start):
            if drawing and self.types.get(one, two) == two and one < 0x100:
                continue  # it compares the types of elements
            if counts.get(one) == two or any(
                numbers.get(one) == two for numbers in self.numbers.values()
            ):
                continue
            if (
                self.same_picture.get(one) in ((two, "content"), (two, "place"))
                or (one, two) in found
            ):
                continue
            found.append((one, two))
        return found

    # Data

    def around(self, address: int) -> tuple[int | None, int | None]:
        """Where the known data before and behind an address leads, if the distance stayed the same.

        A neighbour that only the same function knows is no second witness, so the next one is asked.
        """
        users = self.matcher.users.get(address, set())
        at = bisect.bisect_left(self.ordered, address)
        behind = (
            at + 1 if at < len(self.ordered) and self.ordered[at] == address else at
        )
        found = []
        for places in (
            self.ordered[max(0, at - 12) : at][::-1],
            self.ordered[behind : behind + 12],
        ):
            near = next(
                (
                    one
                    for one in places
                    if abs(one - address) < 0x4000 and self.matcher.users[one] - users
                ),
                None,
            )
            found.append(
                address + self.anchors[near] - near if near is not None else None
            )
        return found[0], found[1]

    def data(self, address: int) -> Found:
        votes = most(self.matcher.data.get(address))
        strong = votes and not (
            address in self.matcher.weak
            and self.matcher.data[address] is self.matcher.weak[address]
        )
        if (setting := self.setting_at(address)) and setting.value is not None:
            if strong and setting.handled and votes[0] != setting.value:
                return setting._replace(
                    state="conflict",
                    note=f"{votes[1]} of {votes[2]} instructions lead to {votes[0]:#x}",
                )
            return setting
        before, after = self.around(address)
        near = {value for value in (before, after) if value is not None}
        ways, value, note = [], None, ""
        if votes:
            value, count, total = votes
            if count * 2 <= total:
                return Found(
                    "conflict",
                    value,
                    (),
                    f"instructions lead to {len(self.matcher.data[address])} places",
                )
            if strong:
                ways.append(
                    f"{count} of {total} instructions" if total > 1 else "1 instruction"
                )
            else:
                note = "only functions that changed use it"
            if len(self.matcher.users[address]) >= 3 and count >= 0.8 * total:
                ways.append("in several functions")
            if value in near:
                ways.append("distance to its neighbours")
            elif count == 1 and before == after and before is not None:
                return Found(
                    "conflict",
                    value,
                    tuple(ways),
                    f"what lies around it leads to {before:#x}",
                )
        elif len(near) == 1 and None not in (before, after):
            value = near.pop()
            ways += [
                "distance to what lies before it",
                "distance to what lies behind it",
            ]
        elif beside := self.beside(address):
            value, count = beside
            return Found(
                self.state(address, value, ["", ""]),
                value,
                (
                    f"{address - count[0]:+d} bytes from {count[0]:#x}",
                    f"{count[1]} instructions lead there",
                ),
            )
        elif near:
            value = before if before is not None else after
            note = "no instruction leads there"
            ways.append("what lies beside it")
        else:
            return Found("missing", note="no instruction that both have leads there")
        if address in self.elements:
            ways += self.same_template(address, value)
            if value != (alike := self.elements[address]):
                note = f"the same template seems to be at {alike:#x}"
                return Found("conflict", value, tuple(ways), note)
        elif self.ours.holds(address, 16) and self.other.holds(value, 16):
            if self.alike(address, value):
                ways.append("content")
            elif not note:
                note = "its content differs"
        return Found(self.state(address, value, ways), value, tuple(ways), note)

    def same_template(self, address: int, there: int) -> list[str]:
        ways = []
        if self.look(0, address) == self.look(1, there):
            ways.append("the same template")
        at = bisect.bisect_left(self.element_list, address)
        beside = [
            self.elements[one]
            for one in (
                *self.element_list[max(0, at - 1) : at],
                *self.element_list[at + 1 : at + 2],
            )
        ]
        if (
            len(beside) == 2
            and beside[0] < there < beside[1]
            and beside[1] - beside[0] < 0x400
        ):
            ways.append("between the same templates")
        return ways

    def beside(self, address: int) -> tuple[int, tuple[int, int]] | None:
        """A part of the first row of a table: a few bytes from an address that many instructions form."""
        at = bisect.bisect_left(self.anchor_list, address)
        for near in self.anchor_list[max(0, at - 1) : at + 1]:
            if abs(near - address) <= 8 and self.matcher.data[near].total() >= 3:
                return address + self.anchors[near] - near, (
                    near,
                    self.matcher.data[near].total(),
                )
        return None

    def in_buffer(self, need: Need) -> Found:
        """Beginning of a buffer + a size: nothing that is known lies between, before or behind."""
        base = self.data(need.at)
        if base.value is None or not base.handled:
            return Found("missing", note=f"the beginning {need.at:#x} is not known")
        value = need.value + base.value - need.at
        ways = (
            f"distance to {need.at:#x}, the beginning",
            "nothing known lies between",
        )
        return Found(self.state(need.value, value, list(ways)), value, ways)

    def setting_at(self, address: int) -> Found | None:
        """A place in the firmware's settings: by the name of the setting that is stored there."""
        (base, offsets), (there, others) = self.settings
        if not base or not there or not base <= address < base + 0x10000:
            return None
        if not hasattr(self, "stored"):
            self.stored: dict[int, collections.Counter[int]] = collections.defaultdict(
                collections.Counter
            )
            numbers = self.numbers["setting"]
            for number, offset in offsets.items():
                if numbers.get(number) in others:
                    self.stored[offset][others[numbers[number]]] += 1
            self.stored_list = sorted(self.stored)
        offset = address - base
        if votes := most(self.stored.get(offset)):
            best, count, total = votes
            ways = [
                "name of the setting that is stored there",
                "the firmware's own list of its settings",
            ]
            if count == total:
                return Found(
                    self.state(address, there + best, ways), there + best, tuple(ways)
                )
            return Found(
                "conflict",
                there + best,
                tuple(ways[:1]),
                "settings that share this place lie apart there",
            )
        at = bisect.bisect_left(self.stored_list, offset)
        if not 0 < at < len(self.stored_list):
            return None
        before, after = self.stored_list[at - 1], self.stored_list[at]
        shifts = {
            self.stored[one].most_common(1)[0][0] - one for one in (before, after)
        }
        value = there + offset + min(shifts)
        if len(shifts) == 1:
            ways = [
                "distance to the setting before it",
                "distance to the setting behind it",
            ]
            return Found(self.state(address, value, ways), value, tuple(ways))
        return Found(
            "unsure",
            value,
            ("distance to the setting beside it",),
            "settings before and behind it moved apart",
        )

    def alike(self, address: int, there: int) -> bool:
        """The next words are the same, or lead to the same."""
        at = bisect.bisect_right(self.anchor_list, address)
        size = min(
            0x80,
            (self.anchor_list[at] - address if at < len(self.anchor_list) else 0x80)
            & ~7,
        )
        same = other = 0
        for step in range(0, max(size, 8), 8):
            one, two = self.ours.long(address + step), self.other.long(there + step)
            if one == two:
                same += 1 if one else 0
            elif self.anchors.get(one) == two or self.matcher.functions.get(one) == two:
                same += 1
            elif not (self.ours.holds(one) and self.other.holds(two)):
                other += 1
        return same > other

    def boundary(self, address: int) -> Found:
        """A value that only separates what lies before from what lies behind: it does the same in the other image."""
        if address in self.anchors and address not in self.elements:
            return self.data(address)
        at = bisect.bisect_left(self.element_list, address)
        beside = self.element_list[max(0, at - 1) : at + 1]
        screens = any(abs(one - address) <= FAR for one in beside)
        places, leads = (
            (self.element_list, self.elements)
            if screens
            else (self.ordered, self.anchors)
        )
        at = bisect.bisect_left(places, address)
        if not at or (at == len(places) and not screens):
            return self.data(address)
        before = places[at - 1]
        low = leads[before]
        far = at == len(places) or places[at] - before > FAR // 2
        if far and screens and at < len(places) and places[at] - address < address - before:  # fmt: skip
            value = leads[places[at]] - (places[at] - address)
            ways = ["what lies behind it", "nothing lies before it"]
            return Found(self.state(address, value, ways), value, tuple(ways))
        if far:
            value = low + address - before  # nothing lies behind it for a long way
            ways = (
                ["what lies before it", "nothing lies behind it"]
                if screens or value == address
                else ["what lies before it"]
            )
            return Found(self.state(address, value, ways), value, tuple(ways))
        after = places[at]
        high = leads[after]
        value = high - (after - address)
        if value <= low < high:
            value = low + min(address - before, max(1, (high - low) // 2))
        # What is on the wrong side of it now? Further away only if it is near there too: else its group has moved.
        reach = NEAR // ELEMENT if screens else 30
        first = max(0, at - reach)
        wrong = [
            one
            for place, one in enumerate(places[first : at + reach], first)
            if abs(one - address) < NEAR
            and (one < address) != (leads[one] < value)
            and (abs(place - at) <= 30 or abs(leads[one] - value) < NEAR)
        ]
        wrong = wrong or (self.wrong_names(address, value) if screens else [])
        if wrong:
            some = ", ".join(f"{one:#x}" for one in wrong[:4])
            return Found(
                "changed",
                value,
                ("what lies around it",),
                f"the order around it changed: {len(wrong)} on the other side ({some})",
            )
        added = self.new_elements(low + 1, high) if screens else []
        if added:
            return Found(
                "changed",
                value,
                ("what lies around it",),
                f"{len(added)} new elements beside it, from {added[0]:#x}",
            )
        ways = ["what lies before it", "what lies behind it"]
        return Found(self.state(address, value, ways), value, tuple(ways))

    def between_functions(self, address: int) -> Found:
        """A limit in the code: the functions before it and behind it have to be before and behind it there. How much
        of the first one changed does not matter."""
        if address not in self.matcher.functions and not self.candidate(address):
            return Found("missing", note=self.gone(address))
        starts, value = self.ours.starts, self.matcher.functions[address]
        at = bisect.bisect_left(starts, address)
        known = [
            (one, self.matcher.functions[one])
            for one in starts[max(0, at - 40) : at + 40]
            if one in self.matcher.functions and one != address
        ]
        near = [(one, there) for one, there in known if abs(there - value) < FAR]
        wrong = [one for one, there in near if (one < address) != (there < value)]
        if wrong:
            some = ", ".join(f"{one:#x}" for one in wrong[:4])
            note = f"{len(wrong)} functions are on the other side ({some})"
            return Found("changed", value, ("the function that begins there",), note)
        ways = [
            "the function that begins there",
            *(
                ["the functions before it"]
                if any(one < address for one, _ in near)
                else []
            ),
            *(
                ["the functions behind it"]
                if any(one > address for one, _ in near)
                else []
            ),
        ]
        return Found(self.state(address, value, ways, 3), value, tuple(ways))

    @functools.cached_property
    def named_templates(self) -> list[tuple[int, int]]:
        """Templates with a text whose name only one template has, in both images: these belong together for certain."""
        found = []
        for side, one in enumerate((self.ours, self.other)):
            kinds = {self.types.get(kind) if side else kind for kind in TEXT_TYPES}
            names = collections.defaultdict(list)
            for address in self.all_templates[side]:
                name = self.names[side]["text"].get(one.word(address + 8))
                if name and one.word(address + 0x18) in kinds:
                    names[name].append(address)
            found.append(
                {name: rows[0] for name, rows in names.items() if len(rows) == 1}
            )
        return sorted(
            (found[0][name], found[1][name])
            for name in found[0].keys() & found[1].keys()
        )

    def wrong_names(self, address: int, value: int) -> list[int]:
        """Of those near this place in both images: which are before it here and behind it there, or the other way?"""
        return [
            one
            for one, there in self.named_templates
            if abs(one - address) < NEAR
            and abs(there - value) < NEAR
            and (one < address) != (there < value)
        ]

    # Memory

    def used_by_code(self, side: int, start: int, end: int) -> int:
        """How many pairs of instructions form an address in a range."""
        one = (self.ours, self.other)[side]
        count = 0
        low, high = start >> 12, (end - 1) >> 12
        for stretch, _ in one.code:
            words, normal = one.words[stretch], one.normal[stretch]
            for found in re.finditer(rb"[\x90\xb0\xd0\xf0]", normal[3::4]):
                word = words[found.start()]
                pages = (word >> 5 & 0x7FFFF) << 2 | word >> 29 & 3
                page = (stretch + 4 * found.start() >> 12) + pages - (pages >> 20 << 21)
                if low <= page <= high:
                    at = stretch + 4 * found.start()
                    count += any(
                        start <= address < end for address in self.formed_near(one, at)
                    )
        return count

    @staticmethod
    def formed_near(one: Image, at: int) -> list[int]:
        start = one.function_at(at)
        return (
            [address for _, address in one.references(start, one.end_of(start))]
            if start is not None
            else []
        )

    def empty(self, side: int, start: int, end: int) -> str:
        """Why a range is not free, or nothing."""
        one = (self.ours, self.other)[side]
        for low, high in one.parts:
            if start < high and low < end:
                return f"{low:#x} to {high:#x} is a part of the firmware"
        for text in one.directory["texts"].values():
            if start < text["address"] + text["size"] and text["address"] < end:
                return "the texts of the menu lie there"
        if count := self.used_by_code(side, start, end):
            return f"{count} places in the code use it"
        return ""

    @functools.cached_property
    def free_area(self) -> tuple[int, int, str]:
        """Between the pictures and the texts there: where the interface can begin, how far the end has moved, and why not.

        If there is room, it keeps its distance to the texts. Else it begins right behind the pictures.
        """
        module = self.collected.build
        texts = [
            min(
                (text["address"] for text in one.directory["texts"].values()), default=0
            )
            for one in (self.ours, self.other)
        ]
        if texts[0] != module.RESIDENT_END or not texts[1]:
            return 0, 0, "no texts in the image that begin at the end of the free area"
        shift, page = texts[1] - texts[0], room.PAGE
        behind = max(
            (end for start, end in self.other.parts if start < texts[1]), default=0
        )
        behind = -(-behind // page) * page
        start = max(module.FREE_AREA + shift, behind)
        size, least = texts[1] - start, room.needed(module)["memory"]
        if size < least:
            return (
                0,
                0,
                (
                    f"not free there: between the pictures and the texts {behind:#x} to {texts[1]:#x} is left, "
                    f"{room.kilobytes(size)} instead of {room.kilobytes(least)}"
                ),
            )
        reason = self.empty(1, start, texts[1])
        return start, shift, f"not free there: {reason}" if reason else ""

    def free_memory(self, need: Need) -> Found:
        start, shift, reason = self.free_area
        if reason:
            return Found(
                "changed" if start or "left" in reason else "unsure", note=reason
            )
        first = need.value == self.collected.build.FREE_AREA
        value = start if first else need.value + shift
        ways = ("no part of the firmware lies there", "no code uses it")
        return Found(self.state(need.value, value, list(ways)), value, ways)

    @functools.cached_property
    def type_sets(self) -> tuple[list[room.Set], list[room.Set]]:
        """The sets of type of both firmwares, from the table that says what is loaded where."""
        return room.type_sets(self.ours), room.type_sets(self.other)

    def set_we_change(self, need: Need) -> tuple[int, Found | None]:
        """Which set of type the interface makes shorter; an answer if the sets are not the same there."""
        ours, other = self.type_sets
        address = self.collected.build.FONT_BLOCKS["address"]
        place = next((at for at, one in enumerate(ours) if one.row + 8 == address), -1)
        sizes = [[one.blocks for one in sets] for sets in (ours, other)]
        if place < 0:
            return place, Found("unsure", note="our own image has no such set of type")
        if sizes[0] != sizes[1]:
            note = (
                f"the sets of type have {sizes[1]} blocks there instead of {sizes[0]}"
            )
            return place, Found("changed" if other else "missing", note=note)
        return place, None

    def type_table(self, need: Need) -> Found:
        """The number of blocks of one set of type in that table."""
        place, answer = self.set_we_change(need)
        if answer:
            return answer
        value = self.type_sets[1][place].row + 8
        ways = (
            "the table of what is loaded where",
            "all sets of type have the same sizes",
        )
        return Found(self.state(need.value, value, list(ways)), value, ways)

    def find_type_blocks(self, need: Need) -> Found:
        """How many blocks that set has, before we take one away. The type in it has to fit into the rest."""
        place, answer = self.set_we_change(need)
        if answer:
            return answer
        one, left = self.type_sets[1][place], self.collected.build.FONT_BLOCKS["new"]
        if one.used is None:
            note = "the image does not say how long the type is; make it again with image.py"
            return Found("unsure", one.blocks, ("read there",), note)
        if one.used > left * room.UNIT:
            note = f"its type has {one.used:#x} bytes there, too many for {left} blocks"
            return Found("changed", one.blocks, ("read there",), note)
        ways = ("read there", f"its type fits into {left} blocks")
        return Found(self.state(need.value, one.blocks, list(ways)), one.blocks, ways)

    def type_memory(self, need: Need) -> Found:
        """A place behind the type of most languages: as far from its beginning as here, and no more sets reach it."""
        _, answer = self.set_we_change(need)
        if answer:
            return answer
        ours, other = self.type_sets
        shift = other[0].address - ours[0].address
        value, last = need.value + shift, need.last + shift
        if reason := self.empty(1, value, last):
            return Found("changed", None, (), f"not free there: {reason}")
        ways = (
            "the same distance to the beginning of the type",
            "all sets of type have the same sizes",
        )
        return Found(self.state(need.value, value, list(ways)), value, ways, last=last)

    def palettes(self, need: Need) -> Found:
        """The end of a stretch that holds all colours we change: it is as long there if they still lie in it."""
        first = self.data(need.at)
        if first.value is None or not first.handled:
            return Found("missing", note=f"the beginning {need.at:#x} is not known")
        value = first.value + need.value - need.at
        outside = 0
        for color in self.collected.needs:
            if color.kind == "colour":
                palette = max(
                    at for at in self.collected.build.PALETTES if at <= color.at
                )
                there = self.data(palette).value or 0
                outside += not first.value <= there + color.at - palette < value
        if outside:
            return Found(
                "changed", None, (), f"{outside} of the colours lie outside of it"
            )
        ways = (*first.ways, "all colours lie in it")
        return Found(self.state(need.value, value, list(ways)), value, ways)

    def unused(self, need: Need) -> Found:
        reason = self.empty(1, need.value, need.last)
        if reason:
            return Found("changed", None, (), f"not free there: {reason}")
        return Found(
            "same",
            need.value,
            ("no part of the firmware lies there", "no code uses it"),
            last=need.last,
        )

    def part(self, need: Need) -> Found:
        """The parts of the program that the firmware loads one after the other."""
        side = 0 if need.role == "part start" else 1
        parts = [
            [
                (part["address"], part["address"] + part["size"])
                for part in one.directory["parts"]
                if part["name"] != "pictures"
            ]
            for one in (self.ours, self.other)
        ]
        if len(parts[0]) != len(parts[1]):
            return Found("unsure", note="another number of program parts")
        for one, two in zip(*parts, strict=True):
            if one[side] == need.value:
                return Found(
                    self.state(need.value, two[side], ["", ""]),
                    two[side],
                    ("head of the part", "their order"),
                )
        found = self.data(need.value)
        if found.value is None or not found.handled:
            boundary = self.boundary(need.value)
            found = boundary if boundary.value is not None else found
        return found

    def window(self, need: Need) -> Found:
        """One end of 64 KB (`>> 16 == 0x674`): the same templates and the same pages have to be between both there."""
        found = self.boundary(need.value)
        first = need.value if need.role == "window" else need.at
        ends = self.boundary(first).value, self.boundary(first + 0x10000).value
        if None in ends or found.state not in (*HANDLED, "unsure"):
            return found
        inside = sum(
            first <= one.address < first + 0x10000 for _, one, *_ in self.page_pairs
        )
        wrong = {
            one.address
            for _, one, two, _ in self.page_pairs
            if (first <= one.address < first + 0x10000)
            != (ends[0] <= two.address < ends[1])
        }
        if wrong:
            some = ", ".join(f"{one:#x}" for one in sorted(wrong)[:4])
            note = f"{len(wrong)} pages of the menu are on the other side ({some})"
            return found._replace(state="changed", note=note)
        if inside > 2:
            ways = (*found.ways, f"{inside} pages of the menu are between both")
            state = self.state(need.value, found.value or 0, list(ways))
            return found._replace(state=state, ways=ways)
        return found

    # Numbers

    def find_text(self, need: Need) -> Found:
        """With `at` it is the word for a picture; without the picture nobody needs it."""
        found = self.numbers_in_a_row(need, self.text)
        if need.at and not found.handled and self.image(need.at).state == "gone":
            return Found(
                "gone",
                NOWHERE,
                (f"the picture {need.at:#x} that it is for is gone",),
                found.note,
            )
        if found.state != "gone" or need.role in ("compared", "named"):
            return found
        return found._replace(state="missing", value=None)

    def find_image(self, need: Need) -> Found:
        found = self.numbers_in_a_row(need, self.image)
        if need.role == "range end":
            return found
        if need.role == "digits" and found.value and (found.value - need.value) % 8:
            note = "the interface reads the last three bits of the number, and they are others there"
            return found._replace(state="changed", note=note)
        if found.state != "gone" or need.role in (
            "compared",
            "named",
            "range",
            "digits",
        ):
            return found
        return found._replace(state="missing", value=None)

    def numbers_in_a_row(self, need: Need, find: Callable[[int], Found]) -> Found:
        """A range has to stay together: the interface adds to its first number, or asks for all of it."""
        if need.role == "range end":
            whole = need._replace(value=need.at, last=need.value, role="range")
            found = self.numbers_in_a_row(whole, find)
            return found._replace(value=found.last if found.handled else None, last=0)
        found = find(need.value)
        if not need.last or need.last == need.value or found.value is None:
            return found._replace(last=found.value or 0 if need.last else 0)
        shift = found.value - need.value
        others = [
            (value, find(value)) for value in range(need.value + 1, need.last + 1)
        ]
        if all(one.state == "gone" for one in (found, *(one for _, one in others))):
            return found._replace(last=NOWHERE)
        if found.state == "gone":
            left = sum(one.state != "gone" for _, one in others)
            return Found(
                "missing",
                note=f"it does not exist there, but {left} of the {len(others)} behind it do",
            )
        apart = [value for value, one in others if one.value != value + shift]
        if apart:
            return Found(
                "changed",
                found.value,
                found.ways,
                f"{len(apart)} of {need.last - need.value + 1} do not follow: from {apart[0]:#x}",
            )
        first = next(
            (
                (value, one)
                for value, one in ((need.value, found), *others)
                if not one.handled
            ),
            None,
        )
        if first:
            return found._replace(
                state=first[1].state,
                note=f"{first[0]:#x}: {first[1].note}",
                last=need.last + shift,
            )
        return found._replace(last=need.last + shift)

    def text(self, value: int) -> Found:
        ours, other = self.texts
        ways, note = [], ""
        words = [
            ours[language][value] for language in ours if value < len(ours[language])
        ]
        by_label = self.numbers["text"].get(value)
        if by_label is not None:
            ways.append("name")
        there = by_label
        if words and other:
            rows = list(
                zip(
                    *(other[language] for language in ours if language in other),
                    strict=False,
                )
            )
            if there is None:
                places = [place for place, row in enumerate(rows) if list(row) == words]
                beside = self.beside_text(value)
                if beside in places:
                    there = beside
                    ways.append("the texts around it")
                elif any(words) and places:
                    there = min(places, key=lambda place: abs(place - value))
                    note = (
                        f"{len(places)} texts have these words"
                        if len(places) > 1
                        else ""
                    )
            if there is not None and there < len(rows):
                if list(rows[there]) == words:
                    if any(words):
                        ways.append("words")
                    elif there == self.beside_text(value):  # it has symbols only
                        ways.append("the texts around it")
                else:
                    note = f'was "{" / ".join(words)}", is "{" / ".join(rows[there])}"'
        if (votes := most(self.used["text"].get(value))) and votes[1] * 2 > votes[2]:
            if there is None:
                there = votes[0]
            if there == votes[0]:
                ways.append("templates")
        if there is None:
            name = self.names[0]["text"].get(value, "")
            if (
                name
                and any(words)
                and other
                and name not in self.names[1]["text"].values()
            ):
                return Found(
                    "gone",
                    NOWHERE,
                    ("no text has its name", "no text has its words"),
                    f"{name} does not exist there",
                )
            return Found("missing", note=f"no text with the name {name} or these words")
        if "words" not in ways and note.startswith("was"):
            return Found("changed", there, tuple(ways), note)
        alone = [*zip(*ours.values(), strict=False)].count(tuple(words)) == 1
        if ways == ["words"] and not note and any(words) and alone:
            ways.append("no other text has these words")
        return Found(self.state(value, there, ways), there, tuple(ways), note)

    def beside_text(self, value: int) -> int | None:
        """Where a text without a name should be, if those with a name before and behind it moved by the same."""
        numbers = self.numbers["text"]
        shifts = []
        for step in (-1, 1):
            near = next(
                (
                    one
                    for one in range(value + step, value + 20 * step, step)
                    if one in numbers
                ),
                None,
            )
            shifts.append(None if near is None else numbers[near] - near)
        return (
            value + shifts[0]
            if shifts[0] is not None and shifts[0] == shifts[1]
            else None
        )

    def image(self, value: int) -> Found:
        ours, other = self.pictures
        if value >= len(ours):
            return Found("missing", note="not a picture of this firmware")
        votes = most(self.used["image"].get(value))
        there, why = self.same_picture.get(value, (0, ""))
        if why in ("", "gone"):
            places = [
                place for place, picture in enumerate(other) if picture == ours[value]
            ]
            if len(places) == 1 and self.once[0][ours[value]] == 1:
                ways = ["content, at another place"]
                if votes and votes[0] == places[0]:
                    ways.append("templates")
                return Found(
                    self.state(value, places[0], ways, 1), places[0], tuple(ways)
                )
            if votes and votes[1] * 2 > votes[2]:
                return Found(
                    "changed",
                    votes[0],
                    ("templates",),
                    "another picture is shown at its place",
                )
            if places:
                near = min(places, key=lambda place: abs(place - there))
                return Found(
                    "unsure",
                    near,
                    ("content, at another place",),
                    f"{len(places)} pictures look like this one",
                )
            if why == "gone":
                return Found(
                    "gone",
                    NOWHERE,
                    (
                        "the pictures around it stand side by side",
                        "no picture looks like it",
                    ),
                )
            return Found(
                "missing",
                note="the pictures around it changed too, and none looks like it",
            )
        ways = ["neighbours"]
        if why == "content":
            ways.append("content")
        if votes and votes[1] * 2 > votes[2]:
            if votes[0] == there:
                ways.append("templates")
            elif votes[1] > 1:
                return Found(
                    "conflict",
                    there,
                    tuple(ways),
                    f"the templates that show it show {votes[0]:#x} there",
                )
        if why != "content":
            sizes = ours[value][:2], other[there][:2]
            note = (
                "drawn anew, the same size"
                if sizes[0] == sizes[1]
                else f"another size: {sizes[0]} is {sizes[1]}"
            )
            return Found("changed", there, tuple(ways), note)
        return Found(self.state(value, there, ways), there, tuple(ways))

    def by_label(self, value: int, kind: str) -> Found:
        names = self.names[0][kind]
        there = self.numbers[kind].get(value)
        if there is None:
            if votes := most(self.constants.get(value)):
                return Found(
                    "unsure",
                    votes[0],
                    (f"{votes[1]} of {votes[2]} constants in the code",),
                    f"no {kind} with the name {names.get(value, '(none)')}",
                )
            return Found(
                "missing",
                note=f"no {kind} with the name {names.get(value, '(none)')}",
            )
        ways = ["name"]
        votes = self.constants.get(value)
        if votes and votes[there]:
            ways.append(f"{votes[there]} constants in the code")
        else:
            ways.append("the only one with this name")
        return Found(self.state(value, there, ways), there, tuple(ways), names[value])

    def find_setting(self, need: Need) -> Found:
        return self.by_label(need.value, "setting")

    def find_screen(self, need: Need) -> Found:
        return self.numbers_in_a_row(need, lambda value: self.by_label(value, "screen"))

    def find_page(self, need: Need) -> Found:
        return self.by_label(need.value, "page")

    def find_key(self, need: Need) -> Found:
        return self.numbers_in_a_row(need, lambda value: self.by_label(value, "key"))

    def inside(self, need: Need) -> dict[int, list[int]]:
        """What stands there where our function has this number, and in which of ours: in the one that is named, or in
        all that use these data."""
        if self.ours.in_code(need.at):
            starts = {self.ours.function_at(need.at)}
        else:
            starts = self.matcher.users.get(need.at, set())
        found: dict[int, list[int]] = {}
        for start in sorted(starts & self.matcher.functions.keys()):
            rows = constants(self.matcher, start)
            values = {two for _, _, one, two in rows if one == need.value}
            for at, (place, _, one, two) in enumerate(rows):
                for other, _, rest, there in rows[at + 1 : at + PAIR]:
                    near = other - place <= 4 * PAIR and one and rest
                    if near and one + rest == need.value and 0 in (one % 0x1000, rest % 0x1000):  # fmt: skip
                        values.add(two + there)
            for value in values:
                found.setdefault(value, []).append(start)
        return found

    def find_constant(self, need: Need) -> Found:
        """A number that stands inside of a function, in one instruction or as the sum of two."""
        found = self.inside(need)
        if not found:
            note = "the function that has it here does not have it there"
            return Found("missing", note=note)
        if len(found) > 1:
            some = ", ".join(f"{value:#x}" for value in sorted(found))
            return Found("changed", note=f"different numbers stand there: {some}")
        ((value, starts),) = found.items()
        ways, against = self.ways_to(starts[0])
        if len(starts) > 1:
            ways = [f"{len(starts)} functions that use the same data", "read there"]
        elif against:
            return Found("conflict", value, tuple(ways), against)
        else:
            ways.append("read there")
        return Found(self.state(need.value, value, ways), value, tuple(ways))

    def find_element_type(self, need: Need) -> Found:
        """By the templates of this type, by the function that draws them, and by the types beside it."""
        there, ways = self.types.get(need.value), []
        if there is not None:
            count = self.type_votes[need.value][there]
            ways.append(f"{count} templates")
            if count >= 100:
                ways.append("nearly all templates")
        shifts = {
            self.types[one] - one
            for one in (
                self.beside_type(need.value, -1),
                self.beside_type(need.value, 1),
            )
            if one is not None
        }
        moved = need.value + min(shifts) if len(shifts) == 1 else None
        if there is None and moved in self.drawn.get(need.value, ()):
            there = moved
        if there is None:
            return Found(
                "missing",
                note="no template of this type, and the types beside it do not say where it is",
            )
        if there == moved:
            ways.append("the types beside it")
        if there in self.drawn.get(need.value, ()):
            ways.append("the function that draws them")
        return Found(self.state(need.value, there, ways), there, tuple(ways))

    def beside_type(self, kind: int, step: int) -> int | None:
        """The next type that many templates have."""
        while 0 < (kind := kind + step) < 200:
            if kind in self.types and self.type_votes[kind][self.types[kind]] >= 20:
                return kind
        return None

    def find_page_form(self, need: Need) -> Found:
        """The kind of a page of the menu, or the number behind its setting: from the pages that both have."""
        votes: collections.Counter[int] = collections.Counter()
        pairs = {one.address: two.address for _, one, two, _ in self.page_pairs}
        for address, there in {**self.anchors, **pairs}.items():
            if (
                self.ours.holds(address, menus.PAGE)
                and self.ours.word(address + need.at) == need.value
                and menus.page_at(self.ours, address)
                and menus.page_at(self.other, there)
            ):
                votes[self.other.word(there + need.at)] += 1
        best = most(votes)
        if not best or best[1] * 2 <= best[2]:
            return Found("missing", note="no page of the menu that both have shows it")
        ways = [f"{best[1]} of {best[2]} pages"] + ["several pages"] * (best[1] > 1)
        return Found(self.state(need.value, best[0], ways), best[0], tuple(ways))

    def find_item(self, need: Need) -> Found:
        """A row of the menu; with `at` it has to be on that page."""
        found = self.by_label(need.value, "item")
        if not need.at or found.value is None:
            return found
        page = self.page(need.at)
        there = menus.page_at(self.other, page.value) if page.value else None
        if not there:
            return Found(
                "missing",
                found.value,
                found.ways,
                f"its page {need.at:#x} is not there",
            )
        if all(row.item != found.value for row in there.rows):
            return Found(
                "changed",
                found.value,
                found.ways,
                f"{found.note} is not on the page {there.address:#x} any more",
            )
        return found._replace(ways=(*found.ways, "on the same page"))

    def find_count_of_texts(self, need: Need) -> Found:
        ours, other = (
            next((len(rows) for rows in one.values()), 0) for one in self.texts
        )
        if ours != need.value or not other:
            return Found(
                "unsure",
                note="the texts are not in the image"
                if not other
                else f"our own image has {ours:#x}",
            )
        in_code = (
            self.constants[need.value][other]
            or self.constants[need.value - 1][other - 1]
        )
        ways = ["length of the table", *(["constants in the code"] if in_code else [])]
        return Found(self.state(need.value, other, ways), other, tuple(ways))

    def find_free_text(self, need: Need) -> Found:
        """Numbers behind the last text are places for texts that are made while the camera runs."""
        ours, other = (
            next((len(rows) for rows in one.values()), 0) for one in self.texts
        )
        if not ours or not other:
            return Found("unsure", note="the texts are not in the image")
        value = need.value - ours + other
        lookup = next(
            (
                one.value
                for one in self.collected.needs
                if one.use.startswith("TEXT:") or one.use == "TEXT"
            ),
            0,
        )
        limit = next(
            (
                two
                for one, two in self.numbers_that_differ(lookup)
                if need.value <= one < need.value + 0x200
            ),
            None,
        )
        if (
            limit is None
            and self.ours.data != self.other.data
            and not self.equal_code(lookup)
        ):
            return Found(
                "unsure",
                value,
                ("the same distance behind the last text",),
                "how many numbers the firmware accepts is not known",
            )
        if limit is not None and value > limit:
            room = (
                f"{limit - other + 1} of them are there"
                if limit > other
                else "there are none"
            )
            return Found(
                "changed",
                None,
                (),
                f"no such places: the firmware looks up numbers up to {limit:#x}, its texts end at {other - 1:#x}; {room}",
            )
        ways = (
            "the same distance behind the last text",
            "the firmware accepts this number",
        )
        return Found(self.state(need.value, value, list(ways)), value, ways)

    def find_count_of_images(self, need: Need) -> Found:
        count = len(self.pictures[1])
        if not count:
            return Found("missing", note="no table of pictures")
        value = min(need.value, count)
        return Found(
            self.state(need.value, value, ["", ""]), value, ("length of the table",)
        )

    # Stock values

    def find_word(self, need: Need) -> Found:
        """An instruction that the interface replaces."""
        place = self.code(need.at, whole=False)
        if place.value is None:
            return Found("missing", note="its place is not known")
        word = self.other.word(place.value)
        if need.role == "loaded call":
            if word >> 26 != 0x25:
                return Found("changed", word, place.ways, "not a call there")
            offset = word & 0x3FFFFFF
            target = place.value + 4 * (offset - (offset >> 25 << 26))
            old = need.value & 0x3FFFFFF
            stock = need.at + 4 * (old - (old >> 25 << 26))
            if self.matcher.functions.get(stock) != target:
                return Found(
                    "conflict", word, place.ways, f"it calls {target:#x} there"
                )
            return Found(
                "same" if word == need.value else "moved",
                word,
                (*place.ways, "calls the same"),
            )
        if word != need.value:
            return Found(
                "changed",
                word,
                place.ways,
                f"entry.S repeats this instruction; there it is {word:#010x}",
            )
        return Found("same", word, (*place.ways, "read there"))

    def find_colour(self, need: Need) -> Found:
        palette = max(
            address for address in self.collected.build.PALETTES if address <= need.at
        )
        place = self.data(palette)
        if place.value is None:
            return Found("missing", note="the palette is not known")
        there = place.value + need.at - palette
        if self.ours.word(need.at) == self.other.word(there):
            return Found("same", need.value, ("read there",))
        red, green, blue, _ = self.other.word(there).to_bytes(4, "little")
        return Found(
            "changed",
            red << 16 | green << 8 | blue,
            ("read there",),
            f"the palette has {red:02x}{green:02x}{blue:02x} there",
        )

    def find_field(self, need: Need) -> Found:
        """What stands in a page of the menu that the interface copies."""
        found = self.page(need.at)
        page = menus.page_at(self.other, found.value) if found.value else None
        if not page:
            return Found("missing", note=f"the page {need.at:#x} is not known")
        if need.role == "size":  # of its rows and the one that ends them, in words
            value = (len(page.rows) + 1) * menus.ITEM // 4
        else:
            value = getattr(page, need.role)
        return Found(
            self.state(need.value, value, list(found.ways)),
            value,
            (*found.ways, "read there"),
        )

    def page(self, address: int) -> Found:
        """A page of the menu: by the name of its number, by the way through the menu, and by the code."""
        ways, candidates = [], collections.Counter()

        def add(there: int, weight: int, way: str) -> None:
            candidates[there] += weight
            ways.append((there, way))

        page = menus.page_at(self.ours, address)
        numbered = self.by_number
        number = self.numbers["page"].get(page.number) if page else None
        own = (
            page and numbered[0].get(page.number) == address
        )  # two pages can have a number
        if own and number in numbered[1]:
            add(numbered[1][number], 2, "name of its number")
        if votes := most(self.pages.get(address)):
            add(votes[0], 1, "way through the menu")
        if votes := most(self.matcher.data.get(address)):
            add(votes[0], 1 + (votes[1] > 2), f"{votes[1]} of {votes[2]} instructions")
        if not candidates:
            return Found("missing", note="no such page of the menu")
        value, weight = candidates.most_common(1)[0]
        there = menus.page_at(self.other, value)
        if page and there and not own and number == there.number:
            ways.append((value, "the same number as another page, as here"))
        fitting = tuple(way for there, way in ways if there == value)
        against = [f"{way}: {there:#x}" for there, way in ways if there != value]
        if weight * 2 <= candidates.total() or (against and len(fitting) < 2):
            return Found("conflict", value, fitting, "but " + ", ".join(against))
        return Found(
            self.state(address, value, list(fitting)),
            value,
            fitting,
            "but " + ", ".join(against) if against else "",
        )

    def page_field(self, need: Need) -> Found:
        address, name = self.fields[need.value]
        found = self.page(address)
        page = menus.page_at(self.other, found.value) if found.value else None
        if not page:
            return Found("missing", note=f"the page {address:#x} is not known")
        value = page.address + 0x20 if name == "list of items" else getattr(page, name)
        return Found(
            self.state(need.value, value, [*found.ways]),
            value,
            (*found.ways, f"{name} of that page"),
            found.note,
        )

    def page_table(self, need: Need) -> Found:
        """A table that leads from a number of a page to the page. The interface adds the numbers of the pages it copies.

        The rows need not begin at number 0, and there may be gaps, so the address is the one that fits these pages.
        """
        module = self.collected.menu_module
        size, name = (16, "number") if need.value == module.BY_NUMBER else (8, "entry")
        copied = [
            menus.page_at(self.other, self.page(page.address).value or 0)
            for page in module.copied()
        ]
        if not all(copied):
            return Found("missing", note="the pages it leads to are not known")
        votes: collections.Counter[int] = collections.Counter()
        for page in copied:
            wanted = page.address.to_bytes(8, "little")
            for start, end in self.other.parts:
                at = self.other.data.find(wanted, start, end)
                while at >= 0:
                    votes[at - size * getattr(page, name)] += 1
                    at = self.other.data.find(wanted, at + 1, end)
        fitting = [
            base
            for base, count in votes.items()
            if count == len(copied)
            and (
                name == "entry"
                or all(
                    self.other.long(base + 16 * page.number - 8) == page.number
                    for page in copied
                )
            )
        ]
        if len(fitting) != 1:
            return Found(
                "changed",
                None,
                (),
                f"{len(fitting)} tables lead to these pages by their {name}",
            )
        ways = tuple(f"leads to page {page.address:#x}" for page in copied)
        rows = [page for _, other in self.trees.values() for page in other.values()]
        right = sum(
            self.other.long(fitting[0] + size * getattr(page, name)) == page.address
            for page in rows
        )
        note = (
            ""
            if fitting[0] == self.anchors.get(need.value, fitting[0])
            else f"the table begins at {self.anchors[need.value]:#x}: its rows have gaps"
        )
        return Found(
            self.state(need.value, fitting[0], list(ways)),
            fitting[0],
            (*ways, f"and to {right} of {len(rows)} pages"),
            note,
        )

    # The start-up code

    def find_start_code(self, need: Need) -> Found:
        start = self.other.directory["start"]
        if not start:
            return Found(
                "unsure",
                note="the image does not hold the start-up code; make it with image.py",
            )
        code = bytes(self.other.data[start["at"] : start["at"] + start["size"]])
        ways = ("read there",)
        if need.role == "sum":
            value = zlib.crc32(code[need.at : need.last])
            note = (
                ""
                if value == need.value
                else "the start-up code is another one: the installer must not run"
            )
            if not need.at and value != need.value:
                note = "the head of the flash is another one"
            return Found(
                "same" if value == need.value else "changed", value, ways, note
            )
        if need.role == "word":
            value = int.from_bytes(code[need.at : need.at + 4], "little")
            return Found(
                "same" if value == need.value else "changed",
                value,
                ways,
                "" if value == need.value else "another instruction",
            )
        used = len(code[need.at : need.last].strip(b"\xff"))
        return Found(
            "changed" if used else "same",
            need.value,
            ways,
            "not blank there" if used else "",
            need.last,
        )

    # Groups of elements

    def new_elements(self, start: int, end: int) -> list[int]:
        """Templates between two addresses of the other image that its code uses and that have no counterpart."""
        new = self.only[1]
        return new[bisect.bisect_left(new, start) : bisect.bisect_left(new, end)]

    def group(self, group: Group) -> GroupResult:
        first = bisect.bisect_left(self.element_list, group.first)
        last = bisect.bisect_left(self.element_list, group.end)
        changed = []
        for address in self.element_list[first:last]:
            there = self.elements[address]
            fields = {}
            for name, step in FIELDS.items():
                one, two = self.ours.half(address + step), self.other.half(there + step)
                if (self.types.get(one, one) if name == "type" else one) != two:
                    fields[name] = one - (one >> 15 << 16), two - (two >> 15 << 16)
            if fields:
                changed.append(ChangedElement(address, there, fields))
        start, end = self.boundary(group.first).value, self.boundary(group.end).value
        new = self.new_elements(start, end) if start and end else []
        missing = [
            address for address in self.only[0] if group.first <= address < group.end
        ]
        strays = [
            one
            for one, there in {**self.elements, **dict(self.named_templates)}.items()
            if start
            and end
            and (group.first <= one < group.end) != (start <= there < end)
        ]
        return GroupResult(last - first, missing, changed, new, sorted(strays))


def resolve(ours: pathlib.Path, other: pathlib.Path, collected: Collector) -> Resolver:
    return Resolver(Image(ours), Image(other), collected).run()
