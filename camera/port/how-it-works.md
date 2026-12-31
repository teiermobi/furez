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
text, or the way through the menu to a page. A limit between functions needs
three: the function that begins there, and those before and behind it.

Some numbers stand for more than one thing, and each kind breaks differently:

| In the sources                  | Has to hold there                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------------------- |
| `b >= 0x6f3 && b <= …`          | the same pictures, without a new one between them                                            |
| `0x95d + i`                     | those behind it follow it                                                                    |
| `b & 7`                         | the last three bits are the same: the number has moved by a multiple of eight                |
| `key < 37 \|\| key > 71`        | the same keys between both; screens such as `(scene) - 250u < 16` in the same way            |
| `a >> 16 == 0x674`              | the same templates and menu pages between two new limits, no longer a round 64 KB            |
| `a >= X && a < Y`               | the same drawing templates between the limits                                                |
| `(lr) - 0x6091124 < 0x32ec`     | the same functions between the limits                                                        |
| `#define LEAST_SIZE 63188`      | the function that `needs.py` names for it has a number at this place; that one is taken      |
| `#define ANSWER_AT 5896`        | as far behind the beginning of the settings, and still between the same two settings         |
| `FREE_AREA`, `SLOT`, `COPY0`, … | enough room at the place that belongs to it, and no code that uses it ([`room.py`](room.py)) |

## How often it is wrong

Counted on the answers that need nobody, with the sources of version 1.2.0:

- X-E5 1.12 against itself: 2662 of 2662 the same. A build with `--firmware` is
  the same, byte for byte, as one without, for the 1 GB card, for the small card
  and with `--log`.
- Three updates made from the X-E5 1.12 (`update.py`: everything moved by
  different amounts, some 450 functions rewritten, 200 offsets and 10 to 12
  texts changed): 2632 to 2637 of 2662 found, none wrong, no change overlooked.
- The nine other firmwares, all together: 9574 functions checked by the names in
  their log messages, which the tool does not use, none wrong. 442 addresses of
  data checked by the functions that use them, none wrong; 12 more are used by too
  few functions to say anything. Of 1692 limits, nearly all between groups of
  templates, 768 have a picture near them that both firmwares have only once; all
  768 lie on the right side of it. The tool looks at some of these pictures
  itself, so this check is weaker than the first two. For the other 924 there is
  none.
- The nine other firmwares were also built, with a blind "yes" to every open
  place. That says nothing about a camera. It shows that no two answers that need
  nobody contradict each other, and that the sources compile with the other
  numbers. Six of the nine get [a little too long](README.md#room-for-version-12).

That is no proof. The checks of version 1.2 found two faults in the tool itself.
On the X-M5 and the X-S20 it had put a limit on the wrong side of a row of large
digits, because the code there names other ones of the row. And it had looked for
a limit between functions among the drawing templates and called the result found.
Both are corrected and have a test. So "none wrong" means none that these checks
can see.

## What it cannot see

- offsets in structures that `entry.S` uses, and instructions there that stand
  for replaced ones. If a word of the firmware differs, somebody has to change
  `entry.S`.
- numbers of one digit without a name, such as the states of a movement or the 3
  that stands for the normal mode of the camera in `update.h`.
- the bits of an event (`0x800`, `0x2000`), the two questions `0x16` and `0x17` for
  the remembered entry of a page and the page numbers `0x80` to `0xa0` there
  (`menu.c`), the planes of the display in `entry.S`, and the letters `0xe000` to
  `0xf9ff` of the menu's type.
- the length of buffers that the firmware keeps, such as the 300 KB for text
  (`0x4b000`), and the head of a settings file (`parts.py`). That buffer has the
  same length in all ten firmwares.
- the arguments of functions for the hardware, such as those in
  `install/flash.h`.
- positions on the screen, timing, and what a function does with an argument if
  its code is the same and only the meaning differs.
- whether settings that the interface keeps something of its own in are unused:
  number 41 for its colour, which belongs to a display on top of the camera that
  the X-E5 does not have, and the bytes for the names of the recipes and for the
  answer to an app.
- for the [free places](README.md#room-for-version-12): memory that a camera uses
  through an address it works out while it runs, memory from which it may not run
  a program, and flash that is blank in the update file but written by the camera.

## The rule

`build.py --firmware` builds only if every place is the same, found, or decided
by a person with a reason, and if the sources are still those that `check.py`
read. It never builds the installer, which is bound to the checksums of the X-E5
1.12. Whoever goes around that can make a camera unusable. The numbers of the
installer are in the list all the same, as "install in the flash". For them the
decision may be `none`. What the interface itself takes from `install/` for an
update from an app (`flash.h`, `page.h`) has to be found.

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
| `room.py`                   | measures the three free places, also alone: `room.py OTHER.ram`                         |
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
