import type {
  BackupSummary,
  BluetoothFinding,
  BluetoothOverview,
  BluetoothPlan,
  BluetoothSlots,
  BluetoothStage,
  BluetoothStep,
  CameraError,
  CameraErrorKind,
  PendingOperation,
  UpdateProgress,
  WriteOutcome,
} from '@frs/application';
import { ok, rotatingSum, type Recipe, type Result, type UpdateAnswer } from '@frs/domain';
import { create } from 'zustand';
import { CAN_SIMULATE, realCamera, simulatedCamera, type Backend } from '../camera/backend';
import { direct, heard, isNotThere } from '../camera/reach';
import { cameraErrorText } from '../core/errors';
import type { CameraErrand, RunStep, Work } from '../core/flow';
import { takeArrivals, useArrivals } from './arrivals';
import { clock, ids, prefer, useApp } from './library';
import { letGo, makeRoom, occupy, tie, untie, wantBack } from './link';
import { noteCamera } from './log';
import { news } from './news';
import { restPhotos, takePhotos, usePhotos } from './photos';

interface CameraState {
  available: boolean;
  /** Undefined until someone wanted Bluetooth: asking earlier would make iOS ask for permission. */
  overview: BluetoothOverview | undefined;
  interrupted: PendingOperation | undefined;
  trialReturned: boolean;
  /** This phone has been through the whole trial with a camera. */
  trialPassed: boolean;
  work: Work | undefined;
  step: RunStep | undefined;
  /** The camera has a menu open and hands out nothing: it is asked again until somebody taps the shutter button. */
  waiting: boolean;
  /** What is going on was begun by the page of the camera, not by a tap. Whoever goes somewhere else ends it. */
  byItself: boolean;
  /** Undefined before a search, empty after one that found nothing. */
  found: BluetoothFinding[] | undefined;
  slots: BluetoothSlots | undefined;
  backups: BackupSummary[];
  error: string | undefined;
  /** What kind of failure that is. */
  failure: CameraErrorKind | undefined;
  /** The recipe someone brought here to put it on the camera. */
  carrying: string | undefined;
  /** The step of the way to the first connection that is shown. 0 is the page before it. */
  guide: number;
  /** Somebody only came here to pair the camera: where they wanted to go. */
  onwards: 'photos' | undefined;
  /** What the camera last said about its FUREZ and the page on its screen. */
  update: UpdateAnswer | undefined;
  /** The version that was sent from here, by its sum: the camera names only that. */
  sent: { version: string; sum: number } | undefined;
  /** While a version is on its way: how much of it is on the camera, from 0 to 1. */
  share: number | undefined;
  /** Set for the simulated camera. */
  powerCycle: (() => void) | undefined;
  switchOn: (() => void) | undefined;
  pressOk: (() => void) | undefined;
}

export const useCamera = create<CameraState>(() => ({
  available: true,
  overview: undefined,
  interrupted: undefined,
  trialReturned: false,
  trialPassed: false,
  work: undefined,
  step: undefined,
  waiting: false,
  byItself: false,
  found: undefined,
  slots: undefined,
  backups: [],
  error: undefined,
  failure: undefined,
  carrying: undefined,
  guide: 0,
  onwards: undefined,
  update: undefined,
  sent: undefined,
  share: undefined,
  powerCycle: undefined,
  switchOn: undefined,
  pressOk: undefined,
}));

const { getState: camera, setState: set } = useCamera;

const deps = {
  clock,
  ids,
  step: (step: BluetoothStep): void => {
    set(step === 'waiting' ? { waiting: true } : { step, waiting: false });
  },
  progress: ({ sent, total }: UpdateProgress): void => {
    set({ share: sent / total });
  },
  note: noteCamera,
};
let backend: Backend | undefined;

