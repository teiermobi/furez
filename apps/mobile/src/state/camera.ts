import type {
  BackupSummary,
  BluetoothFinding,
  BluetoothOverview,
  BluetoothPlan,
  BluetoothStage,
  BluetoothStep,
  CameraError,
  PendingOperation,
  WriteOutcome,
} from '@frs/application';
import type { FsSlot, Recipe, Result } from '@frs/domain';
import { create } from 'zustand';
import { CAN_SIMULATE, realCamera, simulatedCamera, type Backend } from '../camera/backend';
import { direct, heard } from '../camera/reach';
import { cameraErrorText } from '../core/errors';
import type { RunStep, Work } from '../core/flow';
import { clock, ids, prefer, useApp } from './library';
import { noteCamera } from './log';
import { closePhotos, takePhotos, usePhotos } from './photos';

interface CameraState {
  available: boolean;
  /** Undefined until someone wanted Bluetooth: asking earlier would make iOS ask for permission. */
  overview: BluetoothOverview | undefined;
  interrupted: PendingOperation | undefined;
  trialReturned: boolean;
  work: Work | undefined;
  step: RunStep | undefined;
  /** The camera has a menu open and hands out nothing: it is asked again until somebody taps the shutter button. */
  waiting: boolean;
  /** Undefined before a search, empty after one that found nothing. */
  found: BluetoothFinding[] | undefined;
  slots: FsSlot[] | undefined;
  backups: BackupSummary[];
  error: string | undefined;
  /** The recipe someone brought here to put it on the camera. */
  carrying: string | undefined;
  /** Set for the simulated camera. */
  powerCycle: (() => void) | undefined;
}

export const useCamera = create<CameraState>(() => ({
  available: true,
  overview: undefined,
  interrupted: undefined,
  trialReturned: false,
  work: undefined,
  step: undefined,
  waiting: false,
  found: undefined,
  slots: undefined,
  backups: [],
  error: undefined,
  carrying: undefined,
  powerCycle: undefined,
}));

const { getState: camera, setState: set } = useCamera;

const deps = {
  clock,
  ids,
  step: (step: BluetoothStep): void => {
    set(step === 'waiting' ? { waiting: true } : { step, waiting: false });
  },
  note: noteCamera,
};
let backend: Backend | undefined;

/** Takes the real or the simulated camera. The other one is let go. */
export async function takeCamera(simulated: boolean): Promise<void> {
  await backend?.service.disconnect().catch(() => undefined);
  backend = simulated && CAN_SIMULATE ? simulatedCamera(deps) : realCamera(deps);
  takePhotos(backend.photos);
  set({
    available: backend.available,
    powerCycle: backend.powerCycle,
    overview: undefined,
    found: undefined,
    slots: undefined,
    error: undefined,
  });
  await readStored();
}

function current(): Backend {
  if (!backend) throw new Error('camera not started');
  return backend;
}

/** What the phone itself knows, without asking the camera. */
async function readStored(): Promise<void> {
  const { backups, journal, trust } = current();
  const [interrupted] = await journal.pending();
  const trusted = await trust.get();
  set({
    interrupted,
    backups: await backups.list(),
    trialReturned: trusted.some((entry) => entry.stage === 'returned'),
  });
}

/** Looks at the connection. Only once Bluetooth is in use. */
export async function look(): Promise<void> {
  if (camera().overview === undefined || camera().work !== undefined) return;
  if (usePhotos.getState().stage !== 'closed') return;
  await readOverview();
}

async function readOverview(): Promise<void> {
  const overview = await current().service.overview();
  if (!overview.ok) return;
  set({ overview: overview.value });
  if (!overview.value.state.camera) set({ slots: undefined });
}

/** The camera gives its photos over its Wi-Fi, or it talks about recipes over Bluetooth. Never both at a time. */
async function letGoOfPhotos(): Promise<void> {
  if (usePhotos.getState().stage !== 'closed') await closePhotos();
}

