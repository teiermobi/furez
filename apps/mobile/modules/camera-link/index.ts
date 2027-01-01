import type { CameraFile } from '@frs/application';
import { NativeModule, requireOptionalNativeModule } from 'expo';

export type LinkAnswer<T> = { ok: true; value: T } | { ok: false; kind: string; message: string };

/** ios/CameraLinkModule.swift. Wire data travels as Base64. */
export interface CameraLink {
  /** How many bytes of a part have gone, while `offer` is on its way. */
  addListener(
    event: 'offered',
    listener: (event: { sent: number; total: number }) => void,
  ): { remove(): void };
  /** Whether the camera answers, while `call` waits for it. */
  addListener(event: 'silence', listener: (event: { silent: boolean }) => void): { remove(): void };
  state(): Promise<{
    power: string;
    camera?: { model: string; firmware: string };
    /** The camera connected last, by the number iOS gave it. */
    known?: string;
  }>;
  scan(): Promise<LinkAnswer<{ id: string; model: string; signal: number }[]>>;
  connect(id: string): Promise<LinkAnswer<{ model: string; firmware: string }>>;
  /** Waits for a camera that knows this phone, as long as it takes: until `disconnect`. */
  call(id: string): Promise<LinkAnswer<{ model: string; firmware: string }>>;
  disconnect(): Promise<void>;
  /** Somebody has sent the camera away: the phone does not call it in the background either, until they want it again. */
  sentAway(away: boolean): void;
  /** What the person has said to iOS about Bluetooth. Looking asks nobody. */
  permission(): 'unasked' | 'allowed' | 'denied';
  /** True once the app has been in the background for so many seconds, false as soon as it is in front again. */
  away(seconds: number): Promise<boolean>;
  backup(): Promise<LinkAnswer<{ size: number; wire: string }>>;
  restore(wire: string): Promise<LinkAnswer<true>>;
  /** A part of an update for FUREZ. The camera refuses it as settings, which is what the answer says. */
  offer(wire: string, fast: boolean): Promise<LinkAnswer<boolean>>;
  /**
   * The last steps of the connection, and those of the starts of the app before, without a name, an id or a value of
   * the camera.
   */
  notes(): string[];
  /** Adds to them. The caller sees to it that the line holds none of that either. */
  note(line: string): void;
  copy(text: string): void;
  /** URI of a folder that is left out of every backup of the phone. */
  privateFolder(): string;
}

/** Null where the module does not exist yet: on Android. */
export const cameraLink = requireOptionalNativeModule<CameraLink>('CameraLink');

/** ios/CameraPhotosModule.swift. Pictures travel as files: every answer names where one lies on the phone. */
export declare class CameraPhotos extends NativeModule<{
  stage: (event: { stage: string }) => void;
  progress: (event: { handle: number; received: number; size: number }) => void;
}> {
  open(): Promise<LinkAnswer<number>>;
  close(): Promise<void>;
  /** The connection ends and the list stays. */
  rest(): Promise<void>;
  files(from: number, count: number): Promise<LinkAnswer<{ files: CameraFile[]; total: number }>>;
  thumbnail(handle: number): Promise<LinkAnswer<string>>;
  preview(handle: number): Promise<LinkAnswer<string>>;
  original(handle: number, name: string): Promise<LinkAnswer<string>>;
  /** Puts pictures into the Photos app, each with all its files; answers how many files it took. */
  keep(pictures: string[][]): Promise<LinkAnswer<number>>;
  /** The share sheet of the system. True once somebody has chosen something there. */
  share(files: string[]): Promise<boolean>;
}

export const cameraPhotos = requireOptionalNativeModule<CameraPhotos>('CameraPhotos');

/**
 * ios/CameraArrivalsModule.swift. New pictures that the camera hands out by itself. What the camera is told outlives the
 * app: every connection tells it again, or takes it back.
 */
export declare class CameraArrivals extends NativeModule<{
  report: (event: { waiting: boolean }) => void;
  stage: (event: { stage: string }) => void;
  progress: (event: { at: number; count: number; received: number; size: number }) => void;
  /** A picture has come: a copy for the screen, and whether the Photos app has taken the picture itself. */
  arrived: (event: { picture?: string | null; kept: boolean }) => void;
}> {
  state(): Promise<{ wanted: boolean; waiting: boolean; messages: boolean }>;
  /** iOS asks for the Photos app and for messages. Without the latter it is still a yes. */
  allow(): Promise<LinkAnswer<boolean>>;
  want(): Promise<void>;
  unwant(): Promise<void>;
  /** What stands in the message when a picture waits and nobody looks at the app. */
  say(title: string, text: string): void;
  /** Brings all that wait. Answers how many came. */
  fetch(): Promise<LinkAnswer<number>>;
  /** The picture on its way still comes, the others wait. */
  enough(): Promise<void>;
  announce(): Promise<void>;
}

export const cameraArrivals = requireOptionalNativeModule<CameraArrivals>('CameraArrivals');
