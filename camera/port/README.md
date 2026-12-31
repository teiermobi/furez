# Another firmware, another camera

The interface in [`camera/x-e5`](../x-e5/) is made for one firmware, that of the
X-E5 1.12. It uses 2673 numbers that belong to that firmware: addresses of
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

> **2609 of 2673 places fit, 64 need you.** Also look at 29 rules for drawing
> templates that changed and 250 rows of the menu that differ. build.py refuses
> this firmware until each has a decision.

| It says              | It means                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| places fit           | The same function, text or picture was found there, at the same place or another one. Nothing to do.            |
| need you             | Not found, or found but changed. The list goes in the order in which things have to work, each with what to do. |
| rules for templates  | Fujifilm draws something there at another position or in another size. The interface may cover the wrong spot.  |
| rows of the menu     | Rows that are new, gone or elsewhere. Look whether our pages still fit them; the simple menu needs a choice.    |
| Room for version 1.2 | How large the three places are that the interface takes in the memory and the flash, and who else may use them. |

> **A place that fits is no promise that it runs.** The tool compares two files.
> It starts nothing, sees no screen and presses no key. Even with 2673 of 2673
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
7. Start the camera from a card, first from the
   [1 GB card](../x-e5/README.md#build-it). Without the card, Fujifilm's menu is
   back. The [small card](../x-e5/README.md#a-small-card-instead-of-1-gb) needs
   more than a build: see below.
8. Try with the camera in hand what no tool can: brightness and colours on both
   screens, the dials, autofocus and exposure while the menu opens, a movie, a
   photo that is being saved, standby and waking up, an evening of use.

**The small card and the installation in the flash are not part of this.**
`build.py --small-card` writes `FUJIMOD.BIN` and `PIECE.BIN` for another
firmware, too, if `check.py` got FujiMod's name of it, such as `--id xe5-113`.
But since version 1.2 the interface comes in two pieces, and FujiMod's own
starter knows only the first one. The starter that loads both is made by
[`install/`](../x-e5/install/). Like the installation, it is bound to the
checksums of the X-E5 1.12. For another version both have to be read and written
anew, after everything above works. Updates from an app need the installation, so
they come last.

## For another camera

The steps are the same, but the places are the smaller part of the work. Clear
this up first, in this order:

1. **Does it start from a card without touching the flash?** Try FujiMod's own
   card for that camera, without the interface. FujiMod's `main` of 28 December
   2026 (`d518c608f`) has the data for the 1 GB card for all in the table below
   but the X-H2S, for the small one only for the X-E5, X100VI, X-S20 and X-T5.
   Its emulator has all but the X-T30 III and the GFX100RF. "Has the data" does
   not mean that somebody tried it.
2. **Is there room?** The report says so under "Room for version 1.2". The X-M5
   has too little memory, see [below](#room-for-version-12).
3. **Which screens, keys and dials does it have?** All positions are written for
   the screen and the viewfinder of the X-E5, and some pages belong to its film
   dial.
4. **What is in its menu?** The simple menu (`menu.json`) needs a choice of its
   own.
5. **Who tries it?** Somebody with that camera has to, for all of step 8 above.

### Ten firmwares

Measured with the sources of version 1.2.2, on 31 December 2026. As far as we know,
nobody has started the interface on a real camera other than the X-E5. On the
X-T50 it ran [in the emulator](#first-try-the-x-t50). Film dial means that the menu
of that firmware has the film dial's settings FS1 to FS3.

| Camera and firmware | Places that fit | Need a person | Groups of templates that differ, of 125 | Free memory, 1.2 needs 72 KB | Film dial |
| ------------------- | --------------: | ------------: | --------------------------------------: | ---------------------------: | --------- |
| X-E5 1.12           |    2673 (100 %) |             0 |                                       0 |                        80 KB | yes       |
| X-T30 III 1.10      |   2609 (97.6 %) |            64 |                                      29 |                        72 KB | yes       |
| X-T50 1.32          |   2539 (95.0 %) |           134 |                                      52 |                       532 KB | yes       |
| X-M5 1.30           |   2536 (94.9 %) |           137 |                                      48 |                    **60 KB** | yes       |
| GFX100RF 1.13       |   2485 (93.0 %) |           188 |                                      61 |                       232 KB | no        |
| X100VI 1.31         |   2472 (92.5 %) |           201 |                                      61 |                     1,548 KB | no        |
| X-S20 3.30          |   2405 (90.0 %) |           268 |                                      96 |                     1,736 KB | no        |
| X-T5 4.32           |   2397 (89.7 %) |           276 |                                      94 |                     1,792 KB | no        |
| X-H2 5.30           |   2370 (88.7 %) |           303 |                                      96 |                     1,736 KB | no        |
| X-H2S 7.30          |   2353 (88.0 %) |           320 |                                      99 |                     1,820 KB | no        |

The **X-T30 III** is the nearest. It has the same start-up code as the X-E5, a
film dial and just enough memory. In the last four the firmware is laid out
differently in memory, and about half of the functions that can be compared have
changed.

### First try: the X-T50

On 31 December 2026 version 1.2 ran on the X-T50 1.32 in FujiMod's emulator: live
view, information display, both menus, quick menu and the choice of the focus
area. [`walk.py`](../walk/) compared 1026 keys in the full menu with Fujifilm's.
1018 of them lead to the same place, the other eight are in the movie menu and in
My Menu. The walks through Image, Focus and Setup ran out of time before their end.

**It is an experiment, not a port.** Every open place got the best candidate of
the report, not a decision of a person. The sources for it are not in this
repository, and we offer no card for this camera. The viewfinder, the upright
camera, movies, photos in playback, updates from an app and a start from the card
were not tried.

What it took beside the addresses, as a list of what to look at on other cameras:

- **Numbers for our own texts.** This firmware refuses every number above
  `0x13de`. 32 instructions in its drawing code hold that limit. They are at the
  same places as the ones with `0x1431` on the X-E5 and had to be raised.
- **The size of the screen.** It has 960 x 640 dots instead of 720 x 480
  (`SCREEN_W` and `SCREEN_H` in `toolkit.h`).
- **The end of the first part of the menu** (`hook_end_page`,
  `hook_end_category`). The X-E5 has two small functions for that check. Here they
  are built into ten others, and each call needs the hook. Without it the camera
  hangs as soon as Setup opens.
- **The bar in the live view** is ten lines higher (`photo.h`).
- **Room.** The drawing code did not fit into its 128 KB. One table moved to the
  free memory, of which this camera has plenty.

### Room for version 1.2

The interface takes three places that Fujifilm's firmware leaves free:

| Place                                                              | 1.2 needs | X-E5, X-T30 III, X-M5, X-T50, GFX100RF, X100VI | X-S20, X-T5, X-H2, X-H2S |
| ------------------------------------------------------------------ | --------: | ---------------------------------------------- | ------------------------ |
| Memory between the menu's pictures and texts                       |     72 KB | in the table above, **too little on the X-M5** | 1,736 KB or more         |
| Memory behind the type of most languages                           |    512 KB | 512 KB at `0x1141000`                          | 512 KB at `0x1040000`    |
| Blank end of the first part of the flash, only for an installation |    128 KB | 128 KB at `0x60000`                            | 256 KB at `0x80000`      |

- **X-M5:** 12 KB are missing. Version 1.2 does not fit there without changes to
  the interface, such as other places for its pieces.
- **X-T30 III:** the free memory begins 8 KB later than on the X-E5. `check.py`
  moves the interface there, and nothing is left over.
- **The program itself:** the last 128 KB of the second place hold it, and on the
  X-E5 3 KB of them are left. With the numbers of another firmware it gets a
  little longer. In trial builds, with a blind "yes" to every open place, it
  still fitted for the X-T30 III, the GFX100RF and the X-H2S. For the other six
  256 to 768 bytes were missing. The build then ends with `data too large`, and
  something in the interface has to become shorter.
- **Languages:** the camera loads the type of its menu in front of the second
  place. Only the type for traditional Chinese is longer and reaches into it. The
  interface shortens that by 128 KB which it does not fill, so its drawing code
  has room in every language. But an update from an app is collected in the rest
  of that place, so in traditional Chinese the camera refuses it.

The rule for the languages is read from the table that says how long each type is,
and from the function that chooses one. Both are the same in all ten files, and so
is the length of the traditional Chinese type. Only the X-E5 has shown in the
emulator that the camera does what they say. On the X-S20, X-T5 and X-H2 the
program also uses two addresses inside the second place, `0x1079a60` and
`0x107ba60`. They lie between two of our pieces. How much is written there, a
person has to look up first.

These places are free as far as the files tell. Whether a camera writes there
while it runs, only a camera can tell.

---

[How the tool finds a place, how often it was wrong and what it cannot see](how-it-works.md).