/** One thing after another; the page changes when all of it is through. */
async function run<T>(work: Work, action: () => Promise<Result<T, CameraError>>): Promise<T | undefined> {
  if (camera().work !== undefined) return undefined;
  set({ work, step: undefined, waiting: false, error: undefined });
  const start = Date.now();
  try {
    await letGoOfPhotos();
    const result = await action();
    const took = `after ${((Date.now() - start) / 1000).toFixed(1)} s`;
    noteCamera(`${work}: ${result.ok ? 'good' : result.error.kind} ${took}`);
    if (result.ok) return result.value;
    set({ error: explain(result.error) });
    // Whoever has to pair anew is led there again.
    if (result.error.kind === 'PAIRING_FAILED') await prefer({ paired: false });
  } catch (error) {
    set({ error: explain({ kind: 'INTERNAL', message: String(error) }) });
  } finally {
    await readStored();
    await readOverview();
    set({ work: undefined });
  }
  return undefined;
}

function explain(error: CameraError): string {
  const { t } = useApp.getState();
  // After the restart this kind has one cause only, and it has nothing to do with the transfer.
  if (camera().work === 'compare' && error.kind === 'TRANSFER_FAILED') return t.errors.CHANGED_WHILE_OFF;
  return cameraErrorText(error, t);
}

export async function search(): Promise<void> {
  set({ found: undefined });
  const known = useApp.getState().preferences.paired ? await current().remembered() : undefined;
  if (known !== undefined) {
    const there = await run('connect', () => direct(current().service, known));
    if (there !== 'away') return arrived(there);
  }
  const all = await run('search', () => current().service.scan());
  const found = all && heard(all, known);
  const [only] = found ?? [];
  if (only && found?.length === 1) await connect(only.id);
  else set({ found });
}

export async function connect(id: string): Promise<void> {
  await arrived(await run('connect', () => current().service.connect(id)));
}

async function arrived(stage: BluetoothStage | undefined): Promise<void> {
  if (stage === undefined) return;
  set({ found: undefined });
  await prefer({ paired: true });
  if (stage === 'confirmed') await readSlots();
  if (stage === 'returned' && camera().overview?.reconnected) await compare();
}

export async function tryOut(): Promise<void> {
  await run('trial', () => current().service.tryOut());
}

export async function compare(): Promise<void> {
  if ((await run('compare', () => current().service.confirmTrial())) === 'confirmed') await readSlots();
}

export async function readSlots(): Promise<void> {
  const slots = await run('read', () => current().service.readSlots());
  if (!slots) return;
  set({ slots: slots.fs });
  const names = slots.fs.flatMap(({ slot, name, recipeOn }) =>
    recipeOn && name ? [[slot, name] as const] : [],
  );
  await prefer({ onCamera: Object.fromEntries(names) });
}

export async function disconnect(): Promise<void> {
  await current().service.disconnect();
  set({ error: undefined, slots: undefined });
  await readOverview();
}

export async function recover(): Promise<boolean> {
  const { interrupted } = camera();
  if (!interrupted) return false;
  return (await run('recover', () => current().service.recover(interrupted.id))) !== undefined;
}

/** The person looked at the camera and keeps it as it is. */
export async function leave(): Promise<void> {
  const { interrupted } = camera();
  if (!interrupted) return;
  await current().service.dismiss(interrupted.id);
  await readStored();
}

export async function backUp(): Promise<boolean> {
  return (await run('backup', () => current().service.backupNow())) !== undefined;
}

/** Reads the camera and works out what a recipe would change. Writes nothing. */
export async function prepare(slot: string, recipe: Recipe): Promise<Result<BluetoothPlan, CameraError>> {
  await letGoOfPhotos();
  return current().service.prepare(slot, recipe);
}

/** The page showed the plan, and the person said yes to it. */
export async function transfer(plan: BluetoothPlan, recipe: Recipe): Promise<WriteOutcome | undefined> {
  const outcome = await run('transfer', () => current().service.execute(plan));
  if (outcome) {
    set({ carrying: undefined, slots: undefined });
    const { onCamera, sent } = useApp.getState().preferences;
    const { label, cameraName } = plan;
    await prefer({
      onCamera: { ...onCamera, [label]: cameraName },
      sent: { ...sent, [label]: { recipe: recipe.id, name: cameraName, settings: recipe.settings } },
    });
  }
  return outcome;
}

export async function restore(backupId: string): Promise<WriteOutcome | undefined> {
  const outcome = await run('restore', () => current().service.restoreBackup(backupId));
  // Whatever the camera has now is read again before it is shown.
  if (outcome) set({ slots: undefined });
  return outcome;
}

export function carry(recipeId: string | undefined): void {
  set({ carrying: recipeId });
}

export function forgetError(): void {
  set({ error: undefined });
}
