"""What has to change in the interface for another firmware?

  check.py --from XE5-112.ram --to OTHER.ram --out NEW_DIRECTORY [--interface camera/x-e5] [--decisions FILE] [--id xm5-130]

Both are memory images (image.py); an update file of Fujifilm (.DAT) does as well. The first one belongs to the firmware
that the interface is made for. In the new directory:

  report.md        a short answer, what needs a person in the order in which it has to work, then the tables
  addresses.json   the same for programs, and the input of `build.py --firmware`
  decisions.json   what is open, for a person to fill in (decisions.py); keep it as camera/port/<camera>-<version>.json

The exit status is 0 only if nothing needs a person. Nothing in the files comes out of the firmware but addresses,
numbers, single replaced instructions and names of menu rows.
"""

import argparse
import collections
import contextlib
import hashlib
import json
import pathlib
import sys
import tempfile
import time
from collections.abc import Iterator
from typing import Any

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import decisions  # noqa: E402
import image  # noqa: E402
import needs  # noqa: E402
import report  # noqa: E402
import resolve  # noqa: E402
import room  # noqa: E402
from needs import Need  # noqa: E402
from resolve import Found, Resolver  # noqa: E402

FORMAT = 1
WALK = HERE.parent / "walk" / "firmware.json"


@contextlib.contextmanager
def opened(path: pathlib.Path) -> Iterator[pathlib.Path]:
    """The image itself, or one made from an update file for as long as it is needed."""
    if path.suffix.lower() != ".dat":
        yield path
        return
    with tempfile.TemporaryDirectory() as directory:
        made = pathlib.Path(directory) / "memory.ram"
        image.write(path, made)
        yield made


