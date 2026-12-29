import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import { z } from 'zod';

/*
 * What macOS knows about a mounted volume, and the three things done with it: unmount, mount again, eject. There is
 * no format, rename or erase here, on purpose.
 */

const run = promisify(execFile);
const DISKUTIL = '/usr/sbin/diskutil';
const TIMEOUT_MS = 30_000;

export interface DiskInfo {
  /** "/dev/disk4s1" */
  device: string;
  /** "disk4" */
  whole: string;
  format: 'fat' | 'exfat' | 'other';
  /** False when the card's lock slider is on. */
  writable: boolean;
  free: number;
}

export interface Disks {
  /** Undefined for anything that is not a memory card or stick in a reader. */
  info(root: string): Promise<DiskInfo | undefined>;
  unmount(disk: DiskInfo): Promise<void>;
  mount(disk: DiskInfo, root: string): Promise<void>;
  eject(disk: DiskInfo): Promise<void>;
}

const infoSchema = z.object({
  DeviceNode: z.string().regex(/^\/dev\/disk\d+(s\d+)*$/),
  ParentWholeDisk: z.string().regex(/^disk\d+$/),
  MountPoint: z.string(),
  FilesystemType: z.string().optional(),
  WritableVolume: z.boolean().optional(),
  RemovableMediaOrExternalDevice: z.boolean().optional(),
  RemovableMedia: z.boolean().optional(),
  SystemImage: z.boolean().optional(),
  BusProtocol: z.string().optional(),
  FreeSpace: z.number().optional(),
});

/** Reads `diskutil info -plist` turned into JSON. Only removable media count, never a fixed or system disk. */
export function parseDiskInfo(json: unknown, root: string, diskImages: boolean): DiskInfo | undefined {
  const parsed = infoSchema.safeParse(json);
  if (!parsed.success) return undefined;
  const { data } = parsed;
  // For a plain folder diskutil answers for the volume around it: that is not a card.
  if (data.MountPoint !== root || data.SystemImage === true) return undefined;
  if (data.RemovableMedia !== true && data.RemovableMediaOrExternalDevice !== true) return undefined;
  if (data.BusProtocol === 'Disk Image' && !diskImages) return undefined;
  return {
    device: data.DeviceNode,
    whole: data.ParentWholeDisk,
    format: data.FilesystemType === 'msdos' ? 'fat' : data.FilesystemType === 'exfat' ? 'exfat' : 'other',
    writable: data.WritableVolume === true,
    free: data.FreeSpace ?? 0,
  };
}

export class MacDisks implements Disks {
  /** `diskImages`: also take a mounted disk image for a card (tests only). */
  constructor(private readonly diskImages = false) {}

  async info(root: string): Promise<DiskInfo | undefined> {
    try {
      const plist = await run(DISKUTIL, ['info', '-plist', root], { timeout: TIMEOUT_MS });
      const converted = run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { timeout: TIMEOUT_MS });
      converted.child.stdin?.end(plist.stdout);
      return parseDiskInfo(JSON.parse((await converted).stdout) as unknown, root, this.diskImages);
    } catch {
      return undefined;
    }
  }

  async unmount(disk: DiskInfo): Promise<void> {
    await run(DISKUTIL, ['unmount', disk.device], { timeout: TIMEOUT_MS });
  }

  async mount(disk: DiskInfo, root: string): Promise<void> {
    // macOS picks the place under /Volumes itself; anywhere else it has to be told.
    const place = root.startsWith('/Volumes/') ? [] : ['nobrowse', '-mountPoint', root];
    if (place.length > 0) await mkdir(root, { recursive: true });
    await run(DISKUTIL, ['mount', ...place, disk.device], { timeout: TIMEOUT_MS });
  }

  async eject(disk: DiskInfo): Promise<void> {
    await run(DISKUTIL, ['eject', disk.whole], { timeout: TIMEOUT_MS });
  }
}

/** The simulator's cards: plain folders. Ejecting hides one until the app starts again; nothing is moved. */
export class FolderDisks implements Disks {
  private readonly out = new Set<string>();

  constructor(private readonly latency = 0) {}

  info(root: string): Promise<DiskInfo | undefined> {
    if (this.out.has(root) || !existsSync(root)) return Promise.resolve(undefined);
    return Promise.resolve({ device: root, whole: root, format: 'fat', writable: true, free: 20 * 2 ** 30 });
  }

  unmount(): Promise<void> {
    return this.wait();
  }

  mount(): Promise<void> {
    return this.wait();
  }

  async eject(disk: DiskInfo): Promise<void> {
    await this.wait();
    this.out.add(disk.whole);
  }

  private wait(): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, this.latency);
    });
  }
}
