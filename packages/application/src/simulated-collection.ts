import type { OpenUrl } from './download';

/** For the simulators: at the address of the collection lies the file the app brought along, with one recipe more. */
export function simulatedRepository(file: { recipes: readonly object[] }): OpenUrl {
  const [first] = file.recipes;
  const more = { ...first, id: 'first-snow', name: { de: 'Erster Schnee', en: 'First Snow' } };
  const bytes = new TextEncoder().encode(JSON.stringify({ ...file, recipes: [more, ...file.recipes] }));
  return () => {
    let given = false;
    const read = () => {
      const answer = given ? { done: true } : { done: false, value: bytes };
      given = true;
      return Promise.resolve(answer);
    };
    return Promise.resolve({ ok: true, body: { getReader: () => ({ read }) } });
  };
}
