<p align="center">
  <img src="docs/images/mark.png" alt="FUREZ" width="88">
</p>

<h1 align="center">FUREZ</h1>

<p align="center">
  A calm interface for Fujifilm cameras, and apps for Mac and iPhone that fill it with film recipes.
</p>

<img src="docs/images/camera.png" width="100%" alt="The start page with four icons, and the live view, on the X-E5">

FUREZ gives a Fujifilm camera an interface of its own: large type, fine line
icons and one accent colour, in the menus, the live view, the viewfinder and
playback. Film recipes come first, everyday settings sit in four short lists,
and every other setting stays within reach. The camera's own firmware keeps
running underneath, so exposure, autofocus and image processing remain
Fujifilm's.

|               | On the camera                                            | On the Mac                              | On the iPhone                  |
| ------------- | -------------------------------------------------------- | --------------------------------------- | ------------------------------ |
| **What**      | The interface                                            | The app for recipes, backups and photos | The app for recipes and photos |
| **Where**     | [`camera/x-e5`](camera/x-e5)                             | [`apps/desktop`](apps/desktop)          | [`apps/mobile`](apps/mobile)   |
| **Runs on**   | X-E5 with firmware 1.12                                  | macOS 14 or later, with an X-E5         | iOS 16.4 or later              |
| **State**     | Pre-release, installed on one X-E5                       | In use, built from source               | New, built from source         |
| **Languages** | English and German; other camera languages largely as is | English and German                      | English and German             |

## On the camera

<p align="center">
  <img src="docs/images/camera/transitions.gif" width="720" alt="From the live view into the menu, through the lists and the quick menu and back; the selection follows each key at once, and the pages fade into each other">
</p>

- **Four categories instead of page after page:** Recipe, Focus, Photo and
  Setup, with FS1 to FS3 at the very top. "All settings" opens the complete menu,
  more than 100 pages in the same design.
- **A clear live view:** exposure on one line, nothing across the picture. Faces,
  eyes and subjects, warnings and the zoom factor have places of their own.
- **The film dial, redesigned:** large names in place of the wheel, and the names
  of your recipes in place of their film.
- **C1 to C7, the quick menu and typing:** a list with your names, 16, 12, 8 or 4
  fields without tiles, and one calm page for every text you enter.
- **Quick and soft:** the selection follows each key at once, and pages fade into
  each other. Nothing slides.
- **Your accent colour:** gold, red, orange, green, blue or white.
- **Installed or from a card:** try it from an SD card without changing the
  camera, or install it so that the camera starts with it. From version 1.2 on,
  updates come from the app without a card, and the camera asks before it writes.

<img src="docs/images/menus.png" width="100%" alt="The four lists Recipe, Focus, Photo and Setup">

**[See every part of the interface](docs/on-the-camera.md)** with pictures, and
what still looks like Fujifilm's.

