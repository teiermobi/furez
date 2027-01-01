# 3. One phone app in React Native, with the shared packages and no cable

2026-12-29, accepted

## Context

Recipes should reach the camera without a Mac. The rules that make this safe, the formats and the simulated camera are
written in TypeScript in `packages/domain` and `packages/application`, the Bluetooth part in Swift in
`packages/bridge-swift`. iPhone comes first, Android is meant to follow.

## Decision

- Expo and React Native in `apps/mobile`, one code base for both systems. The shared packages are used as they are; what
  Node offers and a phone does not is filled in by the app.
- `apps/mobile` is not one of the npm workspaces. It has its own lockfile, because it needs its own version of React and
  hundreds of packages the Mac app does not.
- `fuji-bridge` was split: `FujiBridgeCore` and `FujiBridgeBluetooth` are libraries now, and both the helper on the Mac
  and a small Expo module on the phone are built from them. There is one implementation of the Bluetooth protocol.
- The preview is computed on the graphics chip by one shader, and a test compares it with the preview of the Mac app.
  The dial turns with the system's own scrolling, and the photo follows on the UI thread; React has no part in a frame.
- The phone writes FS1 to FS3 and C1 to C7. At first C1 to C7 were closed, because their places were only proven by
  backups over USB, which a phone does not have. Since January 2027 every one of their values is proven with the maker's
  own firmware in the emulator; the sources stand in `packages/domain/maps/bank-map.x-e5.json`.
- The photos on the camera come over its own Wi-Fi, through the same Swift package. The phone is either on that Wi-Fi or it
  transfers recipes, never both. It only reads the card, and what it fetched lies in a folder iOS may empty.
- Whoever shares a photo goes to another app, and the camera's Wi-Fi has no internet. So the connection rests after 20
  seconds in the background, the list stays, and the next question opens the way anew. The camera may number its files
  differently then: they are found again by name, size and time.
- The camera's Wi-Fi is set up without "join once", because iOS leaves such a network by itself after some seconds. The app
  removes it when somebody disconnects, when there is no way back, after ten minutes in another app and at every start.
- Backups contain the camera's serial number. They stay in the app's own storage, are left out of the phone's backup, and
  no message or export contains any part of them.

## Consequences

- If a restore over Bluetooth fails, the phone has no second way. The app says so before the first trial.
- Android needs a Bluetooth module of its own behind the same interface. Until then the app says that it is missing.
