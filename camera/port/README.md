# Another firmware, another camera

The interface in [`camera/x-e5`](../x-e5/) is made for one firmware, that of the
X-E5 1.12. It uses 2432 numbers that belong to that firmware: addresses of
functions, numbers of texts, pictures, menu rows and keys. In any other firmware
most of them are different.

`check.py` compares two of Fujifilm's update files and answers one question:
**what has to change so that the interface works there?** It reads files only.
No camera is needed and none is touched.

## Run it

You need Python 3.11 or later, nothing else, and the two update files from
Fujifilm: the one for the X-E5 1.12 and the other one. From the root of this
repository:

```sh
python3 camera/port/check.py --from FWUP0036.DAT --to OTHER.DAT --out build/port
```

After about a minute there are three files in `build/port`. Read `report.md`.
None of them holds firmware, only addresses, numbers, single replaced
instructions and names of menu rows. Keep the update files themselves out of
this repository.

## Read the answer

The first line of `report.md` is the answer, here for the X-T30 III:

> **2363 of 2432 places fit, 69 need you.** Also look at 25 rules for drawing
> templates that changed and 250 rows of the menu that differ. build.py refuses
> this firmware until each has a decision.

| It says              | It means                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| places fit           | The same function, text or picture was found there, at the same place or another one. Nothing to do.             |
| need you             | Not found, or found but changed. The list goes in the order in which things have to work, each with what to do.  |
| rules for templates  | Fujifilm draws something there at another position or in another size. The interface may cover the wrong spot.   |
| rows of the menu     | Rows that are new, gone or elsewhere. Look whether our pages still fit them; the simple menu needs a choice.     |
| Room for version 1.2 | Whether the memory and the flash have the three places that the next version needs. It counts for nothing above. |

> **A place that fits is no promise that it runs.** The tool compares two files.
> It starts nothing, sees no screen and presses no key. Even with 2432 of 2432
> the next step is the emulator, then a card in a real camera, never the flash.

## After a Fujifilm update

1. Leave the camera as it is. If the interface is installed,
   [remove it](../x-e5/install/) before the camera gets the update. Nobody has
   tried an update with it installed.
2. Run `check.py` from the old update file to the new one.
3. Go through `report.md` from the top. Write `to` and a `reason` for each entry
   into `decisions.json`. Look at the code of both firmwares first: a candidate
   in the report is a hint, not an answer.
4. Keep that file as `camera/port/xe5-<version>.json` and run `check.py` again
   with `--decisions camera/port/xe5-<version>.json` until nothing is open.
5. Build it. `build.py` refuses as long as a place is open:

   ```sh
   python3 camera/x-e5/build.py build/new --firmware build/port/addresses.json
   ```

6. [Walk through the menu](../walk/) in the emulator, Fujifilm's and ours.
   FujiMod has to know the new version for this and for the card.
