"""Drives the menu of an emulated camera key by key, ours and Fujifilm's own, and compares where every key leads.

  walk.py state   --out FILE.snap [--state FILE.snap] [KEY ...]      starts the camera, presses keys and keeps its state
  walk.py keys    --out NEW_DIRECTORY --state FILE.snap KEY ...      presses keys and tells what the camera shows
  walk.py menu    --out NEW_DIRECTORY --state FILE.snap --category N walks through every row of one category
  walk.py compare --ours DIRECTORY ... --theirs DIRECTORY ...        two sets of walks of the same firmware

The first three need --emulator (FujiMod's, built with emulator.patch) and --camera (its description of the camera), and
--interface DIRECTORY of build.py if the camera runs our interface; without it the menu is Fujifilm's own. For another
firmware than that of the X-E5 1.12: --firmware addresses.json of check.py. With --image (the memory image that check.py
reads) the reports show the names of the rows.

Keys: U D L R (the stick), P (press it), B (BACK), and FujiMod's names such as MENU, S1, REAR+. +500 waits 500 ms. In
`keys` a ! behind a key presses the next one without waiting, and = saves a picture.
"""

import argparse
import pathlib
import signal
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "port")]
import camera  # noqa: E402
import compare  # noqa: E402
import menus  # noqa: E402
import tour  # noqa: E402
from arm import Image  # noqa: E402
from camera import Camera, Fault  # noqa: E402

COLD_START = 14  # seconds until the live picture is there
QUICK, SOON = 50, 100  # ms that a key with a ! is held, and until the next one


def arguments() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", required=True)
    device = argparse.ArgumentParser(add_help=False)
    device.add_argument(
        "--emulator",
        required=True,
        help="FujiMod's emulator, built with emulator.patch",
    )
    device.add_argument(
        "--camera",
        type=pathlib.Path,
        required=True,
        help="its description of the camera",
    )
    device.add_argument(
        "--interface", type=pathlib.Path, help="directory that build.py made"
    )
    device.add_argument(
        "--firmware",
        type=pathlib.Path,
        help="addresses.json of check.py, for another firmware",
    )
    device.add_argument(
        "--state", type=pathlib.Path, help="state of the camera to begin with"
    )
    device.add_argument("--out", type=pathlib.Path, required=True)

    one = commands.add_parser("state", parents=[device])
    one.add_argument("keys", nargs="*", metavar="KEY")
    one = commands.add_parser("keys", parents=[device])
    one.add_argument("keys", nargs="+", metavar="KEY")
    one = commands.add_parser("menu", parents=[device])
    one.add_argument(
        "--category", type=int, help="its number on the start page, from 0"
    )
    one.add_argument(
        "--way",
        default="",
        help='keys to press before, or, without --category, to the list: "MENU R P"',
    )
    one.add_argument("--title", help="name of the list in the report")
    one.add_argument(
        "--image",
        type=pathlib.Path,
        help="memory image of the firmware, for the names of the rows",
    )
    one.add_argument("--language", default="en", help="of these names")
    one.add_argument(
        "--rows",
        type=lambda text: tuple(map(int, text.split(","))),
        default=(),
        help="only these rows of the first list: 0,3,4",
    )
    one.add_argument(
        "--skip",
        type=lambda text: tuple(int(page, 16) for page in text.split(",")),
        default=(),
        help="pages that are opened but not walked: 19dbc38,...",
    )
    one.add_argument("--depth", type=int, default=9, help="how many pages deep")
    one.add_argument("--minutes", type=float, default=120, help="give up after")
    for name, what in (
        ("values", "take no values"),
        ("quick", "do not try two keys in quick succession"),
        ("pictures", "save no pictures"),
    ):
        one.add_argument(f"--no-{name}", dest=name, action="store_false", help=what)
    one = commands.add_parser("compare")
    for name in "ours", "theirs":
        one.add_argument(f"--{name}", type=pathlib.Path, nargs="+", required=True)
    return parser


