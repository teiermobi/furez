import { readFileSync } from 'node:fs';
import path from 'node:path';
import { recipeFromLook } from '@frs/domain';
import { describe, expect, it } from 'vitest';
import { say, TABLES } from './index';
import { isGerman, literalsOf, ROOT, sourcesIn } from './test-support';

const english = (text: string): string => say(text, TABLES.en);

describe('say', () => {
  it('leaves German as it is, and what it does not know', () => {
    expect(say('Keine Kamera verbunden.', TABLES.de)).toBe('Keine Kamera verbunden.');
    expect(english('/Volumes/EOS')).toBe('/Volumes/EOS');
    expect(english('')).toBe('');
  });

  it('finds a sentence, with or without values in it', () => {
    expect(english('Keine Kamera verbunden.')).toBe('No camera connected.');
    expect(english('C3 konnte nicht gelesen werden.')).toBe('C3 could not be read.');
    expect(english('Stück 7 statt 5')).toBe('Piece 7 instead of 5');
  });

  it('goes into a sentence inside a sentence', () => {
    expect(english('Unerwartete Daten von der Kamera: PTP-Antwort mit 4 Bytes ist zu kurz')).toBe(
      'Unexpected data from the camera: A PTP answer of 4 bytes is too short',
    );
    expect(english('Die Übertragung über Bluetooth ist gescheitert. Datei zu groß.')).toBe(
      'The transfer over Bluetooth failed. file too large.',
    );
  });

  it('gives dates, numbers and lists in the way of the language', () => {
    expect(english('Vor dem Zurückspielen des Backups vom 28.12.2026, 21:14')).toBe(
      'Before restoring the backup of 28 December 2026, 21:14',
    );
    expect(english('Helligkeit im Schnitt 64 % → Belichtungskorrektur +1/3.')).toBe(
      'Average brightness 64% → exposure compensation +1/3.',
    );
    expect(english('Deutliche Schatten: −1,5')).toBe('Deutliche Schatten: −1.5');
  });
});

/** Details for the log, texts the app hands in itself (see `untitled`, `duplicate` and `exportRecipes`), protocol. */
const NOT_SHOWN = [
  /^(Offset|Einstellungsdatei passt nicht|Prüfsumme der|Abweichend nach dem Lesen|Zurückgelesenes Backup)/,
  /^(Slot 7 gibt es nicht|Datei von 7, Tabelle für 7|7 statt 7 Bytes|Wert 7 passt nicht in ein Byte)$/,
  /^Teil mit 7 Bytes ab 7 passt nicht in 7 Bytes$/,
  /^(nicht entpackbar|Die Kamera hat 7 = 7 abgelehnt \(7\)\.)$/,
  /^(Neues Rezept|7 \(Kopie\)|rezepte|Von 7)$/,
  // The words between two firmware versions; there is only one.
  /^oder$/,
  // The camera's own name for its USB mode is read as a value, not shown.
  /^(nicht USB RAW CONV\.\/BACKUP RESTORE|unbekannt \(7\))$/,
  // The sign of a quotation inside a longer text.
  /^„(7“)?$/,
  // Names of camera properties for the command line of the helper; what the app itself could ask wrongly.
  /^(USB-Modus|Slot-Wähler|Objektivname und -seriennr\.|Bildgröße|Bildqualität|DR-Priorität|Hautglättung)$/,
  /^(Kein gültiges JSON|Keine JSON-RPC-2\.0-Anfrage|0x%X…Ende|Datei 7)$/,
];

const untranslated = (texts: readonly string[]): string[] =>
  texts.filter(
    (text) => isGerman(text) && isGerman(english(text)) && !NOT_SHOWN.some((pattern) => pattern.test(text)),
  );
/** A template of the sources with a value in every gap. */
const filled = (text: string): string => text.replace(/⟦\d⟧/g, '7');

describe('what the packages say', () => {
  it('is in the table: the use cases', () => {
    const texts = sourcesIn('packages/application/src')
      .filter((file) => !file.endsWith('seed.ts'))
      .flatMap(literalsOf)
      .map(({ text }) => filled(text));
    expect(untranslated(texts)).toEqual([]);
  });

  it('is in the table: the recipe formats', () => {
    const texts = ['codec', 'io', 'recipe']
      .flatMap((folder) => sourcesIn(`packages/domain/src/${folder}`))
      .filter((file) => !file.endsWith('labels.ts'))
      .flatMap(literalsOf)
      .map(({ text }) => filled(text));
    expect(untranslated(texts)).toEqual([]);
  });

  it('is in the table: every reason for a recipe from photos', () => {
    const left = new Set<string>();
    const kinds = new Set<string>();
    let seed = 7;
    const random = (from: number, to: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return from + (seed / 2_147_483_647) * (to - from);
    };
    for (let run = 0; run < 4000; run += 1) {
      const grey = run % 4 === 0;
      const { name, reasons, advice } = recipeFromLook({
        meanLuma: random(0.1, 0.9),
        p02: random(0, 0.3),
        p50: 0.5,
        p98: random(0.5, 1),
        shadowShare: random(0, 0.3),
        highlightShare: random(0, 0.15),
        meanChroma: grey ? 0 : random(0, 0.5),
        p90Chroma: grey ? 0 : random(0.1, 0.8),
        warmth: random(-0.15, 0.15),
        tint: random(-0.08, 0.08),
        splitTone: random(-0.2, 0.1),
        texture: random(0, 0.1),
        blueShare: random(0, 0.15),
        samples: 1,
      });
      for (const reason of reasons) kinds.add(reason.replace(/[+−]?\d+(,\d+)?/g, '#'));
      for (const text of untranslated([name, ...reasons, advice.exposureCompensation ?? ''])) left.add(text);
    }
    expect(kinds.size).toBeGreaterThan(80);
    expect([...left]).toEqual([]);
  });

  it('is in the table: the camera helper', () => {
    const texts = ['FujiBridgeCore', 'FujiBridgeCLI/ImageCapture', 'FujiBridgeBluetooth']
      .flatMap((folder) => sourcesIn(`packages/bridge-swift/Sources/${folder}`, /\.swift$/))
      .flatMap(swiftTexts);
    expect(texts.length).toBeGreaterThan(40);
    expect(untranslated(texts)).toEqual([]);
  });
});

/** The strings of a Swift file with a value in every gap; wrong parameters only ever come from the app itself. */
function swiftTexts(file: string): string[] {
  const source = readFileSync(path.join(ROOT, path.relative(ROOT, file)), 'utf8')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/"\s*\+\s*"/g, '')
    .replace(/invalid(Params|Map)\("[^\n]*/g, '');
  return [...source.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map(([, text = '']) =>
    text
      .replace(/\\\(FujiUSBMode\.rawConversionBackupRestore\.label\)/g, 'USB RAW CONV./BACKUP RESTORE')
      .replace(/\\\((?:[^()]|\([^()]*\))*\)|0x%04X/g, '7'),
  );
}
