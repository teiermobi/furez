import { BrowserWindow } from 'electron';
import { describeSettings, type Recipe } from '@frs/domain';
import type { Strings } from '../shared/i18n';

/** A printable cheat sheet: one recipe per block, the settings as on the camera menu. */
export async function recipesToPdf(recipes: readonly Recipe[], t: Strings): Promise<Buffer> {
  const window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  });
  try {
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(sheet(recipes, t))}`);
    return await window.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
  } finally {
    window.destroy();
  }
}

const escape = (text: string): string =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );

function sheet(recipes: readonly Recipe[], t: Strings): string {
  const blocks = recipes
    .map((recipe) => {
      const rows = describeSettings(recipe.settings, t)
        .map((row) => `<tr><th>${escape(row.label)}</th><td>${escape(row.value)}</td></tr>`)
        .join('');
      const advice = [
        recipe.advice.iso,
        recipe.advice.exposureCompensation && t.pdf.exposure(recipe.advice.exposureCompensation),
      ]
        .filter(Boolean)
        .map((text) => escape(String(text)))
        .join(', ');
      return `<section><h2>${escape(recipe.name)}</h2><p class="film">${escape(t.values.films[recipe.settings.filmSimulation])}</p>
        <table>${rows}</table>${advice ? `<p class="advice">${advice}</p>` : ''}</section>`;
    })
    .join('');
  return `<!doctype html><html lang="${t.locale}"><head><meta charset="utf-8"><style>
    body { font: 10pt/1.4 "Helvetica Neue", Helvetica, sans-serif; color: #1d1d1b; margin: 0; }
    h1 { font-size: 9pt; font-weight: 500; letter-spacing: 0.3em; margin: 0 0 18pt; color: #6b6b66; }
    section { break-inside: avoid; display: inline-block; width: 48%; margin: 0 1% 18pt; vertical-align: top; }
    h2 { font-size: 15pt; font-weight: 600; margin: 0; }
    .film { margin: 1pt 0 6pt; color: #8a6d1f; }
    table { border-collapse: collapse; width: 100%; }
    th { text-align: left; font-weight: 400; color: #6b6b66; padding: 1.5pt 8pt 1.5pt 0; width: 55%; }
    td { font-variant-numeric: tabular-nums; padding: 1.5pt 0; border-bottom: 0.5pt solid #d8d6cf; }
    .advice { color: #6b6b66; margin: 4pt 0 0; }
  </style></head><body><h1>FUREZ</h1>${blocks}</body></html>`;
}