/** Takes the real or the simulated camera. The other one is let go. */
export async function takeCamera(simulated: boolean): Promise<void> {
  await untie();
  await backend?.service.disconnect().catch(() => undefined);
  const next = simulated && CAN_SIMULATE ? await simulatedCamera(deps) : realCamera(deps);
  backend = next;
  takePhotos(next.photos);
  set({
    available: next.available,
    powerCycle: next.powerCycle,
    switchOn: next.switchOn,
    pressOk: next.pressOk,
    update: undefined,
    sent: undefined,
    overview: undefined,
    found: undefined,
    slots: undefined,
    error: undefined,
    failure: undefined,
  });
  await readStored();
  await takeArrivals(next.arrivals, isAtRest);
  tie({
    allowed: () => next.permission() === 'allowed',
    wanted: () => isPaired(),
    known: next.remembered,
    call: (id, silence) => next.service.call(id, silence),
    hangUp: () => next.service.disconnect(),
    look: async () => {
      await readOverview();
      return camera().overview?.state;
    },
    free: isFree,
    // Switched off and on is what the trial waits for. A connection that ends from here would look the same.
    holds: () => camera().trialReturned,
    stays: () => useArrivals.getState().wanted,
    away: next.away,
    sentAway: next.sentAway,
    came: () => void arrivedByItself(),
  });
}

const isPaired = (): boolean => useApp.getState().preferences.paired;

/** The camera's Wi-Fi is not used for its photos. */
const isPhotosAtRest = (): boolean => ['closed', 'resting'].includes(usePhotos.getState().stage);

/** Looking disturbs nobody. Before anyone wanted Bluetooth it is left alone: iOS would ask for permission. */
function isFree(): boolean {
  const { available, overview, work } = camera();
  return available && work === undefined && isPhotosAtRest() && (isPaired() || overview !== undefined);
}

/** Nobody is in the middle of something either: new photos may come now. */
function isAtRest(): boolean {
  const { trialReturned, guide, byItself } = camera();
  return isFree() && !trialReturned && guide === 0 && !byItself;
}

/** What was wrong because the camera was not there is over. */
async function arrivedByItself(): Promise<void> {
  const { failure } = camera();
  if (failure !== undefined && isNotThere(failure)) forgetError();
  if (camera().work === undefined) await readOverview();
}

/** What the phone has been told about Bluetooth. Looking asks nobody. */
export const bluetoothPermission = (): ReturnType<Backend['permission']> => current().permission();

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
    trialPassed: trusted.some((entry) => entry.stage === 'confirmed'),
  });
}

async function readOverview(): Promise<void> {
  const overview = await current().service.overview();
  if (!overview.ok) return;
  set({ overview: overview.value });
  if (!overview.value.state.camera) set({ slots: undefined });
}

/** The camera gives its photos over its Wi-Fi, or it talks about recipes over Bluetooth. Never both at a time. */
async function letGoOfPhotos(): Promise<void> {
  await restPhotos();
}

/** Resolves once nothing is going on with the camera any more. */
async function idle(): Promise<void> {
  if (camera().work === undefined) return;
  await new Promise<void>((resolve) => {
    const end = useCamera.subscribe(({ work }) => {
      if (work !== undefined) return;
      end();
      resolve();
    });
  });
}

