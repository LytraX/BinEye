#!/usr/bin/env node
// Every public op carries what its documentation needs (ENGINE.md, "An op's examples"):
// - an examples.json beside its op.json, with one to four examples, each with its caption in
//   texts.en.json under examples.<id>;
// - every caption under examples. has an example, and an example's id is used once in its op;
// - every example's graph runs its own op.
// Internal ops need none. The rules are lib/op-docs.ts's (its tests: op-docs.test.ts); `npm run
// check` runs this, and so does CI.
//
//   node scripts/bitsmixer/check-op-docs.mjs
import { OPS_DIR } from './lib/ops.mjs';
import { importRepo } from './lib/ts-hooks.mjs';

const { checkOpDocs } = await importRepo('scripts/bitsmixer/lib/op-docs.ts');
const problems = checkOpDocs(OPS_DIR);
for (const p of problems) console.log(p);
console.log(problems.length ? `op docs: ${problems.length} problem(s)` : 'op docs: ok');
process.exit(problems.length ? 1 : 0);
