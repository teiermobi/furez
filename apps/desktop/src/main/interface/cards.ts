import { lstat, open, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { DiskInfo, Disks } from './disks';
import { InterfaceError, interfaceVersion, OWN_FILES, PACKAGE_FILES, readsExfat } from './format';
import { MAX_FILE, type InterfacePackage } from './packages';
import type { InterfaceStep } from '../../shared/api';

/*
 * Putting the interface on a camera's memory card, with the checks of karte-klein-schreiben.sh: only the package's own
 * files are written, every other file is listed before and after and has to be the same, the card is unmounted and
 * mounted again so that the comparison reads the card and not the Mac's memory, and then it is ejected. Nothing is
 * ever formatted, renamed or deleted.
 *
 * One exception, which the script has as well: macOS puts a note of its own ("._FUREZ.BIN") next to a file written on
 * a card. Such a note is taken away again if this very write made it.
 */

/** The name the interface's own cards carry; a card named so counts even before it holds a photo folder. */
const OWN_LABEL = 'XE5START';
const DCIM = 'DCIM';
/** Room for the files and the notes macOS makes while writing. */
const SPARE_BYTES = 2 * 1024 * 1024;
const TRIES = 5;

export type CardProblem = 'locked' | 'format' | 'full';

export interface InterfaceCard {
  /** The volume's name; what the window sends back to choose it. */
  id: string;
  root: string;
  disk: DiskInfo;
  /** Version of the interface on it, "" when there is one that does not tell, undefined when there is none. */
  version: string | undefined;
}

export interface CardOutcome {
  /** False when everything is on the card but macOS did not let go of it. */
  ejected: boolean;
  /** Files that stayed as they were. */
  kept: number;
}

export class InterfaceCards {
  constructor(
    /** "/Volumes" */
    private readonly root: string,
    private readonly disks: Disks,
    /** Waiting time between two tries, in ms. */
    private readonly pause = 2000,
  ) {}

  /** The memory cards of a camera that are in the Mac now. */
  async list(): Promise<InterfaceCard[]> {
    if (this.root === '') return [];
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    const cards: InterfaceCard[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
      const root = path.join(this.root, entry.name);
      if (entry.name !== OWN_LABEL && !(await isFolder(path.join(root, DCIM)))) continue;
      const disk = await this.disks.info(root);
      if (!disk) continue;
      cards.push({ id: entry.name, root, disk, version: await versionOn(root) });
    }
    return cards.sort((a, b) => a.id.localeCompare(b.id, 'de'));
  }

  /** What keeps `card` from taking `version`, if anything. */
  problem(card: InterfaceCard, version: string): CardProblem | undefined {
    if (!card.disk.writable) return 'locked';
    if (card.disk.format === 'other' || (card.disk.format === 'exfat' && !readsExfat(version)))
      return 'format';
    return card.disk.free < SPARE_BYTES ? 'full' : undefined;
  }

  async write(
    id: string,
    found: InterfacePackage,
    step: (step: InterfaceStep) => void,
  ): Promise<CardOutcome> {
    const card = (await this.list()).find((entry) => entry.id === id);
    if (!card) throw new InterfaceError('Die Karte ist nicht mehr da.');
    if (this.problem(card, found.version) !== undefined)
      throw new InterfaceError('Auf diese Karte lässt sich gerade nicht schreiben.');
    const { root, disk } = card;
    const photos = await isFolder(path.join(root, DCIM));
    const before = await otherFiles(root);

    step('write');
    for (const name of PACKAGE_FILES) await writeOwn(root, name, found.files[name]);

    step('verify');
    await this.remount(disk, root);
    for (const name of PACKAGE_FILES) {
      const back = await readFile(path.join(root, name)).catch(() => undefined);
      if (!back?.equals(found.files[name]))
        throw new InterfaceError(
          'Auf der Karte steht nicht, was geschrieben wurde. Bitte noch einmal übertragen oder eine andere Karte nehmen.',
          `${name} weicht nach dem Neuanmelden ab`,
        );
    }
    const after = await otherFiles(root);
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
      (name) => before.get(name) !== after.get(name),
    );
    if (changed.length > 0 || photos !== (await isFolder(path.join(root, DCIM))))
      throw new InterfaceError(
        'Auf der Karte haben sich inzwischen andere Dateien geändert. Bitte die Karte prüfen, bevor du sie benutzt.',
        `${changed.length} andere Dateien`,
      );

    step('eject');
    const stuck = await this.retry(() => this.disks.eject(disk));
    return { ejected: stuck === undefined, kept: before.size };
  }

  private async remount(disk: DiskInfo, root: string): Promise<void> {
    const held = await this.retry(() => this.disks.unmount(disk));
    if (held !== undefined)
      throw new InterfaceError(
        'Ein anderes Programm hält die Karte fest. Bitte Fenster schließen, die sie zeigen, und noch einmal übertragen.',
        held,
      );
    const lost = await this.retry(() => this.disks.mount(disk, root));
    // The same place and the same device, or it is not the card that was written.
    const again = lost === undefined ? await this.disks.info(root) : undefined;
    if (again?.device !== disk.device)
      throw new InterfaceError(
        'Die Karte ließ sich zum Prüfen nicht wieder anmelden. Bitte neu einstecken.',
        lost ?? 'andere Karte am selben Platz',
      );
  }

  /** Tries a few times; the text of the last failure, or undefined when it worked. */
  private async retry(action: () => Promise<void>): Promise<string | undefined> {
    for (let attempt = 1; ; attempt++) {
      try {
        await action();
        return undefined;
      } catch (error) {
        if (attempt === TRIES) return error instanceof Error ? error.message : String(error);
        await new Promise((resolve) => setTimeout(resolve, this.pause));
      }
    }
  }
}

