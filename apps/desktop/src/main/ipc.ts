import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import type { z } from 'zod';
import { err, ok, recipeFromCollection } from '@frs/domain';
import {
  inCardReaderMode,
  InterfaceError,
  type BluetoothPlan,
  type BluetoothService,
  type CameraService,
  type CollectionService,
  type LibraryService,
  type WritePlan,
} from '@frs/application';
import {
  INPUTS,
  type AppError,
  type AppInfo,
  type AppSettings,
  type CameraView,
  type Channel,
  type EventName,
  type Events,
  type Outputs,
  type Reply,
  type WritePlanView,
} from '../shared/api';
import { INVOKE } from '../shared/channels';
import { messages, say, TABLES, type Language } from '../shared/i18n';
import { ClaudeUnavailable, suggestWithClaude } from './claude';
import type { InterfaceService } from './interface/service';
import type { CameraUpdate } from './interface/update';
import { recipesToPdf } from './pdf';
import { PHOTO_EXTENSIONS, type PhotoReader } from './photos';
import type { SecretStore } from './secrets';
import type { ShotSources } from './shot-sources';
import { WIRELESS_SOURCE, type WirelessMedia } from './wireless-media';

export interface AppContext {
  version: string;
  simulator: boolean;
  /** The language the app speaks right now. */
  language: () => Language;
  bridgeState: () => AppInfo['bridge'];
  camera: CameraService;
  bluetooth: BluetoothService;
  library: LibraryService;
  collection: CollectionService;
  photos: PhotoReader;
  shots: ShotSources;
  wireless: WirelessMedia;
  interface: InterfaceService;
  update: CameraUpdate;
  secrets: SecretStore;
  settings: { get(): Promise<AppSettings>; set(next: AppSettings): Promise<AppSettings> };
  window: () => BrowserWindow | undefined;
  send: <E extends EventName>(name: E, payload: Events[E]) => void;
  /** Called with the plan id while a plan executes, so progress can be reported. */
  executing: (planId: string | undefined) => void;
  log: (message: string) => void;
}

type Handlers = {
  [C in Channel]: (
    input: z.output<(typeof INPUTS)[C]>,
    event: IpcMainInvokeEvent,
  ) => Promise<Reply<Outputs[C]>>;
};

const MAX_TEXT_FILE = 2 * 1024 * 1024;
/** Write previews kept at once: a newer preview of the same slot does not break one still on screen. */
const MAX_PLANS = 4;
const EXIF_EXTENSIONS = new Set(['.jpg', '.jpeg', '.raf', '.heic', '.heif', '.tif', '.tiff', '.dng']);
const RECIPE_EXTENSIONS = ['fujirecipe', 'json', 'txt'];

const fail = (kind: AppError['kind'], message: string, detail?: string): Reply<never> =>
  err(detail === undefined ? { kind, message } : { kind, message, detail });

/** A card the window still shows, ejected meanwhile. */
const cardGone = (): AppError => ({
  kind: 'MEDIA_UNAVAILABLE',
  message: messages.shots.cardGone,
});

/** The log is in English, whatever the app speaks. */
const english = ({ message, detail }: Pick<AppError, 'message' | 'detail'>): string =>
  say(detail ?? message, TABLES.en);

/** One line in the log for each step over Bluetooth: what, and how it went. Details hold lengths and offsets only. */
async function logged<T>(context: AppContext, what: string, work: Promise<Reply<T>>): Promise<Reply<T>> {
  const reply = await work;
  const outcome = reply.ok ? 'good' : `${reply.error.kind} (${english(reply.error)})`;
  context.log(`Bluetooth, ${what}: ${outcome}`);
  return reply;
}

/** Runs a step for the camera's interface; its own failures are told as they are. */
async function told<T>(context: AppContext, action: () => Promise<T>): Promise<Reply<T>> {
  try {
    return ok(await action());
  } catch (error) {
    if (!(error instanceof InterfaceError)) throw error;
    context.log(
      `Interface: ${say(error.message, TABLES.en)}${error.detail === undefined ? '' : ` (${error.detail})`}`,
    );
    return fail('INTERFACE', error.message, error.detail);
  }
}

/** Previews by id. Only the newest stay valid; older ones expire. */
class Plans<T extends { id: string }> {
  private readonly plans = new Map<string, T>();

