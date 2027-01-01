/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { deflateSync, inflateSync } from 'node:zlib';
import { LibraryService, MemoryRecipeStore, type CameraBackup } from '@frs/application';
import { DEFAULT_SETTINGS, normalizeSettings, recipeSchema, type RecipeSettings } from '@frs/domain';
import { describe, expect, it } from 'vitest';
import { de } from '../i18n/de';
import { en } from '../i18n/en';
import { languageOf } from '../i18n/strings';
import { cover } from '../look/cover';
import { asLetters, brightnessOf, LEFT, lightFor, reachAt, SEEN, seenAt } from '../look/legible';
import { nameEnd } from '../ui/layout';
import { fromBase64, toBase64 } from './base64';
import { changeRows, kelvin, moment, neutral, rowsOf, signed, valueText } from './describe';
import { approach, clampIndex, DETENT, mixedAt } from './dial';
import { cameraErrorText } from './errors';
import { cameraErrand, cameraPage, stepStates, type FlowInput } from './flow';
import { MemoryFolder } from './folder';
import { fileNameOf, readIncoming } from './importing';
import { reasonText, REASON_CODES, targetText } from './reasons';
import { stepsOf, toValue } from './scale';
import { landing, nearestFirst, nearness, wrap } from './scenes';
import { inDialOrder, starterRecipes } from './starters';
import {
  DEFAULT_PREFERENCES,
  FolderBackupStore,
  FolderJournal,
  FolderRecipeStore,
  FolderTrust,
  PreferenceStore,
} from './stores';
import { zlib } from './zlib';

