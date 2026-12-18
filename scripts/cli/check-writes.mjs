// Results written into files by `run --out NAME=FILE`, one of each kind, read back and compared
// with what `--format raw` prints for them: bytes, text, a Check, a Diff's patch, a Report in
// Markdown and in HTML. The documents are the documentation's examples.
//
// Usage: node scripts/cli/check-writes.mjs --program <bineye-cli> --work <folder>
//   [--documents <json>] [--save-documents <json>]
// `--work` gets the documents and the files written; give it on each volume to check. The examples
// need the repository's node_modules: elsewhere, give the file `--save-documents` writes as
// `--documents`.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { containerBytes } from './container.mjs';

const { values: options } = parseArgs({
  options: {
    program: { type: 'string' },
    work: { type: 'string' },
    documents: { type: 'string' },
    'save-documents': { type: 'string' },
  },
});

/** Each kind: the example, its result by name or id, and the file it goes into */
const CASES = [
  { kind: 'bytes', example: 'hash/sha2#abc', out: ['--out', 'Digest'], file: 'digest.bin' },
  { kind: 'text', example: 'bridge/number-to-text#bases', out: ['--out', 'Base 2'], file: 'b.txt' },
  {
    kind: 'a Check',
    example: 'bitsmixer/monitor.check#verdict',
    out: ['--out-id', 'sheet-1/node'],
    file: 'check.txt',
  },
  {
    kind: 'a Diff’s patch',
    example: 'bitsmixer/monitor.diff#lines',
    out: ['--out-id', 'sheet-1/node'],
    file: 'lines.patch',
  },
  {
    kind: 'a Report in Markdown',
    example: 'bitsmixer/monitor.report#slot',
    out: ['--out-id', 'sheet-1/node'],
    file: 'report.md',
  },
  {
    kind: 'a Report in HTML',
    example: 'bitsmixer/monitor.report#slot',
    out: ['--out-id', 'sheet-1/node'],
    file: 'report.html',
  },
];

async function examples() {
  if (options.documents) return JSON.parse(readFileSync(options.documents, 'utf8'));
  const { importRepo } = await import('../bitsmixer/lib/ts-hooks.mjs');
  const { loadSite } = await importRepo('scripts/docs/site.ts');
  const { documents } = await loadSite();
  return Object.fromEntries(CASES.map(({ example }) => [example, documents[example]]));
}
if (options['save-documents']) {
  writeFileSync(options['save-documents'], JSON.stringify(await examples()));
  process.exit(0);
}
if (!options.program || !options.work) throw new Error('--program and --work are needed');
const program = resolve(options.program);
const work = resolve(options.work);
const documents = await examples();

/** No run takes longer: one that does is stuck */
const TIMEOUT_MS = 60_000;

rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'data'), { recursive: true });
// The program's own data folder is the work folder's: never the user's
const env = {
  ...process.env,
  APPDATA: join(work, 'data'),
  LOCALAPPDATA: join(work, 'data'),
  XDG_DATA_HOME: join(work, 'data'),
  HOME: join(work, 'data'),
};
const run = args => spawnSync(program, ['run', ...args], { env, timeout: TIMEOUT_MS });

/** The words of a page, without its markup, its styles and its spaces */
const wordsOf = text =>
  text
    .replace(/<style[\s\S]*?<\/style>|<!--[\s\S]*?-->|<[^>]*>/g, ' ')
    .replace(/[#*_`>|-]|\s+/g, ' ')
    .trim();

let failures = 0;
for (const { kind, example, out, file } of CASES) {
  const document = join(work, `${example.replace(/[/#]/g, '_')}.bitsmixer.bineye`);
  writeFileSync(document, containerBytes(documents[example]));
  const raw = run([document, ...out, '--format', 'raw']).stdout;
  const into = join(work, file);
  const written = run([document, out[0], `${out[1]}=${into}`, '--allow-writes']);
  let got;
  if (!existsSync(into)) got = `no file: ${String(written.stderr).trim()}`;
  else if (file.endsWith('.html')) {
    // The page the app saves: the Markdown's words, in HTML
    const page = readFileSync(into, 'utf8');
    const html = page.startsWith('<!doctype html>');
    got = html && wordsOf(page).includes(wordsOf(raw.toString('utf8').split('\n---')[0]));
    got = got ? 'the same' : `another page: ${JSON.stringify(page.slice(0, 80))}`;
  } else got = readFileSync(into).equals(raw) ? 'the same' : 'other bytes';
  const ok = got === 'the same';
  if (!ok) failures += 1;
  const size = existsSync(into) ? `${readFileSync(into).length} bytes` : 'none';
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${kind}, ${file} (${size}): ${got}`);
}
console.log(failures ? `${failures} not as expected` : 'all as expected');
process.exit(failures ? 1 : 0);
