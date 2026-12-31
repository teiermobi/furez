# 4. A new interface reaches the camera as settings files

2026-12-30, accepted; tested in the emulator, with a simulated camera, and since 2026-12-31 over Bluetooth on an X-E5

## Context

Until version 1.1 a new version of the interface needs an SD card and a card reader every time. The camera has a way in
that both apps already use: it takes a settings file over USB and over Bluetooth, and hands one out. The firmware checks
the sum of such a file and refuses one that is wrong, after it has received all of it. The interface runs beside the
firmware and can look at the file at that moment.

## Decision

- The apps cut `FUREZ.BIN` into parts and send each one in a settings file with a **wrong sum**. A camera without the
  interface, or with an older one, refuses it and nothing happens. Version 1.2 of the interface keeps the part.
- What the camera says about a transfer counts for nothing. Its **answer** stands in the next settings file it hands out:
  the version that runs, what has arrived in blocks of 4 KB, and what stands in the way. The apps send what is missing
  and give up after a few losses.
- **Nothing is written by sending.** Once the last block is there and the sum of the whole is right, the camera opens a
  page of its own. Only MENU/OK on that page writes into the internal memory, and only once the page has been in sight for
  0.7 seconds, so a key that was meant for the menu agrees to nothing.
- A part without bytes is a **question**: it makes the camera answer, and a page that was put off opens again. It names the
  file it is about, so a page that was put off for another file stays closed. With size 0 it is about any file.
- **When writing fails**, the camera goes on saying so, even after its page is closed, until it has worked. The new version
  is still in its memory, so it can try again without another transfer.
- A backup of all settings comes first. The answer is taken out of every settings file before the app keeps, compares or
  sends it.
- After that nothing is asked by the clock, because every look makes the camera pack all of its settings while it may be
  writing. The app looks when somebody says that the camera shows "Installed", or when it is connected again.
- The newest version comes from the releases of this repository, checked against the published checksums. A test version
  can be taken from a file. No app holds a key or a token.
- **The apps look for a new version once an hour** while they are open, and mark it with a dot until the camera has it.
  The iPhone app also says so on its first page. What they load is the list of releases and
  `camera/x-e5/changes.json`, as it was in the source of that version; nothing about the person or the camera is sent. The
  version itself is loaded when somebody wants it on the camera.
- One press then does all of it: find the camera, load, check, send. A camera that already runs this version or a later one
  says so in its first answer and gets nothing. Only a file somebody chose can bring back an older version.
- Which version runs on the camera is known from its answers, or from what somebody confirmed. An app that knows nothing
  about the camera marks only what comes out after its own first look.
- Nothing goes to another model or another firmware: both apps check that before the first part. Once the Mac app has seen
  such a camera on the cable, it does not mark new versions either.
- The logic is in `packages/domain` (`interface-file.ts`, `interface-update.ts`, `changes.ts`) and `packages/application`
  (`update-service.ts`, `interface-release.ts`, `interface-news.ts`), the same for both apps. The simulated camera has a receiver that can lose
  parts, refuse and fail.

## The format

Offsets count from the start of the settings file; its head is 168 bytes long. All numbers are little-endian.

| Offset | A part, from the app                             |
| ------ | ------------------------------------------------ |
| 168    | `FZP1`                                           |
| 172    | sum of the start block it needs, 0 for any       |
| 176    | size of the whole `FUREZ.BIN`                    |
| 180    | its rotating sum                                 |
| 184    | where this part belongs, a multiple of 4096      |
| 188    | its size, 0 for a question                       |
| 192    | its rotating sum                                 |
| 424    | the bytes of the part                            |
| 288    | the sum of the settings, inverted and so refused |

| Offset | The answer, from the camera                                                             |
| ------ | --------------------------------------------------------------------------------------- |
| 6064   | `FZA1`                                                                                  |
| 6068   | the version that runs in the lower 24 bits, above them the state and what is against it |
| 6072   | sum of the file it is collecting                                                        |
| 6076   | one bit for each block of 4 KB that has arrived                                         |

Over USB a part holds up to 64 KB, over Bluetooth 16 KB. If one does not arrive, the next is half as large, down to 4 KB.

## Consequences

- A camera needs version 1.2 from the card once. A version that needs another start block does too.
- An interface that runs from the card (`try/`) cannot be updated this way, unless the same version is installed as well.
- Over Bluetooth it takes some minutes, because after every part a whole settings file comes back.