let counter = 0;
const ids = { uuid: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}` };
const clock = { now: () => new Date(Date.UTC(2026, 11, 29, 10, 0)) };
const library = new LibraryService({ store: new MemoryRecipeStore(), clock, ids });
const settings = (change: Partial<RecipeSettings> = {}): RecipeSettings =>
  normalizeSettings({ ...structuredClone(DEFAULT_SETTINGS), ...change });

describe('the dial', () => {
  it('stays within its names', () => {
    expect([clampIndex(-1, 3), clampIndex(1.4, 3), clampIndex(9, 3), clampIndex(0, 0)]).toEqual([
      0, 1.4, 2, 0,
    ]);
  });

  it('mixes one look into the next without a jump', () => {
    const rows = [
      [0, 10],
      [1, 20],
      [3, 0],
    ];
    // Exactly on a look it is that very one: nothing has to be drawn again.
    expect(mixedAt(rows, 1)).toBe(rows[1]);
    expect(mixedAt(rows, 0.5)).toEqual([0.5, 15]);
    expect(mixedAt(rows, 0.999)[0]).toBeGreaterThan(0.99);
    // Pulled beyond the ends the picture stays.
    expect(mixedAt(rows, -0.4)).toBe(rows[0]);
    expect(mixedAt(rows, 2.4)).toBe(rows[2]);
    expect(mixedAt([], 0)).toEqual([]);
  });

  it('comes to a look softly, whatever the rate of the display, and then stops', () => {
    const aim = [1, 0];
    const at = (rate: number): number[] => {
      let shown = [0, 1];
      for (let frame = 0; frame < rate / 5; frame += 1) shown = approach(shown, aim, 1000 / rate, 120);
      return shown;
    };
    expect(at(60)[0]).toBeCloseTo(at(120)[0]!, 6);
    expect(at(120)[0]).toBeCloseTo(1 - Math.exp(-200 / 120), 6);
    expect(approach([0.9999, 0.0001], aim, 8, 120)).toBe(aim);
    expect(approach(aim, aim, 0, 120)).toBe(aim);
    expect(approach([0, 1], aim, 0, 120)).toEqual([0, 1]);
  });

  it('lets a value come to rest without swinging back', () => {
    expect(DETENT.damping).toBeCloseTo(2 * Math.sqrt(DETENT.stiffness * DETENT.mass));
  });
});

describe('the scenes', () => {
  it('lie in a circle', () => {
    expect([wrap(-1, 7), wrap(0, 7), wrap(7, 7)]).toEqual([6, 0, 0]);
    expect(nearestFirst(['a', 'b', 'c', 'd', 'e'], 0)).toEqual(['a', 'b', 'e', 'c', 'd']);
  });

  it('fade into each other as far as the finger has gone', () => {
    const seen = (centre: number, turn: number) => [0, 1, 2, 3].map((at) => nearness(at, centre, turn, 4));
    expect(seen(1, 0)).toEqual([0, 1, 0, 0]);
    expect(seen(1, 0.25)).toEqual([0, 0.75, 0.25, 0]);
    expect(seen(0, -0.25)).toEqual([0.75, 0, 0, 0.25]);
    expect(seen(3, 1)).toEqual([1, 0, 0, 0]);
  });

  it('come to rest where the finger was going', () => {
    expect([landing(0.1, 0), landing(0.5, 0), landing(-0.5, 0)]).toEqual([0, 1, -1]);
    // A short flick is enough, and one back takes everything back.
    expect([landing(0.1, 3), landing(-0.1, -3)]).toEqual([1, -1]);
    expect([landing(0.7, -3), landing(-0.7, 3)]).toEqual([0, 0]);
  });
});

describe('names on a photo', () => {
  const plain = (level: number) => Uint8Array.from({ length: 400 }, (_, at) => (at % 4 === 3 ? 255 : level));

  it('measures how bright it is behind them, without being fooled by a few lights', () => {
    expect(brightnessOf(plain(0))).toBe(0);
    expect(brightnessOf(plain(255))).toBeCloseTo(1);
    const lamps = plain(20);
    lamps.fill(255, 0, 32);
    expect(brightnessOf(lamps)).toBeCloseTo(brightnessOf(plain(20)));
  });

  it('takes away just as much light as the writing needs', () => {
    expect(lightFor(0)).toBe(1);
    expect(lightFor(brightnessOf(plain(60)))).toBe(1);
    expect(lightFor(0.4)).toBeLessThan(lightFor(0.3));
    for (const brightness of [0.3, 1]) expect(brightness * lightFor(brightness) ** 2.2).toBeCloseTo(LEFT);
  });

  it('knows how far to the right there is writing, and never less than on the way', () => {
    const [short, long] = [nameEnd(5, 402, 1), nameEnd(30, 402, 1)];
    expect(long).toBeCloseTo(0.93);
    const ends = [short, short, short, long, short];
    // The small line under a short name goes further than the name.
    expect(reachAt(ends, 0)).toBe(0.46);
    expect(reachAt(ends, 2)).toBe(0.46);
    expect(reachAt(ends, 3)).toBe(long);
    // Half way it is still written, or already.
    expect(reachAt(ends, 2.5)).toBe(long);
    expect(reachAt(ends, 3.5)).toBe(long);
    let before = reachAt(ends, 0);
    for (let position = 0; position <= 4; position += 0.02) {
      const now = reachAt(ends, position);
      expect(Math.abs(now - before)).toBeLessThan(0.05);
      before = now;
    }
  });

  it('shows the name at the mark, and the others quietly', () => {
    const row = (small: boolean) => [0, 1, 2, 3, 4].map((away) => seenAt(away, small));
    expect(row(false)).toEqual([...SEEN, 0, 0]);
    // A small phone has room for one on each side.
    expect(row(true)).toEqual([1, SEEN[1], 0, 0, 0]);
    // Each is quieter than the one before, and between two places nothing jumps.
    for (let away = 0.02; away < 4; away += 0.02) {
      const less = seenAt(away - 0.02, false) - seenAt(away, false);
      expect(less).toBeGreaterThanOrEqual(0);
      expect(less).toBeLessThan(0.02);
    }
  });

  it('gives an accent as much chalk as its letters need, and gold none', () => {
    const chalk = '#f3ead6';
    const gold = 'rgb(201, 168, 106)';
    const bright = (colour: string) =>
      brightnessOf(Uint8Array.from([...(colour.match(/\d+/g) ?? []).map(Number), 255]));
    expect(asLetters('#c9a86a', chalk)).toBe(gold);
    for (const accent of ['#d8432f', '#e08a3c', '#8fae7c', '#7fa6cf', chalk])
      expect(bright(asLetters(accent, chalk)), accent).toBeGreaterThan(bright(gold) - 0.01);
  });
});

describe('a scale', () => {
  it('counts in its own steps and stops at the ends', () => {
    const tone = { min: -2, max: 4, step: 0.5 };
    expect(stepsOf(tone)).toBe(12);
    expect([-7, 0, 3, 12, 99].map((stop) => toValue(tone, stop))).toEqual([-2, -2, -0.5, 4, 4]);
  });
});

describe('bytes', () => {
  const sample = Uint8Array.from({ length: 70_524 }, (_, index) => (index % 977 === 0 ? index & 0xff : 0));

  it('come back whole from Base64, whatever their number', () => {
    for (const length of [0, 1, 2, 3, 4, 255]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 37) & 0xff);
      expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
      expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    }
    expect(() => fromBase64('abc')).toThrow();
    expect(() => fromBase64('ab*=')).toThrow();
    expect(() => fromBase64('a===')).toThrow();
  });

  it('are packed as zlib packs them, which is what the camera sends', async () => {
    const packed = await zlib.deflate(sample);
    expect([packed[0], packed[1]]).toEqual([0x78, 0x9c]);
    expect(new Uint8Array(inflateSync(packed))).toEqual(sample);
    expect(await zlib.inflate(new Uint8Array(deflateSync(sample, { level: 6 })), sample.length)).toEqual(
      sample,
    );
  });

  it('are refused when they break off, are changed or are too many', async () => {
    const packed = await zlib.deflate(sample);
    await expect(zlib.inflate(packed.slice(0, -5), sample.length)).rejects.toThrow();
    const changed = packed.slice();
    changed[changed.length - 1] = (changed.at(-1)! + 1) & 0xff;
    await expect(zlib.inflate(changed, sample.length)).rejects.toThrow();
    await expect(zlib.inflate(packed, sample.length - 1)).rejects.toThrow();
  });
});

describe('what the app keeps', () => {
  const camera = { model: 'X-E5', firmware: '1.12', serialMasked: '…XE50', serialHash: 'hash' };
  const backup = (id: string, createdAt: string): CameraBackup => ({
    id,
    createdAt,
    reason: 'trial',
    camera,
    settingsFile: new Uint8Array([1, 2, 3]),
    slots: [],
    transport: 'bluetooth',
    wire: new Uint8Array([9, 8]),
  });

  it('keeps recipes and passes over files that are none', async () => {
    const folder = new MemoryFolder();
    const store = new FolderRecipeStore(folder);
    const recipe = library.create({ name: 'Marktplatz' });
    await store.save(recipe);
    folder.files.set('broken.json', '{');
    folder.files.set('note.txt', 'x');
    expect(await store.list()).toEqual([recipe]);
    expect(await store.get(recipe.id)).toEqual(recipe);
    await store.remove(recipe.id);
    expect(await store.list()).toEqual([]);
    await expect(store.remove('../other')).rejects.toThrow('unsafe id');
  });

  it('lists backups newest first and loads only whole ones', async () => {
    const folder = new MemoryFolder();
    const store = new FolderBackupStore(folder);
    const [a, b] = [ids.uuid(), ids.uuid()];
    await store.save(backup(a, '2026-12-29T10:00:00.000Z'));
    await store.save(backup(b, '2026-12-29T11:00:00.000Z'));
    expect((await store.list()).map((entry) => entry.id)).toEqual([b, a]);
    expect(await store.load(a)).toEqual(backup(a, '2026-12-29T10:00:00.000Z'));
    folder.files.set(`${a}.dat`, new Uint8Array([1]));
    expect(await store.load(a)).toBeUndefined();
    expect(await store.load(ids.uuid())).toBeUndefined();
  });

  it('remembers what was interrupted and how far a camera has come', async () => {
    const folder = new MemoryFolder();
    const journal = new FolderJournal(folder);
    const operation = {
      id: 'x',
      kind: 'bluetooth',
      target: 'FS1',
      backupId: 'b',
      startedAt: '',
      camera,
    } as const;
    await journal.begin(operation);
    expect(await new FolderJournal(folder).pending()).toEqual([operation]);
    await journal.finish('x');
    expect(await journal.pending()).toEqual([]);
    const trust = new FolderTrust(folder);
    const entry = {
      serialHash: 'h',
      firmware: '1.12',
      stage: 'returned',
      backupId: 'b',
      at: '',
      live: [3],
    } as const;
    await trust.set([{ ...entry, live: [3] }]);
    expect(await new FolderTrust(folder).get()).toEqual([entry]);
  });

  it('falls back to sensible preferences, value by value', async () => {
    const folder = new MemoryFolder();
    const store = new PreferenceStore(folder);
    expect(await store.get()).toEqual(DEFAULT_PREFERENCES);
    folder.files.set('preferences.json', '{"accent":"purple","photo":"street","lastRecipe":"a"}');
    expect(await store.get()).toEqual({ ...DEFAULT_PREFERENCES, photo: 'street', lastRecipe: 'a' });
  });
});

describe('both languages', () => {
  const shape = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(shape)
      : typeof value === 'object' && value !== null
        ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]))
        : typeof value;
  const texts = (value: unknown): string[] =>
    typeof value === 'string'
      ? [value]
      : typeof value === 'function'
        ? [
            String((value as (...args: unknown[]) => unknown)('A', 2)),
            String((value as (...args: unknown[]) => unknown)(1, 'B')),
          ]
        : Object.values(value as object).flatMap(texts);

  it('say the same things', () => {
    expect(shape(en)).toEqual(shape(de));
  });

  it('leave no text empty and write nothing in capitals but names', () => {
    const known =
      /^(FUREZ|X|E5|ISO|DE|GB|WA|WB|FX|DR\d*|FS\d|USB|SD|AUTO|MENU|OK|DISP|BACK|EIN|AUS|ON|OFF|KOPPLUNG|PAIRING|GNU|WLAN)$/;
    for (const text of [...texts(de), ...texts(en)]) {
      expect(text.trim()).not.toBe('');
      const shouted = (text.match(/\b[A-ZÄÖÜ]{2,}\d*\b/g) ?? []).filter((word) => !known.test(word));
      expect(shouted, text).toEqual([]);
    }
  });

  it('has no German left in the English texts', () => {
    const german = new Set(
      texts(de).filter((text) => / (der|die|das|und|ist|nicht|dein|eine?) /i.test(text)),
    );
    for (const text of texts(en)) {
      expect(german.has(text)).toBe(false);
      expect(text).not.toMatch(/ß|[äöü]/);
    }
  });

  it('are chosen by the language of the phone', () => {
    expect([languageOf('de'), languageOf('de-AT'), languageOf('fr'), languageOf(null)]).toEqual([
      'de',
      'de',
      'en',
      'en',
    ]);
  });
});

describe('a recipe in words', () => {
  it('writes numbers the way the language does', () => {
    expect([signed(1.5, de), signed(-2, de), signed(0, de)]).toEqual(['+1,5', '−2', '0']);
    expect(signed(1.5, en)).toBe('+1.5');
    expect([kelvin(5500, de), kelvin(10000, en)]).toEqual(['5.500 K', '10,000 K']);
  });

  it('shows the rows that apply', () => {
    const idsOf = (change: Partial<RecipeSettings>) => rowsOf(settings(change), de).map((row) => row.id);
    expect(idsOf({})).toContain('color');
    expect(idsOf({})).not.toContain('tint');
    expect(idsOf({ filmSimulation: 'acros' })).toContain('tint');
    expect(idsOf({ filmSimulation: 'acros' })).not.toContain('colorChrome');
    expect(idsOf({ filmSimulation: 'sepia' })).not.toContain('tint');
    expect(idsOf({ dynamicRangePriority: 'weak' })).not.toContain('highlight');
  });

  it('takes one value back to where it was made, and leaves the others', () => {
    const changed = settings({
      filmSimulation: 'velvia',
      highlight: 2,
      grain: { strength: 'strong', size: 'large' },
      whiteBalance: { mode: 'shade', shiftRed: 3, shiftBlue: -2 },
    });
    expect(neutral('highlight', changed)).toEqual({ highlight: DEFAULT_SETTINGS.highlight });
    expect(neutral('film', changed)).toEqual({ filmSimulation: DEFAULT_SETTINGS.filmSimulation });
    expect(neutral('grain', changed)).toEqual({ grain: DEFAULT_SETTINGS.grain });
    expect(neutral('shift', changed).whiteBalance).toMatchObject({
      mode: 'shade',
      shiftRed: 0,
      shiftBlue: 0,
    });
    expect(neutral('whiteBalance', changed).whiteBalance).toMatchObject({ mode: 'auto', shiftRed: 3 });
  });

  it('names values in both languages', () => {
    const change = {
      grain: { strength: 'strong', size: 'large' },
      whiteBalance: { mode: 'kelvin', kelvin: 5200, shiftRed: 2, shiftBlue: -4 },
    } as const;
    const values = (t: typeof de | typeof en) =>
      Object.fromEntries(rowsOf(settings(change), t).map((row) => [row.id, row.value]));
    expect(values(de)).toMatchObject({
      grain: 'Stark, groß',
      whiteBalance: '5.200 K',
      shift: 'R +2  B −4',
    });
    expect(values(en)).toMatchObject({ grain: 'Strong, large', film: 'Provia' });
  });

  it('puts a change into words', () => {
    const rows = changeRows(
      [
        { path: 'filmSimulation', before: 'provia', after: 'acrosYe' },
        { path: 'whiteBalance.shiftRed', before: 0, after: 2 },
        { path: 'whiteBalance.kelvin', before: undefined, after: 5200 },
        { path: 'grain.size', before: 'small', after: 'large' },
        { path: 'colorChrome', before: 'off', after: 'strong' },
      ],
      de,
    );
    expect(rows.map((row) => `${row.label}: ${row.before} → ${row.after}`)).toEqual([
      'Filmsimulation: Provia → Acros\u00a0+\u00a0Ye',
      'WB-Verschiebung Rot: 0 → +2',
      'Farbtemperatur: – → 5.200\u00a0K',
      'Korngröße: Klein → Groß',
      'Color Chrome: Aus → Stark',
    ]);
    expect(valueText('dynamicRange', 'dr200', en)).toBe('DR200');
    expect(valueText('dynamicRangePriority', 'weak', en)).toBe('Weak');
    expect(valueText('whiteBalance.mode', 'shade', en)).toBe('Shade');
  });

  it('writes a moment', () => {
    expect(moment('2026-12-28T12:00:00.000Z', de)).toMatch(/^28\.\u00a0Dezember, \d\d:\d\d$/);
    expect(moment('2026-12-28T12:00:00.000Z', en)).toMatch(/^28\u00a0December, \d\d:\d\d$/);
  });
});

describe('what comes in', () => {
  it('reads a post, and names the lines it could not read', async () => {
    const text = 'City Walk\nFilm Simulation: Classic Chrome\nHighlight: -1\nShadow: strange';
    const read = await readIncoming(library, 'text', '', text, en);
    expect(read.error).toBeUndefined();
    expect(read.preview.recipes[0]?.settings).toMatchObject({
      filmSimulation: 'classicChrome',
      highlight: -1,
    });
    expect(read.unread).toEqual([expect.stringContaining('strange')]);
  });

  it('reads the file the Mac app shares', async () => {
    const [file] = await library.exportRecipes([library.create({ name: 'Marktplatz' })], 'fujirecipe');
    const read = await readIncoming(library, 'file', file!.fileName, file!.content, de);
    expect(read.preview.recipes[0]?.name).toBe('Marktplatz');
    expect(recipeSchema.safeParse(read.preview.recipes[0]).success).toBe(true);
  });

  it('says so in the language of the app when there is nothing in it', async () => {
    expect((await readIncoming(library, 'text', '', 'Hello', en)).error).toBe(en.add.nothingInText);
    expect((await readIncoming(library, 'file', 'x.json', '{"a":1}', de)).error).toBe(de.add.nothingInFile);
    expect((await readIncoming(library, 'file', 'x', 'x'.repeat(2_000_001), de)).error).toBe(
      de.add.nothingInFile,
    );
  });

  it('knows the name of an opened file', () => {
    expect(fileNameOf('file:///data/Documents/Inbox/City%20by%20Day.fujirecipe')).toBe(
      'City by Day.fujirecipe',
    );
    expect(fileNameOf('file:///data/50%.fujirecipe?x')).toBe('50%.fujirecipe');
    expect(fileNameOf('')).toBe('');
  });
});

describe('the start', () => {
  it('has three recipes in the language of the person, the first one first', () => {
    const recipes = starterRecipes(library, en);
    expect(inDialOrder([...recipes].reverse()).map((recipe) => recipe.name)).toEqual([
      'City by Day',
      'Soft Portrait',
      'Clear Black',
    ]);
    for (const recipe of recipes) expect(recipeSchema.safeParse(recipe).success).toBe(true);
  });
});

describe('the camera page', () => {
  const nothing: FlowInput = {
    available: true,
    overview: undefined,
    interrupted: false,
    work: undefined,
    trialReturned: false,
    trialPassed: false,
    paired: false,
    photos: false,
  };
  const at = (
    stage: 'none' | 'returned' | 'confirmed' | undefined,
    reconnected = true,
  ): FlowInput['overview'] => ({
    state: { power: 'on', camera: { model: 'X-E5', firmware: '1.12' } },
    stage,
    reconnected,
    pending: undefined,
    busy: false,
  });

  it('goes through the trial step by step, and none can be left out', () => {
    expect(cameraPage({ ...nothing, available: false })).toBe('unavailable');
    expect(cameraPage(nothing)).toBe('start');
    expect(cameraPage({ ...nothing, work: 'connect' })).toBe('pairing');
    expect(cameraPage({ ...nothing, overview: at('none') })).toBe('trial');
    expect(cameraPage({ ...nothing, overview: at('returned', false), trialReturned: true })).toBe(
      'switchOff',
    );
    expect(cameraPage({ ...nothing, trialReturned: true, paired: true })).toBe('switchOn');
    expect(cameraPage({ ...nothing, overview: at('returned') })).toBe('compare');
    expect(cameraPage({ ...nothing, overview: at('confirmed') })).toBe('ready');
    // The phone is on the camera's Wi-Fi: no page may offer a transfer now.
    expect(cameraPage({ ...nothing, overview: at('confirmed'), photos: true })).toBe('photos');
  });

  it('shows the places of a camera that connected by itself before it was asked for them', () => {
    const met = { ...nothing, paired: true, overview: at(undefined) };
    expect(cameraPage({ ...met, trialPassed: true })).toBe('ready');
    expect(cameraPage(met)).toBe('start');
    expect(cameraPage({ ...met, trialPassed: true, trialReturned: true })).toBe('start');
    expect(cameraPage({ ...met, interrupted: true })).toBe('interrupted');
  });

  it('asks a camera that is there by itself, one thing after the other', () => {
    const idle = { interrupted: false, work: undefined, failed: false, read: false } as const;
    expect(cameraErrand({ ...idle, overview: undefined })).toBeUndefined();
    expect(cameraErrand({ ...idle, overview: at(undefined) })).toBe('meet');
    expect(cameraErrand({ ...idle, overview: at('confirmed') })).toBe('read');
    expect(cameraErrand({ ...idle, overview: at('confirmed'), read: true })).toBeUndefined();
    // The trial is written to the camera: that takes a yes. The look after off and on does not.
    expect(cameraErrand({ ...idle, overview: at('none') })).toBeUndefined();
    expect(cameraErrand({ ...idle, overview: at('returned', false) })).toBeUndefined();
    expect(cameraErrand({ ...idle, overview: at('returned') })).toBe('compare');
    for (const way of [{ interrupted: true }, { failed: true }, { work: 'read' }] as const) {
      expect(cameraErrand({ ...idle, ...way, overview: at('confirmed') })).toBeUndefined();
    }
  });

  it('leads to KOPPLUNG only as long as the camera does not know the phone', () => {
    expect(cameraPage({ ...nothing, paired: true, work: 'connect' })).toBe('start');
    expect(cameraPage({ ...nothing, trialReturned: true })).toBe('start');
  });

  it('puts an interrupted transfer before everything else', () => {
    expect(cameraPage({ ...nothing, interrupted: true })).toBe('interrupted');
    expect(cameraPage({ ...nothing, interrupted: true, overview: at('confirmed') })).toBe('interrupted');
    expect(cameraPage({ ...nothing, interrupted: true, overview: at('none'), work: 'trial' })).toBe('trial');
  });

  it('shows how far a transfer has come', () => {
    expect(stepStates(undefined, false)).toEqual({ backup: 'now', write: 'next', verify: 'next' });
    expect(stepStates('write', false)).toEqual({ backup: 'done', write: 'now', verify: 'next' });
    expect(stepStates('verify', true)).toEqual({ backup: 'done', write: 'done', verify: 'done' });
  });

  it('says what to do when pairing fails, in the words FujiBridgeCore gives it', () => {
    const source = readFileSync(
      new URL(
        '../../../../packages/bridge-swift/Sources/FujiBridgeCore/Bluetooth/BluetoothSession.swift',
        import.meta.url,
      ),
      'utf8',
    );
    for (const [words, text] of [
      ['noch nicht an', de.errors.PAIRING_REFUSED],
      ['kennen sich nicht mehr', de.errors.PAIRING_LOST],
      ['sechs Ziffern', de.errors.PAIRING_DIGITS],
    ] as const) {
      expect(source).toContain(words);
      expect(cameraErrorText({ kind: 'PAIRING_FAILED', message: `… ${words} …` }, de)).toBe(text);
    }
    expect(cameraErrorText({ kind: 'PAIRING_FAILED', message: 'x' }, de)).toBe(de.errors.PAIRING_FAILED);
  });

  it('explains every failure, and keeps reasons in either language', () => {
    expect(cameraErrorText({ kind: 'CAMERA_BUSY', message: 'x' }, de)).toBe(de.errors.CAMERA_BUSY);
    expect(cameraErrorText({ kind: 'PTP_ERROR', message: 'x' }, en)).toBe(en.errors.OTHER);
    expect(reasonText(REASON_CODES.write('FS2'), de)).toBe('Vor FS2');
    expect(reasonText('trial', en)).toBe('Before the trial');
    expect(reasonText(REASON_CODES.update, de)).toBe('Vor dem Aktualisieren');
    expect(reasonText('old text', en)).toBe('old text');
    expect(['Bluetooth-Probe', 'Backup', 'FS1'].map((target) => targetText(target, en))).toEqual([
      'Trial',
      'Backup',
      'FS1',
    ]);
  });
});

describe('a photo in its frame', () => {
  it('fills it and keeps the focus in view', () => {
    const tall = cover({ width: 2400, height: 1600 }, { width: 390, height: 844 }, { x: 0.25, y: 0.5 });
    expect(tall.height).toBeCloseTo(844);
    expect(tall.x).toBeLessThanOrEqual(0);
    expect(tall.x + tall.width).toBeGreaterThanOrEqual(390);
    expect(tall.x + tall.width * 0.25).toBeCloseTo(195, 0);
    const edge = cover({ width: 2400, height: 1600 }, { width: 390, height: 844 }, { x: 0, y: 0.5 });
    expect(edge.x).toBe(0);
    expect(cover({ width: 0, height: 0 }, { width: 10, height: 10 })).toEqual({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
  });
});
