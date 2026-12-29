import { CryptoDigestAlgorithm, digest } from 'expo-crypto';

/*
 * The shared packages use three things every browser and Node have (packages/domain/src/platform.d.ts). Hermes has
 * TextEncoder, Expo brings structuredClone; the SHA-256 of Web Crypto is this. Imported before anything else.
 */
const scope = globalThis as { crypto?: { subtle?: unknown } };

if (scope.crypto?.subtle === undefined) {
  const subtle = {
    digest: (_algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer> =>
      // A copy: expo-crypto takes the whole buffer behind a view.
      digest(CryptoDigestAlgorithm.SHA256, data.slice()),
  };
  Object.defineProperty(globalThis, 'crypto', {
    value: { ...scope.crypto, subtle },
    configurable: true,
    writable: true,
  });
}
