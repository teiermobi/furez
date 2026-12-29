/**
 * The only runtime APIs the domain uses: present in Node ≥ 18, Electron's main and renderer, and every browser.
 * Declared here instead of pulling in the DOM or Node typings, so the domain stays free of either platform.
 */
declare function structuredClone<T>(value: T): T;

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare const crypto: {
  readonly subtle: {
    digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer>;
  };
};
