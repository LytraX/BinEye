/** @jest-environment node */
// The version check's chain rule (chain-bump.mjs, bitsmixer-chains.md 2.8). The module is an ES
// module that Jest doesn't load: each case runs it under Node, in a small git repository holding
// the test fixture's two chains as built-in ones, against the repository's first commit
// (chain-bump-support.ts). A changed chain with its history in order
import {
  edit,
  hashNow,
  INNER,
  INNER_ID,
  OUTER,
  OUTER_ID,
  read,
  setUpChainRepo,
  verdicts,
} from './chain-bump-support';

setUpChainRepo();

describe("the version check's chain rule", () => {
  it("passes a changed chain with the base's hash first in its history", () => {
    const base = read(`${INNER}/chain.json`).hash as string;
    edit(`${INNER}/definition.json`, d => (d.sheet.nodes[2].params.letterCase = 'lower'));
    const now = hashNow();
    edit(`${INNER}/chain.json`, c => {
      c.hash = now;
      c.history = [base];
    });
    expect(verdicts()[INNER_ID]).toEqual({
      ok: true,
      line: `${INNER_ID}: ${base} -> ${now}, the base's hash first in its history`,
    });
    // The chain that holds it names the inner hash: its definition changed too, and the rule asks
    // the same of it
    edit(`${OUTER}/definition.json`, d => (d.sheet.nodes[3].hash = now));
    expect(verdicts()[OUTER_ID].ok).toBe(false);
  });
});
