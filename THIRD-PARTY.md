# Parts and findings by others

These parts and findings come from others. Thank you. The licence of FUREZ itself is
in the [README](README.md#licence).

## Contained in this repository or in its downloads

| Part                              | By                                                                             | Licence     | Where                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------ | ----------- | ----------------------------------------------------------------------------------------------------- |
| Card starter (`marble_init.bin`)  | [FujiMod](https://github.com/openfugaku/openfugaku-tools)                      | GPL-2.0     | Downloads, `apps/desktop/resources/oberflaeche`; a part of it is stored in the camera when installing |
| Geist                             | [The Geist Project Authors](https://github.com/vercel/geist-font)              | SIL OFL 1.1 | `camera/x-e5/font.generated.h`, the app                                                               |
| The letter ƒ of Newsreader Italic | [The Newsreader Project Authors](https://github.com/productiontype/Newsreader) | SIL OFL 1.1 | The mark, `camera/x-e5/mark.py`, the app                                                              |
| Sample photos                     | Fons Heijnsbroek, Christopher Campbell, Jérémie Crémer                         | CC0 1.0     | [`CREDITS.md`](apps/desktop/src/renderer/assets/CREDITS.md)                                           |

The source of the card starter in the downloads is FujiMod's commit
[`17a70e7c`](https://github.com/openfugaku/openfugaku-tools/tree/17a70e7c00bff3af8b36521dbb5221f7447d5d7b),
its changes for installing are in [`camera/x-e5/install`](camera/x-e5/install). The source of each version of the
interface is the tag with its number, for example `xe5-furez-1.1.8`.

## Fetched when the app is built

[ExifTool](https://exiftool.org) by Phil Harvey (the same terms as Perl: GPL or
Artistic License) reads the data of photos and is packed into the app through
[exiftool-vendored](https://github.com/photostructure/exiftool-vendored.js) (MIT).
Electron, React and the other packages are listed with their versions in
[`package-lock.json`](package-lock.json) and bring their own licences.

The phone app shows everything it contains, with the texts of the licences, on its
page "Thanks and licences". The list is in
[`licences.json`](apps/mobile/src/generated/licences.json).

## Findings

No code was taken from these projects. Their documentation and tests told us how
the camera stores and transfers its settings:

- [libfuji](https://github.com/petabyt/libfuji) (MIT): Fujifilm's additions to
  PTP, pairing, and the photos over the camera's Wi-Fi
- [fujikit](https://github.com/maam00/fujikit) (MIT): the settings file over
  Bluetooth, and how Bluetooth wakes the camera's Wi-Fi
- [fuji-recipes](https://github.com/vekaev/fuji-recipes) (MIT): the settings file
  of the X-E5 and how to write it safely
- [fujifilm-ptp-reference](https://github.com/zgrimz/fujifilm-ptp-reference) by
  zgrimz (CC BY 4.0): transport, encodings and custom slots
- [fujifilm-ptp-recipes](https://github.com/ILFforever/fujifilm-ptp-recipes) by
  ILFforever (CC BY 4.0): properties and tested cameras
- grawji (GPL-3.0): offsets in the settings file, as facts only
