import type {
  BackupStore,
  BackupSummary,
  BluetoothMemory,
  BluetoothTrust,
  CameraBackup,
  CollectionMemory,
  CollectionStore,
  InterfaceMemory,
  InterfaceMemoryStore,
  Journal,
  PendingOperation,
  RecipeStore,
} from '@frs/application';
import { recipeSchema, type Recipe } from '@frs/domain';
import { z } from 'zod';
import type { Folder } from './folder';

/*
 * What the app keeps, as plain files like the Mac app: one JSON file per recipe, three files per backup, one journal.
 * Backups hold the camera's serial number in clear. Their folder is private to the app and left out of device backups
 * (see camera-link), and nothing here ever puts their content into a message.
 */

const SAFE_ID = /^[0-9a-f-]{8,64}$/i;

function fileOf(id: string, extension: string): string {
  if (!SAFE_ID.test(id)) throw new Error('unsafe id');
  return `${id}${extension}`;
}

function parsed(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export class FolderRecipeStore implements RecipeStore {
  constructor(private readonly folder: Folder) {}

  async list(): Promise<Recipe[]> {
    const names = (await this.folder.names()).filter((name) => name.endsWith('.json'));
    const recipes = await Promise.all(names.map((name) => this.read(name)));
    return recipes.filter((recipe) => recipe !== undefined);
  }

  get(id: string): Promise<Recipe | undefined> {
    return this.read(fileOf(id, '.json'));
  }

  async save(recipe: Recipe): Promise<void> {
    await this.folder.write(fileOf(recipe.id, '.json'), `${JSON.stringify(recipe, null, 2)}\n`);
  }

  async remove(id: string): Promise<void> {
    await this.folder.remove(fileOf(id, '.json'));
  }

  private async read(name: string): Promise<Recipe | undefined> {
    const recipe = recipeSchema.safeParse(parsed(await this.folder.text(name)));
    return recipe.success ? recipe.data : undefined;
  }
}

const identitySchema = z.object({
  model: z.string(),
  firmware: z.string(),
  serialMasked: z.string(),
  serialHash: z.string(),
});

const summarySchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  reason: z.string(),
  camera: identitySchema,
  size: z.number(),
});

export class FolderBackupStore implements BackupStore {
  constructor(private readonly folder: Folder) {}

  async save(backup: CameraBackup): Promise<void> {
    await this.folder.write(fileOf(backup.id, '.dat'), backup.settingsFile);
    if (backup.wire) await this.folder.write(fileOf(backup.id, '.wire'), backup.wire);
    const { id, createdAt, reason, camera } = backup;
    // Written last: a backup without it does not count as one.
    await this.folder.write(
      fileOf(id, '.json'),
      JSON.stringify({ id, createdAt, reason, camera, size: backup.settingsFile.length }),
    );
  }

  async list(): Promise<BackupSummary[]> {
    const names = (await this.folder.names()).filter((name) => name.endsWith('.json'));
    const summaries = await Promise.all(names.map((name) => this.summary(name)));
    return summaries
      .filter((summary) => summary !== undefined)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async load(id: string): Promise<CameraBackup | undefined> {
    const summary = await this.summary(fileOf(id, '.json'));
    const settingsFile = await this.folder.bytes(fileOf(id, '.dat'));
    const wire = await this.folder.bytes(fileOf(id, '.wire'));
    if (!summary || !settingsFile || !wire || settingsFile.length !== summary.size) return undefined;
    const { createdAt, reason, camera } = summary;
    return { id, createdAt, reason, camera, settingsFile, slots: [], transport: 'bluetooth', wire };
  }

  private async summary(name: string): Promise<BackupSummary | undefined> {
    const summary = summarySchema.safeParse(parsed(await this.folder.text(name)));
    return summary.success ? { ...summary.data, transport: 'bluetooth' } : undefined;
  }
}

/** One value in one JSON file. */
class Kept<T> {
  constructor(
    private readonly folder: Folder,
    private readonly name: string,
    private readonly schema: z.ZodType<T>,
    private readonly empty: T,
  ) {}

  async get(): Promise<T> {
    const value = this.schema.safeParse(parsed(await this.folder.text(this.name)));
    return value.success ? value.data : this.empty;
  }

  async set(value: T): Promise<void> {
    await this.folder.write(this.name, JSON.stringify(value));
  }
}

const operationSchema: z.ZodType<PendingOperation> = z.object({
  id: z.string(),
  kind: z.enum(['customSlot', 'fsSlot', 'restore', 'bluetooth']),
  target: z.string(),
  backupId: z.string(),
  startedAt: z.string(),
  camera: identitySchema,
});

export class FolderJournal implements Journal {
  private readonly kept: Kept<PendingOperation[]>;

  constructor(folder: Folder) {
    this.kept = new Kept(folder, 'journal.txt', z.array(operationSchema), []);
  }

