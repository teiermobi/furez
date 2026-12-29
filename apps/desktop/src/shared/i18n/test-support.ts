import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { de } from './de';
import { en } from './en';

/** The folder of the whole repository. */
export const ROOT = path.resolve(import.meta.dirname, '../../../../..');

/** What stands in for a value when a text of a table is made for a test. */
export const gap = (index: number): string => `⟦${index}⟧`;

export type Text = string | ((...values: never[]) => string);

/** Every text of a table with the path of its key. */
export function textsOf(node: unknown, key = ''): [key: string, text: Text][] {
  if (typeof node === 'string' || typeof node === 'function') return [[key, node as Text]];
  return Object.entries(node as object).flatMap(([name, value]) =>
    textsOf(value, key ? `${key}.${name}` : name),
  );
}

/** A text of a table as it reads, with a gap or the given value wherever it takes one. */
export function written(text: Text, values: readonly unknown[] = []): string {
  if (typeof text === 'string') return text;
  const all = Array.from({ length: text.length }, (_, index) => values[index] ?? gap(index));
  return (text as (...values: unknown[]) => string)(...all);
}

const WORD = /\p{L}{2,}/gu;
const wordsOf = (table: unknown): string[] =>
  textsOf(table).flatMap(([, text]) => written(text).match(WORD) ?? []);
/** Spelled the same in both languages, or in code. */
const ENGLISH = new Set([...wordsOf(en).map((word) => word.toLowerCase()), 'normal']);
/** Two and three letters mean too little: "an", "in" and "die" are English as well. */
const GERMAN = new Set(wordsOf(de).filter((word) => word.length > 3 && !ENGLISH.has(word.toLowerCase())));
const SHORT = /\b(der|das|und|ist|mit|auf|aus|ein|bei|zum|zur|von|vom|wie|neu)\b/i;

/** Whether a text is German: by its letters, its quotation marks, or a word only the German table has. */
export function isGerman(text: string): boolean {
  return (
    /[äöüÄÖÜß„]/.test(text) || SHORT.test(text) || (text.match(WORD) ?? []).some((word) => GERMAN.has(word))
  );
}

export interface Literal {
  file: string;
  line: number;
  text: string;
}

/** Every string, template and JSX text of a source file. Comments, imports and regular expressions are left out. */
export function literalsOf(file: string): Literal[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const found: Literal[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    let text: string | undefined;
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) text = node.text;
    else if (ts.isTemplateExpression(node))
      text =
        node.head.text + node.templateSpans.map((span, index) => gap(index) + span.literal.text).join('');
    if (text?.trim()) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      found.push({ file: path.relative(ROOT, file), line, text: text.replace(/\s+/g, ' ').trim() });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The source files of a folder of the repository, without its tests. */
export function sourcesIn(folder: string, ending = /\.(ts|tsx)$/): string[] {
  const root = path.join(ROOT, folder);
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => ending.test(name) && !/(\.test|test-support|\.d)\.tsx?$/.test(name))
    .map((name) => path.join(root, name));
}
