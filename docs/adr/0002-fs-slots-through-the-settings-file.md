# 2. FS1 to FS3 through the settings file, with offsets as data

2026-12-11, accepted

## Context

FS1 to FS3 on the film dial of the X-E5 are not PTP properties. The slot selector
`0xD18C` takes only 1 to 7. The recipes are in the settings file (PTP object 0,
70,524 bytes), which Fujifilm's own program also saves and restores.
[fuji-recipes](https://github.com/vekaev/fuji-recipes) has shown on firmware 1.12
that one can read the file, change a byte, move the additive checksum at `0x120`
by the same difference, and restore the file.

## Decision

- Writing an FS slot means: read the whole file, change only what is needed,
  restore it in a fresh session, read it again and compare byte by byte. A
  difference outside the bytes that the camera is known to change itself puts the
  old state back.
- Offsets, encodings, the place of the checksum and those bytes are in
  `packages/domain/maps/fs-map.<camera>.json`, not in the code. Each field names
  its evidence, the table the firmware versions it was checked with.
- The app writes only with a firmware that the table names, and only fields that
  are not marked `unverified`. With any other firmware it only reads.
- The values are facts from sources whose licences are named in
  [THIRD-PARTY.md](../../THIRD-PARTY.md). No code was taken from them.
- A published source is not enough on its own. On 2027-01-01 the table was held
  against the camera's own firmware in the emulator, and two fields were wrong: color is
  not stored as a line (color 0 arrived as -2), and every white balance keeps its
  own shift (a shift for daylight went to auto). Recipes that an app before that
  date wrote to FS1 to FS3 need to be transferred once more.
