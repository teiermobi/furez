import { de } from './de';
import type { Strings } from './strings';

/*
 * The use cases, the recipe formats and the camera helper speak German, and what they say is also stored that way
 * (the reason of a backup, say). `say` gives such a sentence in the language of the window: it finds it in the German
 * table and takes the text of the same key. What is not in the table stays as it is: a name, a path, macOS's words.
 */

type Template = (...values: string[]) => string;
interface Entry {
  pattern: RegExp;
  weight: number;
  path: readonly string[];
}

const OPEN = '\u0001';
const CLOSE = '\u0002';
const MARK = new RegExp(`${OPEN}(\\d)${CLOSE}`);

/** "28.12.2026, 21:14", as the use cases write a date into a sentence. */
const GERMAN_DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:, (\d{2}:\d{2}))?$/;
/** "−1,5", "+2", "64 %" */
const GERMAN_NUMBER = /^([+−-]?\d+)(?:,(\d+))?( %)?$/;
/** "Schärfe, Klarheit und Körnung" */
const GERMAN_LIST = /, | und /;

const sentences = new Map<string, readonly string[]>();
const templates: Entry[] = [];

function collect(node: unknown, path: readonly string[]): void {
  if (typeof node === 'string') {
    if (!sentences.has(node)) sentences.set(node, path);
  } else if (typeof node === 'function') {
    const template = node as Template;
    const text = template(
      ...Array.from({ length: template.length }, (_, index) => `${OPEN}${index}${CLOSE}`),
    );
    // Odd parts are the numbers of the gaps, in the order of the German sentence.
    const parts = text.split(MARK);
    const pattern = parts
      .map((part, index) => (index % 2 ? `(?<v${part}>.+?)` : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('');
    const weight = parts.reduce((sum, part, index) => sum + (index % 2 ? 0 : part.length), 0);
    templates.push({ pattern: new RegExp(`^${pattern}$`, 's'), weight, path });
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) collect(value, [...path, key]);
  }
}
collect(de.messages, ['messages']);
collect(de.values.settings, ['values', 'settings']);
collect(de.values.films, ['values', 'films']);
// The sentence that says the most is tried first.
templates.sort((a, b) => b.weight - a.weight);

const at = (t: Strings, path: readonly string[]): unknown =>
  path.reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], t);

/** A German sentence of the app in the language of `t`. */
export function say(text: string, t: Strings): string {
  if (t.locale === de.locale) return text;
  const known = sentences.get(text);
  if (known) return at(t, known) as string;
  const date = GERMAN_DATE.exec(text);
  if (date) return dateOf(date, t);
  for (const { pattern, path } of templates) {
    const groups = pattern.exec(text)?.groups;
    if (!groups) continue;
    const values = Object.keys(groups)
      .sort()
      .map((key) => part(groups[key] ?? '', t));
    return (at(t, path) as Template)(...values);
  }
  return text;
}

/** What stands inside a sentence: a sentence of its own, a list of settings, or something to leave alone. */
function part(text: string, t: Strings): string {
  const whole = say(text, t);
  if (whole !== text) return whole;
  const number = GERMAN_NUMBER.exec(text);
  if (number) return [number[1], number[2] && `.${number[2]}`, number[3] && '%'].join('');
  const items = text.split(GERMAN_LIST);
  if (items.length < 2 || !items.every((item) => sentences.has(item))) return text;
  return new Intl.ListFormat(t.locale).format(items.map((item) => say(item, t)));
}

function dateOf([, day, month, year, time]: RegExpExecArray, t: Strings): string {
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  const words = date.toLocaleDateString(t.locale, { day: 'numeric', month: 'long', year: 'numeric' });
  return time === undefined ? words : `${words}, ${time}`;
}