7. Start the camera from a card, the
   [small one](../x-e5/README.md#a-small-card-instead-of-1-gb) first
   (`--small-card`, and `check.py` with FujiMod's name of the firmware, such as
   `--id xe5-113`). Without the card, Fujifilm's menu is back.
8. Try with the camera in hand what no tool can: brightness and colours on both
   screens, the dials, autofocus and exposure while the menu opens, a movie, a
   photo that is being saved, standby and waking up, an evening of use.

The installation in the flash is not part of this. It replaces start-up code of
the X-E5 1.12 and is bound to its checksums. For another version it has to be
read and written anew, after everything above works.

## For another camera

The steps are the same, but the places are the smaller part of the work. Clear
this up first, in this order:

1. **Does it start from a card without touching the flash?** Try FujiMod's own
   card for that camera, without the interface. FujiMod's `main` of 28 December
   2026 (`d518c608f`) has the data for the 1 GB card for all in the table below
   but the X-H2S, for the small one only for the X-E5, X100VI, X-S20 and X-T5.
   Its emulator has all but the X-T30 III and the GFX100RF. "Has the data" does
   not mean that somebody tried it.
2. **Is there room?** Version 1.1 needs 80 KB of free memory. The report says so
   under "Memory", and for version 1.2 in a section of its own.
3. **Which screens, keys and dials does it have?** All positions are written for
   the screen and the viewfinder of the X-E5, and some pages belong to its film
   dial.
4. **What is in its menu?** The simple menu (`menu.json`) needs a choice of its
   own.
5. **Who tries it?** Somebody with that camera has to, for all of step 8 above.

### Ten firmwares

Measured with version 1.1.10 of the interface, on 30 December 2026. As far as we
know, nobody has started it on any of them but the X-E5. Film dial means that
the menu of that firmware has the film dial's settings FS1 to FS3.

| Camera and firmware | Places that fit | Need a person | Groups of templates that differ, of 121 | Free memory, 1.1 needs 80 KB | Film dial |
| ------------------- | --------------: | ------------: | --------------------------------------: | ---------------------------: | --------- |
| X-E5 1.12           |    2432 (100 %) |             0 |                                       0 |                        80 KB | yes       |
| X-T30 III 1.10      |   2363 (97.2 %) |            69 |                                      25 |                    **72 KB** | yes       |
| X-M5 1.30           |   2312 (95.1 %) |           120 |                                      46 |                    **60 KB** | yes       |
| X-T50 1.32          |   2306 (94.8 %) |           126 |                                      49 |                       532 KB | yes       |
| GFX100RF 1.13       |   2258 (92.8 %) |           174 |                                      56 |                       232 KB | no        |
| X100VI 1.31         |   2249 (92.5 %) |           183 |                                      58 |                     1,548 KB | no        |
| X-S20 3.30          |   2182 (89.7 %) |           250 |                                      92 |                     1,736 KB | no        |
| X-T5 4.32           |   2174 (89.4 %) |           258 |                                      91 |                     1,792 KB | no        |
| X-H2 5.30           |   2152 (88.5 %) |           280 |                                      92 |                     1,736 KB | no        |
| X-H2S 7.30          |   2134 (87.7 %) |           298 |                                      95 |                     1,820 KB | no        |

The **X-T30 III** is the nearest. It has the same start-up code as the X-E5 and
a film dial, but 8 KB too little memory for version 1.1. In the last four the
firmware is laid out differently in memory, and about half of the functions that
can be compared have changed.

### Room for version 1.2

Version 1.2 will need less memory at that place and a large piece at another
one:

| Place                                                     | 1.2 needs | X-E5, X-T30 III, X-M5, X-T50, GFX100RF, X100VI | X-S20, X-T5, X-H2, X-H2S |
| --------------------------------------------------------- | --------: | ---------------------------------------------- | ------------------------ |
| Memory between the menu's pictures and texts              |     25 KB | 60 KB or more (table above)                    | 1,736 KB or more         |
| Memory behind the type of the menu                        |  1,152 KB | 1,152 KB at `0x10a1000`                        | 1,152 KB at `0xfa0000`   |
| Blank end of the first part of the flash, for `FUREZ.BIN` |    128 KB | 128 KB at `0x60000`                            | 256 KB at `0x80000`      |

All three places are there on all ten, also on the X-T30 III and the X-M5, which
have too little memory for version 1.1. But there is one condition. The camera
keeps the type of the menu in front of the second place, and languages with many
characters need more of it: **Japanese, Chinese, Korean, Arabic, Persian and
Hebrew write over that memory.** On the X-E5 this was seen in the emulator, in
the other nine the same tables and the same function say so. The X100VI, X-S20,
X-T5, X-H2 and X-H2S have room for all of version 1.2 between the pictures and
the texts, where no language matters.

These places are free as far as the files tell. Whether a camera writes there
while it runs, only a camera can tell.

---

[How the tool finds a place, how often it was wrong and what it cannot see](how-it-works.md).
