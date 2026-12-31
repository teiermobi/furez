"""Writes the result of check.py for a person: the verdict, then what is open in the order in which it has to work."""

import collections
from typing import Any

import room
from decisions import OPEN, only_for_the_installer, open_places, still_open
from needs import INSTALLER

# What has to work first comes first. A feature that is not named here comes behind these.
ORDER = (
    "memory",
    "small card",
    "drawing",
    "type",
    "keys",
    "menu",
    "menu lists",
    "simple menu",
    "value pages",
    "text entry",
    "wheels",
    "words",
    "photo screen",
    "information display",
    "focus frame",
    "focus area",
    "playback",
    "movie display",
    "quick menu",
    "start page",
    "start picture and film simulations",
    "saving and cleaning",
    "goodbye",
    "transitions",
    "accent colour",
    "icons",
    "access points",
    "update from an app",
)
STATES = {
    "changed": "changed",
    "unsure": "not sure",
    "conflict": "conflict",
    "missing": "not found",
}
ROLES = {
    "entry": "beginning of a function that we take over",
    "call": "call that we take over",
    "target": "what the call leads to",
    "continue": "where the firmware goes on",
    "pointer": "pointer that we change",
    "loaded": "instruction behind the loading of a program part",
    "part start": "beginning of a program part",
    "part end": "end of a program part",
    "free": "free memory",
    "unused": "memory that must be free during the start",
    "type table": "size of a set of type",
    "type memory": "memory behind the type of the menu",
    "size": "size of a list",
    "page": "page of the menu",
    "field": "field of a structure",
    "in the file": "place in a settings file",
    "length": "end of a stretch",
    "boundary": "boundary between templates",
    "table": "table",
    "replaced": "ours takes its place",
    "compared": "looked for",
    "range": "looked for",
    "range end": "looked for",
    "digits": "looked for, and its last digit is read",
    "base": "beginning of a row",
    "beside": "worked out from the one beside it",
    "window": "beginning of a group of 64 KB",
    "window end": "end of a group of 64 KB",
    "named": "gets a word",
}
KINDS = {
    "word": "instruction at",
    "image": "picture",
    "item": "menu row",
    "page": "number of a menu page",
    "page form": "form of a menu page",
    "start code": "start-up code",
    "constant": "number inside of a function",
    "type blocks": "blocks of a set of type at",
}
CODE = ("entry", "call", "target", "continue", "loaded")
HEAD = "A place is a number in the sources of the interface that belongs to the firmware, each time it is used."


def report(data: dict[str, Any]) -> str:
    total = data["summary"]
    lines = [verdict(data), "", f"# {data['from']['name']} to {data['to']['name']}", ""]
    lines += [
        f"{HEAD} {total['same']} are the same there, {total['moved']} have moved, {total['gone']} belong to a text or picture that is not "
        f"there any more and need nothing, {total['decided']} were decided by a person.",
        "",
    ]
    lines += work_list(data)
    lines += open_rules(data)
    lines += menu(data)
    lines += room.report(data["room"])
    lines += features(data)
    lines += found(data)
    return "\n".join(lines) + "\n"


def verdict(data: dict[str, Any]) -> str:
    total = data["summary"]
    fitting = total["places"] - total["person"]
    line = f"**{fitting} of {total['places']} places fit, {total['person'] or 'none'} need{'s' * (total['person'] == 1)} you.**"
    also = []
    if total["open_rules"]:
        also.append(f"{total['open_rules']} rules for drawing templates that changed")
    if total["open_menu"]:
        also.append(f"{total['open_menu']} rows of the menu that differ")
    line += f" Also look at {' and '.join(also)}." if also else ""
    return f"{line} build.py {'refuses this firmware until each has a decision.' if still_open(data) else 'can build for this firmware.'}"


def rank(feature: str) -> tuple[int, str]:
    return (
        len(ORDER) + 1
        if feature == INSTALLER
        else ORDER.index(feature)
        if feature in ORDER
        else len(ORDER)
    ), feature


# What is open


def work_list(data: dict[str, Any]) -> list[str]:
    work = collections.defaultdict(list)
    for run in open_places(data):
        work[min((use["feature"] for use in run[0]["used"]), key=rank)].append(run)
    lines = ["## What needs you", ""]
    if not work:
        return [*lines, "Nothing.", ""]
    lines += [
        "In the order in which it has to work. For each: what our firmware has, the best candidates in the other one with the reason,",
        "and what to do. Then write the decision with its reason into `decisions.json` and run `check.py` again with `--decisions`.",
        "",
    ]
    for feature in sorted(work, key=rank):
        lines += [f"### {feature[0].upper()}{feature[1:]}", ""]
        for run in work[feature]:
            lines += entry(run)
        lines.append("")
    return lines


