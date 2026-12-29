# 1. USB through a Swift helper with ImageCaptureCore

2026-12-11, accepted

## Context

On macOS the system service `ptpcamerad` takes hold of PTP cameras. libusb and
node-usb have to claim the USB interface themselves and compete with that service
("access denied", sometimes "busy"). Stopping the service does not help for long,
because launchd starts it again.

## Decision

A separate Swift process, `fuji-bridge`, speaks PTP through
`ICCameraDevice.requestSendPTPCommand`. Electron starts it and talks to it with
JSON-RPC 2.0, one message per line on stdin and stdout.

- The helper only carries bytes and raw values. What a value means is decided by
  the TypeScript codec alone.
- One command at a time runs for each camera, with a time limit of 20 s plus 1 s
  for each MB. If the cable is pulled, the running command fails at once with
  `DISCONNECTED`.
- An operation that moves the slot selector runs alone and puts the selector back.
- Errors come back typed (`data.kind`, such as `NO_CAMERA` or `CAMERA_BUSY`), with
  a German message.
- When stdin ends, the helper ends too.

## Consequences

- The app runs on macOS only.
- The core, `FujiBridgeCore`, can be tested without a camera: `FakeCamera` follows
  the known rules of the X-E5.
- For the tests of the app a simulator in TypeScript takes the place of the helper.
