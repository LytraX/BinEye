/** Where *Documentation* goes from a node's menu, in both tools: a page the documentation has */
import { allOps } from '@shared/tools/bitsmixer/ops';
import { NODE_ENTRIES, type EntryKind } from '@/bitsmixer/features/nodes/node-entries';
import { nodePage as bitsmixerPage } from '@/bitsmixer/features/nodes/node-page';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { nodePage as wordsPage } from '@/words/features/calculator/node-types/node-page';
import { paletteEntries } from '@/words/features/calculator/node-types/palette';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { isDocPage } from './pages';

const bitsmixer = (node: object) => bitsmixerPage({ id: 'n1', x: 0, y: 0, ...node } as BmUiNode);

it('every op has its own', () => {
  const ops = allOps().filter(spec => !spec.internal);
  const pages = ops.map(({ id }) => bitsmixer({ kind: 'op', op: id }));
  expect(pages.filter(page => !page || !isDocPage(page))).toEqual([]);
  expect(new Set(pages).size).toBe(ops.length);
  expect(bitsmixer({ kind: 'op', op: 'encode.base64.encode' })).toBe(
    '/help/en/reference/bitsmixer/ops/encode/base64-encode'
  );
});

it('every other node of BitsMixer has its own', () => {
  const pages = (Object.keys(NODE_ENTRIES) as EntryKind[]).map(kind => bitsmixer({ kind }));
  expect(pages.filter(page => !page || !isDocPage(page))).toEqual([]);
  expect(new Set(pages).size).toBe(pages.length);
});

it('what has no page opens none', () => {
  const internal = allOps().filter(spec => spec.internal);
  expect(internal.map(({ id }) => bitsmixer({ kind: 'op', op: id })).filter(Boolean)).toEqual([]);
  expect(bitsmixer({ kind: 'op', op: 'later.op' })).toBeNull();
  expect(bitsmixer({ kind: 'chain' })).toBeNull();
  expect(bitsmixer({ kind: 'opaque' })).toBeNull();
  expect(wordsPage({ id: 'n1', type: 'later' } as unknown as CalculatorNode)).toBeNull();
});

it('every entry of Words’ sidebar makes a node with its own', () => {
  const entries = paletteEntries();
  const pages = entries.map(entry =>
    wordsPage(entry.create({ x: 0, y: 0 }, entry.numberSheet ? 'sheet-1' : null))
  );
  expect(pages.filter(page => !page || !isDocPage(page))).toEqual([]);
  expect(new Set(pages).size).toBe(entries.length);
});
