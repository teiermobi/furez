import { requireOptionalNativeModule } from 'expo';

export type LinkAnswer<T> = { ok: true; value: T } | { ok: false; kind: string; message: string };

/** ios/CameraLinkModule.swift. Wire data travels as Base64. */
export interface CameraLink {
  state(): Promise<{ power: string; camera?: { model: string; firmware: string } }>;
  scan(): Promise<LinkAnswer<{ id: string; model: string; signal: number }[]>>;
  connect(id: string): Promise<LinkAnswer<{ model: string; firmware: string }>>;
  disconnect(): Promise<void>;
  backup(): Promise<LinkAnswer<{ size: number; wire: string }>>;
  restore(wire: string): Promise<LinkAnswer<true>>;
  /** URI of a folder that is left out of every backup of the phone. */
  privateFolder(): string;
}

/** Null where the module does not exist yet: on Android. */
export const cameraLink = requireOptionalNativeModule<CameraLink>('CameraLink');