def entry(run: list[dict[str, Any]]) -> list[str]:
    place = run[0]
    value = (
        place["at"] or "0x0"
        if place["kind"] in ("word", "colour", "start code", "type blocks")
        else place["value"]
    )
    numbers = f"`{value}`" + (
        f" to `{run[-1]['value']}`"
        if len(run) > 1
        else f" to `{place['last']}`"
        if place["last"]
        else ""
    )
    what = KINDS.get(place["kind"], place["kind"])
    uses = [use for one in run for use in one["used"]]
    role = f", {ROLES[place['role']]}" if place["role"] in ROLES else ""
    lines = [
        f"- [ ] {what} {numbers}{role}: **{STATES[place['state']]}**. {sentence(place['note'])} {where(uses)}".replace(
            "  ", " "
        )
    ]
    purpose = next(
        (use["for"].strip() for use in place["used"] if use["for"].strip()), ""
    )
    if purpose:
        lines.append(f"  - for: {purpose[:110]}")
    for candidate in place["candidates"]:
        lines.append(
            f"  - perhaps `{candidate['to']}`{' and on' if len(run) > 1 else ''}: {candidate['why']}"
        )
    lines.append(f"  - do: {advice(place)}")
    return lines


def sentence(text: str) -> str:
    return f"{text[0].upper()}{text[1:]}." if text else ""


def where(uses: list[dict[str, Any]]) -> str:
    """`photo.h:12, 40, menu.c:3`"""
    lines = collections.defaultdict(list)
    for use in uses:
        if use["line"] not in lines[use["file"]]:
            lines[use["file"]].append(use["line"])
    return ", ".join(
        f"{file}:{', '.join(map(str, sorted(places)))}"
        for file, places in lines.items()
    )


def advice(place: dict[str, Any]) -> str:
    kind, role, state = place["kind"], place["role"], place["state"]
    if only_for_the_installer(place):
        return "nothing for the start card. The installer is for the X-E5 1.12 only, so decide `none`."
    if kind == "address":
        if role == "free":
            return "choose other free memory for the core and the words: `FREE_AREA`, `FREE_AREA_END`, `KEY_LOG` and `RESIDENT_END` in build.py."
        if role in ("type table", "type memory"):
            return "find free memory for it in every language. build.py says how the place behind the type became free on the X-E5."
        if role in ("call", "loaded") and state == "missing":
            return "find another call or instruction there that does the same, or leave this hook out in the sources."
        if role in CODE:
            return "compare both functions. Decide for the address if the hook still gets what it expects; else change the hook."
        if role in ("boundary", "window", "window end"):
            return "look at the templates on both sides of it, and choose the value that separates them."
        if state == "missing":
            return "find out what the interface needs it for, and look for the code there that does the same."
        return "compare the code of both that uses it. Decide for the address if it means the same."
    if kind == "word":
        return "entry.S repeats this instruction before it goes on: change it there, then decide for the word."
    if kind == "image":
        if role == "replaced":
            return "choose a picture there that is never shown."
        if role == "digits" and place["note"].startswith("the interface reads"):
            return "change the sources: work the number out from the first picture instead of its last bits."
        if role in ("compared", "named", "range", "digits"):
            return "look for a picture there that means the same; `none` if the camera does not have it."
        if role == "base" and "do not follow" in place["note"]:
            return "change the sources there: they count on from this picture."
        return "choose a picture there that shows the same."
    if kind == "text":
        return "look for a text there with the same meaning" + (
            "; `none` if the camera does not have it."
            if role in ("compared", "named")
            else "."
        )
    advices = {
        "free text": "there is no room for words of our own behind the texts. The sources need another way, such as texts that are never shown.",
        "element type": "look into the function that draws there for a type that it treats the same.",
        "item": "choose another row of that page, or `none` to leave it out of the simple menu.",
        "colour": "nothing depends on the old colour but the check before we change it: decide for the one there.",
        "constant": "read the code of both functions, and look for the number that means the same there.",
        "type blocks": "the last block of this set has to stay unused there. If it is not, find other memory for `UNPACKED` in build.py.",
        "start code": "nothing for the start card, only the installer needs it.",
    }
    return advices.get(
        kind, f"look for the {KINDS.get(kind, kind)} that means the same there."
    )


def open_rules(data: dict[str, Any]) -> list[str]:
    lines = ["## Drawing templates", ""]
    changed = [rule for rule in data["rules"] if rule["differs"]]
    if not changed:
        return [
            *lines,
            f"The {len(data['rules'])} rules for groups of templates meet the same templates as here.",
            "",
        ]
    lines += [
        "The firmware draws every element from a template. A rule of the interface is for a group of them and often tests the position.",
        "Compare each rule with the new positions; `addresses.json` has every single template. In or out are those that the rule meets",
        "in one of both firmwares only, because they have moved past one of its limits.",
        "",
        "| Rule | Feature | Templates | Changed | Gone | New | In or out | Decision |",
        "| --- | --- | ---: | --- | ---: | ---: | ---: | --- |",
    ]
    for rule in sorted(
        changed, key=lambda rule: (rank(rule["feature"]), rule["file"], rule["line"])
    ):
        lines.append(
            f"| {rule['file']}:{rule['line']} | {rule['feature']} | {rule['templates']} | {shifts(rule)} | {len(rule['gone']) or ''} | "
            f"{len(rule['new']) or ''} | {len(rule['strays']) or ''} | {cell(rule['reason']) or 'open'} |"
        )
    return [*lines, ""]


