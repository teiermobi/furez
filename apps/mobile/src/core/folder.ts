/** One folder of the app's own storage. The phone's file system implements it, tests keep it in memory. */
export interface Folder {
  names(): Promise<string[]>;
  /** Undefined when there is no such file. */
  text(name: string): Promise<string | undefined>;
  bytes(name: string): Promise<Uint8Array | undefined>;
  /** Either the whole file is there afterwards or the one from before. */
  write(name: string, data: string | Uint8Array): Promise<void>;
  remove(name: string): Promise<void>;
}

export class MemoryFolder implements Folder {
  readonly files = new Map<string, string | Uint8Array>();

  names(): Promise<string[]> {
    return Promise.resolve([...this.files.keys()]);
  }

  text(name: string): Promise<string | undefined> {
    const file = this.files.get(name);
    return Promise.resolve(typeof file === 'string' ? file : undefined);
  }

  bytes(name: string): Promise<Uint8Array | undefined> {
    const file = this.files.get(name);
    return Promise.resolve(file instanceof Uint8Array ? file.slice() : undefined);
  }

  write(name: string, data: string | Uint8Array): Promise<void> {
    this.files.set(name, typeof data === 'string' ? data : data.slice());
    return Promise.resolve();
  }

  remove(name: string): Promise<void> {
    this.files.delete(name);
    return Promise.resolve();
  }
}
