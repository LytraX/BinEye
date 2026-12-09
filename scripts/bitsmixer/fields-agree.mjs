#!/usr/bin/env node
// The TypeScript reader against the engine's Fields records (record format 8): the engine's model
// test (src-shared/cpp/bitsmixer/tests/fields_tests.cpp) writes each record it builds, with its
// model's rows and JSON value, into a folder (BM_FIELDS_DUMP); this script reads every record
// there with the page's reader (src-shared/typescript/tools/bitsmixer/record/record.ts) and checks
// that it finds the same items, ranges, names, marks and texts, and writes the same JSON value.
//
//   node scripts/bitsmixer/fields-agree.mjs --build <dir> --dump <empty folder>
//   node scripts/bitsmixer/fields-agree.mjs --dump <folder>        (a folder written before)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { OPS_DIR } from './lib/ops.mjs';
import { parseArgs } from './lib/toolchain.mjs';
import { importRepo } from './lib/ts-hooks.mjs';

const {
  decodeTrailer,
  FIELD_STYLE,
  ITEM_SIZE,
  keyTextOf,
  normalizedPath,
  numberJsonOf,
  recordItemOf,
  textOf,
  TRAILER_SIZE,
} = await importRepo('src-shared/typescript/tools/bitsmixer/record/record.ts');

const a = parseArgs();
if (!a.dump) {
  console.error('usage: fields-agree.mjs [--build <dir>] --dump <folder>');
  process.exit(2);
}
const dump = path.resolve(a.dump);
if (a.build) {
  fs.mkdirSync(dump, { recursive: true });
  const build = path.resolve(a.build);
  const exe = ['bm-engine-tests.exe', 'bm-engine-tests']
    .map(n => path.join(build, n))
    .find(p => fs.existsSync(p));
  const cmd = exe ? [exe] : [process.execPath, path.join(build, 'bm-engine-tests.cjs')];
  const r = spawnSync(
    cmd[0],
    [...cmd.slice(1), '--ops', OPS_DIR, '--core', '--item', 'core/fields'],
    {
      env: { ...process.env, BM_FIELDS_DUMP: dump },
      encoding: 'utf8',
    }
  );
  process.stdout.write(r.stdout.split('\n').slice(-3).join('\n'));
  if (r.status !== 0) {
    console.error(r.stderr);
    process.exit(1);
  }
}

// A number's JSON text, made comparable: an integer's digits whole (BigInt), a float's value
function canonicalNumber(src) {
  if (/^-?\d+$/.test(src)) return BigInt(src).toString();
  const n = Number(src);
  return Number.isInteger(n) ? BigInt(n).toString() : String(n);
}

// A JSON text as a value whose numbers keep their digits (JSON.parse's source text)
function parseExact(text) {
  return JSON.parse(text, (_key, value, context) =>
    typeof value === 'number' ? { number: canonicalNumber(context.source) } : value
  );
}

// Key order doesn't matter (the engine's JSON library sorts an object's keys), values do
const canonical = v =>
  v && typeof v === 'object'
    ? Array.isArray(v)
      ? v.map(canonical)
      : Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, canonical(v[k])])
        )
    : v;
function same(x, y) {
  return JSON.stringify(canonical(x)) === JSON.stringify(canonical(y));
}

let records = 0;
let rowsChecked = 0;
let bad = 0;
const files = fs.readdirSync(dump).filter(f => f.endsWith('.rec'));
files.sort((x, y) => Number.parseInt(x) - Number.parseInt(y));
for (const f of files) {
  const rec = new Uint8Array(fs.readFileSync(path.join(dump, f)));
  const wantText = fs.readFileSync(path.join(dump, f.replace('.rec', '.json')), 'utf8');
  const want = JSON.parse(wantText);
  const t = decodeTrailer(rec.subarray(rec.length - TRAILER_SIZE));
  const fail = why => {
    bad++;
    console.log(`DIFFERENT ${f}: ${why}`);
  };
  if (!t || t.format !== 8) {
    fail('not a Fields record');
    continue;
  }
  records++;
  const item = i => recordItemOf(rec, t.itemsOffset + i * ITEM_SIZE, t);
  const bytes = (o, n) => rec.subarray(o, o + n);
  const rows = [];
  // The JSON the page writes of a Fields record (copy.ts's fieldJson): names as the block holds
  // them, numbers by their type, strings and bytes as JSON strings
  const json = (it, steps) => {
    const computed = (it.style & FIELD_STYLE.computed) !== 0;
    const row = {
      path: normalizedPath(steps),
      kind: it.kind,
      computed,
      at: (it.style & FIELD_STYLE.at) !== 0,
      offset: it.offset,
      length: it.length,
    };
    rows.push(row);
    if (it.kind === 'object' || it.kind === 'array') {
      const parts = [];
      for (let k = 0; k < it.count; k++) {
        const c = item(it.first + k);
        if (it.kind === 'object') {
          const name = keyTextOf(c, bytes(c.keyOffset, c.keyLength));
          parts.push(`${JSON.stringify(name)}:${json(c, [...steps, { name }])}`);
        } else {
          parts.push(json(c, [...steps, { index: k }]));
        }
      }
      return it.kind === 'object' ? `{${parts.join(',')}}` : `[${parts.join(',')}]`;
    }
    const raw = bytes(it.offset, it.length);
    if (it.kind === 'number') {
      row.text = numberJsonOf(it, raw);
      return row.text ?? 'null';
    }
    row.text = textOf(it, raw);
    return JSON.stringify(row.text);
  };
  const text = json(item(t.root), []);
  if (rows.length !== want.rows.length) {
    fail(`${rows.length} rows, the model has ${want.rows.length}`);
    continue;
  }
  for (let k = 0; k < rows.length; k++) {
    const got = rows[k];
    const w = want.rows[k];
    // A computed value's range is in the record's block: the model has none to compare
    if (w.computed) {
      got.offset = w.offset;
      got.length = w.length;
    }
    if (!same(got, w)) {
      fail(`row ${w.path}: ${JSON.stringify(got)}, the model's ${JSON.stringify(w)}`);
      break;
    }
    rowsChecked++;
  }
  if (!same(parseExact(text), parseExact(wantText).json)) {
    fail(`the JSON ${text.slice(0, 300)}`);
  }
}
console.log(
  `fields-agree: ${records} records, ${rowsChecked} rows read by the TypeScript reader as the model has them, ${bad} different`
);
process.exit(bad || records === 0 ? 1 : 0);
