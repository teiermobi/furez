/*
 * Collects what others contributed to the app, with their licence texts, for the page "Thanks and licences".
 *
 *   npx expo export --platform ios --source-maps --output-dir <folder>
 *   node scripts/licences.mjs <folder> ios/Pods
 *
 * JavaScript: every package that is really in the bundle. Native: every pod CocoaPods put into the app. By hand, in
 * licences/: the fonts, and libraries that arrive inside prebuilt ones.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [exported, pods] = process.argv.slice(2);
if (!exported || !pods) throw new Error('usage: licences.mjs <export folder> <Pods folder>');

const found = new Map();
const LICENCE_FILE = /^(licen[cs]e|copying)(\.(md|txt|markdown))?$/i;
/** Packages of the repository itself. */
const OWN = /^(FujiBridge|CameraLink|DialTouch)/;

function licenceOf(text) {
  if (/Boost Software License/i.test(text)) return 'BSL-1.0';
  if (/SIL OPEN FONT LICENSE/i.test(text)) return 'OFL 1.1';
  if (/IJG \(Independent JPEG Group\) License/i.test(text)) return 'IJG, BSD';
  if (/PNG Reference Library/i.test(text)) return 'libpng';
  if (/Apache License/i.test(text)) return 'Apache-2.0';
  if (/Permission is hereby granted, free of charge/i.test(text)) return 'MIT';
  if (/Redistribution and use in source and binary forms/i.test(text)) return 'BSD';
  if (/"Old MIT" license/i.test(text)) return 'MIT';
  if (/ISC License|Permission to use, copy, modify, and(\/or)? distribute/i.test(text)) return 'ISC';
  return '';
}

function walk(folder) {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.map'))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

for (const map of walk(exported)) {
  for (const source of JSON.parse(readFileSync(map, 'utf8')).sources) {
    const at = source.lastIndexOf('node_modules/');
    if (at < 0) continue;
    const parts = source.slice(at + 'node_modules/'.length).split('/');
    const name = parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    if (found.has(name)) continue;
    const start = source
      .slice(0, at)
      .replace(/^.*apps\/mobile\//, '')
      .replace(/^\/+/, '');
    const folder = [path.join(start, 'node_modules', name), path.join('node_modules', name)].find(existsSync);
    if (!folder) continue;
    const about = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'));
    const file = readdirSync(folder).find((entry) => LICENCE_FILE.test(entry));
    const author = (typeof about.author === 'string' ? about.author : (about.author?.name ?? '')).replace(
      / *<.*/,
      '',
    );
    const text = file
      ? readFileSync(path.join(folder, file), 'utf8')
      : name.startsWith('@react-native/')
        ? readFileSync('node_modules/react-native/LICENSE', 'utf8')
        : [about.license, author].filter(Boolean).join('\n');
    found.set(name, { licence: String(about.license ?? licenceOf(text)), text });
  }
}

const list = readdirSync(path.join(pods, 'Target Support Files'), {
  withFileTypes: true,
  recursive: true,
}).find((entry) => /^Pods-.*-acknowledgements\.plist$/.test(entry.name));
const plist = execFileSync('plutil', ['-convert', 'json', '-o', '-', path.join(list.parentPath, list.name)]);
for (const { Title: title, License: licence, FooterText: text } of JSON.parse(plist).PreferenceSpecifiers) {
  if (!licence || OWN.test(title) || found.has(title)) continue;
  // The native half of a package that is already in the list.
  if ([...found.values()].some((other) => other.text.trim() === text.trim())) continue;
  found.set(title, { licence, text });
}

for (const file of readdirSync('licences')) {
  const text = readFileSync(path.join('licences', file), 'utf8');
  found.set(path.basename(file, '.txt'), { licence: licenceOf(text), text });
}

const texts = [];
const packages = [...found]
  .sort(([a], [b]) => a.replace(/^@/, '').localeCompare(b.replace(/^@/, ''), 'en', { sensitivity: 'base' }))
  .map(([name, { licence, text }]) => {
    const clean = text.replace(/\r/g, '').trim();
    if (!texts.includes(clean)) texts.push(clean);
    return { name, licence, text: texts.indexOf(clean) };
  });
writeFileSync('src/generated/licences.json', `${JSON.stringify({ packages, texts }, null, 1)}\n`);
console.log(`${packages.length} parts, ${texts.length} different texts`);
