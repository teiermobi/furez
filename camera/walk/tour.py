"""Walks through every row of one category of the menu, down to the last page, and notes where every key leads.

On each row that opens a page: OK, BACK, RIGHT, then the page itself. On a page of values it takes the neighbour of the
present one and looks whether it is marked on reopening. DOWN goes to the next row and UP comes back. Before each try
the whole camera is put back to the state in which the row was reached, so no try changes the next one.
"""

import json
import pathlib
import time
from collections.abc import Sequence
from typing import Any, NamedTuple

from camera import Camera, Fault, State, menus

FORMAT = 1
RECORD, REPORT, PICTURES = "walk.json", "walk.txt", "pictures"
SLOW = 1200  # ms; pages of the movie menu start the live picture again and answer only then
NO_TITLE = 0x80000000  # the number of every page whose title our interface does not know (fade.h)
SHEET = 0xF0  # a category has up to three sheets of rows, whose number is part of that of the picture


class Options(NamedTuple):
    title: str = "menu"
    # only these of the first list, to share out a long category
    rows: Sequence[int] = ()
    skip: Sequence[int] = ()  # pages that are opened but not walked
    depth: int = 9
    minutes: float = 120
    values: bool = True
    quick: bool = True
    pictures: bool = True


def sheet(number: int) -> int:
    return number & ~SHEET if 0x100 <= number < 0x200 else number


