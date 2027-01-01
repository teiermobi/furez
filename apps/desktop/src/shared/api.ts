import { z } from 'zod';
import type { CHANNEL_NAMES, EVENT_NAMES } from './channels';
import { LANGUAGE_CHOICES, type Language, type LanguageChoice } from './i18n/strings';
import {
  recipeSchema,
  type Advice,
  type FsSlot,
  type Issue,
  type LookStats,
  type Recipe,
  type RecipeSettings,
  type SettingChange,
  type SettingsPath,
  type UpdateState,
} from '@frs/domain';
import {
  INTERFACE_FOR,
  type BackupSummary,
  type BluetoothFinding,
  type BluetoothSlots,
  type BluetoothStage,
  type BluetoothState,
  type CameraError,
  type CollectionState,
  type CustomSlot,
  type ExportFormat,
  type ImportPreview,
  type InterfaceNewsState,
  type PendingOperation,
  type ShotFormat,
  type Support,
  type UpdateProgress,
  type WirelessStage,
  type WriteOutcome,
} from '@frs/application';

/**
 * The one contract between renderer and main. Every channel has a Zod schema for its input (checked in main,
 * because the renderer is untrusted) and a TypeScript type for its output. Nothing throws across the boundary:
 * every call answers with `Reply<T>`.
 */

/** Camera errors keep their kind; the rest are CLAUDE, IMPORT, INTERFACE, INVALID_PARAMS or INTERNAL. */
export interface AppError {
  kind: CameraError['kind'] | 'CLAUDE' | 'IMPORT' | 'INTERFACE' | 'CANCELLED';
  message: string;
  detail?: string;
}

export type Reply<T> = { ok: true; value: T } | { ok: false; error: AppError };

/** Camera state for the window: no serial number, no raw status. */
export interface CameraView {
  model: string;
  firmware: string;
  serialMasked: string;
  /** Model name of the attached lens ("XF23mmF2.8 R WR"), null when the body does not tell. Never a serial number. */
  lens: string | null;
  usbMode: string;
  usbModeOk: boolean;
  /** USB-KARTENLESER: the camera shows its card in the photo view, but not its settings or slots. */
  cardReader: boolean;
  customSlots: Support;
  fsSlots: Support;
  unverifiedFirmware: boolean;
}

export type CustomSlotView = Omit<CustomSlot, 'raw'>;
export type FsSlotView = FsSlot;

export interface WritePlanView {
  id: string;
  kind: 'customSlot' | 'fsSlot';
  label: string;
  recipeName: string;
  /** The recipe's name as the camera stores it, and the name the slot has now. */
  cameraName: string;
  currentName?: string;
  nameChanges: boolean;
  /** FS slots: the camera only used the film until now, the write turns the recipe on. */
  turnsOn: boolean;
  /** C slots over Bluetooth: never used so far, so there is no before. */
  empty: boolean;
  currentSettings: RecipeSettings;
  target: RecipeSettings;
  changes: SettingChange[];
  kept: SettingsPath[];
  unsupported: SettingsPath[];
}

/** Bluetooth on this Mac and how far the connected camera has come with it. */
export interface BluetoothStatus {
  power: BluetoothState['power'];
  camera: { model: string; firmware: string } | null;
  /** none: nothing written over Bluetooth yet; returned: the trial came back whole; confirmed: writing is open. */
  stage: BluetoothStage | null;
  /** After the trial: the camera was away and is back. */
  reconnected: boolean;
  pending: PendingOperation | null;
  busy: boolean;
  /** The camera connected last, for connecting without a search. */
  known: string | null;
  /** The photos are being looked at without a cable: until that is over, the camera takes no recipes. */
  photos: boolean;
}

export interface PhotoInfo {
  path: string;
  name: string;
  /** Small JPEG data URL for the contact sheet. */
  thumbnail: string;
  width: number;
  height: number;
  /** Set when the photo carries the recipe it was taken with (Fujifilm JPEG/RAF). */
  exifRecipe?: { settings: RecipeSettings; advice: Advice; camera?: string; issues: Issue[] };
  stats?: LookStats;
  /** 64 bins of luminance, 0…1, for the histogram. */
  histogram: number[];
}

