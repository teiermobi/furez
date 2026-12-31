import { readFile, stat } from 'node:fs/promises';
import {
  InterfaceError,
  openInterface,
  UpdateService,
  type BluetoothService,
  type CameraError,
  type CameraService,
  type UpdateProgress,
} from '@frs/application';
import { ok, readInterfaceFile, rotatingSum, type Result, type UpdateAnswer } from '@frs/domain';
import type { UpdateView } from '../../shared/api';
import { messages } from '../../shared/i18n';
import { inflateRaw } from './format';
import type { InterfacePackages } from './packages';
import type { InterfaceService } from './service';

/*
 * A new FUREZ for the camera without a card: over the cable, or over Bluetooth while the cable is out. What is sent is
 * the newest version there is, fetched first when this app does not have it yet, or a file somebody chose. The camera collects it and asks on its own screen; only
 * MENU/OK there writes it into its memory.
 */

/** Far above the archive of a release. */
const LARGEST_FILE = 4 * 1024 * 1024;

export interface CameraUpdateDeps {
  camera: CameraService;
  bluetooth: BluetoothService;
  packages: InterfacePackages;
  /** Learns what the camera says about its version. */
  service: InterfaceService;
  progress: (progress: UpdateProgress) => void;
  log: (message: string) => void;
}

type Way = NonNullable<UpdateView['way']>;
interface Candidate {
  version: string;
  bytes: Uint8Array;
  file: boolean;
}

export class CameraUpdate {
  private chosen: Candidate | undefined;
  /** The last word of the camera. It stays when the link is gone: whatever it was asked on its screen, it still is. */
  private heard: UpdateAnswer | undefined;
  /** What is under way, and on which way. */
  private busy: { way: Way; sending: boolean } | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly ways: Record<Way, UpdateService>;

  constructor(private readonly deps: CameraUpdateDeps) {
    const { camera, bluetooth, progress } = deps;
    this.ways = {
      cable: new UpdateService({ through: (work) => camera.forUpdate(work), progress }),
      bluetooth: new UpdateService({ through: (work) => bluetooth.forUpdate(work), progress }),
    };
  }

  /** What the window shows. Asks the camera for nothing but whether it is there, and not even that during a transfer. */
  async view(): Promise<UpdateView> {
    const way = this.busy?.way ?? (await this.way());
    const candidate = await this.candidate();
    const online = candidate?.file ? undefined : await this.deps.service.online();
    const answer = this.heard;
    return {
      way,
      sending: this.busy?.sending ?? false,
      offered: online
        ? { version: online, file: false, here: false }
        : candidate
          ? { version: candidate.version, file: candidate.file, here: true }
          : null,
      camera: answer
        ? {
            version: answer.version,
            state: answer.state,
            ours: candidate !== undefined && answer.sum === rotatingSum(candidate.bytes),
          }
        : null,
    };
  }

  /** Asks the camera which FUREZ it has. A page that was put off on it opens again. */
  ask(): Promise<Result<UpdateView, CameraError>> {
    return this.talk('question', (service) => service.ask());
  }

  /** What has become of the page on the camera. */
  look(): Promise<Result<UpdateView, CameraError>> {
    return this.talk('look', (service) => service.look());
  }

  /** Brings the newest version to the camera in one go, or the chosen file whatever the camera runs. */
  async send(): Promise<Result<UpdateView, CameraError>> {
    if (!this.chosen && (await this.deps.service.online()) !== undefined) await this.deps.service.download();
    const candidate = await this.candidate();
    if (!candidate) throw new InterfaceError(messages.interface.noVersion);
    const { version, bytes, file } = candidate;
    return this.talk(`sending ${version}`, (service) => service.send(bytes, { onlyNewer: !file }), true);
  }

  stop(): void {
    this.ways.cable.stop();
    this.ways.bluetooth.stop();
  }

  /** A test version from a file: FUREZ.BIN, or the package of a release. */
  async choose(file: string): Promise<UpdateView> {
    const { size } = await stat(file);
    if (size > LARGEST_FILE) throw new InterfaceError(messages.interface.noInterface);
    const { version, bytes } = await openInterface(new Uint8Array(await readFile(file)), inflateRaw);
    this.chosen = { version, bytes, file: true };
    return this.view();
  }

  /** Back to the newest version of this app. */
  forget(): Promise<UpdateView> {
    this.chosen = undefined;
    return this.view();
  }

  /** One thing after another: a look at the camera may still be under way when somebody presses a button. */
  private talk(
    what: string,
    work: (service: UpdateService) => Promise<Result<UpdateAnswer | undefined, CameraError>>,
    sending = false,
  ): Promise<Result<UpdateView, CameraError>> {
    const turn = this.queue.then(async () => {
      // Without a way the cable says best what is missing.
      const way = (await this.way()) ?? 'cable';
      const start = Date.now();
      const log = (outcome: string): void => {
        const took = ((Date.now() - start) / 1000).toFixed(1);
        this.deps.log(`Camera update, ${what} (${way}): ${outcome}, ${took} s`);
      };
      this.busy = { way, sending };
      try {
        const result = await work(this.ways[way]);
        if (!result.ok) {
          const { kind, detail } = result.error;
          log(detail === undefined ? kind : `${kind} (${detail})`);
          return result;
        }
        this.heard = result.value;
        log(this.heard ? `${this.heard.version}, ${this.heard.state}` : 'no answer');
      } finally {
        this.busy = undefined;
      }
      const view = await this.view();
      // What was written there runs after the next start, and is nothing new any more.
      if (view.camera) {
        const { version, state, ours } = view.camera;
        await this.deps.service.heard(
          state === 'written' && ours && view.offered ? view.offered.version : version,
        );
      }
      return ok(view);
    });
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private async way(): Promise<Way | null> {
    const cable = await this.deps.camera.overview();
    if (cable.ok && cable.value?.status.usbMode.allowsSettingsAccess) return 'cable';
    const air = await this.deps.bluetooth.overview();
    return air.ok && air.value.state.camera ? 'bluetooth' : null;
  }

  private async candidate(): Promise<Candidate | undefined> {
    if (this.chosen) return this.chosen;
    const [version] = await this.deps.packages.versions();
    if (version === undefined) return undefined;
    const bytes = (await this.deps.packages.load(version)).files['FUREZ.BIN'];
    return readInterfaceFile(bytes) && { version, bytes, file: false };
  }
}
