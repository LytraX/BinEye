/**
 * An Input's exact height: written in the sheet's `exactHeights` beside the node's `height`, which
 * alone stays a limit; carried by an undo, a chain and Expand; never part of a chain's hash.
 */
import '@i18n';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import { partsOf } from '@shared/mcp/app/differences';
import { estimatedSize, INPUT_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import type { BmUiNode, InputNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  chainWith,
  instanceOf,
  openInStores,
  parsed,
  saved,
  savedFromStores,
  sheetWith,
  xy,
  type Fields,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { putAgentContent } from '@/bitsmixer/features/document/agent-content';
import { expand } from './chain-actions';
import { applyHistory, flushHistory, historyStepIds } from './history';
import { useSheetStore } from './sheet-store';

const input = (id: string, more: Fields = {}): Fields => ({
  id,
  type: 'input',
  ...xy,
  source: 'src-2',
  ...more,
});
const list = (more: Fields = {}): Fields => ({
  id: 'list',
  type: 'listInput',
  ...xy,
  source: 'src-2',
  itemType: 'text',
  ...more,
});
const withHeights = (manifest: ManifestDoc, exactHeights: string[]): ManifestDoc =>
  parsed({ ...manifest, sheets: [{ ...manifest.sheets[0], exactHeights }] });
const shown = (id: string) => useSheetStore.getState().nodes.find(n => n.id === id) as InputNode;
const resize = (id: string, width?: number, height?: number | null) =>
  useSheetStore.getState().resizeNode(id, width, height);
const steps = () => {
  flushHistory();
  return historyStepIds().undo.length;
};

describe('in the document', () => {
  it('a height without the list is a limit, and is saved as it was', () => {
    const manifest = sheetWith([input('n1', { width: 500, height: 300 })]);
    openInStores(manifest);
    expect(shown('n1')).toMatchObject({ width: 500, height: 300 });
    expect(shown('n1').exactHeight).toBeUndefined();
    expect(savedFromStores(manifest)).toEqual(JSON.parse(JSON.stringify(manifest)));
  });

  it('an exact height is read, saved and read again; the node’s own fields don’t change', () => {
    const manifest = withHeights(sheetWith([input('n1', { height: 300 })]), ['n1']);
    openInStores(manifest);
    expect(shown('n1')).toMatchObject({ height: 300, exactHeight: true });
    expect(savedFromStores(manifest)).toEqual(JSON.parse(JSON.stringify(manifest)));
  });

  it('an entry of a node that is gone, has no height or isn’t an Input is dropped', () => {
    const nodes = [input('n1'), list({ height: 100 })];
    const { sheets } = saved(withHeights(sheetWith(nodes), ['n1', 'list', 'view', 'gone']));
    expect((sheets as Fields[])[0]).not.toHaveProperty('exactHeights');
  });

  it('never counts in a chain’s hash', () => {
    const chain = chainWith([input('n1', { height: 300 })]);
    const exact = { ...chain, sheet: { ...chain.sheet, exactHeights: ['n1'] } } as ChainDoc;
    expect(hashChain(exact)).toBe(chain.hash);
  });

  it('is a change of its node for an agent’s edit, not of the sheet', () => {
    const manifest = sheetWith([input('n1', { height: 300 })]);
    const [was, is] = [manifest, withHeights(manifest, ['n1'])].map(m =>
      partsOf(JSON.stringify(m))
    );
    const changed = [...is.keys()].filter(key => is.get(key)?.text !== was.get(key)?.text);
    expect(changed).toEqual(['node sheet-1/n1']);
  });
});

describe('on the canvas', () => {
  it('a width alone gives no height, on an Input and on a List', () => {
    openInStores(sheetWith([input('n1'), list()]));
    for (const id of ['n1', 'list']) {
      resize(id, 700);
      expect(shown(id).width).toBe(700);
      expect(shown(id).height).toBeUndefined();
      expect(shown(id).exactHeight).toBeUndefined();
    }
  });

  it('a height is exact on an Input, down to one row, and one undo takes it back', () => {
    openInStores(sheetWith([input('n1', { height: 300 })]));
    resize('n1', 600, 1);
    expect(shown('n1')).toMatchObject({ height: INPUT_MIN_SIZE.height, exactHeight: true });
    expect(steps()).toBe(1);
    applyHistory('undo');
    expect(shown('n1').height).toBe(300);
    expect(shown('n1').exactHeight).toBeUndefined();
  });

  it('automatic again keeps the width, is one step, and does nothing when it is automatic', () => {
    openInStores(sheetWith([input('n1', { height: 300 }), list()]));
    const { nodes } = useSheetStore.getState();
    // A height that is only a limit is automatic already
    resize('n1', undefined, null);
    resize('list', undefined, null);
    expect(useSheetStore.getState().nodes).toBe(nodes);
    for (const id of ['n1', 'list']) {
      resize(id, 700, 400);
      const before = steps();
      resize(id, undefined, null);
      expect(shown(id).width).toBe(700);
      expect(shown(id)).not.toHaveProperty('height');
      expect(shown(id)).not.toHaveProperty('exactHeight');
      expect(steps()).toBe(before + 1);
      applyHistory('undo');
      expect(shown(id).height).toBe(400);
    }
    expect(shown('n1').exactHeight).toBe(true);
  });

  it('an agent’s content that differs in it alone is put in the sheet', () => {
    const manifest = sheetWith([input('n1', { height: 300 })]);
    openInStores(manifest);
    const text = JSON.stringify(withHeights(manifest, ['n1']));
    const document = { runtimeOf: () => ({}) as never, forget: () => undefined };
    expect(typeof putAgentContent(text, 'Agent', document)).toBe('number');
    expect(shown('n1').exactHeight).toBe(true);
  });

  it('goes with an Input that Expand takes out of a chain', () => {
    const base = chainWith([input('n1', { height: 300 })], {
      sources: [
        { id: 'src-2', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' },
      ] as ChainDoc['sources'],
    });
    const chain = { ...base, sheet: { ...base.sheet, exactHeights: ['n1'] } } as ChainDoc;
    const manifest = sheetWith([instanceOf(chain)], [], [chain]);
    openInStores(manifest);
    expect(expand('use')).toBe(true);
    const out = useSheetStore
      .getState()
      .nodes.filter(n => n.kind === 'input' && n.exactHeight)
      .map(n => n.id);
    expect(out).toHaveLength(1);
    expect(savedFromStores(manifest).sheets[0].exactHeights).toEqual(out);
  });
});

it('a node not drawn yet is as high as its exact height, whatever its value', () => {
  const node = { id: 'n1', ...xy, kind: 'input', source: 's', height: 300 } as BmUiNode;
  const ref = { id: 's', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' };
  const facts = { sourceOf: () => ref as never };
  const least = estimatedSize({ ...node, height: undefined } as BmUiNode, facts).height;
  expect(estimatedSize(node, facts).height).toBe(least);
  const exact = estimatedSize({ ...node, exactHeight: true } as BmUiNode, facts).height;
  expect(exact - least).toBe(300 - INPUT_MIN_SIZE.height);
});