export interface LookResult {
  photos: PhotoInfo[];
  /** File names of photos that could not be opened, so the view can say which ones and why nothing shows. */
  unreadable?: string[];
  /** Combined local analysis of all photos, or the exact recipe of a Fujifilm photo. */
  suggestion?: {
    name: string;
    settings: RecipeSettings;
    advice: Advice;
    reasons: string[];
    source: 'look' | 'exif';
  };
}

export interface ClaudeLook {
  name: string;
  settings: RecipeSettings;
  advice: Advice;
  reasons: string[];
  confidence: 'low' | 'medium' | 'high';
  /** Values Claude proposed outside the camera's range, corrected here. */
  corrections: string[];
}

/** What a photo says about how it was taken, ready to show; numbers with a decimal comma, which `shotFacts` in the window adapts. */
export interface ShotFacts {
  /** "1/250 s" */
  exposure?: string;
  /** "f/2,8" */
  aperture?: string;
  /** "ISO 400" */
  iso?: string;
  /** "23 mm" */
  focal?: string;
  /** Lens model; absent for manual lenses, which tell the camera nothing. */
  lens?: string;
  /** "X-E5" */
  camera?: string;
  /** "+⅓ EV" */
  compensation?: string;
}

/** What was read from one shot on the card. Cached on the Mac, so it is there at once the next time. */
export interface ShotMetaView {
  id: string;
  /** furez-shot:// address of a small upright JPEG, when one could be made. */
  thumb?: string;
  facts: ShotFacts;
  /** The recipe the photo carries in its EXIF (Fujifilm only). Matching it to the library is the window's job. */
  look?: { settings: RecipeSettings; advice: Advice; camera?: string };
}

export interface ShotView {
  id: string;
  /** "DSCF1234" */
  base: string;
  takenAt?: string;
  files: { name: string; format: ShotFormat; size: number }[];
  /** Absent until it has been read; it follows as a shots.meta event. */
  meta?: ShotMetaView;
}

export interface ShotsView {
  /** unavailable: a camera is there but shows no card (no card, or a USB mode without it). */
  state: 'ready' | 'noCamera' | 'unavailable';
  message?: string;
  shots: ShotView[];
  /** The card holds older ones that are not listed yet. */
  older?: boolean;
}

export interface ShotDetails {
  id: string;
  /** furez-shot:// address of a large preview. Absent when none could be made (a film, say). */
  preview?: string;
  meta?: ShotMetaView;
}

/** The way to the camera's photos over its own Wi-Fi. */
export interface WirelessView {
  stage: Exclude<WirelessStage, 'resting' | 'again'>;
  /** While it is open: the connection broke off and is coming back, and what a person has to do for it. */
  back?: 'again' | 'permit' | 'confirm';
  /** Why it closed by itself: nobody asked for anything for a while, or the camera is gone. */
  ended?: 'rest' | 'lost';
}

/** Where shots are read from: the camera over USB or without a cable, or a memory card the Mac has mounted. */
export interface ShotSourceView {
  /** "camera", "wireless", or "card:<volume name>" */
  id: string;
  kind: 'camera' | 'wireless' | 'card';
  /** The card's own name; null for the camera and for a card that was never named. */
  name: string | null;
  /** The volume's name in the Finder (cards only). */
  volume?: string;
}

/** A program that opens the chosen formats. */
export interface AppChoice {
  path: string;
  name: string;
  /** PNG data URL. */
  icon?: string;
  /** The program macOS opens these files with. */
  isDefault: boolean;
}

export { INTERFACE_FOR };

/** A camera's memory card in the Mac, as a place for the FUREZ interface. */
export interface InterfaceCardView {
  id: string;
  name: string;
  /** Version of the interface on it; "" when there is one that does not tell, null when there is none. */
  version: string | null;
  /** It holds a newer version than this app has to offer. */
  ahead: boolean;
  /** Why the newest version cannot go on it: its lock slider, its format, no room. */
  problem: 'locked' | 'format' | 'full' | null;
}

