import type { de } from './de';

/** The shape of the German texts, with any words in it. */
type Texts<T> = T extends string
  ? string
  : T extends (...args: infer A) => string
    ? (...args: A) => string
    : { readonly [K in keyof T]: Texts<T[K]> };

export type Strings = Texts<typeof de>;
export type Language = 'de' | 'en';

/** German for people who read German, English for everyone else. */
export function languageOf(languageCode: string | null | undefined): Language {
  return languageCode?.toLowerCase().startsWith('de') ? 'de' : 'en';
}
