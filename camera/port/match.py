"""Finds the functions and the data of one memory image in another.

Both cameras are built from the same source, so most functions have the same instructions apart from addresses, and
they lie in the same order. Three things say which function of the new image is which of ours, and they do not depend
on each other:

- code: its instructions exist once in either image, or are the most similar ones between two known neighbours,
- calls: known functions call it at the same place,
- order: it lies between the same neighbours.

Data has no content that could be compared. It is found by the instructions that form its address: the same instruction
of a known function forms the address of the same data. Every such pair is a vote.
"""

import array
import bisect
import collections
import difflib

from arm import Image, constant

SHORT = 6  # instructions; a shorter function says nothing by its content alone
SIMILAR = 0.6
LIKE = 0.9  # from here on a function counts as the same
RUN = 5  # instructions that have to be equal in a row to be a sign in a long function


def longest_rising(pairs: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """The longest run of pairs that rises on both sides; `pairs` rises on the first."""
    tails: list[int] = []
    last: list[int] = []
    before = []
    for place, (_, value) in enumerate(pairs):
        at = bisect.bisect_left(tails, value)
        if at == len(tails):
            tails.append(value)
            last.append(place)
        else:
            tails[at] = value
            last[at] = place
        before.append(last[at - 1] if at else -1)
    chain = []
    place = last[-1] if last else -1
    while place >= 0:
        chain.append(pairs[place])
        place = before[place]
    return chain[::-1]


def trimmed(normal: bytes) -> bytes:
    """Without the zeros behind the last function of a stretch."""
    return normal[: -(-len(normal.rstrip(b"\0")) // 4) * 4]


def words_of(normal: bytes) -> list[int]:
    return array.array("I", normal).tolist()


def likeness(one: collections.Counter, other: collections.Counter, sizes: int) -> float:
    if not sizes:
        return 0.0
    if len(one) > len(other):
        one, other = other, one
    return (
        2
        * sum(min(count, other[word]) for word, count in one.items() if word in other)
        / sizes
    )


class Matcher:
    def __init__(self, ours: Image, other: Image) -> None:
        self.ours, self.other = ours, other
        self.functions: dict[int, int] = {}
        self.back: dict[int, int] = {}
        self.how: dict[int, set[str]] = collections.defaultdict(set)
        self.called: dict[int, collections.Counter[int]] = collections.defaultdict(
            collections.Counter
        )
        self.data: dict[int, collections.Counter[int]] = collections.defaultdict(
            collections.Counter
        )
        self.weak: dict[int, collections.Counter[int]] = collections.defaultdict(
            collections.Counter
        )
        self.users: dict[int, set[int]] = collections.defaultdict(
            set
        )  # the functions that form an address of ours
        self.blocks: dict[int, list[tuple[int, int, int]]] = {}
        self.conflicts: dict[int, tuple[int, int]] = {}
        self.counted: set[tuple[int, int]] = set()

    def run(self) -> None:
        for one in (self.ours, self.other):
            if not one.starts:
                one.analyse()
        self.sides = [self.describe(one) for one in (self.ours, self.other)]
        self.by_content()
        for _ in range(4):
            self.count_calls()
            if not self.by_calls():
                break
        self.count_calls()
        self.count_data()

    @staticmethod
    def describe(one: Image) -> tuple[list[int], list[int], list[int]]:
        """Beginnings, hashes and sizes of all functions."""
        starts = one.starts
        hashes, sizes = [], []
        for start in starts:
            _, normal = one.content(start, one.end_of(start))
            normal = trimmed(normal)
            hashes.append(hash(normal))
            sizes.append(len(normal) // 4)
        return starts, hashes, sizes

    def pair(self, ours: int, other: int, how: str) -> None:
        old = self.functions.get(ours)
        if old is not None and old != other:
            self.back.pop(old, None)
            self.how[ours].clear()
        taken = self.back.get(other)
        if taken is not None and taken != ours:
            self.functions.pop(taken, None)
            self.how.pop(taken, None)
        self.functions[ours] = other
        self.back[other] = ours
        self.how[ours].add(how)

    # By content and order

    def by_content(self) -> None:
        (a, hash_a, size_a), (b, hash_b, _) = self.sides
        count_a, count_b = collections.Counter(hash_a), collections.Counter(hash_b)
        place_b = {
            value: place for place, value in enumerate(hash_b) if count_b[value] == 1
        }
        unique = [
            (place, place_b[value])
            for place, value in enumerate(hash_a)
            if size_a[place] >= SHORT and count_a[value] == 1 and value in place_b
        ]
        chain = longest_rising(unique)
        in_order = set(chain)
        for one, other in unique:
            self.pair(a[one], b[other], "code")
            if (one, other) in in_order:
                self.how[a[one]].add("order")
        gaps = []
        before = (-1, -1)
        for pair in [*chain, (len(a), len(b))]:
            gaps.append((before[0] + 1, pair[0], before[1] + 1, pair[1]))
            before = pair
        while gaps:
            gap = gaps.pop()
            gaps += self.fill(*gap)

    def fill(
        self, a0: int, a1: int, b0: int, b1: int
    ) -> list[tuple[int, int, int, int]]:
        """Pairs what lies between two known neighbours. Returns the gaps that are left, if it is worth another look."""
        (a, hash_a, _), (b, hash_b, _) = self.sides
        while a0 < a1 and b0 < b1 and hash_a[a0] == hash_b[b0]:
            self.pair(a[a0], b[b0], "order")
            a0, b0 = a0 + 1, b0 + 1
        while a0 < a1 and b0 < b1 and hash_a[a1 - 1] == hash_b[b1 - 1]:
            a1, b1 = a1 - 1, b1 - 1
            self.pair(a[a1], b[b1], "order")
        if a0 >= a1 or b0 >= b1:
            return []
        one, other = hash_a[a0:a1], hash_b[b0:b1]
        count_one, count_other = collections.Counter(one), collections.Counter(other)
        place_b = {
            value: place for place, value in enumerate(other) if count_other[value] == 1
        }
        chain = longest_rising([
            (place, place_b[value])
            for place, value in enumerate(one)
            if count_one[value] == 1 and value in place_b
        ])
        if not chain:
            self.similar(a0, a1, b0, b1)
            return []
        gaps = []
        before = (-1, -1)
        for pair in [*chain, (a1 - a0, b1 - b0)]:
            if pair[0] < a1 - a0:
                self.pair(a[a0 + pair[0]], b[b0 + pair[1]], "order")
            gaps.append((
                a0 + before[0] + 1,
                a0 + pair[0],
                b0 + before[1] + 1,
                b0 + pair[1],
            ))
            before = pair
        return gaps

    def similar(self, a0: int, a1: int, b0: int, b1: int) -> None:
        """Pairs changed functions in a gap so that the sum of their likeness is the highest, in the same order."""
        rows, columns = a1 - a0, b1 - b0
        if rows * columns > 3000:
            return
        (a, _, size_a), (b, _, size_b) = self.sides
        one = [self.count_words(self.ours, a[place]) for place in range(a0, a1)]
        other = [self.count_words(self.other, b[place]) for place in range(b0, b1)]
        same = [
            [
                likeness(x, y, size_a[a0 + row] + size_b[b0 + column])
                for column, y in enumerate(other)
            ]
            for row, x in enumerate(one)
        ]
        best = [[0.0] * (columns + 1) for _ in range(rows + 1)]
        for row in range(rows - 1, -1, -1):
            for column in range(columns - 1, -1, -1):
                here = same[row][column]
                taken = best[row + 1][column + 1] + here if here >= SIMILAR else 0.0
                best[row][column] = max(
                    best[row + 1][column], best[row][column + 1], taken
                )
        row = column = 0
        while row < rows and column < columns:
            here = same[row][column]
            if (
                here >= SIMILAR
                and best[row][column] == best[row + 1][column + 1] + here
            ):
                self.pair(a[a0 + row], b[b0 + column], "order")
                row, column = row + 1, column + 1
            elif best[row][column] == best[row + 1][column]:
                row += 1
            else:
                column += 1

    @staticmethod
    def count_words(one: Image, start: int) -> collections.Counter[int]:
        _, normal = one.content(start, one.end_of(start))
        return collections.Counter(words_of(trimmed(normal)))

    # Instructions

    def matching(self, ours: int) -> list[tuple[int, int, int]]:
        """Stretches of equal instructions of a pair of functions: place in ours, place in the other, length."""
        if ours in self.blocks:
            return self.blocks[ours]
        other = self.functions[ours]
        _, one = self.ours.content(ours, self.ours.end_of(ours))
        _, two = self.other.content(other, self.other.end_of(other))
        if one == two:
            blocks = [(0, 0, len(one) // 4)]
        else:
            blocks = equal_stretches(words_of(one), words_of(two))
        self.blocks[ours] = blocks
        return blocks

    def instruction(self, address: int) -> int | None:
        """The same instruction in the other image."""
        ours = self.ours.function_at(address)
        if ours is None or ours not in self.functions:
            return None
        place = (address - ours) // 4
        for at, to, length in self.matching(ours):
            if at <= place < at + length:
                return self.functions[ours] + 4 * (to + place - at)
        return None

    def likeness_of(self, ours: int) -> float:
        """How much of a function and its counterpart is equal, from 0 to 1."""
        other = self.functions[ours]
        size = self.ours.end_of(ours) - ours + self.other.end_of(other) - other
        return 8 * sum(length for *_, length in self.matching(ours)) / size

    # By calls

    def count_calls(self) -> None:
        for ours, other in self.functions.items():
            if (ours, other) in self.counted:
                continue
            self.counted.add((ours, other))
            one, two = self.ours, self.other
            first, last = one.calls_in(ours, one.end_of(ours))
            begin, end = two.calls_in(other, two.end_of(other))
            if first == last or begin == end:
                continue
            blocks = self.matching(ours)
            if (
                len(blocks) == 1
                and last - first == end - begin
                and blocks[0][2] * 4 == one.end_of(ours) - ours
            ):
                for place in range(last - first):
                    self.called[one.calls_to[first + place]][
                        two.calls_to[begin + place]
                    ] += 1
                continue
            there = {
                two.calls_at[place]: two.calls_to[place] for place in range(begin, end)
            }
            for place in range(first, last):
                at = self.instruction(one.calls_at[place])
                if at in there:
                    self.called[one.calls_to[place]][there[at]] += 1

    def by_calls(self) -> int:
        """Pairs what known functions call, and corrects what only the order said. Returns how many pairs changed."""
        changed = 0
        for ours, votes in self.called.items():
            (other, count), *others = votes.most_common(2)
            if others and others[0][1] * 2 > count:
                continue
            known = self.functions.get(ours)
            if known == other:
                self.how[ours].add("calls")
                continue
            if known is not None and "code" in self.how[ours]:
                if count > 1:
                    self.conflicts[ours] = known, other
                continue
            taken = self.back.get(other)
            if taken is not None and (
                "code" in self.how[taken] or self.votes_for(taken, other) >= count
            ):
                continue
            if known is not None and count < 2 and self.likeness_of(ours) > 0.9:
                continue
            self.blocks.pop(ours, None)
            self.pair(ours, other, "calls")
            changed += 1
        return changed

    def votes_for(self, ours: int, other: int) -> int:
        return self.called[ours][other] if ours in self.called else 0

    # Data

    def count_data(self) -> None:
        for ours, other in self.functions.items():
            one = self.ours.references(ours, self.ours.end_of(ours))
            if not one:
                continue
            there = dict(self.other.references(other, self.other.end_of(other)))
            if not there:
                continue
            blocks = self.matching(ours)
            votes = self.data if self.likeness_of(ours) >= LIKE else self.weak
            at = 0
            for place, address in one:
                while at < len(blocks) and place >= blocks[at][0] + blocks[at][2]:
                    at += 1
                if at == len(blocks):
                    break
                if place < blocks[at][0]:
                    continue
                found = there.get(blocks[at][1] + place - blocks[at][0])
                if found is not None:
                    votes[address][found] += 1
                    self.users[address].add(ours)
        # a function that changed counts only where no other does
        for address, votes in self.weak.items():
            self.data.setdefault(address, votes)
        self.known_data = sorted(self.data)


def equal_stretches(one: list[int], two: list[int]) -> list[tuple[int, int, int]]:
    """Stretches that are equal in both, in the same order: place in one, place in two, length."""
    head = 0
    most = min(len(one), len(two))
    while head < most and one[head] == two[head]:
        head += 1
    tail = 0
    while tail < most - head and one[-1 - tail] == two[-1 - tail]:
        tail += 1
    blocks = [(0, 0, head)] if head else []
    gaps = [(head, len(one) - tail, head, len(two) - tail)]
    while gaps:
        a0, a1, b0, b1 = gaps.pop()
        if a0 >= a1 or b0 >= b1:
            continue
        if (a1 - a0) * (b1 - b0) <= 250_000:
            found = difflib.SequenceMatcher(
                None, one[a0:a1], two[b0:b1], False
            ).get_matching_blocks()
            blocks += [(a0 + at, b0 + to, length) for at, to, length in found if length]
            continue
        # too long for that: first what exists once on either side, then what lies between
        anchors = once_in_both(one, two, a0, a1, b0, b1)
        place, there = a0, b0
        for at, to in anchors:
            if at < place or to < there:
                continue
            start, begin, end = at, to, at + RUN
            while start > place and begin > there and one[start - 1] == two[begin - 1]:
                start, begin = start - 1, begin - 1
            while end < a1 and to + end - at < b1 and one[end] == two[to + end - at]:
                end += 1
            blocks.append((start, begin, end - start))
            if at != a0 or to != b0:
                gaps.append((place, start, there, begin))
            place, there = end, to + end - at
        if anchors:
            gaps.append((place, a1, there, b1))
    if tail:
        blocks.append((len(one) - tail, len(two) - tail, tail))
    return sorted(blocks)


def once_in_both(
    one: list[int], two: list[int], a0: int, a1: int, b0: int, b1: int
) -> list[tuple[int, int]]:
    """Runs of a few instructions that exist once in either stretch."""
    places = []
    for words, start, end in ((one, a0, a1), (two, b0, b1)):
        seen: dict[tuple[int, ...], int] = {}
        for place in range(start, end - RUN + 1):
            run = tuple(words[place : place + RUN])
            seen[run] = -1 if run in seen else place
        places.append(seen)
    pairs = [
        (at, places[1][run])
        for run, at in places[0].items()
        if at >= 0 and places[1].get(run, -1) >= 0
    ]
    return longest_rising(sorted(pairs))


def constants(matcher: Matcher, ours: int) -> list[tuple[int, int, int, int]]:
    """Constants in equal instructions of a pair of functions, apart from those of addresses and jumps: place in ours,
    place in the other, our value, the other value."""
    one, two = matcher.ours, matcher.other
    other = matcher.functions[ours]
    words, _ = one.content(ours, one.end_of(ours))
    there, _ = two.content(other, two.end_of(other))
    addresses = {
        place
        for place, address in one.references(ours, one.end_of(ours))
        if address >= 0x10000
    }
    found = []
    for at, to, length in matcher.matching(ours):
        for step in range(length):
            if at + step in addresses:
                continue
            first, second = constant(words[at + step]), constant(there[to + step])
            if first and second:
                found.append((
                    ours + 4 * (at + step),
                    other + 4 * (to + step),
                    first[1],
                    second[1],
                ))
    return found


def changed_constants(matcher: Matcher, ours: int) -> list[tuple[int, int, int, int]]:
    """Those of them that differ."""
    return [row for row in constants(matcher, ours) if row[2] != row[3]]