  async begin(operation: PendingOperation): Promise<void> {
    await this.kept.set([...(await this.kept.get()), operation]);
  }

  async finish(id: string): Promise<void> {
    await this.kept.set((await this.kept.get()).filter((operation) => operation.id !== id));
  }

  pending(): Promise<PendingOperation[]> {
    return this.kept.get();
  }
}

const trustSchema: z.ZodType<BluetoothTrust> = z.object({
  serialHash: z.string(),
  firmware: z.string(),
  stage: z.enum(['returned', 'confirmed']),
  backupId: z.string(),
  at: z.string(),
  live: z.array(z.number().int()),
});

export class FolderTrust implements BluetoothMemory {
  private readonly kept: Kept<BluetoothTrust[]>;

  constructor(folder: Folder) {
    this.kept = new Kept(folder, 'trust.txt', z.array(trustSchema), []);
  }

  get(): Promise<BluetoothTrust[]> {
    return this.kept.get();
  }

  set(entries: BluetoothTrust[]): Promise<void> {
    return this.kept.set(entries);
  }
}

const collectionSchema: z.ZodType<CollectionMemory> = z.object({
  file: z.string().optional(),
  askedAt: z.string().optional(),
  seen: z.array(z.string()).optional(),
});

export class FolderCollection implements CollectionStore {
  private readonly kept: Kept<CollectionMemory>;

  constructor(folder: Folder) {
    this.kept = new Kept(folder, 'collection.json', collectionSchema, {});
  }

  get(): Promise<CollectionMemory> {
    return this.kept.get();
  }

  set(memory: CollectionMemory): Promise<void> {
    return this.kept.set(memory);
  }
}

const interfaceSchema: z.ZodType<InterfaceMemory> = z.object({
  installed: z.object({ version: z.string(), at: z.string() }).optional().catch(undefined),
  release: z
    .object({ version: z.string(), url: z.string(), size: z.number(), sha256: z.string() })
    .optional()
    .catch(undefined),
  checkedAt: z.string().optional().catch(undefined),
  changes: z.string().optional().catch(undefined),
  seen: z.string().optional().catch(undefined),
});

/** What is known about the version on the camera and the newest one. */
export class FolderInterface implements InterfaceMemoryStore {
  private readonly kept: Kept<InterfaceMemory>;

  constructor(folder: Folder) {
    this.kept = new Kept(folder, 'interface.json', interfaceSchema, {});
  }

  get(): Promise<InterfaceMemory> {
    return this.kept.get();
  }

  set(memory: InterfaceMemory): Promise<void> {
    return this.kept.set(memory);
  }
}

export const ACCENT_IDS = ['gold', 'red', 'orange', 'green', 'blue', 'white'] as const;
export type AccentId = (typeof ACCENT_IDS)[number];
/** The scenes to look at a recipe on, in the order of a swipe: three by day, three in other light, and the own photo. */
export const PHOTO_IDS = ['street', 'portrait', 'landscape', 'evening', 'night', 'interior', 'own'] as const;
export type PhotoId = (typeof PHOTO_IDS)[number];

/** How the recipes are looked at. */
export const VIEW_IDS = ['photo', 'list'] as const;
export type ViewId = (typeof VIEW_IDS)[number];

const preferencesSchema = z.object({
  accent: z.enum(ACCENT_IDS).catch('gold'),
  view: z.enum(VIEW_IDS).catch('photo'),
  photo: z.enum(PHOTO_IDS).catch('landscape'),
  /** File name of the person's own preview photo, in the app's storage. */
  ownPhoto: z.string().nullable().catch(null),
  /** The recipe that was seen last. */
  lastRecipe: z.string().nullable().catch(null),
  /** The camera has taken this phone in. From then on switching it on is enough. */
  paired: z.boolean().catch(false),
  simulated: z.boolean().catch(false),
  /** Hints that were given once. */
  hinted: z.array(z.string()).catch([]),
  /** What FS1 to FS3 held when the camera was last read: slot → name on the camera. */
  onCamera: z.record(z.string(), z.string()).catch({}),
  /** What this phone sent there last: slot → the recipe, its name on the camera and its values at that time. */
  sent: z
    .record(
      z.string(),
      z.object({ recipe: z.string(), name: z.string(), settings: recipeSchema.shape.settings }),
    )
    .catch({}),
});
export type Preferences = z.infer<typeof preferencesSchema>;
export const DEFAULT_PREFERENCES: Preferences = preferencesSchema.parse({});

export class PreferenceStore {
  private readonly kept: Kept<Preferences>;

  constructor(folder: Folder) {
    this.kept = new Kept(folder, 'preferences.json', preferencesSchema, DEFAULT_PREFERENCES);
  }

  get(): Promise<Preferences> {
    return this.kept.get();
  }

  set(preferences: Preferences): Promise<void> {
    return this.kept.set(preferences);
  }
}