export interface InterfaceStatus {
  /** The newest version this app has at hand. */
  available: string | null;
  /** A newer one that lies ready but has not run on a real camera yet; it is not offered. */
  untested: string | null;
  /** A newer public version, not fetched yet. */
  online: { version: string; size: number } | null;
  /** When the public versions were last looked at. */
  checkedAt: string | null;
  /** What the person confirmed after "Eingebaut" on the camera; the camera itself does not tell. */
  installed: { version: string; at: string } | null;
  cards: InterfaceCardView[];
}

export type InterfaceStep = 'write' | 'verify' | 'eject';

/** A new version for the camera without a card. */
export interface UpdateView {
  /** How the camera can be reached now; null when it cannot. */
  way: 'cable' | 'bluetooth' | null;
  /** A version is on its way to the camera. */
  sending: boolean;
  /** What would be sent: the newest version, or a `file` that was chosen. Not `here`: it is fetched first. */
  offered: { version: string; file: boolean; here: boolean } | null;
  /** What the camera said last; null before it was asked. `ours`: it speaks of the version that is offered here. */
  camera: { version: string; state: UpdateState; ours: boolean } | null;
}

export interface AppSettings {
  allowUnverifiedFirmware: boolean;
  language: LanguageChoice;
}

export interface AppInfo {
  version: string;
  simulator: boolean;
  bridge: 'running' | 'starting' | 'missing' | 'simulator';
  claudeKey: boolean;
  /** The language the app speaks right now. */
  language: Language;
}

export const slotTargetSchema = z.enum(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'FS1', 'FS2', 'FS3']);
export type SlotTarget = z.infer<typeof slotTargetSchema>;

const id = z.string().min(1).max(100);
const interfaceVersion = z.string().regex(/^\d{1,2}\.\d{1,2}\.\d{1,2}$/);
const shotFormats = z
  .array(z.enum(['raw', 'jpeg', 'heif', 'tiff', 'movie']))
  .min(1)
  .max(5);
const shotIds = z.array(id).min(1).max(500);
/** "camera" or "card:<volume name>"; main looks it up among the sources it knows, nothing else. */
const shotSource = z.string().min(1).max(300);
const paths = z.array(z.string().min(1).max(4096)).min(1).max(40);

