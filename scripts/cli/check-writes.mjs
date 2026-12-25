// Results written into files by `run --out NAME=FILE`, one of each kind, read back and compared
// with what `--format raw` prints for them: bytes, text, a Check, a Diff's patch, a Report in
// Markdown and in HTML. The documents are the documentation's examples. And the size that is said of a
// value longer than what is shown of it.
//
// Usage: node scripts/cli/check-writes.mjs --program <bineye-cli> --work <folder>
//   [--documents <json>]
// `--work` gets the documents and the files written; give it on each volume to check.
// `--documents`: documents.mjs says when it's needed.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { containerBytes } from './container.mjs';
import { exampleDocuments } from './documents.mjs';

const { values: options } = parseArgs({
  options: {
    program: { type: 'string' },
    work: { type: 'string' },
    documents: { type: 'string' },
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

if (!options.program || !options.work) throw new Error('--program and --work are needed');
const program = resolve(options.program);
const work = resolve(options.work);
const documents = await exampleDocuments(options.documents);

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

{
  // An op whose windows are worked out without the whole value, which says its size last
  const document = join(work, 'long.bitsmixer.bineye');
  writeFileSync(document, containerBytes(documents['encode/hex-encode#text']));
  writeFileSync(join(work, 'long.bin'), Buffer.alloc(100_000, 0xa5));
  const input = `Bytes=@${join(work, 'long.bin')}`;
  const { stdout } = run([document, '--all', '--in', input, '--format', 'json']);
  const said = JSON.parse(stdout).outputs.map(({ size, cut }) => `${size}${cut ? ', cut' : ''}`);
  const ok = said.length > 0 && said.every(one => one === '200000, cut');
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} the size of a long value: ${said.join('; ')}`);
}
console.log(failures ? `${failures} not as expected` : 'all as expected');
process.exit(failures ? 1 : 0);