def shifts(rule: dict[str, Any]) -> str:
    """What changed in the templates of a group, in short: `x: 3 (20 is 24, ...)`."""
    fields = collections.defaultdict(list)
    for one in rule["changed"]:
        for name, (ours, other) in one["fields"].items():
            fields[name].append(f"{ours} is {other}")
    return "; ".join(
        f"{name}: {len(pairs)} ({', '.join(list(dict.fromkeys(pairs))[:3])}{', ...' if len(set(pairs)) > 3 else ''})"
        for name, pairs in fields.items()
    )


# What the user sees


def cell(text: str) -> str:
    return text.replace("|", "/")


def menu(data: dict[str, Any]) -> list[str]:
    lines = ["## Menu", ""]
    changes = data["menu"]["changes"]
    if not any(tree["there"] for tree in data["menu"]["trees"]):
        return [*lines, "The menu was not found there.", ""]
    if data["menu"]["reason"]:
        lines += [f"Decided: {data['menu']['reason']}", ""]
    for tree in data["menu"]["trees"]:
        there = f"there `{tree['there']}`" if tree["there"] else "not found there"
        lines += [f"### Menu at `{tree['root']}`, {there}", ""]
        if not tree["there"]:
            continue
        same = tree["categories"] == tree["categories_there"]
        lines += [
            f"Categories: {', '.join(tree['categories'])}. There: {'the same' if same else ', '.join(tree['categories_there'])}.",
            "",
        ]
        rows = [change for change in changes if change["root"] == tree["root"]]
        if not rows:
            lines += ["Every page has the same rows.", ""]
            continue
        lines += ["| Page | What | Row | |", "| --- | --- | --- | --- |"]
        for change in rows:
            pages = "; ".join(way or "categories" for way in change["ways"][:2])
            pages += (
                f"; {len(change['ways']) - 2} more" if len(change["ways"]) > 2 else ""
            )
            text = (
                f"{change['text']} ({change['item']})"
                if change["text"]
                else change["item"]
            )
            lines.append(
                f"| {cell(pages)} | {change['kind']} | {cell(text)} | {cell(change['note'])} |"
            )
        lines.append("")
    if data["idle_words"]:
        lines += [
            f"German menu texts that we shorten and that do not occur there: {', '.join(data['idle_words'])}.",
            "",
        ]
    return lines


# What is done


def features(data: dict[str, Any]) -> list[str]:
    count: dict[str, collections.Counter[str]] = collections.defaultdict(
        collections.Counter
    )
    for place in data["places"]:
        for use in place["used"]:
            count[use["feature"]][
                "open" if place["state"] in OPEN else place["state"]
            ] += 1
    lines = [
        "## All places by feature",
        "",
        "| Feature | Places | Same | Moved | Gone | Decided | Need you |",
        f"| --- |{' ---: |' * 6}",
    ]
    for feature in sorted(count, key=rank):
        row = count[feature]
        lines.append(
            f"| {feature} | {row.total()} | "
            + " | ".join(
                str(row[state] or "")
                for state in ("same", "moved", "gone", "decided", "open")
            )
            + " |"
        )
    return [*lines, ""]


def found(data: dict[str, Any]) -> list[str]:
    lines = []
    decided = [place for place in data["places"] if place["state"] == "decided"]
    if decided:
        lines += [
            "## Decided by a person",
            "",
            "| What | Here | There | Reason | Used in |",
            "| --- | --- | --- | --- | --- |",
        ]
        lines += [
            f"| {KINDS.get(place['kind'], place['kind'])} | `{place['value']}` | `{place['to']}` | {cell(place['reason'])} | {where(place['used'])} |"
            for place in decided
        ]
        lines.append("")
    moved = {
        ours: there
        for ours, there in data["element_types"].items()
        if int(ours) != there
    }
    lines += ["## Addresses that moved", ""]
    if moved:
        lines += [
            f"Types of elements: {', '.join(f'{ours} is {there}' for ours, there in sorted(moved.items(), key=lambda row: int(row[0])))}.",
            "",
        ]
    rows = [
        place
        for place in data["places"]
        if place["kind"] == "address" and place["state"] == "moved"
    ]
    if not rows:
        return [*lines, "None."]
    lines += [
        "| What | Here | There | Found by | Used in |",
        "| --- | --- | --- | --- | --- |",
    ]
    for place in rows:
        what = cell(place["used"][0]["for"].split(": ")[0][:60])
        lines.append(
            f"| {what} | `{place['value']}` | `{place['to']}` | {', '.join(place['found_by'])} | {where(place['used'])} |"
        )
    lines += [
        "",
        "Texts, pictures, rows, keys and types of elements are in `addresses.json`.",
    ]
    if lost := [name for name, there in data["walk"].items() if not there]:
        lines.append(
            f"`camera/walk` needs a person to find: {', '.join(lost)} (`camera/walk/firmware.json`)."
        )
    return lines