  keep(plan: T): void {
    this.plans.set(plan.id, plan);
    for (const old of [...this.plans.keys()].slice(0, -MAX_PLANS)) this.plans.delete(old);
  }

  /** Every preview can be carried out once. */
  take(id: string): T | undefined {
    const plan = this.plans.get(id);
    this.plans.delete(id);
    return plan;
  }
}

export function registerIpc(context: AppContext, trusted: (event: IpcMainInvokeEvent) => boolean): void {
  const handlers = createHandlers(context);
  ipcMain.handle(INVOKE, async (event, channel: unknown, payload: unknown): Promise<Reply<unknown>> => {
    if (!trusted(event)) return fail('INTERNAL', messages.app.unknownSender);
    if (typeof channel !== 'string' || !Object.hasOwn(INPUTS, channel))
      return fail('INVALID_PARAMS', messages.app.unknownCall);
    const name = channel as Channel;
    const parsed = INPUTS[name].safeParse(payload);
    if (!parsed.success)
      return fail(
        'INVALID_PARAMS',
        messages.app.invalidInput,
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    try {
      const handler = handlers[name] as (
        input: unknown,
        event: IpcMainInvokeEvent,
      ) => Promise<Reply<unknown>>;
      return await handler(parsed.data, event);
    } catch (error) {
      context.log(`${name}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      return fail('INTERNAL', messages.app.failed, error instanceof Error ? error.message : String(error));
    }
  });
}

function createHandlers(context: AppContext): Handlers {
  const { camera, bluetooth, library, collection, wireless } = context;
  const t = () => TABLES[context.language()];
  const plans = new Plans<WritePlan>();
  const bluetoothPlans = new Plans<BluetoothPlan>();
  const stalePlan = (): Reply<never> => fail('STALE_PLAN', messages.app.previewExpired);
  /** For everything the camera cannot do while it shows its photos without a cable. */
  const unlessPhotos = <T>(work: () => Promise<Reply<T>>): Promise<Reply<T>> =>
    wireless.view().stage === 'closed'
      ? work()
      : Promise.resolve(fail('CAMERA_BUSY', messages.shots.photosOpen));
  /** Carries a preview out while the window is told each step. */
  const carryOut = async <T>(planId: string, execute: () => Promise<Reply<T>>): Promise<Reply<T>> => {
    context.executing(planId);
    try {
      const outcome = await execute();
      if (outcome.ok) context.send('write.step', { planId, step: 'done' });
      return outcome;
    } finally {
      context.executing(undefined);
    }
  };
  return {
    'app.info': async () =>
      ok({
        version: context.version,
        simulator: context.simulator,
        bridge: context.bridgeState(),
        claudeKey: await context.secrets.has(),
        language: context.language(),
      }),
    'settings.get': async () => ok(await context.settings.get()),
    'settings.set': async (input) => ok(await context.settings.set(input)),
    'claude.setKey': async (input) => {
      await context.secrets.set(input.key);
      return ok(true);
    },
    'claude.clearKey': async () => {
      await context.secrets.clear();
      return ok(true);
    },
    'claude.suggest': async (input) => {
      try {
        const analysis = await context.photos.analyze(input.paths);
        const images = await Promise.all(input.paths.map((file) => context.photos.forClaude(file)));
        const stats = analysis.photos.find((photo) => photo.stats)?.stats;
        const request = {
          images,
          ...(stats ? { stats } : {}),
          ...(input.wish ? { wish: input.wish } : {}),
        };
        const look = await suggestWithClaude(await context.secrets.get(), request, t());
        return ok(look);
      } catch (error) {
        if (error instanceof ClaudeUnavailable) return fail('CLAUDE', error.message);
        throw error;
      }
    },

    'library.list': async () => ok(await library.list()),
    'library.create': async (input) => ok(await library.add({ name: input.name })),
    'library.save': async (input) => ok(await library.update(input)),
    'library.duplicate': async (input) => ok((await library.duplicate(input.id, t().recipe.copyOf)) ?? null),
    'library.remove': async (input) => {
      await library.remove(input.id);
      return ok(true as const);
    },
    'library.importFiles': async (input) => {
      const previews = [];
      for (const file of input.paths) {
        const name = path.basename(file);
        if (EXIF_EXTENSIONS.has(path.extname(file).toLowerCase())) {
          const preview = library.previewExif(file, await context.photos.tags(file));
          const recipes = preview.recipes.map((recipe) => ({ ...recipe, notes: say(recipe.notes, t()) }));
          previews.push({ ...preview, recipes });
          continue;
        }
        const info = await stat(file);
        if (info.size > MAX_TEXT_FILE) {
          previews.push({
            format: 'text' as const,
            recipes: [],
            issues: [],
            error: messages.import.tooLarge(name),
          });
          continue;
        }
        previews.push(await library.previewImport(name, await readFile(file, 'utf8')));
      }
      return ok(previews);
    },
    'library.importText': async (input) => ok(await library.previewImport(t().import.pasted, input.text)),
    'library.accept': async (input) =>
      ok(await library.accept({ format: 'text', recipes: input.recipes, issues: [] })),
    'library.export': async (input) => {
      const all = await library.list();
      const recipes = all.filter((recipe) => input.ids.includes(recipe.id));
      const window = context.window();
      if (input.format === 'pdf') {
        const options = {
          defaultPath: recipes.length === 1 && recipes[0] ? `${recipes[0].name}.pdf` : t().dialogs.recipesPdf,
        };
        const target = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options);
        if (target.canceled || !target.filePath) return fail('CANCELLED', messages.app.cancelled);
        await writeFile(target.filePath, await recipesToPdf(recipes, t()));
        return ok({ saved: [target.filePath] });
      }
      const files = await library.exportRecipes(recipes, input.format);
      const [single] = files;
      if (files.length === 1 && single) {
        // Several recipes in one file: its name is a word of the app, not the name of a recipe.
        const defaultPath =
          recipes.length > 1 ? `${t().dialogs.recipesFile}${path.extname(single.fileName)}` : single.fileName;
        const target = window
          ? await dialog.showSaveDialog(window, { defaultPath })
          : await dialog.showSaveDialog({ defaultPath });
        if (target.canceled || !target.filePath) return fail('CANCELLED', messages.app.cancelled);
        await writeFile(target.filePath, single.content, 'utf8');
        return ok({ saved: [target.filePath] });
      }
      const options = {
        properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
        buttonLabel: t().dialogs.saveHere,
      };
      const folder = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      const [directory] = folder.filePaths;
      if (folder.canceled || !directory) return fail('CANCELLED', messages.app.cancelled);
      const saved: string[] = [];
      for (const file of files) {
        const target = path.join(directory, file.fileName);
        await writeFile(target, file.content, 'utf8');
        saved.push(target);
      }
      return ok({ saved });
    },
    'library.fromSlot': async (input) => {
      const recipe = library.fromCamera(input.name, input.settings, input.slot);
      return ok(await library.update(recipe));
    },
    'library.fromLook': async (input) => {
      const recipe = library.create({
        name: input.name,
        settings: input.settings,
        advice: input.advice,
        notes: input.notes,
        source: { kind: input.source },
      });
      return ok(await library.update(recipe));
    },

    'collection.list': async () => {
      // What is there comes at once; a newer state, once a day, follows as an event.
      void collection.refresh().then(async (changed) => {
        if (changed) context.send('collection.changed', await collection.view());
      });
      return ok(await collection.view());
    },
    'collection.see': async (input) => {
      await collection.see(input.ids);
      return ok(true as const);
    },
    'collection.take': async (input) => {
      const entry = await collection.entry(input.id);
      return ok(entry ? await library.add(recipeFromCollection(entry, context.language())) : null);
    },
    'photos.choose': async (input) => {
      const window = context.window();
      const options = {
        properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[],
        filters:
          input.kind === 'photos'
            ? [{ name: t().dialogs.photos, extensions: PHOTO_EXTENSIONS }]
            : [
                {
                  name: t().dialogs.recipesAndPhotos,
                  extensions: [...RECIPE_EXTENSIONS, ...PHOTO_EXTENSIONS],
                },
              ],
      };
      const chosen = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return ok(chosen.canceled ? [] : chosen.filePaths);
    },
    'photos.analyze': async (input) => ok(await context.photos.analyze(input.paths)),

    'camera.overview': async () => {
      const overview = await camera.overview();
      if (!overview.ok) return overview;
      if (!overview.value) return ok(null);
      const { status, identity, lens, customSlots, fsSlots, unverifiedFirmware } = overview.value;
      const view: CameraView = {
        model: status.model,
        firmware: status.firmware,
        serialMasked: identity.serialMasked,
        lens,
        usbMode: status.usbMode.label,
        usbModeOk: status.usbMode.allowsSettingsAccess,
        cardReader: inCardReaderMode(status.usbMode),
        customSlots,
        fsSlots,
        unverifiedFirmware,
      };
      return ok(view);
    },
    'camera.customSlots': async () => {
      const slots = await camera.readCustomSlots();
      return slots.ok
        ? ok(
            slots.value.map((slot) => ({
              index: slot.index,
              label: slot.label,
              name: slot.name,
              settings: slot.settings,
              issues: slot.issues,
            })),
          )
        : slots;
    },
    'camera.fsSlots': async () => camera.readFsSlots(),
    'camera.prepare': async (input) => {
      const recipe = (await library.list()).find((entry) => entry.id === input.recipeId);
      if (!recipe) return fail('INVALID_PARAMS', messages.app.recipeGone);
      const number = Number(input.target.replace(/^\D+/, ''));
      const prepared = input.target.startsWith('FS')
        ? await camera.prepareFsWrite(number - 1, recipe)
        : await camera.prepareCustomWrite(number, recipe);
      if (!prepared.ok) return prepared;
      const plan = prepared.value;
      plans.keep(plan);
      const view: WritePlanView = {
        id: plan.id,
        kind: plan.kind,
        label: plan.label,
        recipeName: plan.recipeName,
        currentSettings: plan.currentSettings,
        target: plan.target,
        changes: plan.changes,
        kept: plan.kind === 'fsSlot' ? plan.kept : [],
        unsupported: plan.kind === 'fsSlot' ? plan.unsupported : [],
        cameraName: plan.cameraName,
        currentName: (plan.kind === 'fsSlot' ? plan.currentName : plan.current.name) ?? undefined,
        nameChanges: plan.nameChanges,
        turnsOn: plan.kind === 'fsSlot' && plan.turnsOn,
        empty: false,
      };
      return ok(view);
    },
    'camera.execute': async (input) => {
      const plan = plans.take(input.planId);
      return plan ? carryOut(plan.id, () => camera.execute(plan)) : stalePlan();
    },
    'camera.backup': async () => camera.backupNow(messages.reasons.manual),
    'camera.backups': async () => ok(await camera.listBackups()),
    'camera.restore': async (input) => camera.restoreBackup(input.backupId),
    'camera.pending': async () => ok(await camera.pendingOperations()),
    'camera.recover': async (input) => camera.recover(input.operationId),
    'camera.dismiss': async (input) => {
      await camera.dismiss(input.operationId);
      return ok(true as const);
    },

    'shots.sources': () => Promise.resolve(ok(context.shots.list())),
    'shots.list': async (input) => {
      const source = context.shots.service(input.source);
      if (!source) return ok({ state: 'unavailable', message: messages.shots.cardGone, shots: [] });
      return source.list();
    },
    'shots.details': async (input) => {
      const source = context.shots.service(input.source);
      return source ? source.details(input.id) : err(cardGone());
    },
    'shots.apps': async (input) => ok(await context.shots.apps.list(input.formats)),
    'shots.open': async (input) => {
      const source = context.shots.service(input.source);
      if (!source) return err(cardGone());
      const opened = await source.open(input.ids, input.formats, input.app);
      return opened.ok ? ok({ files: opened.value }) : opened;
    },
    'shots.reveal': async (input) => {
      const source = context.shots.service(input.source);
      if (!source) return err(cardGone());
      const copied = await source.copy(input.ids, input.formats);
      if (!copied.ok) return copied;
      const [first] = copied.value;
      if (first) shell.showItemInFolder(first);
      return ok({ files: copied.value });
    },
    'shots.older': async (input) => {
      const source = context.shots.service(input.source);
      if (!source) return err(cardGone());
      if (input.source === WIRELESS_SOURCE) wireless.more();
      return source.list();
    },
    'shots.download': async (input) => {
      const source = context.shots.service(input.source);
      if (!source) return err(cardGone());
      const copied = await source.copy(input.ids, input.formats);
      return copied.ok ? ok({ files: copied.value }) : copied;
    },
    'shots.stop': (input) => {
      context.shots.service(input.source)?.stop();
      return Promise.resolve(ok(true as const));
    },

    'wireless.status': () => Promise.resolve(ok(wireless.view())),
    'wireless.open': async () => {
      const overview = await bluetooth.overview();
      if (overview.ok && overview.value.busy) return fail('CAMERA_BUSY', messages.bluetooth.busy);
      const opened = await wireless.open();
      return opened.ok ? ok({ open: opened.value }) : opened;
    },
    'wireless.close': async () => {
      await wireless.close();
      return ok(true as const);
    },

    'bluetooth.status': async () => {
      const overview = await bluetooth.overview();
      if (!overview.ok) return overview;
      const { state, stage, reconnected, pending, busy } = overview.value;
      return ok({
        power: state.power,
        camera: state.camera,
        stage: stage ?? null,
        reconnected,
        pending: pending ?? null,
        busy,
        known: state.known ?? null,
        photos: wireless.view().stage !== 'closed',
      });
    },
    'bluetooth.scan': () => unlessPhotos(() => bluetooth.scan()),
    'bluetooth.connect': (input) =>
      unlessPhotos(() => logged(context, 'connection', bluetooth.connect(input.id))),
    'bluetooth.disconnect': async () => {
      if (wireless.view().stage === 'closed') await bluetooth.disconnect();
      return ok(true as const);
    },
    'bluetooth.tryOut': () => unlessPhotos(() => logged(context, 'trial', bluetooth.tryOut())),
    'bluetooth.confirm': () =>
      unlessPhotos(() => logged(context, 'comparison after switching on', bluetooth.confirmTrial())),
    'bluetooth.slots': () => unlessPhotos(() => logged(context, 'slots', bluetooth.readSlots())),
    'bluetooth.prepare': async (input) => {
      const recipe = (await library.list()).find((entry) => entry.id === input.recipeId);
      if (!recipe) return fail('INVALID_PARAMS', messages.app.recipeGone);
      const prepared = await bluetooth.prepare(input.target, recipe);
      if (!prepared.ok) return prepared;
      bluetoothPlans.keep(prepared.value);
      const { id, label, recipeName, cameraName, currentName, nameChanges, turnsOn, empty } = prepared.value;
      const { currentSettings, target, changes, kept, unsupported } = prepared.value;
      return ok({
        id,
        kind: label.startsWith('FS') ? 'fsSlot' : 'customSlot',
        label,
        recipeName,
        cameraName,
        currentName,
        nameChanges,
        turnsOn,
        empty,
        currentSettings,
        target,
        changes,
        kept,
        unsupported,
      });
    },
    'bluetooth.execute': async (input) => {
      const plan = bluetoothPlans.take(input.planId);
      if (!plan) return stalePlan();
      return unlessPhotos(() =>
        carryOut(plan.id, () => logged(context, plan.label, bluetooth.execute(plan))),
      );
    },
    'bluetooth.recover': (input) =>
      unlessPhotos(() => logged(context, 'backup restored', bluetooth.recover(input.operationId))),
    'bluetooth.dismiss': async (input) => {
      await bluetooth.dismiss(input.operationId);
      return ok(true as const);
    },

    'interface.status': () => told(context, () => context.interface.status()),
    'interface.check': () => told(context, () => context.interface.check()),
    'interface.news': () => {
      // What is known comes at once; a newer version, once an hour, follows as an event.
      void context.interface.checkByItself();
      return told(context, () => context.interface.news());
    },
    'interface.see': (input) =>
      told(context, async () => {
        await context.interface.see(input.version);
        return true as const;
      }),
    'interface.download': () => told(context, () => context.interface.download()),
    'interface.write': (input) => told(context, () => context.interface.write(input.card)),
    'interface.confirm': (input) => told(context, () => context.interface.confirm(input.version)),

    'update.status': () => told(context, () => context.update.view()),
    'update.ask': () => unlessPhotos(() => context.update.ask()),
    'update.look': () => unlessPhotos(() => context.update.look()),
    'update.send': () =>
      unlessPhotos(async () => {
        const sent = await told(context, () => context.update.send());
        return sent.ok ? sent.value : sent;
      }),
    'update.stop': () => {
      context.update.stop();
      return Promise.resolve(ok(true as const));
    },
    'update.choose': async () => {
      const window = context.window();
      const options = {
        properties: ['openFile'] as 'openFile'[],
        filters: [{ name: 'FUREZ', extensions: ['bin', 'BIN', 'zip'] }],
      };
      const chosen = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      const [file] = chosen.filePaths;
      return told(context, () =>
        chosen.canceled || !file ? context.update.view() : context.update.choose(file),
      );
    },
    'update.forget': () => told(context, () => context.update.forget()),
  };
}
