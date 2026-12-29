import { Directory, File } from 'expo-file-system';
import type { Folder } from '../core/folder';

/** A file on its way: written completely, not yet in its place. */
const NEW = '.new';

/**
 * A folder on the phone. The file system replaces a file in two steps (remove, then move), so a file is written next
 * to its place first; what a crash leaves between the two steps is put right the next time the folder is used.
 */
export class DeviceFolder implements Folder {
  private readonly directory: Directory;

  constructor(uri: string) {
    this.directory = new Directory(uri);
    this.directory.create({ intermediates: true, idempotent: true });
    this.putRight();
  }

  names(): Promise<string[]> {
    return Promise.resolve(this.files().map((file) => file.name));
  }

  async text(name: string): Promise<string | undefined> {
    const file = this.file(name);
    return file.exists ? file.text() : undefined;
  }

  async bytes(name: string): Promise<Uint8Array | undefined> {
    const file = this.file(name);
    return file.exists ? file.bytes() : undefined;
  }

  write(name: string, data: string | Uint8Array): Promise<void> {
    const next = this.file(name + NEW);
    next.create({ overwrite: true });
    next.writeSync(data);
    next.moveSync(this.file(name), { overwrite: true });
    return Promise.resolve();
  }

  remove(name: string): Promise<void> {
    const file = this.file(name);
    if (file.exists) file.delete();
    return Promise.resolve();
  }

  uri(name: string): string {
    return this.file(name).uri;
  }

  private putRight(): void {
    for (const left of this.files().filter((file) => file.name.endsWith(NEW))) {
      const place = this.file(left.name.slice(0, -NEW.length));
      // With the old file still there, the new one may be half written.
      if (place.exists) left.delete();
      else left.moveSync(place);
    }
  }

  private files(): File[] {
    return this.directory.list().filter((entry) => entry instanceof File);
  }

  private file(name: string): File {
    return new File(this.directory, name);
  }
}