/** One thing after another; the page changes when all of it is through. */
async function run<T>(work: Work, action: () => Promise<Result<T, CameraError>>): Promise<T | undefined> {
  if (camera().work !== undefined) return undefined;
  set({ work, step: undefined, waiting: false, error: undefined, failure: undefined });
  const start = Date.now();
  try {
    await letGoOfPhotos();
    await makeRoom();
    const result = await action();
    const took = `after ${((Date.now() - start) / 1000).toFixed(1)} s`;
    noteCamera(`${work}: ${result.ok ? 'good' : result.error.kind} ${took}`);
    if (result.ok) return result.value;
    set({ error: explain(result.error), failure: result.error.kind });
    // Whoever has to pair anew is led there again.
    if (result.error.kind === 'PAIRING_FAILED') await prefer({ paired: false });
  } catch (error) {
    set({ error: explain({ kind: 'INTERNAL', message: String(error) }), failure: 'INTERNAL' });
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

/** Looks for a camera: first for the one this phone knows, unless it is to be paired `anew`. */
export async function search({ anew = false } = {}): Promise<void> {
  if (camera().work !== undefined) return;
  const over = occupy();
  wantBack();
  try {
    set({ found: undefined });
    const known = isPaired() && !anew ? await current().remembered() : undefined;
    if (known !== undefined) {
      const there = await run('connect', () => direct(current().service, known));
      if (there !== 'away') {
        await arrived(there);
        return;
      }
    }
    const all = await run('search', () => current().service.scan());
    const found = all && heard(all, known);
    const [only] = found ?? [];
    if (only && found?.length === 1) await connect(only.id);
    else set({ found });
  } finally {
    over();
  }
}

/** So many searches in a row, while somebody finds the line KOPPLUNG in the menu of the camera. */
const SEEKS = 3;

/** Looks for a camera that is being led to its menu right now, as long as somebody is at that page. */
export async function seek(isThere: () => boolean): Promise<void> {
  for (let round = 0; round < SEEKS && isThere(); round += 1) {
    await search({ anew: true });
    if (camera().found?.length !== 0 || camera().error !== undefined) return;
  }
}

let guided: (() => void) | undefined;

/** Leads somebody to the first connection, or to a new one. Nobody else calls the camera in the meantime. */
export function guide(step: number, onwards = step === 0 ? undefined : camera().onwards): void {
  set({ guide: step, onwards, found: undefined, error: undefined, failure: undefined });
  if (step === 0) {
    guided?.();
    guided = undefined;
  } else if (!guided) {
    guided = occupy();
    void makeRoom();
  }
}

/** The camera has connected by itself, and somebody wants to see what is on it. */
async function meet(): Promise<void> {
  const known = await current().remembered();
  const there = known === undefined ? 'away' : await run('connect', () => direct(current().service, known));
  if (there === 'away') set({ error: useApp.getState().t.errors.TIMEOUT, failure: 'TIMEOUT' });
  else await arrived(there);
}

export async function connect(id: string): Promise<void> {
  await arrived(await run('connect', () => current().service.connect(id)));
}

async function arrived(stage: BluetoothStage | undefined): Promise<void> {
  if (stage === undefined) return;
  guide(0, camera().onwards);
  await prefer({ paired: true });
  if (stage === 'confirmed') await readSlots();
  if (stage === 'returned' && camera().overview?.reconnected) await compare();
}

/** So often the camera may go away in the middle of it before that is said. It connects again by itself. */
const ERRANDS = 3;
let missed = 0;

/** Asks the camera what its page has to know. Nobody has tapped anything for that. */
export async function goOnErrand(errand: CameraErrand): Promise<void> {
  if (camera().byItself) return;
  set({ byItself: true });
  await { meet, compare, read: readSlots }[errand]();
  const { failure } = camera();
  const isMissed = failure !== undefined && isNotThere(failure);
  missed = isMissed && missed + 1 < ERRANDS ? missed + 1 : 0;
  if (missed > 0) forgetError();
  set({ byItself: false });
}

/** Somebody has left the page before the camera has closed its menu: they want to do something else with it. */
export async function giveUpErrand(): Promise<void> {
  if (camera().byItself && camera().waiting) await current().service.disconnect();
}

export async function tryOut(): Promise<void> {
  await run('trial', () => current().service.tryOut());
}

export async function compare(): Promise<void> {
  if ((await run('compare', () => current().service.confirmTrial())) === 'confirmed') await readSlots();
}

let reading: Promise<void> | undefined;

/** The page of the camera asks for them by itself, also from below another page: both then wait for the same answer. */
export function readSlots(): Promise<void> {
  reading ??= fetchSlots().finally(() => (reading = undefined));
  return reading;
}

async function fetchSlots(): Promise<void> {
  const slots = await run('read', () => current().service.readSlots());
  if (!slots) return;
  set({ slots });
  const names = [
    ...slots.fs.flatMap(({ slot, name, recipeOn }) => (recipeOn && name ? [[slot, name] as const] : [])),
    ...slots.custom.flatMap(({ label, name, empty }) => (name && !empty ? [[label, name] as const] : [])),
  ];
  await prefer({ onCamera: Object.fromEntries(names) });
}

export async function disconnect(): Promise<void> {
  await letGo();
  await current().service.disconnect();
  await readOverview();
  forgetError();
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

/**
 * A connection that came by itself knows nothing yet about the trial, and after a while in another app it is a new one.
 * Nothing is written before that is clear.
 */
async function acquainted<T>(
  next: (service: Backend['service']) => Promise<Result<T, CameraError>>,
): Promise<Result<T, CameraError>> {
  const { service, remembered } = current();
  const overview = await service.overview();
  if (!overview.ok) return overview;
  const known = overview.value.stage === undefined ? await remembered() : undefined;
  if (known !== undefined) {
    const stage = await service.connect(known);
    if (!stage.ok) return stage;
  }
  return next(service);
}

/** Reads the camera and works out what a recipe would change. Writes nothing. */
export async function prepare(slot: string, recipe: Recipe): Promise<Result<BluetoothPlan, CameraError>> {
  const over = occupy();
  try {
    await idle();
    await letGoOfPhotos();
    await makeRoom();
    return await acquainted((service) => service.prepare(slot, recipe));
  } finally {
    over();
  }
}

/** The page showed the plan, and the person said yes to it. */
export async function transfer(plan: BluetoothPlan, recipe: Recipe): Promise<WriteOutcome | undefined> {
  const outcome = await run('transfer', () => acquainted((service) => service.execute(plan)));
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
  const outcome = await run('restore', () => acquainted((service) => service.restoreBackup(backupId)));
  // Whatever the camera has now is read again before it is shown.
  if (outcome) set({ slots: undefined });
  return outcome;
}

/** Asks the camera which FUREZ it runs. A page that was put off there opens again. */
export async function askVersion(): Promise<void> {
  const update = await run('update', () => current().update.ask());
  if (update) await heardFrom(update);
}

/** The camera has said which FUREZ it runs, and what has become of a new one. */
async function heardFrom(update: UpdateAnswer): Promise<void> {
  set({ update });
  // What was written there runs after the next start, and is nothing new any more.
  const { sent } = camera();
  const written = update.state === 'written' && sent?.sum === update.sum;
  await news.onCamera(written ? sent.version : update.version);
}

/** What has become of the page on the camera. After switching off and on it says nothing, until it is asked again. */
export async function lookAtUpdate(): Promise<void> {
  const seen = await run('update', async () => {
    const answer = await current().update.look();
    return answer.ok ? ok({ update: answer.value }) : answer;
  });
  if (!seen) return;
  if (seen.update) await heardFrom(seen.update);
  else {
    set(seen);
    await askVersion();
  }
}

/** Sends a new FUREZ. The camera writes it into its memory only after MENU/OK there. */
export async function sendUpdate(
  version: string,
  bytes: Uint8Array,
  options?: { onlyNewer: boolean },
): Promise<void> {
  if (camera().share !== undefined) return;
  set({ share: 0, sent: { version, sum: rotatingSum(bytes) } });
  // The page below may just be reading the places.
  await idle();
  const update = await run('update', () => current().update.send(bytes, options));
  set({ share: undefined, ...(update ? { update } : {}) });
  if (update) await news.onCamera(update.version);
}

export function stopUpdate(): void {
  current().update.stop();
}

export function carry(recipeId: string | undefined): void {
  set({ carrying: recipeId });
}

export function forgetError(): void {
  set({ error: undefined, failure: undefined });
}
