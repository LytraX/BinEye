/** @jest-environment node */
// The version check's chain rule (chain-bump.mjs, bitsmixer-chains.md 2.8). The module is an ES
// module that Jest doesn't load: each case runs it under Node, in a small git repository holding
// the test fixture's two chains as built-in ones, against the repository's first commit
// (chain-bump-support.ts). Unreadable files, cycles and older bases
import fs from 'node:fs';
import {
  edit,
  git,
  hashChains,
  INNER,
  INNER_ID,
  OUTER,
  OUTER_ID,
  read,
  repoPath,
  setUpChainRepo,
  verdicts,
} from './chain-bump-support';

setUpChainRepo();

describe("the version check's chain rule", () => {
  it("a file that isn't JSON: one FAIL line naming the folder and the file, from each reader", () => {
    fs.writeFileSync(repoPath(INNER, 'definition.json'), '{ "defVersion": 1,');
    const r = hashChains();
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('');
    const lines = r.stdout.split('\n').filter(l => l.includes(`/${INNER}: FAIL`));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/: FAIL: definition\.json isn't JSON: /);
    // The version rule: the folder's line, and verdicts for the others
    const v = verdicts();
    expect(v[INNER]).toEqual({
      ok: false,
      line: expect.stringMatching(
        new RegExp(String.raw`^${INNER}: FAIL: definition\.json isn't JSON: `)
      ),
    });
    expect(v[OUTER_ID]).toBeDefined();
  });

  it('a cycle is one FAIL line per folder', () => {
    // The inner chain holds the outer one, which holds it
    const outer = read(`${OUTER}/chain.json`);
    edit(`${INNER}/definition.json`, d => {
      d.sheet.nodes.push({
        id: 'cy',
        type: 'chain',
        x: 0,
        y: 0,
        chain: OUTER_ID,
        hash: outer.hash,
        params: {},
      });
    });
    const r = hashChains();
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('');
    for (const folder of [INNER, OUTER])
      expect(r.stdout.split('\n').filter(l => l.includes(`/${folder}: FAIL`))).toHaveLength(1);
    expect(r.stdout).toMatch(/is refused: cycle/);
  });

  it("reads a base's chain.json for its hash only: a field it lacks or has more is no FAIL", () => {
    // A base whose chain.json has a field this tree's schema doesn't know, and lacks since
    edit(`${INNER}/chain.json`, c => {
      c.later = true;
      delete c.since;
    });
    git('commit', '-q', '-am', 'older');
    git('tag', 'older');
    git('checkout', '-q', 'base', '--', '.');
    expect(verdicts('older')[INNER_ID]).toEqual({
      ok: true,
      line: `${INNER_ID}: unchanged definition (${read(`${INNER}/chain.json`).hash})`,
    });
  });
});
