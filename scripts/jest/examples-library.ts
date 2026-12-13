/**
 * Jest's features/examples/examples-library.ts (jest.config.ts): the app globs the examples' folders with
 * Vite, which Jest can't; here they are read from the disk.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  listExamples,
  type ExampleFiles,
  type ExampleInfo,
  type ExampleTexts,
} from '../../src-app/features/examples/examples';

export const LIBRARY = join(__dirname, '../../src-app/features/examples/library');

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as unknown;

const files: ExampleFiles = { infos: {}, texts: {}, pictures: {}, documents: {} };
for (const id of readdirSync(LIBRARY)) {
  const at = (name: string) => join(LIBRARY, id, name);
  const key = (name: string) => `./library/${id}/${name}`;
  files.infos[key('example.json')] = readJson(at('example.json')) as ExampleInfo;
  if (existsSync(at('texts.en.json')))
    files.texts[key('texts.en.json')] = readJson(at('texts.en.json')) as ExampleTexts;
  if (existsSync(at('picture.png'))) files.pictures[key('picture.png')] = at('picture.png');
  if (existsSync(at('document.json')))
    files.documents[key('document.json')] = () => Promise.resolve(readJson(at('document.json')));
}

export const examples = listExamples(files);
