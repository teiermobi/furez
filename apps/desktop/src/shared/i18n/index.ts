import { de } from './de';
import { en } from './en';
import type { Language, Strings } from './strings';

export { say } from './say';
export {
  LANGUAGE_CHOICES,
  resolveLanguage,
  type Language,
  type LanguageChoice,
  type Strings,
} from './strings';

/** Every text of the app, by language. */
export const TABLES: Readonly<Record<Language, Strings>> = { de, en };

/** The sentences the main process puts into its errors; the window gives them in its language with `say`. */
export const messages = de.messages;