def checksum(path: pathlib.Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def hexadecimal(value: int | None) -> str | None:
    return None if value is None else f"{value:#x}"


def places(resolver: Resolver) -> list[dict[str, Any]]:
    """The answers, each once with all places in the sources that need it."""
    rows: dict[tuple, tuple[Need, Found, list[Need]]] = {}
    for need, found in resolver.answers:
        key = need.kind, need.value, need.last, need.at, need.role, found
        rows.setdefault(key, (need, found, []))[2].append(need)
    return [
        {
            "kind": need.kind,
            "value": hexadecimal(need.value),
            "last": hexadecimal(need.last or None),
            "at": hexadecimal(need.at or None),
            "role": need.role,
            "state": found.state,
            "to": hexadecimal(found.value),
            "found_by": list(found.ways),
            "note": found.note,
            "candidates": [
                {"to": hexadecimal(value), "why": why}
                for value, why in (
                    [] if found.handled else resolver.candidates(need, found)
                )
            ],
            "used": [
                {
                    "file": one.file,
                    "line": one.line,
                    "feature": one.feature,
                    "for": one.use,
                }
                for one in uses
            ],
        }
        for need, found, uses in rows.values()
    ]


def rules(resolver: Resolver) -> list[dict[str, Any]]:
    """The rules of the interface for groups of drawing templates, and what changed in the templates."""
    return [
        {
            "first": hexadecimal(group.first),
            "end": hexadecimal(group.end),
            "file": group.file,
            "line": group.line,
            "feature": group.feature,
            "templates": result.count,
            "differs": bool(
                result.missing or result.changed or result.new or result.strays
            ),
            "changed": [
                {
                    "address": hexadecimal(one.ours),
                    "to": hexadecimal(one.other),
                    "fields": one.fields,
                }
                for one in result.changed
            ],
            "gone": [hexadecimal(one) for one in result.missing],
            "new": [hexadecimal(one) for one in result.new],
            "strays": [hexadecimal(one) for one in result.strays],
        }
        for group, result in resolver.groups
    ]


def plain(item: str) -> str:
    return item.removeprefix("UI_MENUCOM_ITEM_").removeprefix("MSG_")


def menu(resolver: Resolver) -> dict[str, Any]:
    def categories(side: int, root: int | None) -> list[str]:
        page = resolver.trees[own][side].get(root) if root else None
        names = (
            (
                (resolver.row_text(side, page, row), resolver.item_name(side, row.item))
                for row in page.rows
            )
            if page
            else ()
        )
        return [
            text or plain(item).removeprefix("TAB_").lower() for text, item in names
        ]

    trees = []
    for own, there in resolver.roots.items():
        found = there if there in resolver.trees[own][1] else None
        trees.append(
            {
                "root": hexadecimal(own),
                "there": hexadecimal(found),
                "categories": categories(0, own),
                "categories_there": categories(1, found),
            }
        )
    changes = [
        {
            **change._asdict(),
            "root": hexadecimal(change.root),
            "ways": list(change.ways),
            "item": plain(change.item),
        }
        for change in resolver.menu
    ]
    return {"trees": trees, "changes": changes}


def walk(resolver: Resolver) -> dict[str, str | None]:
    """Where camera/walk finds the open page of the menu there; the interface does not wait for these."""
    found = {}
    for name in "open", "root", "motion":
        value = int(json.loads(WALK.read_text())[name], 16)
        need = Need("address", value, WALK.name, 0, 0, 0, name, "walk")
        answer = resolver.answer(need)
        found[name] = hexadecimal(answer.value) if answer.handled else None
    return found


def places_it_takes(resolver: Resolver) -> dict[str, Any]:
    """How large they are there (room.py). The addresses in them are needs of their own; nothing waits for this."""
    need = Need(
        "address", needs.CHOOSER, "room.py", 0, 0, 0, "type of a language", "room"
    )
    state = resolver.answer(need).state
    return room.compare(resolver.ours, resolver.other, resolver.collected.build, state)


def result(
    resolver: Resolver,
    options: argparse.Namespace,
    paths: tuple[pathlib.Path, pathlib.Path],
) -> dict[str, Any]:
    count = collections.Counter(found.state for _, found in resolver.answers)
    return {
        "format": FORMAT,
        "from": {"name": options.ours.name, "sha256": checksum(paths[0])},
        "to": {
            "name": options.other.name,
            "sha256": checksum(paths[1]),
            "id": options.id,
        },
        "summary": {
            "places": len(resolver.answers),
            **{state: count[state] for state in resolve.HANDLED},
            "rules": len(resolver.groups),
        },
        "places": places(resolver),
        "element_types": {
            str(ours): other for ours, other in sorted(resolver.types.items())
        },
        "rules": rules(resolver),
        "menu": menu(resolver),
        "idle_words": resolver.idle,
        "walk": walk(resolver),
        "room": places_it_takes(resolver),
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--from",
        dest="ours",
        type=pathlib.Path,
        required=True,
        help="image of the firmware the interface is made for",
    )
    parser.add_argument(
        "--to",
        dest="other",
        type=pathlib.Path,
        required=True,
        help="image of the other firmware",
    )
    parser.add_argument(
        "--out", type=pathlib.Path, required=True, help="new directory for the results"
    )
    parser.add_argument(
        "--interface",
        type=pathlib.Path,
        default=needs.INTERFACE,
        help="sources (default: camera/x-e5)",
    )
    parser.add_argument(
        "--decisions",
        type=pathlib.Path,
        help="what a person decided for this firmware before",
    )
    parser.add_argument(
        "--id",
        default="",
        help="name of the other firmware in FujiMod (xm5-130), for the small card",
    )
    options = parser.parse_args()
    if options.out.exists():
        parser.error(f"{options.out} exists already")
    start = time.monotonic()
    collected = needs.collect(options.interface.resolve())
    for file, line, what in collected.unclear:
        print(
            f"{file}:{line}: a number whose meaning is not known: {what}",
            file=sys.stderr,
        )
    try:
        decided = (
            decisions.Decisions.read(options.decisions)
            if options.decisions
            else decisions.nobody()
        )
        options.id = options.id or decided.content.get("id", "")
        with opened(options.ours) as ours, opened(options.other) as other:
            sums = checksum(ours), checksum(other)
            if options.decisions:
                decided.check(*sums)
            data = result(
                resolve.resolve(ours, other, collected), options, (ours, other)
            )
        decisions.apply(data, decided)
    except decisions.NotValid as error:
        parser.error(str(error))
    for entry in decided.idle():
        print(f"not needed any more: the decision for {entry}", file=sys.stderr)
    options.out.mkdir(parents=True)
    for name, content in (
        ("addresses", data),
        ("decisions", decisions.draft(data, decided)),
    ):
        (options.out / f"{name}.json").write_text(
            json.dumps(content, indent=1, ensure_ascii=False) + "\n"
        )
    (options.out / "report.md").write_text(report.report(data))
    print(report.verdict(data).replace("**", ""), f"({time.monotonic() - start:.0f} s)")
    return int(bool(decisions.still_open(data) or collected.unclear))


if __name__ == "__main__":
    sys.exit(main())
