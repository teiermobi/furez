import { describe, expect, it } from 'vitest';
import file from '../../../camera/x-e5/changes.json';
import { InterfaceNews, simulatedChanges, type InterfaceMemory } from './interface-news';
import {
  InterfaceReleases,
  ReleaseError,
  type InterfaceRelease,
  type ReleaseSource,
} from './interface-release';

const HOUR = 60 * 60 * 1000;

function setup(memory: InterfaceMemory = {}) {
  const kept = { memory };
  const asked: string[] = [];
  const github = { version: '1.2.1' as string | undefined, down: false, noChanges: false };
  let now = Date.parse('2026-12-31T08:00:00Z');
  let changed = 0;
  const releases: ReleaseSource = {
    newest: () => {
      asked.push('newest');
      if (github.down) return Promise.reject(new ReleaseError('offline'));
      const { version } = github;
      const release = version && { version, url: 'https://github.com/', size: 1, sha256: 'a'.repeat(64) };
      return Promise.resolve(release as InterfaceRelease | undefined);
    },
    changes: (version) => {
      asked.push(`changes ${version}`);
      if (github.noChanges) return Promise.reject(new ReleaseError('noAnswer'));
      return Promise.resolve(simulatedChanges(file, version));
    },
    download: () => Promise.reject(new Error('not here')),
  };
  const news = new InterfaceNews({
    releases,
    store: {
      get: () => Promise.resolve(kept.memory),
      set: (next) => Promise.resolve((kept.memory = next)),
    },
    clock: { now: () => new Date(now) },
    bundled: file,
    changed: () => changed++,
  });
  const wait = (hours: number): void => {
    now += hours * HOUR;
  };
  return { news, kept, asked, github, wait, changes: () => changed };
}

const on = (version: string): InterfaceMemory => ({ installed: { version, at: '2026-12-30T10:00:00Z' } });

describe('a new version for the camera', () => {
  it('is told with everything it brings, until it is on the camera', async () => {
    const { news, github } = setup(on('1.1.12'));
    expect(await news.view()).toMatchObject({ version: null, fresh: false, changes: [] });
    await news.lookOnceADay();
    const told = await news.view();
    expect(told).toMatchObject({ version: '1.2.1', fresh: true, installed: '1.1.12', newest: '1.2.1' });
    expect(told.changes.map(({ version }) => version)).toEqual(['1.2.1', '1.2.0']);
    // Seen, but not on the camera yet: the mark goes, the version stays.
    await news.see('1.2.1');
    expect(await news.view()).toMatchObject({ version: '1.2.1', fresh: false });
    await news.onCamera('1.2.0');
    expect((await news.view()).changes.map(({ version }) => version)).toEqual(['1.2.1']);
    await news.onCamera('1.2.1');
    expect(await news.view()).toMatchObject({ version: null, fresh: false, installed: '1.2.1' });
    github.version = '1.2.2';
    await news.look();
    expect(await news.view()).toMatchObject({ version: '1.2.2', fresh: true });
  });

  it('is none for whoever has just got the app, but the one after it is', async () => {
    const { news, github } = setup();
    await news.look();
    expect(await news.view()).toMatchObject({ version: null, newest: '1.2.1', installed: null });
    github.version = '1.2.2';
    await news.look();
    const told = await news.view();
    expect(told).toMatchObject({ version: '1.2.2', fresh: true });
    expect(told.changes.map(({ version }) => version)).toEqual(['1.2.2']);
    await news.see('1.2.2');
    expect((await news.view()).version).toBeNull();
    // Once the camera says that it is older, there is something to tell again.
    await news.onCamera('1.2.0');
    expect(await news.view()).toMatchObject({ version: '1.2.2', fresh: false });
    await news.forgetCamera();
    expect(await news.view()).toMatchObject({ version: null, installed: null });
  });

  it('can also come with the app itself', async () => {
    const { news } = setup(on('1.1.12'));
    const told = await news.view('1.2.0');
    expect(told).toMatchObject({ version: '1.2.0', fresh: true });
    expect(told.changes.map(({ version }) => version)).toEqual(['1.2.0']);
    await news.look();
    expect((await news.view('1.2.0')).version).toBe('1.2.1');
    expect((await news.view('1.3.0')).version).toBe('1.3.0');
  });

  it('is told without a list when that cannot be loaded, and gets it with the next look', async () => {
    const { news, github, asked } = setup(on('1.2.0'));
    github.noChanges = true;
    await news.look();
    expect(await news.view()).toMatchObject({ version: '1.2.1', changes: [] });
    github.noChanges = false;
    await news.look();
    expect((await news.view()).changes).toHaveLength(1);
    await news.look();
    expect(asked.filter((what) => what === 'changes 1.2.1')).toHaveLength(2);
  });
});

describe('looking for it', () => {
  it('happens once a day by itself, and an hour later without a network', async () => {
    const { news, asked, github, wait, changes } = setup(on('1.2.0'));
    const looks = () => asked.filter((what) => what === 'newest').length;
    github.down = true;
    await news.lookOnceADay();
    await news.lookOnceADay();
    expect([looks(), changes()]).toEqual([1, 0]);
    wait(1);
    github.down = false;
    await news.lookOnceADay();
    expect([looks(), changes()]).toEqual([2, 1]);
    wait(23);
    await news.lookOnceADay();
    expect(looks()).toBe(2);
    wait(1);
    await news.lookOnceADay();
    expect(looks()).toBe(3);
  });

  it('says what is wrong only to somebody who asked, and keeps what it knew', async () => {
    const { news, github } = setup(on('1.2.0'));
    await news.look();
    github.down = true;
    await expect(news.look()).rejects.toThrow('Keine Verbindung');
    github.down = false;
    github.version = undefined;
    await news.look();
    expect((await news.view()).version).toBe('1.2.1');
    await expect(setup().news.download()).rejects.toThrow(ReleaseError);
  });

  it('reads the list that belongs to the version, and tells nothing about anybody', async () => {
    const seen: unknown[] = [];
    const releases = new InterfaceReleases(
      (url, init) => {
        seen.push(url, init.headers, init.credentials);
        return Promise.resolve({ ok: false, status: 404, body: null });
      },
      (bytes) => bytes,
    );
    await expect(releases.changes('1.2.1')).rejects.toThrow('antwortet gerade nicht');
    expect(seen).toEqual([
      'https://raw.githubusercontent.com/teiermobi/furez/xe5-furez-1.2.1/camera/x-e5/changes.json',
      { 'User-Agent': 'FUREZ', Accept: 'application/json', 'Accept-Language': '*' },
      'omit',
    ]);
  });
});