/** Input schemas, one per channel. */
export const INPUTS = {
  'app.info': z.undefined(),
  'settings.get': z.undefined(),
  'settings.set': z.object({
    allowUnverifiedFirmware: z.boolean(),
    language: z.enum(LANGUAGE_CHOICES),
  }),
  'claude.setKey': z.object({ key: z.string().trim().min(20).max(400) }),
  'claude.clearKey': z.undefined(),
  'claude.suggest': z.object({ paths: paths.max(4), wish: z.string().max(500).optional() }),
  'library.list': z.undefined(),
  'library.create': z.object({ name: z.string().max(120) }),
  'library.save': recipeSchema,
  'library.duplicate': z.object({ id }),
  'library.remove': z.object({ id }),
  'library.importFiles': z.object({ paths }),
  'library.importText': z.object({ text: z.string().min(1).max(200_000) }),
  'library.accept': z.object({ recipes: z.array(recipeSchema).max(500) }),
  'library.export': z.object({
    ids: z.array(id).min(1).max(500),
    format: z.enum(['fujirecipe', 'ofr', 'text', 'pdf']),
  }),
  'library.fromSlot': z.object({
    name: z.string().max(120),
    settings: recipeSchema.shape.settings,
    slot: z.string().max(10),
  }),
  'library.fromLook': z.object({
    name: z.string().max(120),
    settings: recipeSchema.shape.settings,
    advice: recipeSchema.shape.advice,
    notes: z.string().max(4000),
    source: z.enum(['look', 'exif', 'claude']),
  }),
  'collection.list': z.undefined(),
  'collection.see': z.object({ ids: z.array(z.string().max(40)).max(2000) }),
  'collection.take': z.object({ id: z.string().max(40) }),
  'photos.choose': z.object({ kind: z.enum(['photos', 'recipes']) }),
  'photos.analyze': z.object({ paths }),
  'camera.overview': z.undefined(),
  'camera.customSlots': z.undefined(),
  'camera.fsSlots': z.undefined(),
  'camera.prepare': z.object({ target: slotTargetSchema, recipeId: id }),
  'camera.execute': z.object({ planId: id }),
  'camera.backup': z.undefined(),
  'camera.backups': z.undefined(),
  'camera.restore': z.object({ backupId: id }),
  'camera.pending': z.undefined(),
  'camera.recover': z.object({ operationId: id }),
  'camera.dismiss': z.object({ operationId: id }),
  'shots.sources': z.undefined(),
  'shots.list': z.object({ source: shotSource }),
  'shots.details': z.object({ source: shotSource, id }),
  'shots.apps': z.object({ formats: shotFormats }),
  'shots.open': z.object({
    source: shotSource,
    ids: shotIds,
    formats: shotFormats,
    app: z.string().min(1).max(4096).optional(),
  }),
  'shots.reveal': z.object({ source: shotSource, ids: shotIds, formats: shotFormats }),
  /** The listing with one portion more, where a source gives its shots in portions. */
  'shots.older': z.object({ source: shotSource }),
  'shots.download': z.object({ source: shotSource, ids: shotIds, formats: shotFormats }),
  /** Ends a copy after the file it is at. */
  'shots.stop': z.object({ source: shotSource }),
  'wireless.status': z.undefined(),
  'wireless.open': z.undefined(),
  'wireless.close': z.undefined(),
  'bluetooth.status': z.undefined(),
  'bluetooth.scan': z.undefined(),
  'bluetooth.connect': z.object({ id }),
  'bluetooth.disconnect': z.undefined(),
  'bluetooth.tryOut': z.undefined(),
  'bluetooth.confirm': z.undefined(),
  'bluetooth.slots': z.undefined(),
  'bluetooth.prepare': z.object({ target: slotTargetSchema, recipeId: id }),
  'bluetooth.execute': z.object({ planId: id }),
  'bluetooth.recover': z.object({ operationId: id }),
  'bluetooth.dismiss': z.object({ operationId: id }),
  'interface.status': z.undefined(),
  'interface.check': z.undefined(),
  'interface.news': z.undefined(),
  'interface.see': z.object({ version: interfaceVersion }),
  'interface.download': z.undefined(),
  'interface.write': z.object({ card: z.string().min(1).max(300) }),
  'interface.confirm': z.object({ version: interfaceVersion }),
  'update.status': z.undefined(),
  'update.ask': z.undefined(),
  'update.send': z.undefined(),
  'update.look': z.undefined(),
  'update.stop': z.undefined(),
  'update.choose': z.undefined(),
  'update.forget': z.undefined(),
} as const;

export type Channel = keyof typeof INPUTS;
export type Input<C extends Channel> = z.input<(typeof INPUTS)[C]>;

