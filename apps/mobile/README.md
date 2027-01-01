# FUREZ on the phone

Film recipes for the Fujifilm X-E5, written on the phone and carried to the camera over Bluetooth. iPhone first; the
code is the same for Android, where the way to the camera is still missing.

- **All recipes on one photo:** a finger that goes across it brings in the next recipe, with an edge between the two
  looks that follows the finger. One swipe is one recipe, however hard it is. Below it all recipes stand in a row, each on
  the same photo, and a tap leads to any of them. A sign at the top turns the page into a list and back.
- **Another light** with a tap on the small photo in the corner, or with a swipe to the side on the page of a recipe:
  street, portrait, landscape, evening, night, indoors and a photo of your own. One fades into the next, and the recipe
  stays.
- **Everything in sight, one thing at a time:** a recipe shows all of its settings on one page: the film with six colours
  as it draws them, every word, and every number on a scale of its own. What it changes stands out from what it leaves
  alone. A tap on one of them, and the page is about that one: two buttons and a scale, a few
  words, or a point between four colours. The photo goes along, nothing runs on once the finger has left, every step can
  be undone, and holding the photo shows it without the recipe.
- **The collection:** the recipes of [`recipes`](../../recipes), to look at large and to take along with one tap. It stands
  beside your own recipes on the first page. The recipes come with the app and work offline; once a day it looks for new ones and marks them until you have seen them.
- **Sharing** as text or as the same `.fujirecipe` files the Mac app writes, so one arrives by AirDrop.
- **Connected by itself:** once paired, the camera is connected as long as the app is open, and as soon as you switch it
  on. The first page says so. After 20 seconds in another app it is free again, for the Mac or the Fujifilm app.
- **To the camera** over Bluetooth, into FS1 to FS3 and C1 to C7, with a backup before and a comparison of every byte
  after.
- **The photos on the camera** without a cable: go to their page, and the app wakes the camera over Bluetooth, joins its
  Wi-Fi and shows what is on the card. iOS asks you before it joins. If the camera is off, the app says so and goes on
  once it is on. After 90 seconds elsewhere in the app the phone is back in your own Wi-Fi, on the page of the camera at
  once. If the connection breaks off, the list stays, and the app goes on where it was. Save pictures to Photos or
  share them with any app, as JPEG, as RAW or both. Nothing on the card is ever deleted or changed.
- **New photos come by themselves**, if you switch that on in the settings: you press the shutter, and a moment later the
  photo is in Photos. The camera opens its Wi-Fi after every photo for that, and the iPhone joins it, takes what waits and
  leaves. It costs battery, and your own Wi-Fi for that moment. While the app is in the background, iOS lets nobody join a
  Wi-Fi: there is a message instead, and a tap on it brings the photo. RAW files stay on the card. The iPhone keeps the
  camera's Bluetooth connection all the time then, so switch it off when the Mac is to have the camera. Switching it off
  also takes the order back from the camera, now or the next time it is connected.
- **A new interface for the camera** without an SD card: the app looks up the newest version when you open the page, and
  sends it over Bluetooth in some minutes. The camera then asks on its own screen, and only MENU/OK there installs it. The
  camera needs version 1.2 of the interface for that, once from the card. A test version can be taken from a file.
- **German and English**, like the phone.

> Tried on 29 December 2026 with one iPhone and one X-E5: connecting, reading and transferring a recipe, looking at the
> photos and fetching them, a RAW file of 48.6 MB in 7.8 seconds, and going to another app and back: the photos stay, and
> the app reconnects by itself. Still open is whether iOS asks again before it rejoins the camera's Wi-Fi, and whether the
> other app is online while the phone is still on it.
>
> Tried on 31 December 2026: a new interface, sent over Bluetooth and installed with MENU/OK on the camera. It runs once
> the camera has been switched off and on.
>
> Tried on 1 January 2027: the camera connects by itself, the photos open without a button, and the first new photo came by
> itself, 24.2 MB. In the same test the connection to the photos broke off again and again. What is done about that since
> then, the message in the background and several photos in a row have only been tried with the simulated camera so far. How
> the camera hands new photos out was read from the firmware of the X-E5 1.12.
>
> C1 to C7 have been compared with Fujifilm's firmware in an emulator, value by value and in both directions, and not been
> written on a camera yet.
>
> With every new camera the app goes through a trial first: it saves all settings, sends them back unchanged, asks you to
> switch the camera off and on, and compares. Only then does it write recipes. It works with the X-E5 and firmware 1.12
> and refuses everything else.

## What the phone cannot do

There is no cable, so one thing stays with the Mac: restoring without Bluetooth. If you have the Mac app, make a backup
there before the first trial.

