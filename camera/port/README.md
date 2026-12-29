# Another firmware

The interface in [`camera/x-e5`](../x-e5/) is made for one firmware, that of the
X-E5 1.12, and refers to it in about 2100 places: addresses of functions and
data, numbers of texts, pictures, menu rows and keys. `check.py` looks up each of
them in another firmware and says what a person has to decide.

```sh
python3 camera/port/check.py --from FWUP0036.DAT --to OTHER.DAT --out build/port
```

It takes half a minute, needs Python 3.11 or later and nothing else, and collects
the places from the sources each time, so there is no list to keep up to date. In the
new directory are

- `report.md`: the answer in one line, then what needs a person in the order in
  which it has to work, each with its place in the sources, the best candidates,
  why, and what to do
- `addresses.json`: the same for `build.py --firmware`
- `decisions.json`: a form for the answers of the person

No firmware is in this repository, and none belongs there. The files above hold
only addresses, numbers and names of menu rows.

## After a Fujifilm update

1. Leave the camera as it is. If the interface is installed,
   [remove it](../x-e5/install/) before the camera gets the update. Nobody has
   tried an update with it installed.
2. Get the new `.DAT` from Fujifilm and run `check.py` from the old to the new
   one.
3. Work through `report.md` from the top. For each entry write `to` and a
   `reason` into `decisions.json`. Look at the code of both firmwares first: a
   candidate is a hint, not an answer.
4. Keep that file as `camera/port/xe5-<version>.json` and run `check.py` again
   with `--decisions`. Its exit status is 0 when nothing is open.
5. Build: `python3 camera/x-e5/build.py build/new --firmware build/port/addresses.json`.
   It refuses while a place is open. FujiMod has to know the new version from here
   on, for the cards and for the emulator.
