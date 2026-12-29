"""Where our interface leads elsewhere than Fujifilm's own menu of the same firmware, from the records of two walks."""

import json
import pathlib
from collections.abc import Iterable, Iterator
from typing import NamedTuple

from tour import FORMAT, RECORD


class Walks(NamedTuple):
    """Several walks of one menu, taken together."""

    menu: str
    ways: dict[str, dict[str, str]]  # "page/row": key: "page/row"
    pages: dict[str, str]  # page: how it was reached
    faults: list[dict[str, str]]
    complete: bool


class Comparison(NamedTuple):
    same: int
    different: list[tuple[str, str, str, str]]  # place, key, where ours leads, theirs
    ours: list[dict[str, str]]  # faults that only our walk had
    both: list[dict[str, str]]  # faults that Fujifilm's own menu has at the same place
    missing: list[str]  # places of a page that both walked, which ours never reached
    pages: list[str]  # pages that only Fujifilm's menu led to


def read(directories: Iterable[pathlib.Path]) -> Walks:
    menu, ways, pages, faults, complete = "", {}, {}, [], True
    for directory in directories:
        record = json.loads((directory / RECORD).read_text())
        if record.get("format") != FORMAT:
            raise ValueError(f"{directory} is no walk of this version")
        if menu and record["menu"] != menu:
            raise ValueError("walks of ours and of Fujifilm's own menu are mixed")
        menu = record["menu"]
        for place, keys in record["ways"].items():
            ways.setdefault(place, {}).update(keys)
        pages.update(record["pages"])
        faults += record["faults"]
        complete &= record["complete"]
    return Walks(menu, ways, pages, faults, complete)


def compare(ours: Walks, theirs: Walks) -> Comparison:
    same, different = 0, []
    for place, keys in ours.ways.items():
        for key, leads in keys.items():
            there = theirs.ways.get(place, {}).get(key)
            if there == leads:
                same += 1
            elif there:
                different.append((place, key, leads, there))
    known = {(fault["place"], fault["key"]) for fault in theirs.faults}
    alone, both = [], []
    for fault in ours.faults:
        (both if (fault["place"], fault["key"]) in known else alone).append(fault)
    walked = {place.partition("/")[0] for place in ours.ways}
    return Comparison(
        same,
        different,
        alone,
        both,
        [
            place
            for place in theirs.ways
            if place not in ours.ways and place.partition("/")[0] in walked
        ],
        [page for page in theirs.pages if page not in ours.pages],
    )


def shown(result: Comparison, ours: Walks, theirs: Walks) -> Iterator[str]:
    def name(place: str) -> str:
        page, _, row = place.partition("/")
        where = theirs.pages.get(page) or ours.pages.get(page, "")
        return f"{place}{f' ({where}, row {row})' if where else ''}"

    if ours.menu != "interface" or theirs.menu != "firmware":
        yield "!! These are not a walk of ours and one of Fujifilm's own menu."
    for walks, whose in (ours, "Our"), (theirs, "Fujifilm's"):
        if not walks.complete:
            yield f"!! {whose} menu was not walked to the end."
    for place, key, leads, there in result.different:
        yield f"!! {name(place)} {key}: ours leads to {leads}, Fujifilm's to {there}"
    for fault in result.ours:
        yield f"!! {fault['where']} {fault['key']}: {fault['what']}"
    for place in result.missing:
        yield f"!! {name(place)}: a row that ours never reached"
    for fault in result.both:
        yield f"In both menus: {fault['where']} {fault['key']}: {fault['what']}"
    for page in result.pages:
        yield f"Only in Fujifilm's walk: page {page} ({theirs.pages[page]})"
    yield (
        f"{result.same} ways the same, {len(result.different)} different, "
        f"{len(result.ours)} faults only in ours, {len(result.missing)} rows not reached"
    )


def passed(result: Comparison, ours: Walks, theirs: Walks) -> bool:
    return bool(
        result.same
        and not (result.different or result.ours or result.missing)
        and ours.complete
        and theirs.complete
        and (ours.menu, theirs.menu) == ("interface", "firmware")
    )
