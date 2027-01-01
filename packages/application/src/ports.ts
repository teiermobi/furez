import type { Recipe, Result, SlotWrite } from '@frs/domain';
import type { CameraError } from './errors';

/**
 * The outside world as the use cases see it. The desktop app implements these over the Swift bridge, the file
 * system and the camera simulator; tests implement them in memory.
 */

/** What `camera.status` of fuji-bridge reports (field names as on the wire). */
export interface CameraStatus {
  manufacturer: string;
  model: string;
  firmware: string;
  serialNumber: string;
  vendorExtension: string;
  usbMode: { raw?: number | null; label: string; allowsSettingsAccess: boolean };
  advertisesSlotSelector: boolean;
  advertisesObjectTransfer: boolean;
  /** Model name of the attached lens ("XF23mmF2.8 R WR"), never its serial number. Best effort: absent when unknown. */
  lens?: string | null;
  /** Lens-name property codes the body advertises ("0xD36D"), for diagnosis; absent from older bridges. */
  advertisedLensProperties?: string[];
}

/** One custom slot, raw property values keyed by code ("0xD192"). */
export interface SlotSnapshot {
  index: number;
  name?: string | null;
  values: Record<string, number>;
  /** Properties the camera refused to read, with the PTP response. */
  refused: Record<string, string>;
}

export interface SlotWriteReport {
  index: number;
  results: { code: string; value: number; response: string; accepted: boolean }[];
  /** False when the camera refused a value; the bridge stops there. */
  completed: boolean;
  /** The slot as read back after writing. */
  after: SlotSnapshot;
}

export interface RestoreReport {
  /** The file on the camera before the restore. */
  before: Uint8Array;
  /** The file read back after the restore. */
  after: Uint8Array;
}

export interface CameraPort {
  /** Undefined when no camera is attached. */
  status(): Promise<Result<CameraStatus | undefined, CameraError>>;
  readSlots(): Promise<Result<SlotSnapshot[], CameraError>>;
  writeSlot(
    index: number,
    writes: readonly SlotWrite[],
    name?: string,
  ): Promise<Result<SlotWriteReport, CameraError>>;
  readSettingsFile(): Promise<Result<Uint8Array, CameraError>>;
  restoreSettingsFile(file: Uint8Array): Promise<Result<RestoreReport, CameraError>>;
  /**
   * Hands over a file that only looks like settings (a part of an update). The camera refuses it as settings, and that
   * is no failure: whether the part was kept stands in the next settings file.
   */
  offerSettingsFile(file: Uint8Array): Promise<Result<true, CameraError>>;
}

/** One file on the camera's card, as `media.list` of fuji-bridge reports it. */
export interface CameraFile {
  /** PTP object handle: valid while the session that listed it lasts. */
  handle: number;
  /** "DSCF1234.RAF" */
  name: string;
  uti?: string | null;
  size: number;
  /** ISO 8601: when the picture was taken, or else when the file was written. */
  created?: string | null;
  width?: number | null;
  height?: number | null;
  raw: boolean;
}

/** The camera's card, read-only: list, previews, parts of files, copies. Nothing deletes or changes a file there. */
export interface MediaPort {
  list(): Promise<Result<CameraFile[], CameraError>>;
  /** A JPEG preview; `maxPixels` asks for more than the embedded thumbnail. */
  thumbnail(handle: number, maxPixels?: number): Promise<Result<Uint8Array, CameraError>>;
  read(handle: number, offset: number, length: number): Promise<Result<Uint8Array, CameraError>>;
  /** Copies the file into an existing folder; returns the name it was saved under. */
  download(handle: number, folder: string, name: string): Promise<Result<string, CameraError>>;
  /** A small copy the camera makes for a screen, where it offers one. Fetching the original takes seconds there. */
  preview?(handle: number): Promise<Result<Uint8Array, CameraError>>;
}

/**
 * On the way to the photos without a cable: Bluetooth wakes the camera, it opens its own Wi-Fi, this device joins it
 * (the system may first want permission for the local network), the camera is asked for its list and may want OK
 * pressed on it first. When the connection ends by itself the list stays (`resting`), and the next question opens it
 * anew (`again`).
 */
export type WirelessStage =
  'closed' | 'bluetooth' | 'network' | 'permit' | 'camera' | 'confirm' | 'open' | 'resting' | 'again';

/** The camera's photos over its own Wi-Fi. While it is open, this device is not on its usual network. */
export interface WirelessPort extends Required<Omit<MediaPort, 'list'>> {
  /** Gives the number of files on the card. */
  open(): Promise<Result<number, CameraError>>;
  close(): Promise<void>;
  /** `start` counts from the newest file. */
  page(start: number, count: number): Promise<Result<CameraFile[], CameraError>>;
}

/** Who a backup or an operation belongs to. The serial number itself is never stored outside the file. */
export interface CameraIdentity {
  model: string;
  firmware: string;
  /** Last four characters only, for display. */
  serialMasked: string;
  /** SHA-256 of the serial number: matches a backup to its body without storing the number. */
  serialHash: string;
}

