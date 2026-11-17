#!/usr/bin/env node
// Compares two reports of the engine's test runner (bm-engine-tests --report), for example the
// native one and the WebAssembly one: every case must have the same result, the same output
// bytes (their SHA-256) or the same error with the same values. Fails on any difference.
//
//   node scripts/bitsmixer/compare-reports.mjs <native.jsonl> <wasm.jsonl>
import fs from 'node:fs';

const [a, b] = process.argv.slice(2);
if (!a || !b) {
  console.error('usage: compare-reports.mjs <report-a.jsonl> <report-b.jsonl>');
  process.exit(2);
}

function read(file) {
  const cases = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    cases.set(`${r.op} / ${r.file} / ${r.case}`, r);
  }
  return cases;
}

// Key order doesn't matter, values do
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
const same = (x, y) => JSON.stringify(canonical(x)) === JSON.stringify(canonical(y));

const ra = read(a);
const rb = read(b);
let differences = 0;
for (const [name, x] of ra) {
  const y = rb.get(name);
  if (!y) {
    console.log(`only in ${a}: ${name}`);
    differences++;
  } else if (!same(x.result, y.result)) {
    console.log(`different: ${name}\n  ${JSON.stringify(x.result)}\n  ${JSON.stringify(y.result)}`);
    differences++;
  }
}
for (const name of rb.keys()) {
  if (!ra.has(name)) {
    console.log(`only in ${b}: ${name}`);
    differences++;
  }
}
console.log(`${ra.size} cases compared, ${differences} differences`);
process.exit(differences ? 1 : 0);