The first install of the camera interface needs an SD card, as [described here](../../camera/x-e5/install/README.md).

## Build it

You need a Mac with Xcode 27 or later, Node 24 and [CocoaPods](https://cocoapods.org).

```sh
npm ci --prefix ../..      # the shared packages
npm ci
npm run ios:sim            # in the simulator, with a simulated camera to switch on in the settings
```

### On your iPhone

An Apple account is enough, a paid developer membership is not needed. With a free account iOS stops opening the app
after seven days; build it again then, your recipes stay. The photos on the camera stay out of reach, because Apple lets
only paid members join a Wi-Fi from an app.

1. Make the Xcode project: `npm run prebuild:ios`, with a free account `FUREZ_FREE_ACCOUNT=1 npm run prebuild:ios`
2. Open `ios/FUREZ.xcworkspace` in Xcode.
3. Choose the target FUREZ, then _Signing & Capabilities_. Tick _Automatically manage signing_ and choose your team. If
   Xcode says that the identifier is taken, put your own in _Bundle Identifier_.
4. Connect the iPhone with a cable once and allow it. Turn on the developer mode it asks for: _Settings, Privacy &
   Security, Developer Mode_.
5. Choose _Product, Scheme, Edit Scheme_, set _Build Configuration_ to _Release_, choose your iPhone at the top and press
   Run.
6. With a free account, trust yourself on the phone: _Settings, General, VPN & Device Management_.

Later builds need no cable and no Xcode window:

```sh
printf 'FUREZ_TEAM=<your team>\nFUREZ_DEVICE=<your iPhone>\n' > .device.local   # git ignores it
scripts/install-iphone.sh
```

## Check it

```sh
npm run check                                   # types, lint, unit tests
e2e/run.sh <FUREZ.app> <folder> "<simulator>"   # every page in both languages, with pictures
```

The second one needs a Release build for the simulator with `EXPO_PUBLIC_SIMULATED_CAMERA=1` and
`EXPO_PUBLIC_SIMULATED_COLLECTION=1` in `ios/.xcode.env.local`: with the second one the collection asks nobody and finds
one made-up recipe that is new, and the page about a new interface finds a made-up version. It walks through the app by the names VoiceOver reads out, so a control without a name
fails.

For the simulated camera there are launch arguments (`src/camera/rehearsal.ts`), so that every state can be looked at:
`-camera known`, `inMenu`, `off`, `late`, `noBluetooth` or `forgotten` begins with a camera that was paired on an earlier day,
`-photosSay busy`, `noJoin` or `noLocal` puts something in the way of the photos once, `-photosBreak back` or `gone` ends
the connection after a while, and `-version new` brings a new interface. `-arrivals on` begins with new photos coming by
themselves: then the page of the simulated camera has a shutter. With `-arrivals away` one is taken whenever you leave the
app, once you have switched them on. `-arrivalsSay busy`, `noJoin` or `noLocal` puts something in the way once, and `slow`
gives you time to look.

To see whether everything moves smoothly, build with `EXPO_PUBLIC_MEASURE=1` as well. `ONLY=testFrames e2e/run.sh …` then
notes when the UI thread got to every frame, and `node e2e/frames.mjs <folder>` says how evenly. `testFramesList` does the
same with forty recipes, and `testFlicks` counts that thirty hard flicks are thirty recipes.

The pictures for the README come from `ONLY=testPictures`.

## How it is made

| Folder                | Content                                                                       |
| --------------------- | ----------------------------------------------------------------------------- |
| `src/app`             | The pages (Expo Router)                                                       |
| `src/ui`              | The photo with its recipes, the scale, rows, the drawing of the camera        |
| `src/look`            | The preview: one shader for all recipes, on the graphics chip                 |
| `src/core`            | Everything without a screen: where a flick ends, what a scale finds, files    |
| `src/state`           | What the pages share; `link.ts` keeps the camera, `visit.ts` opens its photos |
| `src/camera`          | The way to the camera, the real one and the simulated one                     |
| `src/i18n`            | Every text, German and English                                                |
| `modules/camera-link` | Bluetooth and the camera's photos, through the Swift package the Mac app uses |
| `modules/dial-touch`  | What a finger feels on a photo and on a scale, and the soft edges of lists    |

Recipes, formats and the safety of a transfer come from [`packages`](../../packages), unchanged. Why the app is built this
way is in [decision 3](../../docs/adr/0003-the-phone-app.md).

After a change to the dependencies, renew the page with the licences as described in `scripts/licences.mjs`; after a change
to the icons, run `swift scripts/make-images.swift`.