6. [Walk through the menu](../walk/) in the emulator, Fujifilm's and ours.
7. Start the camera from a card, the [small one](../x-e5/README.md#a-small-card-instead-of-1-gb)
   first (`--small-card`; `check.py` then needs FujiMod's name of the firmware,
   such as `--id xe5-113`). It leaves the camera's own program alone: without the
   card, Fujifilm's menu is back. Do not go on before this works.
8. Only a person with the camera can test the rest: brightness and colours on
   both screens, the dials, autofocus and exposure while the menu opens, a movie,
   a photo that is being saved, standby and waking up, an evening of use.
9. The installation in the flash comes last and is not part of this. Its code
   replaces start-up code of the X-E5 1.12 and is bound to the checksums of that
   version. It has to be read and written anew for the new one.

When the new version is the only one that matters, put its numbers into the
sources instead (`build/new/sources` has them) and into
[`walk/firmware.json`](../walk/firmware.json).

## Another Fujifilm camera

The same steps with `--from` the X-E5 1.12 and `--to` the other camera, but the
places are the smaller part of the work. First clear up, in this order:

1. **Can it start from a card without touching the flash?** FujiMod makes the 1 GB
   card for all four cameras, and the small one for all but the X-M5. That a
   card can be made does not mean that somebody has started that camera from it.
   Try FujiMod's card without any change first.
2. **Is there free memory for the interface?** The report says so under
   "Memory". It needs 80 KB. The X-M5 has 60 KB at that place.
3. **Which screens does it have?** All positions are written for the
   X-E5's screen and viewfinder. The X-M5 has no viewfinder.
4. **Which keys and dials?** The X100VI and the X-T5 have no film dial, so its page
   and the film display have to go. The X-M5 has one with other films on it, and
   a mode dial. The keys have other numbers on the X-T5.
5. **Which rows does its menu have?** The report lists all that are new, gone or
   elsewhere. The simple menu (`menu.json`) needs a choice of its own.
6. **Is the setting really unused?** The interface keeps its colour in setting 41,
   which belongs to a display on top of the camera. On a camera with such a
   display it is in use.
7. **Start-up code and flash layout** are different for each camera. The installer
   never applies to another one.

### Which one is nearest

Measured with the interface as of commit `77b9803`:

|                                                | X-M5 1.30                   | X100VI 1.31   | X-T5 4.32         |
| ---------------------------------------------- | --------------------------- | ------------- | ----------------- |
| Places that need nobody, of 2102               | 1995 (94.9 %)               | 1939 (92.2 %) | 1881 (89.5 %)     |
| Places that need a person                      | 107                         | 163           | 221               |
| Groups of drawing templates that differ, of 98 | 40                          | 51            | 71                |
| Free numbers for our own texts, we use 64      | none                        | none          | 13                |
| Setup stage in the flash                       | same checksum, other header | different     | different         |

The **X-M5** is the nearest. Most places fit, its code differs least, and its
setup stage has the same checksum as that of the X-E5. What is missing is the
small card, a viewfinder, 20 KB of memory and places for our own texts. The
X100VI comes next: it has a viewfinder and the small card, but no film dial.

## What the tool can say

Each place gets one of these:

| State       | Meaning                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------- |
| same, moved | found in two independent ways that agree                                                          |
| gone        | a text or picture that does not exist there and that we only recognize, so there is nothing to do |
| changed     | found, but the code or data around it is different                                                |
| unsure      | found in one way only                                                                             |
| conflict    | two ways lead to different places                                                                 |
| missing     | not found                                                                                         |

Ways are, for example, the content of a function, the order of its neighbours, who
calls it, what it calls, or which instructions form an
address. The first three states need nobody, the others wait for a decision.

How often it is wrong, measured on the results that need nobody:

- X-E5 1.12 against itself: 2102 of 2102 the same. A build with
  `--firmware` is the same, byte for byte, as one without.
- Three updates made from the X-E5 1.12 (`update.py`: everything moved by different
  amounts, some 450 functions rewritten, 200 offsets and 12 texts changed): 2076
  to 2089 of 2102 found, none wrong, no change overlooked.
- The three other cameras: 3341 functions checked by the names in their log
  messages, which the tool does not use, none wrong. 181 addresses of data checked
  by the functions that use them and 448 boundaries between groups of templates
  by the names of the texts around them, none wrong. 18 addresses of code compared
  by reading the instructions, all right.

What it cannot see:

- offsets in structures that `entry.S` uses, and instructions there that stand for
  replaced ones. If a word of the firmware differs, somebody has to change
  `entry.S`.
- positions on the screen, timing, and what a function does with an argument if
  its code is the same and only the meaning differs.

So "all places fit" means that the build is worth a try in the emulator, not that it
is safe on a camera.

## The rule

`build.py --firmware` builds only if every place is the same, found, or decided
by a person with a reason, and if the sources are still those that `check.py`
read. It never builds the installer. Whoever goes around that can make a camera
unusable.

## Files

| File                        | Content                                                                                 |
| --------------------------- | --------------------------------------------------------------------------------------- |
| `check.py`                  | the command                                                                             |
| `image.py`                  | makes the memory image out of an update file: `image.py OTHER.DAT OTHER.ram`            |
| `needs.py`                  | collects the places from the sources                                                    |
| `arm.py`, `match.py`        | read the code and pair the functions and data of both firmwares                         |
| `labels.py`, `menus.py`     | the firmware's own names for its numbers; texts, pictures and the menu tree             |
| `resolve.py`                | finds each place, with reasons                                                          |
| `decisions.py`, `report.py` | what a person decided, and the report                                                   |
| `translate.py`              | builds from a copy of the sources with the other numbers; `build.py --firmware` runs it |
| `test_port.py`              | the tests, with made-up firmwares (`toy.py`, `update.py`)                               |

```sh
python3 camera/port/test_port.py
```

The tests need no firmware. With `FUREZ_RAM=XE5-112.ram`, an image made by
`image.py`, they also make updates out of the real one and check every answer.
