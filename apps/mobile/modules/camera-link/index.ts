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
