/** @jest-environment node */
// The version check's chain rule (chain-bump.mjs, bitsmixer-chains.md 2.8). The module is an ES
// module that Jest doesn't load: each case runs it under Node, in a small git repository holding
// the test fixture's two chains as built-in ones, against the repository's first commit
// (chain-bump-support.ts). A changed chain and its history
import {
  edit,
  git,
  hashNow,
  INNER,
  INNER_ID,
  read,
  setUpChainRepo,
  verdicts,
} from './chain-bump-support';

setUpChainRepo();

describe("the version check's chain rule", () => {
  it("refuses a changed chain without the base's hash first in its history", () => {
    const base = read(`${INNER}/chain.json`).hash as string;
    edit(`${INNER}/definition.json`, d => (d.sheet.nodes[2].params.letterCase = 'lower'));
    const now = hashNow();
    edit(`${INNER}/chain.json`, c => (c.hash = now));
    expect(verdicts()[INNER_ID]).toEqual({
      ok: false,
      line: `${INNER_ID}: FAIL: its definition changed against base, but its history doesn't start with the base's hash ${base}`,
    });
    // Another hash first is refused the same
    edit(`${INNER}/chain.json`, c => (c.history = ['sha256:' + '1'.repeat(64), base]));
    expect(verdicts()[INNER_ID].ok).toBe(false);
  });

  it('refuses a hash no release had in the history', () => {
    const base = read(`${INNER}/chain.json`).hash as string;
    const between = 'sha256:' + '1'.repeat(64);
    // The definition is the base's
    edit(`${INNER}/chain.json`, c => (c.history = [between]));
    expect(verdicts()[INNER_ID]).toEqual({
      ok: false,
      line: `${INNER_ID}: FAIL: its definition is base's, but its history holds ${between}, which no release had`,
    });
    // It changed, and has the base's hash first
    edit(`${INNER}/definition.json`, d => (d.sheet.nodes[2].params.letterCase = 'lower'));
    const now = hashNow();
    edit(`${INNER}/chain.json`, c => {
      c.hash = now;
      c.history = [base, between];
    });
    expect(verdicts()[INNER_ID]).toEqual({
      ok: false,
      line: `${INNER_ID}: FAIL: its definition changed against base, but its history holds ${between}, which no release had`,
    });
  });

  it('refuses a history that lost a hash a release had', () => {
    const older = 'sha256:' + '1'.repeat(64);
    const oldest = 'sha256:' + '2'.repeat(64);
    edit(`${INNER}/chain.json`, c => (c.history = [older, oldest]));
    git('commit', '-q', '-a', '-m', 'a later release');
    git('tag', '-f', 'base');
    const base = read(`${INNER}/chain.json`).hash as string;
    // The definition is the base's
    edit(`${INNER}/chain.json`, c => (c.history = [older]));
    expect(verdicts()[INNER_ID]).toEqual({
      ok: false,
      line: `${INNER_ID}: FAIL: its definition is base's, but its history lost ${oldest}, which a release had`,
    });
    // It changed, and has the base's hash first
    edit(`${INNER}/definition.json`, d => (d.sheet.nodes[2].params.letterCase = 'lower'));
    const now = hashNow();
    edit(`${INNER}/chain.json`, c => {
      c.hash = now;
      c.history = [base, oldest];
    });
    expect(verdicts()[INNER_ID]).toEqual({
      ok: false,
      line: `${INNER_ID}: FAIL: its definition changed against base, but its history lost ${older}, which a release had`,
    });
    edit(`${INNER}/chain.json`, c => (c.history = [base, older, oldest]));
    expect(verdicts()[INNER_ID].ok).toBe(true);
  });

  it("refuses a changed chain whose chain.json still records the base's hash", () => {
    const base = read(`${INNER}/chain.json`).hash as string;
    edit(`${INNER}/definition.json`, d => (d.sheet.nodes[2].params.letterCase = 'lower'));
    edit(`${INNER}/chain.json`, c => (c.history = [base]));
    expect(verdicts()[INNER_ID]).toEqual({
      ok: false,
      line: `${INNER_ID}: FAIL: its definition changed against base, but chain.json's hash is still the base's`,
    });
  });
});
