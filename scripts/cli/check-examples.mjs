// The ops' examples run by the command-line program: each as the sheet Open in BitsMixer gives,
// its results compared with the values in examples.json, which come from outside BinEye.
//
// Usage: node scripts/cli/check-examples.mjs --program <bineye-cli> --work <folder>
//   [--only <text in an example's name>] [--json <report.json>]
// `--work` gets the documents, one file for each example.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadOps } from '../bitsmixer/lib/ops.mjs';
import { importRepo } from '../bitsmixer/lib/ts-hooks.mjs';
import { containerBytes } from './container.mjs';

const { values: options } = parseArgs({
  options: {
    program: { type: 'string' },
    work: { type: 'string' },
    only: { type: 'string', default: '' },
    json: { type: 'string' },
  },
});
const { program, work, only } = options;
if (!program || !work) throw new Error('--program and --work are needed');

/** No example works for longer: one that does is stuck */
const TIMEOUT_MS = 60_000;

const { loadSite } = await importRepo('scripts/docs/site.ts');
const { readNumber } = await importRepo('src-shared/typescript/tools/bitsmixer/number-value.ts');
const { hexToBytes } = await importRepo('src-shared/typescript/utils/hex.ts');
const { documents } = await loadSite();

const textHex = text => Buffer.from(text, 'utf8').toString('hex');
const hexOf = item => ('hex' in item ? item.hex.toLowerCase() : textHex(item.text));

/** A number as the program prints it, from the engine's bytes */
function numberOf(hex) {
  const number = readNumber(hexToBytes(hex));
  if (number?.kind === 'integer')
    return { number: String(number.value), bits: number.width, signed: number.signed };
  return number?.kind === 'float' ? { number: String(number.value) } : null;
}

/** What `item` should be in a value of `type` beside what the program gave for it */
function sameItem(type, item, given) {
  if (type === 'text')
    return (
      given === ('text' in item ? item.text : undefined) ||
      (typeof given === 'string' && textHex(given) === hexOf(item))
    );
  if (type === 'bytes') return given === hexOf(item);
  if (type === 'bool') return given === (hexOf(item) === '01');
  return String(given) === numberOf(item.hex)?.number;
}

/** Why an output isn't what its step expects, or null */
function difference(output, expect) {
  if (!output) return 'no output';
  if (expect.outcome === 'error') {
    if (output.error?.key !== expect.error) return 'another error, or a value';
    const values = output.error.values ?? {};
    const wrong = Object.entries(expect.errorValues ?? {}).filter(([k, v]) => values[k] !== v);
    return wrong.length ? 'the error has other values' : null;
  }
  if (output.error) return 'an error';
  if (output.cut) return 'cut';
  if ('list' in expect) {
    const { type, items } = expect.list;
    if (output.type !== `list<${type}>`) return 'another type';
    if (output.items?.length !== items.length) return 'another number of items';
    return items.every((item, i) => sameItem(type, item, output.items[i])) ? null : 'other items';
  }
  const { out } = expect;
  if (output.type === 'number') {
    const wanted = 'hex' in out && numberOf(out.hex);
    if (!wanted) return 'the example has no number';
    return Object.entries(wanted).every(([k, v]) => String(output[k]) === String(v))
      ? null
      : 'another number';
  }
  if (output.type === 'record') return 'a record';
  return sameItem(output.type, out, output.text ?? output.hex ?? output.bool)
    ? null
    : 'another value';
}

function runProgram(file) {
  return new Promise(done => {
    execFile(
      program,
      ['run', file],
      { timeout: TIMEOUT_MS, maxBuffer: 64 << 20 },
      (error, stdout, stderr) => {
        try {
          done({ result: JSON.parse(stdout), exitCode: error?.code ?? 0 });
        } catch {
          done({ failed: stderr.trim() || String(error) });
        }
      }
    );
  });
}

mkdirSync(work, { recursive: true });
const examples = loadOps().flatMap(({ dir, rel }) => {
  const file = join(dir, 'examples.json');
  // An internal op has none
  if (!existsSync(file)) return [];
  return JSON.parse(readFileSync(file, 'utf8'))
    .examples.map(example => ({ name: `${rel}#${example.id}`, example }))
    .filter(({ name }) => name.includes(only));
});

const steps = [];
const queue = [...examples];
async function worker() {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { name, example } = next;
    const document = documents[name];
    const add = (step, why, output) =>
      steps.push({
        example: name,
        step: step.name,
        why,
        ...(why ? { expect: step.expect, output } : {}),
      });
    if (!document) {
      for (const step of example.steps) add(step, 'no document');
      continue;
    }
    const file = join(work, `${name.replace(/[/#]/g, '-')}.bitsmixer.bineye`);
    writeFileSync(file, containerBytes(document));
    const { result, failed } = await runProgram(file);
    example.steps.forEach((step, i) => {
      const output = result?.outputs.find(o => o.id === `result${i + 1}`);
      add(step, failed ? `the program failed: ${failed}` : difference(output, step.expect), output);
    });
  }
}
await Promise.all(Array.from({ length: Math.min(8, availableParallelism()) }, worker));

const wrong = steps.filter(({ why }) => why);
for (const { example, step, why, expect, output } of wrong)
  console.log(
    `${example} "${step}": ${why}\n  expected ${JSON.stringify(expect)}\n  given    ${JSON.stringify(output)}`
  );
console.log(
  `${examples.length} examples, ${steps.length} results: ${steps.length - wrong.length} as written, ${wrong.length} not`
);
if (options.json)
  writeFileSync(options.json, JSON.stringify({ examples: examples.length, steps }, null, 1));
process.exitCode = wrong.length ? 1 : 0;