**[Download the interface](https://github.com/teiermobi/furez/releases)** with
step-by-step instructions in English and German. Please read
[before you install](#before-you-install) first.

## On the Mac

<img src="docs/images/app.png" width="100%" alt="The app with a list of recipes and the selected recipe on a sample photo">

- **Recipes:** write and change them on sample photos, or import them from text or
  from a photo that was taken with one.
- **The collection:** 21 recipes made for FUREZ, from golden hour to black and white,
  on the Mac and on the iPhone. One click takes one into yours. New ones arrive by
  themselves; they lie in [`recipes`](recipes), and suggestions are welcome there.
- **To the camera:** over USB or Bluetooth into FS1 to FS3 and C1 to C7, with their
  names. The app saves all settings of the camera first, reads back what it wrote, and puts
  the old state back if something does not match.
  **Recipes that an app from 2026 put on FS1 to FS3 have to be sent once more:** color
  and white balance shift arrived wrong there.
- **Backups:** every earlier state of the camera's settings, ready to restore.
- **Photos:** look at the pictures on the card and copy them to the Mac, over the
  cable, without one or from a card reader. The app never deletes or changes
  anything on the card.
- **The interface:** the app prepares the card and guides you through installing
  or updating it on the camera. From version 1.2 of the interface on, a new
  version also goes to the camera over the cable or Bluetooth. The app looks for
  one every hour, marks it with a dot, tells what is new, and one click brings it
  to the camera, which asks before it writes. From the Mac this has run in the
  emulator and with a simulated camera only, from the iPhone on a real X-E5.
- **Without a cable:** pair the camera once, and from then on the app finds it by
  itself. Recipes go over Bluetooth, photos over the camera's own Wi-Fi, which the
  app wakes by Bluetooth. Both work on a real X-E5; a RAW of 50 MB takes about
  12 seconds. Meanwhile the Mac is not on the internet. If the connection breaks
  off, your photos stay on the screen and the app reconnects by itself.
- **English and German:** the app follows the language of your Mac, or the one you
  choose in its settings.

### Build the app

You need a Mac with Xcode's command line tools and Node 24.

```sh
npm install
npm start              # with a camera
npm run start:sim      # with a simulated camera
npm run app:install    # builds FUREZ.app and puts it into /Applications
```

There is no ready-made download yet, because the app is not signed with an Apple
developer certificate.

## On the iPhone

<img src="docs/images/phone.png" width="100%" alt="Three iPhones: an evening photo half in one recipe and half in the next, with all recipes in a row below it; a recipe with its film, its colours and every setting on one page; and the photos on the card, sorted by day">

- **Wipe through your recipes:** the finger brings the next recipe across the photo, so that you see both next to each
  other on the way. One swipe is one recipe. A tap shows them in another light, at night or indoors, or on a photo of your
  own, and another one turns the page into a list.
- **Everything in sight, one thing at a time:** a recipe shows its film, its colours and all of its settings on one
  page. A tap opens one of them, with large buttons and a scale, and the photo goes along.
- **More recipes, one tap away:** the collection stands right beside your own. You can also paste a recipe from a text, or
  receive one from the Mac by AirDrop.
- **Connected by itself:** once paired, the camera connects as soon as the app is open and the camera is on. This works
  with a real iPhone and a real X-E5.
- **To the camera over Bluetooth:** into FS1 to FS3 and C1 to C7, after a trial that changes nothing. FS1 to FS3 work with
  a real iPhone and a real X-E5. For C1 to C7 the values have been compared with Fujifilm's firmware in an emulator, not
  on a camera yet.
- **Photos without a cable:** see what is on the card, save pictures to Photos or share them with other apps, as JPEG or
  RAW. This works with a real iPhone and a real X-E5: a RAW file of 48.6 MB arrived in 7.8 seconds.
- **New photos come by themselves,** if you switch that on: you press the shutter, and a moment later the photo is in
  Photos. With the app in the background, a message brings it with one tap. This is new: on 1 January 2027 the first photo
  arrived from a real X-E5, and the rest has only been tried with a simulated camera so far.
- **A new interface for the camera, without a card:** a dot says that there is one, the page behind it tells what is new,
  and one tap brings it over by Bluetooth, once version 1.2 of the interface is on the camera. This works with a real
  iPhone and a real X-E5.

How to build it and put it on your own iPhone is described [here](apps/mobile/README.md).

## Before you install

- **X-E5 with firmware 1.12 only.** Remove the interface before you update the
  camera's firmware.
- **Installing writes to the camera's internal memory.** Nothing the camera needs
  to start is erased, and if a check fails at start-up, the camera starts as
  Fujifilm made it. What has been tested, and what has not, is listed
  [here](camera/x-e5/install/README.md#tested).
- **No warranty, use at your own risk.** This is a private project. Nobody is liable
  if something goes wrong, including damage to the camera or the loss of pictures.
  Fujifilm
  [states](https://www.fujifilm-x.com/global/news/important-notice-regarding-software-modification-tools/)
  that the camera's own warranty may be void once software from others is
  installed.

## Thanks to FujiMod

FUREZ would not exist without
[FujiMod](https://github.com/openfugaku/openfugaku-tools) and the people around
[fujimod.com](https://fujimod.com/) and the FujiHack Discord. They worked out how these
cameras start, wrote the card starter that FUREZ is loaded with, and built an
emulator so good that most of this interface was drawn and tested without
touching a camera. They share all of it openly. That is remarkable work, and we
are grateful for it.

The two projects look at different things. FujiMod explores what the cameras can
do and extends it, from autofocus to video. FUREZ changes how the camera looks
and how it is used, and leaves its functions alone. If you want new abilities for
your camera, FujiMod is the place to go.

FUREZ is not part of FujiMod, and its people have neither checked nor endorsed it.
Please bring questions and faults of FUREZ [here](https://github.com/teiermobi/furez/issues),
not to them. What we learn about the X-E5 is offered back to FujiMod in open pull
requests ([#1851](https://github.com/openfugaku/openfugaku-tools/pull/1851),
[#1871](https://github.com/openfugaku/openfugaku-tools/pull/1871),
[#1885](https://github.com/openfugaku/openfugaku-tools/pull/1885)).

The app builds on the published findings of
[libfuji](https://github.com/petabyt/libfuji),
[fuji-recipes](https://github.com/vekaev/fuji-recipes) and others. All of them
are named in [THIRD-PARTY.md](THIRD-PARTY.md).

## Where this is going

1. **The app for the phone.** The iPhone app is here, carries recipes to the camera and fetches its photos; Android comes
   later.
2. **More Fujifilm cameras.** The interface and the app are meant to come to other
   models. Each needs its own findings about its firmware and someone who tests on
   a real camera, so this takes time.

### Help bring it to your camera

This is where help is needed most. You are welcome if you

- **own another Fujifilm camera** with an X-Processor 5 and would try a card on it,
  knowing that this is at your own risk,
- **read ARM code or like taking firmware apart:** [a tool](camera/port/README.md)
  compares the firmware of your camera with that of the X-E5 and lists what still
  has to be found, without touching a camera,
- **own an X-E5** and tell how it runs there.

Please open an [issue](https://github.com/teiermobi/furez/issues) and say which
camera and which firmware you have. Leave out serial numbers and settings files: a settings file contains
the serial number of your camera and the keys of the devices it is paired with.

## Repository

| Folder                                           | Content                                                        |
| ------------------------------------------------ | -------------------------------------------------------------- |
| [`camera/x-e5`](camera/x-e5)                     | The interface for the X-E5: sources, build, tests and findings |
| [`camera/x-e5/install`](camera/x-e5/install)     | The cards to try, install, update and remove it                |
| [`camera/port`](camera/port)                     | What another firmware or another camera changes for it         |
| [`camera/walk`](camera/walk)                     | Walks through its menu in the emulator and compares            |
| [`docs/on-the-camera.md`](docs/on-the-camera.md) | What the interface shows, with pictures                        |
| [`apps/desktop`](apps/desktop)                   | The Mac app (Electron, React)                                  |
| [`apps/mobile`](apps/mobile)                     | The phone app (Expo, React Native)                             |
| [`packages/domain`](packages/domain)             | Recipes, their formats and the layout of the camera's settings |
| [`packages/application`](packages/application)   | What the app does with a camera, and a simulated camera        |
| [`packages/bridge-swift`](packages/bridge-swift) | The helper that talks to the camera over USB and Bluetooth     |

`npm run check` checks the Mac app, the same command in `apps/mobile` the phone
app, `npm run bridge:test` the helper, and `npm run camera:test` the interface.

## Licence

FUREZ is free software. The interface in [`camera`](camera) is under the
[GNU General Public License, version 2](LICENSE), like FujiMod. The app in
[`apps`](apps) and [`packages`](packages) is under version 2 or any later version.
The parts by others and their licences are in [THIRD-PARTY.md](THIRD-PARTY.md).
This repository and its downloads contain no program code and no fonts from
Fujifilm's firmware.

FUREZ is an independent project. It is not made, endorsed or supported by
FUJIFILM. FUJIFILM, X-E5 and the names of the film simulations are trademarks of
FUJIFILM Corporation and are used only to say what FUREZ works with.

<sub>Pictures of the camera come from the emulator, with CC0 photos as the live
picture.</sub>
