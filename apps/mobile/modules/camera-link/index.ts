import { requireOptionalNativeModule } from 'expo';

export type LinkAnswer<T> = { ok: true; value: T } | { ok: false; kind: string; message: string };

/** ios/CameraLinkModule.swift. Wire data travels as Base64. */
export interface CameraLink {
  state(): Promise<{ power: string; camera?: { model: string; firmware: string } }>;
  scan(): Promise<LinkAnswer<{ id: string; model: string; signal: number }[]>>;
  /** The camera connected last, by the number iOS gave it. */
  remembered(): string | null;
  connect(id: string): Promise<LinkAnswer<{ model: string; firmware: string }>>;
  disconnect(): Promise<void>;
  backup(): Promise<LinkAnswer<{ size: number; wire: string }>>;
  restore(wire: string): Promise<LinkAnswer<true>>;
  /** The last hundred steps of the connection, without a name, an id or a value of the camera. */
  notes(): string[];
  /** Adds to them. The caller sees to it that the line holds none of that either. */
  note(line: string): void;
  copy(text: string): void;
  /** URI of a folder that is left out of every backup of the phone. */
  privateFolder(): string;
}

/** Null where the module does not exist yet: on Android. */
export const cameraLink = requireOptionalNativeModule<CameraLink>('CameraLink');