async function isFolder(folder: string): Promise<boolean> {
  return (await stat(folder).catch(() => undefined))?.isDirectory() === true;
}

async function versionOn(root: string): Promise<string | undefined> {
  const file = path.join(root, 'FUREZ.BIN');
  const info = await lstat(file).catch(() => undefined);
  if (!info?.isFile() || info.size > MAX_FILE) return undefined;
  const bytes = await readFile(file).catch(() => undefined);
  return bytes && interfaceVersion(new Uint8Array(bytes));
}

/** Writes one of our files whole, unless it is there already. */
async function writeOwn(root: string, name: string, bytes: Uint8Array): Promise<void> {
  const target = path.join(root, name);
  const note = path.join(root, `._${name}`);
  const there = await lstat(target).catch(() => undefined);
  if (there && !there.isFile())
    throw new InterfaceError(
      'Auf der Karte liegt etwas anderes unter dem Namen einer Datei von FUREZ.',
      name,
    );
  if (there?.size === bytes.length && (await readFile(target)).equals(bytes)) return;
  const noted = (await lstat(note).catch(() => undefined)) !== undefined;
  try {
    const file = await open(target, 'w');
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
  } catch (error) {
    throw new InterfaceError(
      'Die Karte nimmt die Dateien nicht an. Steckt sie noch, und steht ihr Schieber nicht auf LOCK?',
      error instanceof Error && 'code' in error ? `${name}: ${String(error.code)}` : name,
    );
  }
  if (!noted) await rm(note, { force: true });
}

/** Every file that is not ours, with size and time: it has to be the same afterwards. */
async function otherFiles(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(path.join(root, folder), { withFileTypes: true })) {
      const name = path.join(folder, entry.name);
      if (entry.name.startsWith('._') || (folder === '' && entry.name.startsWith('.'))) continue;
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile() && !(folder === '' && OWN_FILES.includes(entry.name))) {
        const info = await stat(path.join(root, name));
        files.set(name, `${info.size} ${Math.floor(info.mtimeMs / 1000)}`);
      }
    }
  };
  await walk('');
  // Its content is not compared, but the large card's own file must not come or go either.
  const large = await stat(path.join(root, 'ffboot.bin')).catch(() => undefined);
  if (large) files.set('ffboot.bin', `${large.size} ${Math.floor(large.mtimeMs / 1000)}`);
  return files;
}