def start(
    options: argparse.Namespace,
    directory: pathlib.Path,
    keep: pathlib.Path | None = None,
) -> Camera:
    return Camera(
        [options.emulator],
        options.camera,
        directory,
        camera.places(options.firmware),
        interface=options.interface,
        state=options.state,
        keep=keep,
    )


def press(one: Camera, keys: list[str], pictures: pathlib.Path | None = None) -> None:
    """Presses keys and tells after each what the camera shows."""
    count = 0
    for key in keys:
        if key == "=" and pictures:
            count += 1
            path = pictures / f"{count:02d}.png"
            try:
                one.picture(path)
            except Fault:
                print(f"{key:6} nothing was drawn since the last picture")
            else:
                print(f"{key:6} {path.name}")
            continue
        if key.endswith("!"):
            one.press(key[:-1], QUICK)
            one.wait(QUICK + SOON)
            continue
        if key.startswith("+"):
            one.wait(int(key[1:]))
            state = one.state()
        else:
            state = one.tap(key)
        fade = f", picture {state.drawn:x} to {state.next:x}" if one.own else ""
        print(
            f"{key:6} {state}, {state.count} rows, cannot be selected: {list(state.off)}, "
            f"motion {state.motion}{fade}{'' if state.calm else ', does not come to rest'}",
            flush=True,
        )


def state(options: argparse.Namespace) -> int:
    with tempfile.TemporaryDirectory() as directory:
        one = start(options, pathlib.Path(directory), options.out)
        try:
            if not options.state:
                for _ in range(COLD_START):
                    one.wait(1000)
            press(one, options.keys)
        except Fault:
            one.close()
            options.out.unlink(missing_ok=True)
            raise
        status = one.close()
        if status:
            print(one.log.read_text()[-500:], file=sys.stderr)
    return status


def keys(options: argparse.Namespace) -> int:
    options.out.mkdir(parents=True)
    one = start(options, options.out)
    try:
        press(one, options.keys, options.out)
    finally:
        status = one.close()
    return status


def names(options: argparse.Namespace) -> list[str]:
    """The firmware's texts by number."""
    if not options.image:
        return []
    texts = menus.texts(Image(options.image))
    if options.language not in texts:
        raise Fault(f"the image has the languages {' '.join(texts)}")
    return texts[options.language]


def menu(options: argparse.Namespace) -> int:
    texts = names(options)
    options.out.mkdir(parents=True)
    one = start(options, options.out)
    title = options.title or (
        "menu" if options.category is None else f"category {options.category}"
    )
    walk = tour.Tour(
        one,
        options.out,
        texts,
        tour.Options(
            title,
            options.rows,
            options.skip,
            options.depth,
            options.minutes,
            options.values,
            options.quick,
            options.pictures,
        ),
    )

    def stopped(*_: object) -> None:
        raise Fault("stopped from outside")

    signal.signal(signal.SIGTERM, stopped)  # what was found so far is kept
    try:
        good = walk.run(options.category, options.way.split())
    finally:
        one.close()
    return int(not good)


def compared(options: argparse.Namespace) -> int:
    ours, theirs = compare.read(options.ours), compare.read(options.theirs)
    result = compare.compare(ours, theirs)
    for line in compare.shown(result, ours, theirs):
        print(line)
    return int(not compare.passed(result, ours, theirs))


def main() -> int:
    parser = arguments()
    options = parser.parse_args()
    if options.command != "compare" and options.out.exists():
        parser.error(f"{options.out} exists already")
    if options.command == "menu" and options.category is None and not options.way:
        parser.error("menu needs --category or --way")
    run = {"state": state, "keys": keys, "menu": menu, "compare": compared}
    try:
        return run[options.command](options)
    except (Fault, ValueError, OSError) as error:
        print(f"{options.command}: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
