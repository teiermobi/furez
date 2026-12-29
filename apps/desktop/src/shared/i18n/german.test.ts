import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isGerman, literalsOf, ROOT, sourcesIn } from './test-support';

/*
 * German belongs into the German table and nowhere else: a text left in a view, a dialog or the menu would stay German
 * in the English app. Comments are not looked at.
 */

const TABLE = /i18n\/de(\.messages)?\.ts$/;

/** Not for people, or the same in every language: files and folders that are found again under their name. */
const ALLOWED: readonly [file: string, text: string][] = [
  ['apps/desktop/src/main/main.ts', 'rezepte'],
  ['apps/desktop/src/main/main.ts', 'Aufnahmen'],
  ['apps/desktop/src/main/interface/packages.ts', '.neu-⟦0⟧-⟦1⟧-⟦2⟧'],
];

describe('German text outside the German table', () => {
  it('is not in the sources of the app', () => {
    const files = [...sourcesIn('apps/desktop/src'), path.join(ROOT, 'apps/desktop/forge.config.mts')];
    expect(files.length).toBeGreaterThan(80);
    const left = files
      .filter((file) => !TABLE.test(file))
      .flatMap(literalsOf)
      // The style sheet of the PDF names a font, and the attribute for the language is a German word.
      .filter(({ text }) => isGerman(text.replace(/<style>.*<\/style>| lang=/g, '')))
      .filter(({ file, text }) => !ALLOWED.some(([where, what]) => file === where && text === what))
      .map(({ file, line, text }) => `${file}:${line} ${text}`);
    expect(left).toEqual([]);
  });

  it('would be noticed', () => {
    for (const text of ['Neu lesen', 'Abbrechen', 'Größe', '„Name“', 'Karte auswerfen', 'Rezept nach C3'])
      expect(isGerman(text), text).toBe(true);
    for (const text of [
      'Read again',
      'Cancel',
      'Transfer to C3',
      'library.fromSlot',
      'flex min-w-0 flex-col',
    ])
      expect(isGerman(text), text).toBe(false);
  });
});