class Tour:
    def __init__(
        self,
        camera: Camera,
        directory: pathlib.Path,
        texts: Sequence[str] = (),
        options: Options | None = None,
    ) -> None:
        """texts: those of the firmware in one language, by number, for the names of the rows."""
        self.camera, self.directory, self.texts = camera, directory, texts
        self.options = options or Options()
        self.start = time.monotonic()
        self.at = 0, 0
        self.saved: dict[str, tuple[int, int]] = {}
        self.ways: dict[str, dict[str, str]] = {}  # "page/row": key: "page/row"
        self.faults: list[dict[str, str]] = []
        self.pages: dict[int, str] = {}  # where each was walked
        # the numbers of the pictures that our interface has for each page
        self.shown: dict[int, set[int]] = {}
        self.shots = 0
        self.report = (directory / REPORT).open("w")
        self.complete = False
        if self.options.pictures:
            (directory / PICTURES).mkdir()

    def run(self, category: int | None, way: Sequence[str] = ()) -> bool:
        """Walks the category with this number on the start page, or the list to which the keys lead."""
        try:
            state = self.camera.settle(self.camera.rest(200, 1500))
            for key in way:
                state = self.key(key)
            if category is not None:
                state = self.enter(category)
            self.say(
                f"start at {state} after {self.camera.time} ms of the camera, {self.spent():.0f} s"
            )
            self.picture(state)
            self.walk(state, [self.options.title], ())
            self.complete = True
        except Fault as error:
            page, row = self.at
            self.fault(f"{page:x}/{row}", "", self.options.title, str(error))
        finally:
            self.say(
                f"end: {len(self.pages)} pages, {len(self.faults)} faults, "
                f"{self.camera.time / 1000:.0f} s of the camera, {self.spent():.0f} s"
            )
            self.write()
        return self.complete and not self.faults

    # What is written down

    def spent(self) -> float:
        return time.monotonic() - self.start

    def say(self, line: str) -> None:
        print(line, flush=True)
        self.report.write(line + "\n")
        self.report.flush()

    def fault(self, place: str, key: str, where: str, what: str) -> None:
        self.faults.append({"place": place, "key": key, "where": where, "what": what})
        self.say(f"!! {where}{' ' + key if key else ''}: {what}")

    def way(self, place: str, key: str, state: State) -> None:
        self.ways.setdefault(place, {})[key] = str(state)

    def picture(self, state: State) -> str:
        if not self.options.pictures:
            return ""
        self.shots += 1
        name = f"{self.shots:04d}-{state.page:x}-{state.row}.png"
        try:
            self.camera.picture(self.directory / PICTURES / name)
        except Fault:  # nothing was drawn since the last one
            return ""
        return name

    def write(self) -> None:
        content: dict[str, Any] = {
            "format": FORMAT,
            "menu": "interface" if self.camera.own else "firmware",
            "title": self.options.title,
            "complete": self.complete,
            "pages": {f"{page:x}": where for page, where in self.pages.items()},
            "ways": self.ways,
            "faults": self.faults,
        }
        (self.directory / RECORD).write_text(
            json.dumps(content, indent=1, ensure_ascii=False) + "\n"
        )
        self.report.close()

    # Keys

    def save(self, name: str) -> None:
        self.saved[name] = self.at
        self.camera.save(name)

    def load(self, name: str) -> None:
        self.at = self.saved[name]
        self.camera.load(name)

    def press(self, key: str) -> State:
        state = self.camera.tap(key)
        if key in ("P", "B") and state.place == self.at:
            self.camera.wait(SLOW)
            state = self.camera.settle()
        self.at = state.place
        return state

    def key(self, key: str) -> State:
        """A key, or +MS to wait."""
        if key.startswith("+"):
            self.camera.wait(int(key[1:]))
            state = self.camera.settle()
            self.at = state.place
            return state
        return self.press(key)

    def enter(self, category: int) -> State:
        """Opens the menu and goes to a category: along the start page of ours, down the tabs of Fujifilm's."""
        ours = bool(self.camera.own)
        on, back, inside = "RLP" if ours else "DUR"
        state = self.press("MENU")
        for _ in range(6):
            if state.page == self.camera.where.root:
                break
            # our start page goes there by itself, after a moment
            state = self.key("+500") if ours else self.press("L")
        else:
            raise Fault(f"no way to the categories, the camera is at {state}")
        for _ in range(12):
            if state.row == category:
                return self.press(inside)
            state = self.press(on if state.row < category else back)
        raise Fault(f"no way to category {category}, the camera is at {state}")

    def step_to(self, state: State, row: int, where: str) -> State | None:
        """Moves the mark to a row with DOWN or UP."""
        stuck = 0
        while stuck < 3:
            if state.row == row:
                return state
            before = state
            state = self.press("D" if state.row < row else "U")
            stuck = stuck + 1 if state.place == before.place else 0
            if state.page != before.page:
                break
        self.fault(str(state), "", where, f"row {row} cannot be reached")
        return None

    # What has to be true after each key

    def check(self, state: State, place: str, key: str, where: str) -> None:
        """Nothing moves any more, and our interface shows the picture of this page and not that of another one."""

        def fault(what: str) -> None:
            self.fault(place, key, where, what)

        if not state.calm:
            fault(f"does not come to rest at {state}")
        if state.motion:
            fault(f"the page at {state} never stops moving ({state.motion})")
        if not self.camera.own:
            return
        page = state.page

        def others() -> list[int]:
            number = sheet(state.drawn)
            return [
                one
                for one, numbers in self.shown.items()
                if number in numbers and one != page and number != NO_TITLE
            ]

        if page not in self.shown:
            # for the first time: wait until it is there for sure
            self.camera.wait(1000)
            state = self.camera.settle()
        if sheet(state.drawn) not in self.shown.setdefault(page, set()):
            if others():  # still the picture of the page before?
                self.camera.wait(SLOW)
                state = self.camera.settle()
            if found := others():
                fault(
                    f"{state} is shown with the picture of page {found[0]:x} ({state.drawn:x})"
                )
            else:  # a page can have several titles, such as Lens 1 and Lens 2
                self.shown[page].add(sheet(state.drawn))
        if state.drawn != state.next:
            fault(f"the fade at {state} never ended")

    # The walk

    def names(self, page: menus.Page | None) -> list[str]:
        if not page:
            return []
        labels = [page.label(row) for row in page.rows]
        return [
            self.texts[label] if 0 < label < len(self.texts) else "" for label in labels
        ]

    def walk(
        self, state: State, path: list[str], above: tuple[tuple[int, int], ...]
    ) -> None:
        """All rows of the open page. above: the rows that lead here."""
        address, here, depth = state.page, " > ".join(path), len(above)
        page = self.camera.page(address)
        if not page:
            return self.fault(str(state), "", here, "this is no page of the menu")
        names = self.names(page)
        self.pages[address] = here
        self.say(
            f"{'  ' * depth}page {address:x}, {state.count} rows: {here} {[name for name in names if name]}"
        )
        free = state.free
        wanted = [
            row
            for row in free
            if depth or not self.options.rows or row in self.options.rows
        ]
        for row in wanted:
            if self.spent() > 60 * self.options.minutes:
                raise Fault(f"time is up at row {row} of {here}")
            reached = self.step_to(state, row, here)
            if not reached:
                return None
            state = reached
            name = names[row] if row < len(names) and names[row] else f"row {row}"
            behind = page.rows[row].page if row < len(page.rows) else 0
            mark = f"row{depth}"
            self.save(mark)
            if behind:
                self.open(state, behind, [*path, name], above, mark)
                self.load(mark)
            following = free[free.index(row) + 1 :]
            if following:
                state = self.next_row(state, following[0], f"{here} > {name}")
                if state.page != address:
                    self.fault(str(state), "", here, "the page is lost")
                    return None
            self.camera.drop(mark)
        return None

    def next_row(self, state: State, row: int, where: str) -> State:
        place, below = str(state), f"{state.page:x}/{row}"
        after = self.press("D")
        self.way(place, "DOWN", after)
        self.check(after, place, "DOWN", where)
        if str(after) != below:
            self.fault(place, "DOWN", where, f"leads to {after} instead of {below}")
            return after
        self.save("below")
        back = self.press("U")
        self.way(below, "UP", back)
        if str(back) != place:
            self.fault(below, "UP", where, f"leads to {back} instead of {place}")
        self.load("below")
        self.camera.drop("below")
        return after

    def open(
        self,
        row: State,
        behind: int,
        path: list[str],
        above: tuple[tuple[int, int], ...],
        mark: str,
    ) -> None:
        """The page behind a row: in with OK and RIGHT, out with BACK, then the page itself."""
        place, where, inside = str(row), " > ".join(path), f"page{len(above)}"
        opened = self.press("P")
        self.check(opened, place, "OK", where)
        self.way(place, "OK", opened)
        stays = opened.page == row.page
        if stays:
            shot = self.picture(opened)
            self.fault(
                place,
                "OK",
                where,
                f"does not open page {behind:x}{f', see {shot}' if shot else ''}",
            )
        else:
            if opened.page != behind:
                self.fault(
                    place,
                    "OK",
                    where,
                    f"opens page {opened.page:x} instead of {behind:x}",
                )
            self.save(inside)
        back = self.press("B")
        self.way(place, "BACK", back)
        if not stays:
            self.check(back, place, "BACK", where)
        if back.place != row.place:
            self.fault(place, "BACK", where, f"leads to {back} instead of {place}")
        if stays:
            return
        if opened.page not in self.pages and opened.page not in self.options.skip:
            self.load(mark)
            right = self.press("R")
            self.check(right, place, "RIGHT", where)
            self.way(place, "RIGHT", right)
            if right.place != opened.place:
                self.fault(place, "RIGHT", where, f"leads to {right}, OK to {opened}")
            page = self.camera.page(opened.page)
            leaf = not page or not any(one.page for one in page.rows)
            if self.options.quick:
                self.quick(row, opened, page, where, mark)
            self.load(inside)
            shot = self.picture(opened)
            if leaf:
                self.pages[opened.page] = where
                self.say(
                    f"{'  ' * (len(above) + 1)}values {opened.page:x}, {opened.count} rows, at {opened.row}: "
                    f"{where} {[name for name in self.names(page) if name]} {shot}"
                )
                if self.options.values:
                    self.take(opened, row, where, above)
            elif len(above) + 1 < self.options.depth:
                self.walk(opened, path, (*above, row.place))
        self.camera.drop(inside)

    def take(
        self, state: State, row: State, where: str, above: tuple[tuple[int, int], ...]
    ) -> None:
        """Takes the neighbour of the value; the way back leads to the row, and the new value is marked on reopening."""
        free = state.free
        if len(free) < 2 or state.row not in free:
            return
        index = free.index(state.row)
        other = free[index + 1] if index + 1 < len(free) else free[index - 1]
        place = f"{state.page:x}/{other}"

        def fault(what: str) -> None:
            self.fault(place, "TAKE", where, what)

        beside = self.press("D" if other > state.row else "U")
        if str(beside) != place:
            return fault(f"the step to value {other} ends at {beside}")
        taken = self.press("P")
        if taken.page == state.page:
            return fault("the page stays open")
        self.way(place, "TAKE", taken)
        if taken.place in above:  # Fujifilm's menu goes back over both pages, too
            return None
        if taken.place != row.place:
            return fault(f"leads to {taken} instead of {row}")
        self.check(taken, place, "TAKE", where)
        again = self.press("P")
        if str(again) != place:
            fault(f"is not marked on reopening, but {again}")
        return None

    def quick(
        self,
        row: State,
        opened: State,
        page: menus.Page | None,
        where: str,
        mark: str,
    ) -> None:
        """The second key while the page still appears, as somebody does who knows the way."""
        place, free = str(row), opened.free

        def twice(second: str, gap: int) -> tuple[State, str]:
            self.load(mark)
            for key in ("P", second):
                self.camera.press(key, 50)
                self.camera.wait(50 + gap)
            state = self.camera.settle()
            name = f"OK, {gap} ms, {'OK' if second == 'P' else 'DOWN or UP'}"
            self.check(state, place, name, where)
            return state, name

        if page and opened.row < len(page.rows) and page.rows[opened.row].page:
            for gap in (60, 150):
                twice("P", gap)
        if len(free) < 2 or opened.row not in free:
            return
        index = free.index(opened.row)
        down = index + 1 < len(free)
        beside = free[index + 1] if down else free[index - 1]
        for gap in (60, 180):
            state, name = twice("D" if down else "U", gap)
            if state.page != opened.page or state.row not in (opened.row, beside):
                self.fault(place, name, where, f"lead to {state}, the page is {opened}")
