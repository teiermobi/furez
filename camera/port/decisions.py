"""What a person decided about places that the tool could not settle, kept in a file for each camera and version.

    {
     "format": 1,
     "from": "<sha256 of the image of our firmware>",
     "to": "<sha256 of the image of the other one>",
     "id": "xm5-130",
     "places": [{"kind": "image", "value": "0x885", "to": "0x7a1", "reason": "the same symbol, drawn anew"}],
     "rules": [{"first": "0x6572700", "end": "0x6572d00", "reason": "compared the positions, the rule still fits"}],
     "menu": {"rows": 3, "reason": "the new rows are fine as they are"}
    }

A place is meant by its kind and value, and by `at` and `role` if the entry has them. With `last` the entry is for all
values from `value` on, and `to` counts on with them. `to` is an address or a number, or "none" for a text, a
picture or a row that the other camera does not have; then nothing takes its place. An entry without a reason is not a
decision. The file holds numbers and reasons only, never anything out of a firmware.
"""

import json
import pathlib
from typing import Any

from needs import INSTALLER

FORMAT = 1
NOWHERE = 0xFFFF  # no text and no picture has this number
OPEN = ("changed", "unsure", "conflict", "missing")


class NotValid(Exception):
    pass


def number(text: str | None) -> int | None:
    return None if text is None else int(text, 16)


def only_for_the_installer(place: dict[str, Any]) -> bool:
    return all(use["feature"] == INSTALLER for use in place["used"])


def can_be_none(place: dict[str, Any]) -> bool:
    """Whether something is left to build if nothing takes the place of this one."""
    if only_for_the_installer(
        place
    ):  # the installer is for one firmware only and never built for another one
        return True
    if place["kind"] in ("text", "image"):
        return place["role"] in ("compared", "named", "range", "range end", "digits")
    return place["kind"] == "item"


class Decisions:
    def __init__(self, content: dict[str, Any], name: str) -> None:
        self.content, self.name = content, name
        self.used: set[int] = set()
        if content.get("format") != FORMAT:
            raise NotValid(f"{name}: not a file with decisions")

    @classmethod
    def read(cls, path: pathlib.Path) -> "Decisions":
        try:
            return cls(json.loads(path.read_text()), path.name)
        except json.JSONDecodeError as error:
            raise NotValid(f"{path.name}: {error}") from error

    def check(self, ours: str, other: str) -> None:
        if (self.content.get("from"), self.content.get("to")) != (ours, other):
            raise NotValid(f"{self.name} was written for other images than these two")

    def for_place(self, place: dict[str, Any]) -> dict[str, str] | None:
        """The answer of the person: where to, and why."""
        value = int(place["value"], 16)
        for row, entry in enumerate(self.content.get("places", [])):
            first = int(entry["value"], 16)
            last = int(entry.get("last", entry["value"]), 16)
            if (
                entry["kind"] != place["kind"]
                or not first <= value <= last
                or not entry.get("reason", "").strip()
            ):
                continue
            if any(
                name in entry and entry[name] != place[name] for name in ("at", "role")
            ):
                continue
            to = entry.get("to")
            if not to:
                raise NotValid(
                    f"{self.name}: {entry['kind']} {entry['value']} has a reason, but not where it is"
                )
            self.used.add(row)
            if to != "none":
                return {
                    "to": f"{int(to, 16) + value - first:#x}",
                    "reason": entry["reason"],
                }
            if not can_be_none(place):
                raise NotValid(
                    f"{self.name}: {entry['kind']} {entry['value']} cannot be left out by a decision; change the sources instead"
                )
            return {"to": "none", "reason": entry["reason"]}
        return None

    def for_rule(self, first: str, end: str) -> str:
        for entry in self.content.get("rules", []):
            if (entry["first"], entry["end"]) == (first, end):
                return entry.get("reason", "").strip()
        return ""

    def for_menu(self, rows: int) -> str:
        """Counts for this number of rows only: with another one there is something new to look at."""
        menu = self.content.get("menu", {})
        return menu.get("reason", "").strip() if menu.get("rows") == rows else ""

    def idle(self) -> list[str]:
        """Entries that no open place asked for."""
        rows = enumerate(self.content.get("places", []))
        return [
            f"{entry['kind']} {entry['value']}"
            for row, entry in rows
            if row not in self.used and entry.get("reason", "").strip()
        ]


def nobody() -> Decisions:
    return Decisions({"format": FORMAT}, "no decisions")


