import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { recipeSchema, type Recipe } from '@frs/domain';
import type {
  BackupStore,
  BackupSummary,
  BluetoothMemory,
  BluetoothTrust,
  CameraBackup,
  Journal,
  PendingOperation,
  RecipeStore,
  SlotSnapshot,
} from '@frs/application';
import { messages } from '../shared/i18n';

/**
 * Everything the app keeps, as plain files below the user-data folder: one JSON file per recipe, one pair of
 * files per backup, one journal. Writes go to a temporary file first and are renamed into place, so a crash never
 * leaves half a file. Backups hold the camera's serial number and are readable by this user only.
 */

const PRIVATE = 0o600;

async function writeAtomic(file: string, data: string | Uint8Array, mode = PRIVATE): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, data, { mode });
  await rename(temporary, file);
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

const SAFE_ID = /^[0-9a-f-]{8,64}$/i;

function idFile(folder: string, id: string, extension: string): string {
  if (!SAFE_ID.test(id)) throw new Error(messages.app.invalidId);
  return path.join(folder, `${id}${extension}`);
}

export class FileRecipeStore implements RecipeStore {
  constructor(
    private readonly folder: string,
    private readonly log: (message: string) => void,
  ) {}

  async list(): Promise<Recipe[]> {
    await mkdir(this.folder, { recursive: true });
    const names = (await readdir(this.folder)).filter((name) => name.endsWith('.json'));
    const recipes: Recipe[] = [];
    for (const name of names) {
      const parsed = recipeSchema.safeParse(await readJson(path.join(this.folder, name)));
      if (parsed.success) recipes.push(parsed.data);
      else this.log(`Recipe ${name} skipped: ${parsed.error.issues[0]?.message ?? 'invalid'}`);
    }
    return recipes;
  }

  async get(id: string): Promise<Recipe | undefined> {
    const parsed = recipeSchema.safeParse(await readJson(idFile(this.folder, id, '.json')));
    return parsed.success ? parsed.data : undefined;
  }

  async save(recipe: Recipe): Promise<void> {
    await writeAtomic(idFile(this.folder, recipe.id, '.json'), `${JSON.stringify(recipe, null, 2)}\n`, 0o644);
  }

  async remove(id: string): Promise<void> {
    await rm(idFile(this.folder, id, '.json'), { force: true });
  }
}

interface BackupMeta extends BackupSummary {
  slots: SlotSnapshot[];
}

export class FileBackupStore implements BackupStore {
  constructor(private readonly folder: string) {}

  async save(backup: CameraBackup): Promise<void> {
    await writeAtomic(idFile(this.folder, backup.id, '.dat'), backup.settingsFile);
    if (backup.wire) await writeAtomic(idFile(this.folder, backup.id, '.wire'), backup.wire);
    // Written last: a backup without it does not count as one.
    const meta: BackupMeta = {
      id: backup.id,
      createdAt: backup.createdAt,
      reason: backup.reason,
      camera: backup.camera,
      size: backup.settingsFile.length,
      slots: backup.slots,
      ...(backup.transport ? { transport: backup.transport } : {}),
    };
    await writeAtomic(idFile(this.folder, backup.id, '.json'), JSON.stringify(meta));
  }

  async list(): Promise<BackupSummary[]> {
    await mkdir(this.folder, { recursive: true });
    const names = (await readdir(this.folder)).filter((name) => name.endsWith('.json'));
    const metas = await Promise.all(
      names.map((name) => readJson(path.join(this.folder, name)) as Promise<BackupMeta | undefined>),
    );
    return metas
      .filter((meta): meta is BackupMeta => meta !== undefined)
      .map((meta): BackupSummary => ({
        id: meta.id,
        createdAt: meta.createdAt,
        reason: meta.reason,
        camera: meta.camera,
        size: meta.size,
        ...(meta.transport ? { transport: meta.transport } : {}),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async load(id: string): Promise<CameraBackup | undefined> {
    const meta = (await readJson(idFile(this.folder, id, '.json'))) as BackupMeta | undefined;
    if (!meta) return undefined;
    const settingsFile = new Uint8Array(await readFile(idFile(this.folder, id, '.dat')));
    const wire =
      meta.transport === 'bluetooth'
        ? new Uint8Array(await readFile(idFile(this.folder, id, '.wire')))
        : undefined;
    return {
      id: meta.id,
      createdAt: meta.createdAt,
      reason: meta.reason,
      camera: meta.camera,
      settingsFile,
      slots: meta.slots,
      ...(meta.transport ? { transport: meta.transport } : {}),
      ...(wire ? { wire } : {}),
    };
  }
}

export class FileJournal implements Journal {
  constructor(private readonly file: string) {}

  async begin(operation: PendingOperation): Promise<void> {
    const operations = await this.pending();
    await writeAtomic(this.file, JSON.stringify([...operations, operation]));
  }

  async finish(id: string): Promise<void> {
    const operations = await this.pending();
    await writeAtomic(this.file, JSON.stringify(operations.filter((operation) => operation.id !== id)));
  }

  async pending(): Promise<PendingOperation[]> {
    const operations = await readJson(this.file);
    return Array.isArray(operations) ? (operations as PendingOperation[]) : [];
  }
}

/** Which bodies have passed the Bluetooth trial. Holds hashes of serial numbers, never the numbers. */
export class FileBluetoothMemory implements BluetoothMemory {
  constructor(private readonly file: string) {}

  async get(): Promise<BluetoothTrust[]> {
    const entries = await readJson(this.file);
    return Array.isArray(entries) ? (entries as BluetoothTrust[]) : [];
  }

  async set(entries: BluetoothTrust[]): Promise<void> {
    await writeAtomic(this.file, JSON.stringify(entries));
  }
}

export class JsonSettings<T extends object> {
  constructor(
    private readonly file: string,
    private readonly defaults: T,
  ) {}

  async get(): Promise<T> {
    const stored = await readJson(this.file);
    return { ...this.defaults, ...(stored && typeof stored === 'object' ? (stored as Partial<T>) : {}) };
  }

  async set(next: T): Promise<T> {
    await writeAtomic(this.file, JSON.stringify(next), 0o644);
    return next;
  }
}