/** Output type per channel. */
export interface Outputs {
  'app.info': AppInfo;
  'settings.get': AppSettings;
  'settings.set': AppSettings;
  'claude.setKey': boolean;
  'claude.clearKey': boolean;
  'claude.suggest': ClaudeLook;
  'library.list': Recipe[];
  'library.create': Recipe;
  'library.save': Recipe;
  'library.duplicate': Recipe | null;
  'library.remove': true;
  'library.importFiles': ImportPreview[];
  'library.importText': ImportPreview;
  'library.accept': Recipe[];
  'library.export': { saved: string[] };
  'library.fromSlot': Recipe;
  'library.fromLook': Recipe;
  'collection.list': CollectionState;
  'collection.see': true;
  'collection.take': Recipe | null;
  'photos.choose': string[];
  'photos.analyze': LookResult;
  'camera.overview': CameraView | null;
  'camera.customSlots': CustomSlotView[];
  'camera.fsSlots': FsSlotView[];
  'camera.prepare': WritePlanView;
  'camera.execute': WriteOutcome;
  'camera.backup': BackupSummary;
  'camera.backups': BackupSummary[];
  'camera.restore': WriteOutcome;
  'camera.pending': PendingOperation[];
  'camera.recover': WriteOutcome;
  'camera.dismiss': true;
  'shots.sources': ShotSourceView[];
  'shots.list': ShotsView;
  'shots.details': ShotDetails;
  'shots.apps': AppChoice[];
  'shots.open': { files: string[] };
  'shots.reveal': { files: string[] };
  'shots.older': ShotsView;
  'shots.download': { files: string[] };
  'shots.stop': true;
  'wireless.status': WirelessView;
  /** `open` is false when it was given up on the way there. */
  'wireless.open': { open: boolean };
  'wireless.close': true;
  'bluetooth.status': BluetoothStatus;
  'bluetooth.scan': BluetoothFinding[];
  'bluetooth.connect': BluetoothStage;
  'bluetooth.disconnect': true;
  /** Fetches the settings and sends them back unchanged. */
  'bluetooth.tryOut': BluetoothStage;
  /** Compares once more after the camera was switched off and on. */
  'bluetooth.confirm': BluetoothStage;
  'bluetooth.slots': BluetoothSlots;
  'bluetooth.prepare': WritePlanView;
  'bluetooth.execute': WriteOutcome;
  'bluetooth.recover': WriteOutcome;
  'bluetooth.dismiss': true;
  'interface.status': InterfaceStatus;
  'interface.check': InterfaceStatus;
  'interface.news': InterfaceNewsState;
  'interface.see': true;
  'interface.download': InterfaceStatus;
  /** `ejected` is false when everything is on the card but macOS did not let go of it. */
  'interface.write': { version: string; ejected: boolean; kept: number };
  'interface.confirm': InterfaceStatus;
  'update.status': UpdateView;
  /** Asks the camera which version it has; a page that was put off on it opens again. */
  'update.ask': UpdateView;
  /** Done when the camera has everything and asks for MENU/OK. */
  'update.send': UpdateView;
  'update.look': UpdateView;
  /** Ends `update.send` after the part that is on its way. */
  'update.stop': true;
  /** Lets somebody choose a file. */
  'update.choose': UpdateView;
  'update.forget': UpdateView;
}

/** Events from main to the window. */
export interface Events {
  'camera.changed': { attached: boolean; name?: string };
  'bridge.state': { state: AppInfo['bridge'] };
  'write.step': { planId: string; step: WriteStep };
  'language.changed': { language: Language };
  /** A newer state of the recipe collection has come. */
  'collection.changed': CollectionState;
  /** One shot has been read; sent while a card is worked through, newest first. */
  'shots.meta': ShotMetaView & { source: string };
  /** A memory card was mounted or ejected: every source there is now. */
  'shots.sources': ShotSourceView[];
  /** Files copied from the card so far, while copying for another program. */
  'shots.copy': { done: number; total: number; /** Of the file under way, 0 to 1. */ part?: number };
  'wireless.changed': WirelessView;
  /** Where the trial or a way back over Bluetooth stands; a recipe reports through write.step. */
  'bluetooth.step': { step: BluetoothStep };
  /** Something else is known about the version on the camera, or about the newest one. */
  'interface.changed': Record<string, never>;
  /** What is being done with the card while the interface goes on it. */
  'interface.step': { step: InterfaceStep };
  /** Bytes of a new version on their way to the camera. */
  'update.progress': UpdateProgress;
}

export type BluetoothStep = 'backup' | 'write' | 'verify' | 'waiting';
export type WriteStep = BluetoothStep | 'done';
export type EventName = keyof Events;

/** Compile-time check: the name list in channels.ts and the schema registry agree. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export const CHANNELS_MATCH: Same<Channel, (typeof CHANNEL_NAMES)[number]> = true;
export const EVENTS_MATCH: Same<EventName, (typeof EVENT_NAMES)[number]> = true;

export type { ExportFormat, ShotFormat };