def apply(data: dict[str, Any], decided: Decisions) -> None:
    """Enters the decisions into the result (check.py), and counts what is still open."""
    for place in data["places"]:
        if place["state"] in OPEN and (answer := decided.for_place(place)):
            place |= {
                "found": place["state"],
                "state": "decided",
                "to": answer["to"],
                "reason": answer["reason"],
            }
    for rule in data["rules"]:
        if rule["differs"]:
            rule["reason"] = decided.for_rule(rule["first"], rule["end"])
    data["menu"]["reason"] = decided.for_menu(len(data["menu"]["changes"]))
    count = data["summary"]
    states = [place["state"] for place in data["places"] for _ in place["used"]]
    count["decided"] = states.count("decided")
    count["person"] = sum(state in OPEN for state in states)
    count["open_rules"] = sum(
        rule["differs"] and not rule["reason"] for rule in data["rules"]
    )
    count["open_menu"] = 0 if data["menu"]["reason"] else len(data["menu"]["changes"])


def still_open(data: dict[str, Any]) -> list[str]:
    """What keeps the build from using a result, in words. Reads the places themselves, not the summary."""
    places = [
        f"{place['kind']} {place['value']}"
        for place in data["places"]
        if place["state"] in OPEN or place["to"] is None
    ]
    rules = [
        f"rule for {rule['first']} to {rule['end']}"
        for rule in data["rules"]
        if rule["differs"] and not rule["reason"]
    ]
    menu = data["menu"]
    return (
        places
        + rules
        + (
            [f"{len(menu['changes'])} rows of the menu"]
            if menu["changes"] and not menu["reason"]
            else []
        )
    )


def draft(data: dict[str, Any], decided: Decisions) -> dict[str, Any]:
    """The file for a person to go on with: the decisions there are, and an entry without a reason for all that is open."""
    kept = decided.content
    places = [
        entry for entry in kept.get("places", []) if entry.get("reason", "").strip()
    ]
    for run in open_places(data):
        first, last = run[0], run[-1]
        entry = {"kind": first["kind"], "value": first["value"]}
        entry |= {"last": last["value"]} if len(run) > 1 else {}
        entry |= {"at": first["at"]} if first["at"] else {}
        places.append({**entry, "to": first["to"] or "", "reason": ""})
        places += [
            {
                **{name: end[name] for name in ("kind", "value", "at")},
                "to": end["to"] or "",
                "reason": "",
            }
            for end in data["places"]
            if end["state"] in OPEN and begin_of(end) == (first["kind"], first["value"])
        ]
    rules = [
        {"first": rule["first"], "end": rule["end"], "reason": rule["reason"]}
        for rule in {
            (rule["first"], rule["end"]): rule
            for rule in data["rules"]
            if rule["differs"]
        }.values()
    ]
    return {
        "format": FORMAT,
        "from": data["from"]["sha256"],
        "to": data["to"]["sha256"],
        "id": data["to"]["id"],
        "places": places,
        "rules": rules,
        "menu": {
            "rows": len(data["menu"]["changes"]),
            "reason": data["menu"]["reason"],
        },
    }


def open_places(data: dict[str, Any]) -> list[list[dict[str, Any]]]:
    """What a person decides at once: a place with all it is used for, or numbers that follow each other here and there."""
    places: dict[tuple, dict[str, Any]] = {}
    begins = {
        (place["kind"], place["value"])
        for place in data["places"]
        if place["state"] in OPEN and place["role"] == "range"
    }
    for place in data["places"]:
        # the end of a range goes with its first number
        if place["state"] in OPEN and begin_of(place) not in begins:
            key = place["kind"], place["value"], place["at"]
            first = places.setdefault(key, {**place, "used": []})
            first["used"] = first["used"] + place["used"]
            first["role"] = first["role"] or place["role"]
    runs: list[list[dict[str, Any]]] = []
    for place in places.values():
        if runs and follows(runs[-1][-1], place):
            runs[-1].append(place)
        else:
            runs.append([place])
    return runs


def begin_of(place: dict[str, Any]) -> tuple[str, str] | None:
    """For the end of a range: its first number."""
    return (place["kind"], place["at"]) if place["role"] == "range end" else None


def follows(one: dict[str, Any], two: dict[str, Any]) -> bool:
    if two["kind"] not in ("text", "image", "free text") or any(
        one[name] != two[name] for name in ("kind", "role", "state")
    ):
        return False
    if (
        one["last"]
        or two["last"]
        or one["at"]
        or two["at"]
        or one["used"][0]["file"] != two["used"][0]["file"]
    ):
        return False
    if int(two["value"], 16) != int(one["value"], 16) + 1:
        return False
    return (
        one["to"] == two["to"]
        if None in (one["to"], two["to"])
        else int(two["to"], 16) == int(one["to"], 16) + 1
    )
