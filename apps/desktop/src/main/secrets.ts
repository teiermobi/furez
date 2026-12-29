import { readFile, rm, writeFile } from 'node:fs/promises';
import { safeStorage } from 'electron';
import { messages } from '../shared/i18n';

/**
 * The Claude API key, encrypted with the macOS keychain (Electron safeStorage). It is read only in the main
 * process when a request goes out; the window only learns whether a key exists.
 */
export class SecretStore {
  constructor(private readonly file: string) {}

  async set(key: string): Promise<void> {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error(messages.app.noKeychain);
    await writeFile(this.file, await safeStorage.encryptStringAsync(key), { mode: 0o600 });
  }

  async get(): Promise<string | undefined> {
    try {
      const decrypted = await safeStorage.decryptStringAsync(await readFile(this.file));
      // The keychain rotated its key: store the secret again under the new one.
      if (decrypted.shouldReEncrypt) await this.set(decrypted.result);
      return decrypted.result;
    } catch {
      return undefined;
    }
  }

  async has(): Promise<boolean> {
    return (await this.get()) !== undefined;
  }

  async clear(): Promise<void> {
    await rm(this.file, { force: true });
  }
}
