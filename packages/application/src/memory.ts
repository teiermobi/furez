import type { Recipe } from '@frs/domain';
import type {
  BackupStore,
  BackupSummary,
  BluetoothMemory,
  BluetoothTrust,
  CameraBackup,
  Hasher,
  Journal,
  PendingOperation,
  RecipeStore,
} from './ports';

/** In-memory adapters: for tests and for the simulator mode of the desktop app. */
export class MemoryRecipeStore implements RecipeStore {
  private readonly recipes = new Map<string, Recipe>();

  list(): Promise<Recipe[]> {
    return Promise.resolve([...this.recipes.values()].map((recipe) => structuredClone(recipe)));
  }

  get(id: string): Promise<Recipe | undefined> {
    const recipe = this.recipes.get(id);
    return Promise.resolve(recipe && structuredClone(recipe));
  }

  save(recipe: Recipe): Promise<void> {
    this.recipes.set(recipe.id, structuredClone(recipe));
    return Promise.resolve();
  }

  remove(id: string): Promise<void> {
    this.recipes.delete(id);
    return Promise.resolve();
  }
}

export class MemoryBackupStore implements BackupStore {
  readonly backups: CameraBackup[] = [];

  save(backup: CameraBackup): Promise<void> {
    this.backups.push(structuredClone(backup));
    return Promise.resolve();
  }

  list(): Promise<BackupSummary[]> {
    return Promise.resolve(
      [...this.backups]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((backup) => ({
          id: backup.id,
          createdAt: backup.createdAt,
          reason: backup.reason,
          camera: backup.camera,
          size: backup.settingsFile.length,
          ...(backup.transport ? { transport: backup.transport } : {}),
        })),
    );
  }

  load(id: string): Promise<CameraBackup | undefined> {
    const backup = this.backups.find((entry) => entry.id === id);
    return Promise.resolve(backup && structuredClone(backup));
  }
}

export class MemoryJournal implements Journal {
  private readonly operations = new Map<string, PendingOperation>();

  begin(operation: PendingOperation): Promise<void> {
    this.operations.set(operation.id, structuredClone(operation));
    return Promise.resolve();
  }

  finish(id: string): Promise<void> {
    this.operations.delete(id);
    return Promise.resolve();
  }

  pending(): Promise<PendingOperation[]> {
    return Promise.resolve([...this.operations.values()]);
  }
}

export class MemoryBluetoothTrust implements BluetoothMemory {
  entries: BluetoothTrust[] = [];

  get(): Promise<BluetoothTrust[]> {
    return Promise.resolve(structuredClone(this.entries));
  }

  set(entries: BluetoothTrust[]): Promise<void> {
    this.entries = structuredClone(entries);
    return Promise.resolve();
  }
}

/** SHA-256 over UTF-8 via Web Crypto (Node 24 and Electron both have it). */
export const webCryptoHasher: Hasher = {
  async sha256(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  },
};
