/** @jest-environment node */
// The version check's chain rule (chain-bump.mjs, bitsmixer-chains.md 2.8). The module is an ES
// module that Jest doesn't load: each case runs it under Node, in a small git repository holding
// the test fixture's two chains as built-in ones, against the repository's first commit
// (chain-bump-support.ts). Chains left as they are, and new ones
import fs from 'node:fs';
import {
  edit,
  INNER,
  INNER_ID,
  OUTER_ID,
  read,
  repoPath,
  setUpChainRepo,
  verdicts,
} from './chain-bump-support';

setUpChainRepo();

describe("the version check's chain rule", () => {
  it('passes chains whose definitions are the base', () => {
    const v = verdicts();
    expect(v[INNER_ID]).toEqual({
      ok: true,
      line: `${INNER_ID}: unchanged definition (${read(`${INNER}/chain.json`).hash})`,
    });
    expect(v[OUTER_ID].ok).toBe(true);
  });

  it('passes a new chain', () => {
    fs.cpSync(repoPath(INNER), repoPath('src-shared/ops/encode/fixture-new'), {
      recursive: true,
    });
    edit('src-shared/ops/encode/fixture-new/chain.json', c => (c.id = 'encode.fixture.new'));
    expect(verdicts()['encode.fixture.new']).toEqual({
      ok: true,
      line: 'encode.fixture.new: new since base',
    });
    // No release had any hash of it
    const hash = 'sha256:' + '1'.repeat(64);
    edit('src-shared/ops/encode/fixture-new/chain.json', c => (c.history = [hash]));
    expect(verdicts()['encode.fixture.new']).toEqual({
      ok: false,
      line: `encode.fixture.new: FAIL: new since base, but its history holds ${hash}: no release had it, so the history must be empty`,
    });
  });

  it('passes a change to the card, the texts or the layout: the hash is the same', () => {
    edit(`${INNER}/texts.en.json`, t => {
      t.title = 'Reversed, as hex';
      t.ports.i1.label = 'Input';
    });
    edit(`${INNER}/chain.json`, c => (c.aliases = ['other']));
    edit(`${INNER}/definition.json`, d => {
      d.sheet.nodes[1].x += 300;
      d.sheet.nodes[0].name = 'Input';
      d.view = { zoom: 2, pan: { x: 10, y: 10 } };
    });
    expect(verdicts()[INNER_ID].ok).toBe(true);
  });
});
