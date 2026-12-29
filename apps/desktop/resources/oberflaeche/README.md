# The interface that comes with the app

One folder for each version, with `FUREZ.BIN`, `FUJIMOD.BIN`, `marble_init.bin` and
`paket.json` (sizes and SHA-256). The app offers the highest version that has been
tested. To add one:

    apps/desktop/scripts/oberflaeche-aufnehmen.sh <folder with FUREZ.BIN>

A new version starts with `"tested": false` in its `paket.json` and is not offered.
Delete that line once it has run on a real camera.

The files are built from [`camera/x-e5`](../../../../camera/x-e5) at the tag
`xe5-furez-` with their version, and from the card starter of [FujiMod](https://github.com/openfugaku/openfugaku-tools), both GPL-2.0. The type
and the mark are Geist and Newsreader (SIL OFL 1.1). The licence texts are in
`lizenzen/` and belong to every copy. Nothing in here comes from Fujifilm's firmware.
