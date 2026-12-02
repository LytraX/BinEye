/** @jest-environment node */
// The version check's chain rule (chain-bump.mjs, bitsmixer-chains.md 2.8). The module is an ES
// module that Jest doesn't load: each case runs it under Node, in a small git repository holding
// the test fixture's two chains as built-in ones, against the repository's first commit
// (chain-bump-support.ts). Malformed definitions
import {
  edit,
  git,
  hashChains,
  INNER,
  INNER_ID,
  Json,
  OUTER,
  OUTER_ID,
  setUpChainRepo,
  verdicts,
} from './chain-bump-support';

setUpChainRepo();

describe("the version check's chain rule", () => {
  // A port id the document's schema refuses: "inputs.0.port: expected an input port id"
  const malform = (d: Json) => (d.inputs[0].port = 'in');
  const field = String.raw`inputs\.0\.port: expected an input port id`;

  it('gives a FAIL line naming the folder and the field for a malformed base definition', () => {
    edit(`${INNER}/definition.json`, malform);
    git('commit', '-q', '-am', 'malformed');
    git('tag', 'malformed');
    git('checkout', '-q', 'base', '--', '.');
    const v = verdicts('malformed');
    expect(v[INNER_ID].ok).toBe(false);
    expect(v[INNER_ID].line).toMatch(
      new RegExp(String.raw`^${INNER_ID}: FAIL: ${INNER}: the base's definition\.json: ${field}$`)
    );
    // The chain beside it gets its own verdict
    expect(v[OUTER_ID].ok).toBe(true);
  });

  it('gives a FAIL line for a malformed definition in the tree', () => {
    edit(`${INNER}/definition.json`, malform);
    expect(verdicts()[INNER_ID].line).toMatch(
      new RegExp(String.raw`^${INNER_ID}: FAIL: ${INNER}: definition\.json: ${field}$`)
    );
  });

  it('hash-chains.mjs: FAIL lines for the folder and the chains holding it, exit 1, no stack trace', () => {
    edit(`${INNER}/definition.json`, malform);
    const r = hashChains();
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('');
    expect(r.stdout).toMatch(
      new RegExp(String.raw`/${INNER}: FAIL: definition\.json: ${field}$`, 'm')
    );
    // The chain holding it can't be resolved: one line, by the document reader's words
    expect(r.stdout).toMatch(
      new RegExp(
        String.raw`/${OUTER}: FAIL: definition\.json is refused: nested \(nested Reverse to hex\)$`,
        'm'
      )
    );
  });
});
