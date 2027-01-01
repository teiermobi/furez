import type { BluetoothOverview, BluetoothStage, BluetoothStep } from '@frs/application';

/** What the camera page shows. Worked out from what is known, so no two answers can stand side by side. */
export type CameraPage =
  | 'unavailable'
  | 'photos'
  | 'start'
  | 'pairing'
  | 'interrupted'
  | 'trial'
  | 'switchOff'
  | 'switchOn'
  | 'compare'
  | 'ready';

export type Work =
  | 'search'
  | 'connect'
  | 'trial'
  | 'compare'
  | 'read'
  | 'recover'
  | 'backup'
  | 'transfer'
  | 'restore'
  | 'update';

export interface FlowInput {
  available: boolean;
  overview: BluetoothOverview | undefined;
  /** What the journal says before anything is connected. */
  interrupted: boolean;
  work: Work | undefined;
  /** This phone has seen the trial return, and the camera was connected since. */
  trialReturned: boolean;
  /** This phone has been through the whole trial with a camera. */
  trialPassed: boolean;
  /** The camera has taken this phone in: it does not have to show KOPPLUNG again. */
  paired: boolean;
  /** The phone is on the camera's Wi-Fi, or on its way there. */
  photos: boolean;
}

/** What a transfer is doing. While the camera is busy the app waits in the middle of one of these. */
export type RunStep = Exclude<BluetoothStep, 'waiting'>;

export function cameraPage({
  available,
  overview,
  interrupted,
  work,
  trialReturned,
  trialPassed,
  paired,
  photos,
}: FlowInput): CameraPage {
  if (!available) return 'unavailable';
  if (photos) return 'photos';
  if (work === 'connect' && !paired) return 'pairing';
  const connected = overview?.state.camera != null;
  if (interrupted && work !== 'trial' && work !== 'transfer' && work !== 'restore') return 'interrupted';
  if (!connected) return trialReturned && paired ? 'switchOn' : 'start';
  switch (overview.stage) {
    // Connected by itself, and not asked anything yet. The places fill up as soon as it is.
    case undefined:
      return trialPassed && !trialReturned ? 'ready' : 'start';
    case 'confirmed':
      return 'ready';
    case 'returned':
      return overview.reconnected ? 'compare' : 'switchOff';
    default:
      return 'trial';
  }
}

/** What the page asks a camera that is there, without waiting for a tap: somebody has come to the page, that is enough. */
export type CameraErrand = 'meet' | 'compare' | 'read';

export function cameraErrand({
  overview,
  interrupted,
  work,
  failed,
  read,
}: {
  overview: BluetoothOverview | undefined;
  interrupted: boolean;
  work: Work | undefined;
  /** Something went wrong and is still to be read. */
  failed: boolean;
  /** The places on the camera are known. */
  read: boolean;
}): CameraErrand | undefined {
  if (overview?.state.camera == null || interrupted || failed || work !== undefined) return undefined;
  const errands: Partial<Record<BluetoothStage, CameraErrand>> = {
    ...(overview.reconnected ? { returned: 'compare' } : {}),
    ...(read ? {} : { confirmed: 'read' }),
  };
  return overview.stage === undefined ? 'meet' : errands[overview.stage];
}

export type StepState = 'done' | 'now' | 'next';

export function stepStates(step: RunStep | undefined, finished: boolean): Record<RunStep, StepState> {
  const order: RunStep[] = ['backup', 'write', 'verify'];
  const at = finished ? order.length : step ? order.indexOf(step) : 0;
  const state = (index: number): StepState => (index < at ? 'done' : index === at ? 'now' : 'next');
  return { backup: state(0), write: state(1), verify: state(2) };
}
