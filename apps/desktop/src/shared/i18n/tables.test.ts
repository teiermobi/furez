import { describe, expect, it } from 'vitest';
import { de } from './de';
import { en } from './en';
import { resolveLanguage } from './index';
import { textsOf, written, type Text } from './test-support';

const german = new Map(textsOf(de));
const english = new Map(textsOf(en));
const pairs = [...german].map(([key, text]) => ({ key, de: text, en: english.get(key) ?? '' }));
/** The keys whose texts do not pass, which reads better than the first one of them. */
const failing = (wrong: (pair: (typeof pairs)[number]) => boolean): string[] =>
  pairs.filter(wrong).map(({ key }) => key);

const gapsIn = (text: string): string => [...new Set(text.match(/⟦\d⟧/g))].sort().join();
/** Whether a text reads differently for one and for several, at its value `index`. */
function counts(text: Text, index: number): boolean {
  const withCount = (count: number): string => {
    const values: unknown[] = [];
    values[index] = count;
    return written(text, values).replaceAll(String(count), '#');
  };
  try {
    return withCount(1) !== withCount(7);
  } catch {
    // It takes a word there, not a number.
    return false;
  }
}

describe('the two tables', () => {
  it('have the same texts, none of them empty', () => {
    expect([...english.keys()].sort()).toEqual([...german.keys()].sort());
    expect(failing((pair) => [pair.de, pair.en].some((text) => written(text).trim() === ''))).toEqual([]);
    expect(failing((pair) => [pair.de, pair.en].some((text) => /^\s|\s$/.test(written(text))))).toEqual([]);
  });

  it('take the same values and use every one of them', () => {
    expect(failing((pair) => typeof pair.de !== typeof pair.en)).toEqual([]);
    expect(failing((pair) => pair.de.length !== pair.en.length && typeof pair.de === 'function')).toEqual([]);
    expect(failing((pair) => gapsIn(written(pair.de)) !== gapsIn(written(pair.en)))).toEqual([]);
    const unused = ({ de: text }: (typeof pairs)[number]): boolean =>
      typeof text === 'function' && gapsIn(written(text)).split(',').length !== text.length;
    expect(failing(unused)).toEqual([]);
  });

  it('tell one from several in both languages', () => {
    const plural = (text: Text): string =>
      typeof text === 'string'
        ? ''
        : Array.from({ length: text.length }, (_, index) => (counts(text, index) ? index : '')).join();
    expect(failing((pair) => plural(pair.de) !== plural(pair.en))).toEqual([]);
    expect(pairs.filter((pair) => /\d/.test(plural(pair.en))).length).toBeGreaterThan(5);
  });

  it('set the same number of parts apart', () => {
    const marks = (text: Text): number => written(text).split('*').length;
    expect(failing((pair) => marks(pair.de) !== marks(pair.en))).toEqual([]);
    expect(failing((pair) => marks(pair.de) % 2 === 0)).toEqual([]);
  });

  it('use the quotation marks of their language', () => {
    expect(failing((pair) => /[”"]/.test(written(pair.de)))).toEqual([]);
    expect(failing((pair) => /[„"]/.test(written(pair.en)))).toEqual([]);
  });
});

describe('the language of the app', () => {
  it('follows the Mac until one is chosen', () => {
    expect(resolveLanguage('system', ['de-AT', 'en-GB'])).toBe('de');
    expect(resolveLanguage('system', ['en-GB', 'de-DE'])).toBe('en');
    expect(resolveLanguage('system', ['fr-FR', 'de-DE'])).toBe('en');
    expect(resolveLanguage('system', [])).toBe('en');
    expect(resolveLanguage('de', ['en-GB'])).toBe('de');
    expect(resolveLanguage('en', ['de-DE'])).toBe('en');
  });
});
