import { applyEdits, readInterfaceFile, rotatingSum } from '@frs/domain';

export interface ReceiverFaults {
  /** This many parts do not arrive. */
  loseParts?: number;
  /** Parts with more bytes than this never arrive. */
  largestPart?: number;
  /** FUREZ was started from the card. */
  fromCard?: boolean;
  /** The camera speaks traditional Chinese. */
  noRoom?: boolean;
  /** Writing into the camera's memory does not succeed this many times. */
  failWriting?: number;
}

const HEAD = 0xa8;
const DATA = HEAD + 256;
const ANSWER = HEAD + 5896;
const BLOCK = 4096;
const LARGEST = 0x20000;
const PART_MARK = 0x31505a46;
const ANSWER_MARK = 0x31415a46;
const OBSTACLE = { fromCard: 0x10, noRoom: 0x20, damaged: 0x80 } as const;

type State = 'none' | 'offered' | 'writing' | 'written' | 'failed' | 'later' | 'closed';
const NUMBER: Readonly<Record<State, number>> = {
  none: 0,
  offered: 1,
  writing: 2,
  written: 3,
  failed: 4,
  later: 5,
  closed: 6,
};

/**
 * The part of FUREZ on the camera that takes a new version (camera/x-e5/receive.c), for the simulated camera: it keeps
 * the parts, answers in the next settings file, and has a page with MENU/OK and BACK.
 */
export class SimulatedReceiver {
  faults: ReceiverFaults = {};
  state: State = 'none';
  /** The page of a failed writing is closed; the answer goes on saying that it failed. */
  private away = false;
  private asked = false;
  private obstacles = 0;
  private size = 0;
  private sum = 0;
  private arrived = 0;
  private memory = new Uint8Array(LARGEST);

  constructor(public version: string) {}

  /** What lies on the camera's screen, for the simulators. */
  get page(): State | undefined {
    return this.away || this.state === 'none' || this.state === 'later' || this.state === 'closed'
      ? undefined
      : this.state;
  }

  /** A file that came as settings and is none. */
  take(file: Uint8Array): void {
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const word = (at: number): number => view.getUint32(HEAD + at, true);
    if (word(0) !== PART_MARK || this.state === 'writing') return;
    const [size, sum, at, length] = [word(8), word(12), word(16), word(20)];
    const lost = length > (this.faults.largestPart ?? LARGEST) || (length > 0 && this.loses());
    if (lost) return;
    this.look();
    this.asked = true;
    if (length === 0) {
      // About one file or about any
      if (this.obstacles || (size > 0 && (size !== this.size || sum !== this.sum))) return;
      this.away = false;
      if (this.state === 'later') this.state = 'offered';
      return;
    }
    const whole = length % BLOCK === 0 || length === size - at;
    if (this.obstacles || size > LARGEST || size % 4 || at % BLOCK || at + length > size || !whole) return;
    if (sum !== this.sum || size !== this.size) {
      this.state = 'none';
      this.away = false;
      this.arrived = 0;
      [this.size, this.sum] = [size, sum];
    }
    if (this.state !== 'none') return;
    const bytes = file.slice(DATA, DATA + length);
    if (bytes.length !== length || rotatingSum(bytes) !== word(24)) return;
    this.memory.set(bytes, at);
    for (let block = at / BLOCK; block * BLOCK < at + length; block++)
      this.arrived = (this.arrived | (1 << block)) >>> 0;
    const all = 2 ** Math.ceil(size / BLOCK) - 1;
    if (this.arrived !== all) return;
    if (rotatingSum(this.held()) === sum && readInterfaceFile(this.held())) this.state = 'offered';
    else {
      this.obstacles |= OBSTACLE.damaged;
      this.arrived = 0;
    }
  }

  /** The settings file as it leaves the camera: once an app has asked, with the answer in it. */
  answerIn(file: Uint8Array): Uint8Array {
    if (!this.asked) return file;
    const [major = 0, minor = 0, patch = 0] = this.version.split('.').map(Number);
    const top = this.obstacles | NUMBER[this.state];
    const answer = new DataView(new ArrayBuffer(16));
    answer.setUint32(0, ANSWER_MARK, true);
    answer.setUint32(4, ((top << 24) | (major << 16) | (minor << 8) | patch) >>> 0, true);
    answer.setUint32(8, this.sum, true);
    answer.setUint32(12, this.arrived, true);
    return applyEdits(
      file,
      Array.from({ length: 16 }, (_, index) => ({ offset: ANSWER + index, value: answer.getUint8(index) })),
    );
  }

  /** MENU/OK on the page: writes, or closes the page once it is written. */
  press(milliseconds = 0): void {
    if (this.state === 'written') this.state = 'closed';
    if (this.away || (this.state !== 'offered' && this.state !== 'failed')) return;
    this.state = 'writing';
    if (milliseconds > 0) setTimeout(this.finish, milliseconds);
    else this.finish();
  }

  /** BACK on the page. */
  putOff(): void {
    if (this.state === 'offered') this.state = 'later';
    if (this.state === 'failed') this.away = true;
    if (this.state === 'written') this.state = 'closed';
  }

  /** Off and on: the parts are gone, and what was written runs. */
  restart(): void {
    if (this.state === 'written' || this.state === 'closed')
      this.version = readInterfaceFile(this.held())?.version ?? this.version;
    this.asked = false;
    this.away = false;
    this.state = 'none';
    this.obstacles = 0;
    this.size = 0;
    this.sum = 0;
    this.arrived = 0;
    this.memory = new Uint8Array(LARGEST);
  }

  private readonly finish = (): void => {
    if (this.state !== 'writing') return;
    const failures = this.faults.failWriting ?? 0;
    if (failures > 0) this.faults.failWriting = failures - 1;
    this.state = failures > 0 ? 'failed' : 'written';
  };

  private held(): Uint8Array {
    return this.memory.subarray(0, this.size);
  }

  private look(): void {
    this.obstacles =
      (this.faults.fromCard ? OBSTACLE.fromCard : 0) | (this.faults.noRoom ? OBSTACLE.noRoom : 0);
  }

  private loses(): boolean {
    const left = this.faults.loseParts ?? 0;
    if (left > 0) this.faults.loseParts = left - 1;
    return left > 0;
  }
}
