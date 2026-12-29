import type { de } from './de';

/** The shape of the German texts, with any words in it. */
type Texts<T> = T extends string
  ? string
  : T extends (...args: infer A) => string
    ? (...args: A) => string
    : { readonly [K in keyof T]: Texts<T[K]> };

export type Strings = Texts<typeof de>;
export type Language = 'de' | 'en';

/** What a person can choose: the language of the Mac, or one of the two. */
export const LANGUAGE_CHOICES = ['system', 'de', 'en'] as const;
export type LanguageChoice = (typeof LANGUAGE_CHOICES)[number];

/** German for people who read German, English for everyone else. */
export function languageOf(languageCode: string | null | undefined): Language {
  return languageCode?.toLowerCase().startsWith('de') ? 'de' : 'en';
}

/** The language of the app: the one chosen, else the first one the Mac prefers. */
export function resolveLanguage(choice: LanguageChoice, preferred: readonly string[]): Language {
  return choice === 'de' || choice === 'en' ? choice : languageOf(preferred[0]);
}
