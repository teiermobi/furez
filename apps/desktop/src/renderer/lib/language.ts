import { create } from 'zustand';
import { TABLES, type Language, type Strings } from '../../shared/i18n';

/*
 * The language of the window. Main decides it (the settings, or the Mac) and says so before the first picture and on
 * every change; everything that shows text reads it from here, so a change is seen at once.
 */
const useSpoken = create<{ language: Language }>(() => ({ language: 'en' }));

export function speak(language: Language): void {
  document.documentElement.lang = language;
  useSpoken.setState({ language });
}

/** For words that come from elsewhere in both languages. */
export function useLanguage(): Language {
  return useSpoken((state) => state.language);
}

/** The texts for a component; it is drawn again when the language changes. */
export function useStrings(): Strings {
  return TABLES[useLanguage()];
}

/** The texts for code that runs once, after a click or an answer from main. */
export function strings(): Strings {
  return TABLES[useSpoken.getState().language];
}
