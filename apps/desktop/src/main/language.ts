import { app, systemPreferences } from 'electron';
import { resolveLanguage, type Language, type LanguageChoice } from '../shared/i18n';

const MAC_KEY = 'AppleLanguages';

/** The language the app speaks for a choice in the settings; "system" asks the Mac. */
export function languageFor(choice: LanguageChoice): Language {
  const live: unknown = systemPreferences.getUserDefault(MAC_KEY, 'array');
  const codes = Array.isArray(live) ? live.filter((code) => typeof code === 'string') : [];
  return resolveLanguage(choice, codes.length > 0 ? codes : app.getPreferredSystemLanguages());
}

/**
 * macOS writes the buttons of its own save and open panels in the language the app was started in. It learns the
 * choice here, the same way as from the languages per app in System Settings, and follows from the next start.
 */
export function tellMac(choice: LanguageChoice): void {
  if (choice === 'system') systemPreferences.removeUserDefault(MAC_KEY);
  else systemPreferences.setUserDefault(MAC_KEY, 'array', [choice]);
}
