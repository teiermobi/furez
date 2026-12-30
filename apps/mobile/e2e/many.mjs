/* Forty recipes out of one, for the parts of the walk that need a long row: node e2e/many.mjs <file.fujirecipe> */
import { readFileSync } from 'node:fs';

const FILMS = ['provia', 'velvia', 'astia', 'classicChrome', 'classicNeg', 'nostalgicNeg', 'eterna', 'acros'];
const file = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8'));
const [one] = file.recipes;
const recipes = Array.from({ length: 40 }, (_, at) => ({
  ...one,
  id: one.id.slice(0, -2) + String(at + 1).padStart(2, '0'),
  name: `Sample ${String(at + 1).padStart(2, '0')}`,
  settings: {
    ...one.settings,
    filmSimulation: FILMS[at % FILMS.length],
    shadow: (at % 5) - 1,
    color: at % 4,
  },
}));
console.log(JSON.stringify({ ...file, recipes }));
