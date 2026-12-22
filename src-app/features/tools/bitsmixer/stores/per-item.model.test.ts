/**
 * A chain made from nodes on a list gives what the nodes gave: random small sheets, part of each
 * collapsed (a chain in a chain too), and every value outside compared before, after, and after an
 * Expand (per-item-sheets.ts says how the values are worked out).
 */
import '@i18n';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import { definitionSheet } from '@shared/tools/bitsmixer/edit/chain-sheet';
import {
  collapseSelection,
  expandInstance,
  type Collapsed,
} from '@shared/tools/bitsmixer/edit/collapse';
import { knownTypeOf, newDefinition, portTypeOf } from '@shared/tools/bitsmixer/edit/collapse-env';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { expandEnvOf } from './expand-env';
import { randomSheet, valuesOf, type Sheet, type Value } from './per-item-sheets';
import { Rng } from './rng-test-utils';

beforeAll(registerOpTexts);

const SHEETS = 3000;

let nextChain = 0;
function collapsedOf(sheet: Sheet, ids: string[], instanceId: string): Collapsed | null {
  const id = `ch-${(++nextChain).toString(16).padStart(32, '0')}`;
  const r = collapseSelection(sheet, ids, {
    outputTypeOf: knownTypeOf,
    portTypeOf,
    typeWords: type => type,
    portLabel: nodeTitle,
    nodeTitle,
    instanceId,
    define: (inner: { nodes: BmUiNode[]; edges: BmEdge[] }) =>
      newDefinition(inner, 'Chain', () => undefined, new Map(), id),
  });
  return 'refusal' in r ? null : r;
}

function expandedOf(sheet: Sheet, id: string, versions: ChainDoc[], prefix: string): Sheet | null {
  const node = sheet.nodes.find(n => n.id === id);
  if (node?.kind !== 'chain') return null;
  const inner = definitionSheet(node.definition, chainReadOf([node.definition, ...versions]));
  let next = 0;
  const r = expandInstance(
    sheet,
    id,
    inner,
    expandEnvOf(
      () => `${prefix}-${next++}`,
      () => 'src-none'
    )
  );
  return 'refusal' in r ? null : r.sheet;
}

/** What the outside sees of a sheet: each view's value */
function seen(sheet: Sheet, sources: Record<string, Value>, versions: ChainDoc[]) {
  const read = valuesOf(sheet, sources, versions);
  return Object.fromEntries(
    sheet.nodes
      .filter(n => n.kind === 'monitor.hex')
      .map(n => {
        const v = read(n.id);
        // An empty list says no type, and an empty value's is not shown
        return [n.id, 'items' in v && !v.items.length ? { items: [] } : v];
      })
  );
}

it('gives every value outside the chain as it was, on random sheets', () => {
  let chains = 0;
  let perItem = 0;
  let nested = 0;
  for (let seed = 1; seed <= SHEETS; seed++) {
    const { sheet, sources } = randomSheet(seed);
    const rng = new Rng(seed * 7919);
    const random = () => rng.next();
    const before = seen(sheet, sources, []);
    const versions: ChainDoc[] = [];
    let now: Sheet = sheet;
    // One chain, then now and then one around it or beside it
    for (let round = 0; round < 3; round++) {
      const choice = now.nodes.filter(
        n => (n.kind === 'op' || n.kind === 'chain') && random() < 0.7
      );
      const made = choice.length
        ? collapsedOf(
            now,
            choice.map(n => n.id),
            `c${round}`
          )
        : null;
      if (!made) continue;
      chains++;
      versions.push(made.definition);
      if (choice.some(n => n.kind === 'chain')) nested++;
      const types = made.definition.sheet.nodes.flatMap(n =>
        n.type === 'chainInput' ? [(n as { valueType: string }).valueType] : []
      );
      const lists = made.outer.edges.filter(
        e => e.to.node === made.instance.id && /^l/.test(e.from.node)
      );
      if (lists.length && types.every(t => !t.startsWith('list<'))) perItem++;
      expect([seed, round, seen(made.outer, sources, versions)]).toEqual([seed, round, before]);
      const back = expandedOf(made.outer, made.instance.id, versions, `e${round}`);
      if (back)
        expect([seed, 'expand', seen(back, sources, versions)]).toEqual([seed, 'expand', before]);
      now = made.outer;
    }
  }
  // The sheets reach what they are for
  expect(chains).toBeGreaterThan(SHEETS);
  expect(nested).toBeGreaterThan(SHEETS / 10);
  expect(perItem).toBeGreaterThan(SHEETS / 10);
});
