# How the tool finds a place

This is the long version of the [short page](README.md), for those who change
the tool or want to know how far to trust it.

`check.py` collects the places from the sources of the interface each time, so
there is no list to keep up to date. If it meets a number whose meaning it does
not know, it says so, and the build refuses. Then `needs.py` has to learn where
such a number stands.

## States

| State       | Meaning                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------- |
| same, moved | found in two independent ways that agree, a picture also by its content alone                     |
| gone        | a text or picture that does not exist there and that we only recognize, so there is nothing to do |
| changed     | found, but the code or data around it is different                                                |
| unsure      | found in one way only                                                                             |
| conflict    | two ways lead to different places                                                                 |
| missing     | not found                                                                                         |

The first three count as "fit". The others wait for a decision. Ways are, for
example, the content of a function, the order of its neighbours, who calls it,
what it calls, which instructions form an address, the firmware's own name for a
text, or the way through the menu to a page.

Some numbers stand for more than one thing, and each kind breaks differently:

| In the sources         | Has to hold there                                                                 |
| ---------------------- | --------------------------------------------------------------------------------- |
| `b >= 0x6f3 && b <= …` | the same pictures, without a new one between them                                 |
| `0x95d + i`            | those behind it follow it                                                         |
| `b & 7`                | the last three bits are the same: the number has moved by a multiple of eight     |
| `a >> 16 == 0x674`     | the same templates and menu pages between two new limits, no longer a round 64 KB |
| `a >= X && a < Y`      | the same drawing templates between the limits                                     |

## How often it is wrong

Counted on the answers that need nobody, with version 1.1.10 of the interface:

- X-E5 1.12 against itself: 2432 of 2432 the same. A build with `--firmware` is
  the same, byte for byte, as one without.
- Three updates made from the X-E5 1.12 (`update.py`: everything moved by
  different amounts, some 450 functions rewritten, 200 offsets and 10 to 12
  texts changed): 2403 to 2413 of 2432 found, none wrong, no change overlooked.
- The nine other firmwares, all together: 9574 functions checked by the names in
  their log messages, which the tool does not use, none wrong. 436 addresses of
  data checked by the functions that use them, none wrong. Of 1644 limits
  between groups of templates 745 have a picture near them that both firmwares
  have only once; all 745 lie on the right side of it. For the other 899 there
  is no second check.

That is no proof. The same checks showed with 1.1.10 that some limits on the
X-T30 III, X-T50, GFX100RF, X-S20, X-H2 and X-H2S had been counted as found with
templates on the wrong side of them. The tool now looks further around each
limit, and for each rule it lists the templates that have moved in or out. So
"none wrong" means none that these checks can see.

## What it cannot see

- offsets in structures that `entry.S` uses, and instructions there that stand
  for replaced ones. If a word of the firmware differs, somebody has to change
  `entry.S`.
- numbers of one digit without a name, such as the states of a movement.
- positions on the screen, timing, and what a function does with an argument if
  its code is the same and only the meaning differs.
- whether the setting in which the interface keeps its colour (41) is unused. It
  belongs to a display on top of the camera, which the X-E5 does not have.
- for [version 1.2](README.md#room-for-version-12): memory that a camera uses
  through an address it works out while it runs, and flash that is blank in the
  update file but written by the camera.

## The rule

`build.py --firmware` builds only if every place is the same, found, or decided
by a person with a reason, and if the sources are still those that `check.py`
read. It never builds the installer, which is bound to the checksums of the X-E5
1.12. Whoever goes around that can make a camera unusable.

The exit status of `check.py` is 0 only when nothing is open. When a new version
is the only one that matters, put its numbers into the sources
(`build/new/sources` has them) and into
[`walk/firmware.json`](../walk/firmware.json).

## Files

| File                        | Content                                                                                 |
| --------------------------- | --------------------------------------------------------------------------------------- |
| `check.py`                  | the command                                                                             |
| `image.py`                  | makes the memory image out of an update file: `image.py OTHER.DAT OTHER.ram`            |
| `needs.py`                  | collects the places from the sources                                                    |
| `arm.py`, `match.py`        | read the code and pair the functions and data of both firmwares                         |
| `labels.py`, `menus.py`     | the firmware's own names for its numbers; texts, pictures and the menu tree             |
| `resolve.py`                | finds each place, with reasons                                                          |
| `room.py`                   | measures the room for version 1.2, also alone: `room.py OTHER.ram`                      |
| `decisions.py`, `report.py` | what a person decided, and the report                                                   |
| `translate.py`              | builds from a copy of the sources with the other numbers; `build.py --firmware` runs it |
| `test_port.py`              | the tests, with made-up firmwares (`toy.py`, `update.py`)                               |

`check.py` takes images as well as update files, which saves the unpacking when
you run it often. An image holds the firmware: keep it to yourself.

```sh
python3 camera/port/test_port.py
```

The tests need no firmware. With `FUREZ_RAM=XE5-112.ram`, an image made by
`image.py`, they also make updates out of the real one and check every answer.
