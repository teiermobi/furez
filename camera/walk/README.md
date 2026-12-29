# Walk through the menu

`walk.py` drives an emulated camera key by key through every row of its menu. It
walks Fujifilm's own menu first, then ours on the same firmware, and compares
where every key leads. Fujifilm's menu is the measure, so this works for a
firmware that nobody has tried yet, as long as the emulator can start it.

On each row that opens a page it presses OK, BACK and RIGHT, then goes into the
page. On a page of values it takes the neighbour of the present value and looks
whether that is marked on reopening. DOWN goes on to the next row, UP comes
back. Before each try the whole camera is put back, so no try changes the next.
On our interface it also checks that every fade ends, that the picture belongs
to the page, and that a second key pressed while the page still appears is not
lost.

It does not judge how a page looks. For that it saves a picture of each one.

## What you need

- Python 3.11 or later, nothing else.
- The emulator of [FujiMod](https://github.com/openfugaku/openfugaku-tools), with
  `emulator.patch`. The patch adds a run that is driven by commands
  (`EMULATOR_WALK=1`) in a file of its own, and seven lines to `run.rs`. It is
  made for commit [`d518c608`] and changes nothing without that variable:

  ```sh
  git clone https://github.com/openfugaku/openfugaku-tools
  cd openfugaku-tools
  git checkout d518c608
  git apply ../furez/camera/walk/emulator.patch
  cargo build --release -p fujimod-emulator-cli
  ```

  FujiMod's `mise.toml` names the versions of Rust and of the other tools.
- Fujifilm's update file (`.DAT`) of the firmware. None is in this repository.
- For our interface, the [1 GB card](../x-e5/README.md#build-it): a directory
  with its `marble_init.bin` and `ffboot.bin`, without the `.DAT`. The emulator
  takes the small card only as an image of a whole card.

Two descriptions of the camera, one for each menu. Paths begin at the
directory of the file:

```json
{
  "body": "xe5",
  "firmware": "1.12",
  "firmware_files": { "update": "FWUP0036.DAT" },
  "overlays": ["xe5-112-setup-start"],
  "settings": { "language": "en", "setup": "done" },
  "engine": "unicorn"
}
```

This is `theirs.json`. `ours.json` has `"overlays": ["xe5-112-sd-card-start"]`
and `"sd_card": { "directory": "card" }`. FujiMod has these overlays under
`configurations/emulator/<camera>-<version>/overlays`.

## A walk

Start both cameras once and keep their state with the live picture on the
screen. Ours then goes to its full menu, because the simple one leaves most rows
out: along the start page to Setup and there to the row "All settings". The last
key closes the menu, because every walk begins by opening it.
`build/xe5` is the directory that `build.py` made, for the addresses of our own
variables.

```sh
walk() { python3 camera/walk/walk.py "$@"; }
emulator=../openfugaku-tools/target/release/fujimod-emulator
walk state --emulator $emulator --camera theirs.json --out theirs.snap
walk state --emulator $emulator --camera ours.json --out ours.snap
walk state --emulator $emulator --camera ours.json --interface build/xe5 \
    --state ours.snap --out full.snap MENU +1000 R R R P D D D D D P +2500 B
```

Then one walk for each category and menu. The categories are counted from 0 in
the order of the start page, which is the order of Fujifilm's tabs.

```sh
walk menu --emulator $emulator --camera theirs.json --state theirs.snap \
    --category 1 --title Focus --image XE5-112.ram --out walks/theirs-1
walk menu --emulator $emulator --camera ours.json --interface build/xe5 --state full.snap \
    --category 1 --title Focus --image XE5-112.ram --out walks/ours-1
walk compare --ours walks/ours-* --theirs walks/theirs-*
```

`compare` prints every key that leads elsewhere, every fault that only our menu
has, and every row that ours did not reach. Its exit status is 0 only if there is
none of these. A fault that Fujifilm's menu has at the same place is listed, but
does not count.

`keys` presses keys the same way, tells after each what the camera shows, and
saves pictures. That is the quickest way to try something.

`--image` is the memory image that [`camera/port`](../port/) makes. It only
gives the rows their names in the report.

## Another firmware

`check.py` in [`camera/port`](../port/) also looks for the three addresses that
the walk needs (`firmware.json`). Give its result to `walk.py`:
`--firmware new/addresses.json`. The emulator needs a record of the camera and
the version in FujiMod's `catalog/firmware`. For a version that came out
yesterday somebody has to make that first.

## How long it takes

The emulator needs about ten seconds for one second of the camera. A category
with 10 pages took a quarter of an hour, one with 30 about an hour, with four
walks at the same time on one computer. Each walk is a process of its own with
about 1 GB of memory. Split a long category with `--rows`; `--no-quick`,
`--no-values` and `--no-pictures` leave parts out. After `--minutes` a walk stops
and keeps what it has found.

## Files

| File             | Content                                                    |
| ---------------- | ---------------------------------------------------------- |
| `walk.py`        | the commands                                               |
| `camera.py`      | one emulated camera: keys, memory, what the menu shows     |
| `tour.py`        | the walk through a category, `walk.json` and `walk.txt`    |
| `compare.py`     | ours against Fujifilm's                                    |
| `firmware.json`  | where the X-E5 1.12 keeps the open page                    |
| `emulator.patch` | the run that is driven by commands                         |
| `test_walk.py`   | tests with a made-up camera (`toy_camera.py`), no emulator |

[`d518c608`]: https://github.com/openfugaku/openfugaku-tools/commit/d518c608f3b4b58c175b2acd86f92c9f4990d6ec
