import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { ReleaseError } from '@frs/application';
import type { UpdateAnswer } from '@frs/domain';
import { describe, expect, it } from 'vitest';
import { de } from '../i18n/de';
import { en } from '../i18n/en';
import { judge, releaseProblemText, updatePage } from './update';
import { inflateRaw } from './zlib';

const answer = (state: UpdateAnswer['state']): UpdateAnswer => ({
  version: '1.2.0',
  state,
  obstacles: [],
  sum: 0,
  arrived: 0,
});

describe('the page about a new version', () => {
  it('asks, offers and sends only with a camera', () => {
    const page = { answer: undefined, connected: true, sending: false, news: false, bringing: false };
    expect(updatePage({ ...page, connected: false })).toBe('connect');
    expect(updatePage(page)).toBe('ask');
    expect(updatePage({ ...page, answer: answer('none') })).toBe('ready');
    expect(updatePage({ ...page, answer: answer('none'), connected: false })).toBe('connect');
    expect(updatePage({ ...page, answer: answer('none'), sending: true })).toBe('sending');
  });

  it('begins with what is new, and goes from there to the camera and on its way', () => {
    const page = { answer: undefined, connected: false, sending: false, news: true, bringing: false };
    expect(updatePage(page)).toBe('news');
    expect(updatePage({ ...page, connected: true, answer: answer('none') })).toBe('news');
    expect(updatePage({ ...page, bringing: true })).toBe('connect');
    expect(updatePage({ ...page, bringing: true, connected: true })).toBe('sending');
  });

  it('keeps telling what to do on the camera when the connection is gone', () => {
    for (const connected of [true, false]) {
      const page = (state: UpdateAnswer['state']) =>
        updatePage({ answer: answer(state), connected, sending: false, news: true, bringing: false });
      expect((['offered', 'writing', 'written', 'failed', 'later'] as const).map(page)).toEqual([
        'confirm',
        'writing',
        'written',
        'failed',
        'later',
      ]);
    }
  });

  it('offers the public version only when it is newer, and a file always', () => {
    const offer = (version: string, file = false) => judge({ version, file }, '1.2.0');
    expect(offer('1.2.1')).toEqual({ step: 1, sendable: true, noWayBack: false });
    expect(offer('1.10.0')).toMatchObject({ step: 1 });
    expect(offer('1.2.0')).toMatchObject({ step: 0, sendable: false });
    expect(offer('1.1.8')).toMatchObject({ step: -1, sendable: false });
    expect(offer('1.2.0', true)).toEqual({ step: 0, sendable: true, noWayBack: false });
    expect(offer('1.1.12', true)).toEqual({ step: -1, sendable: true, noWayBack: true });
  });

  it('says whether the internet or the download is to blame', () => {
    expect(releaseProblemText(new ReleaseError('offline'), de)).toBe(de.update.offline);
    expect(releaseProblemText(new ReleaseError('downloadChanged'), en)).toBe(en.update.damagedDownload);
    expect(releaseProblemText(new TypeError('x'), en)).toBe(en.update.damagedDownload);
  });

  it('has its own sentence for everything that can keep a version from the camera', () => {
    const source = readFileSync(
      new URL('../../../../packages/application/src/update-service.ts', import.meta.url),
      'utf8',
    );
    const kinds = [...new Set(source.match(/'(UPDATE_[A-Z_]+|NO_RECEIVER)'/g))].map((kind) =>
      kind.slice(1, -1),
    );
    expect(kinds.length).toBeGreaterThan(6);
    for (const kind of kinds) expect(Object.keys(de.errors)).toContain(kind);
  });
});

describe('a file in an archive', () => {
  it('is unpacked up to its limit, and refused when it breaks off', () => {
    const plain = new Uint8Array(40_000).map((_, at) => (at * 7) % 251);
    const packed = new Uint8Array(deflateRawSync(plain));
    expect(inflateRaw(packed, plain.length)).toEqual(plain);
    expect(() => inflateRaw(packed, plain.length - 1)).toThrow('too long');
    expect(() => inflateRaw(packed.subarray(0, packed.length - 20), plain.length)).toThrow();
  });
});
