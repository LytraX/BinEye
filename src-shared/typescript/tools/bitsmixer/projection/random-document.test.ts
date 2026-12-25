/**
 * Random documents with lists, chains in chains and wires that bring nothing: what the page says has
 * no value is what has none, and the engine takes every graph, whatever is missing
 */
import { opSpecs } from 'virtual:bitsmixer-ops';
import { graphProjection } from './graph';
import { portRules } from './ports';
import { FAILED, NONE, randomDocument } from './random-document-test-utils';
import { manifestReader } from './read-manifest';
import { refusedWires } from './refused-wires-test-utils';

const specs = new Map(opSpecs.map(spec => [spec.id, spec]));
const specOf = (id: string) => specs.get(id);
const { fromManifest } = manifestReader(specOf);
const { projectGraph } = graphProjection(specOf);
const { missingInput, wireEmpty } = portRules(specOf);

it('says which outputs have no value, and gives the engine graphs it takes', () => {
  let without = 0;
  let given = 0;
  for (let seed = 1; seed <= 3000; seed++) {
    const { manifest, sources, outputs } = randomDocument(seed);
    const [sheet] = fromManifest(manifest).sheets;
    const facts = { source: (s: string | null) => !!s && sources.has(s) };
    const graph = projectGraph(sheet, source => {
      const text = source === null ? undefined : sources.get(source);
      return text === undefined ? null : { text };
    });
    const chains = sheet.chains?.graph ?? {};
    expect({ seed, refused: refusedWires(graph, chains, specOf) }).toEqual({ seed, refused: [] });
    for (const [hash, chain] of Object.entries(chains))
      expect({ seed, hash, refused: refusedWires(chain, chains, specOf) }).toEqual({
        ...{ seed, hash, refused: [] },
      });
    for (const { node, port, value } of outputs) {
      if (value === FAILED) continue;
      const wire = { from: { node, port }, to: { node: 'any', port: 'in' } };
      const missing = missingInput(sheet, node, facts, { output: port });
      const gives = missing === null && !wireEmpty(sheet, wire, facts);
      const end = { seed, node, port };
      expect({ ...end, gives }).toEqual({ ...end, gives: value !== NONE });
      if (value === NONE) without++;
      else given++;
    }
  }
  expect(Math.min(without, given)).toBeGreaterThan(3000);
});