export interface CameraBackup {
  id: string;
  createdAt: string;
  /** Why it was made, in German ("Vor dem Schreiben von C3"). */
  reason: string;
  camera: CameraIdentity;
  /** The complete settings file of the body (contains the serial number in clear: local only, never exported). */
  settingsFile: Uint8Array;
  /** Raw values of C1–C7 at the same moment. Empty for a backup over Bluetooth, which carries only the file. */
  slots: SlotSnapshot[];
  /** How it came to the Mac; absent in older backups, which all came over USB. */
  transport?: 'usb' | 'bluetooth';
  /** Bluetooth: the very bytes the camera sent (compressed). A restore sends them back unchanged. */
  wire?: Uint8Array;
}

export type BackupSummary = Omit<CameraBackup, 'settingsFile' | 'slots' | 'wire'> & { size: number };

export interface BackupStore {
  save(backup: CameraBackup): Promise<void>;
  /** Newest first. */
  list(): Promise<BackupSummary[]>;
  load(id: string): Promise<CameraBackup | undefined>;
}

/** A write that started and has not been confirmed: survives a pulled cable and a crash. */
export interface PendingOperation {
  id: string;
  kind: 'customSlot' | 'fsSlot' | 'restore' | 'bluetooth';
  /** "C3", "FS1" or the backup being restored. */
  target: string;
  backupId: string;
  startedAt: string;
  camera: CameraIdentity;
}

export interface Journal {
  begin(operation: PendingOperation): Promise<void>;
  finish(id: string): Promise<void>;
  pending(): Promise<PendingOperation[]>;
}

/** Bluetooth on this Mac and what it is connected to. */
export interface BluetoothState {
  power: 'unknown' | 'on' | 'off' | 'denied' | 'unsupported';
  /** Model and firmware from the camera's own device information. */
  camera: { model: string; firmware: string } | null;
  /** The id of the camera connected last: it can be connected without a search. */
  known?: string;
}

export interface BluetoothFinding {
  /** Made by macOS for this Mac; says nothing about the camera. */
  id: string;
  model: string;
  /** Signal strength in dBm. */
  signal: number;
}

export interface BluetoothBackup {
  /** As the camera sent it: a zlib stream. */
  wire: Uint8Array;
  /** The size of the settings file, as the camera names it. */
  size: number;
}

/**
 * The camera over Bluetooth LE. It knows two things only: hand over the whole settings file, and take a whole one
 * back. Both need the USB cable out.
 */
export interface BluetoothPort {
  state(): Promise<Result<BluetoothState, CameraError>>;
  /** Cameras that are waiting to be connected. */
  scan(): Promise<Result<BluetoothFinding[], CameraError>>;
  /** Connects and, the first time, pairs: macOS and the camera then show the same six digits. */
  connect(id: string): Promise<Result<NonNullable<BluetoothState['camera']>, CameraError>>;
  /**
   * Calls a camera that knows this device and waits until it is there, without a search and for hours if need be:
   * until `disconnect`. `silence` hears that it does not answer, and later that it does.
   */
  call?(
    id: string,
    silence: (silent: boolean) => void,
  ): Promise<Result<NonNullable<BluetoothState['camera']>, CameraError>>;
  /** Ends a call nobody has answered, too. */
  disconnect(): Promise<void>;
  backup(): Promise<Result<BluetoothBackup, CameraError>>;
  restore(wire: Uint8Array): Promise<Result<true, CameraError>>;
  /**
   * As `offerSettingsFile` over the cable. `progress` tells which share of it is on the camera, from 0 to 1. `fast`: in
   * pieces as large as the connection carries, which only a camera with a FUREZ of its own takes.
   */
  offer(
    wire: Uint8Array,
    progress?: (share: number) => void,
    fast?: boolean,
  ): Promise<Result<true, CameraError>>;
}

/** zlib, level 6, as the camera packs its settings file. */
export interface Compressor {
  deflate(bytes: Uint8Array): Promise<Uint8Array>;
  /** Fails when more than `limit` bytes come out. */
  inflate(bytes: Uint8Array, limit: number): Promise<Uint8Array>;
}

/** How far Bluetooth has been tried on one body with one firmware. */
export interface BluetoothTrust {
  serialHash: string;
  firmware: string;
  /** returned: an unchanged restore came back whole. confirmed: and still was after switching off and on. */
  stage: 'returned' | 'confirmed';
  /** The backup the trial was made with. */
  backupId: string;
  at: string;
  /** Bytes the camera changes by itself between two backups. */
  live: number[];
}

export interface BluetoothMemory {
  get(): Promise<BluetoothTrust[]>;
  set(entries: BluetoothTrust[]): Promise<void>;
}

export interface RecipeStore {
  list(): Promise<Recipe[]>;
  get(id: string): Promise<Recipe | undefined>;
  save(recipe: Recipe): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface Hasher {
  sha256(text: string): Promise<string>;
}
