/**
 * The documentation as its build makes it, for the tests. A Node child makes it: the Markdown
 * packages are ES modules, which Jest's CommonJS can't load.
 */
import path from 'node:path';
import type {
  DocPage,
  DocSearchEntry,
  DocSectionEntry,
} from '../../src-shared/typescript/docs/page';
import { spawnNode } from './child-node';

export interface DocsSite {
  pages: DocPage[];
  contents: DocSectionEntry[];
  search: DocSearchEntry[];
  documents: Record<string, unknown>;
}

let site: DocsSite | null = null;

export function docsSite(): DocsSite {
  if (site) return site;
  const script = path.join(__dirname, '..', 'docs', 'text.mjs');
  const { status, stdout, stderr } = spawnNode([script, '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
  });
  if (status !== 0) throw new Error(`the documentation didn't build: ${stderr || stdout}`);
  site = JSON.parse(stdout) as DocsSite;
  return site;
}
