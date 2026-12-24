/** Make image's Fixed starts from the number that Auto worked out, in one step of Undo */
import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import { fromManifest, toManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { specOf } from '@shared/tools/bitsmixer/ops';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { ParamRow } from './param-row';

const MAKE = 'image.raw.make';
let mockFacts: Partial<ImageInfo> | null = null;
jest.mock('@/bitsmixer/features/image/use-image-facts', () => ({
  useImageFacts: (_node: string, _port: string | undefined, active: boolean) =>
    active ? mockFacts : null,
}));

const sheet = () => useSheetStore.getState();
let make = '';
const params = () => {
  const node = sheet().nodes.find(n => n.id === make);
  if (node?.kind !== 'op') throw new Error('no op');
  return node.params;
};
/** The sheet written to a document and read again, by a page with no memory of the node */
function reopen() {
  const manifest = createManifest('doc-1');
  const read = fromManifest(manifest);
  const sheets = [{ ...read.sheets[0], nodes: sheet().nodes, edges: sheet().edges }];
  const written = serializeManifest(toManifest(manifest, sheets, read.activeSheet, read.sources));
  const id = `${make}-again`;
  const opened = parseManifest(written.split(JSON.stringify(make)).join(JSON.stringify(id)));
  if (!opened.success) throw new Error(JSON.stringify(opened.error));
  useSheetStore.setState({ nodes: fromManifest(opened.manifest).sheets[0].nodes });
  make = id;
  resetHistory();
}
function choose(param: string, value: string) {
  const spec = specOf(MAKE)?.params.find(p => p.id === param);
  if (!spec) throw new Error(param);
  const { unmount } = render(
    <ParamRow nodeId={make} opId={MAKE} param={spec} value={params()[param]} wiredFrom={null} />
  );
  fireEvent.click(screen.getByText(new RegExp(`${value}$`)));
  unmount();
  flushHistory();
}

beforeEach(() => {
  mockFacts = { width: 480, height: 400, rowBytes: 1920 };
  sheet().reset();
  make = sheet().addNode({ kind: 'op', op: MAKE }, { x: 0, y: 0 });
  resetHistory();
});

it.each([
  ['stride', 'rowBytes', 1920],
  ['height', 'rows', 400],
])('%s: Fixed keeps the picture', (choice, number, kept) => {
  const before = { ...params() };
  choose(choice, 'fixed');
  expect(params()).toEqual({ ...before, [choice]: 'fixed', [number]: kept });
  expect(applyHistory('undo')).toBe(true);
  expect(params()).toEqual(before);
});

it('leaves a number that was typed there, and the default when nothing is known', () => {
  sheet().setParam(make, 'rowBytes', 2048);
  choose('stride', 'fixed');
  expect(params()).toMatchObject({ stride: 'fixed', rowBytes: 2048 });
  mockFacts = null;
  choose('height', 'fixed');
  expect(params()).toMatchObject({ height: 'fixed', rows: 256 });
});

it.each([
  ['stride', 'auto', 'rowBytes', 1024, 1920, { rowBytes: 2564 }, 2564],
  ['stride', 'four', 'rowBytes', 1024, 1920, { rowBytes: 2564 }, 2564],
  ['height', 'auto', 'rows', 256, 400, { height: 399 }, 399],
])(
  '%s: %s takes the number out again, so the opened document has the new one',
  (choice, left, number, own, kept, facts, then) => {
    choose(choice, 'fixed');
    const fixed = { ...params() };
    expect(fixed[number]).toBe(kept);
    choose(choice, left);
    const after = { ...params() };
    expect(after).toEqual({ ...fixed, [choice]: left, [number]: own });
    expect(applyHistory('undo')).toBe(true);
    expect(params()).toEqual(fixed);
    expect(applyHistory('redo')).toBe(true);
    expect(params()).toEqual(after);
    // Undone, it's still a number that nobody typed
    applyHistory('undo');
    choose(choice, left);
    expect(params()).toEqual(after);

    reopen();
    mockFacts = { ...mockFacts, ...facts };
    choose(choice, 'fixed');
    expect(params()).toMatchObject({ [choice]: 'fixed', [number]: then });
  }
);

it('keeps a typed number through Auto and back', () => {
  choose('stride', 'fixed');
  sheet().setParam(make, 'rowBytes', 480);
  choose('stride', 'auto');
  expect(params()).toMatchObject({ stride: 'auto', rowBytes: 480 });
  reopen();
  choose('stride', 'fixed');
  expect(params()).toMatchObject({ stride: 'fixed', rowBytes: 480 });
});

it('keeps the same number typed in another sheet’s node of the same id', () => {
  choose('stride', 'fixed');
  const first = make;
  useSheetsStore.getState().add();
  make = sheet().addNode({ kind: 'op', op: MAKE }, { x: 0, y: 0 });
  expect(make).toBe(first);
  sheet().setParam(make, 'stride', 'fixed');
  sheet().setParam(make, 'rowBytes', 1920);
  choose('stride', 'auto');
  expect(params()).toMatchObject({ stride: 'auto', rowBytes: 1920 });
});

it('takes the number again after Auto and another width', () => {
  choose('stride', 'fixed');
  choose('stride', 'auto');
  mockFacts = { width: 500, height: 384, rowBytes: 2000 };
  choose('stride', 'fixed');
  expect(params()).toMatchObject({ stride: 'fixed', rowBytes: 2000 });
});

it('sets nothing with another choice, nor over a wired number', () => {
  choose('stride', 'four');
  expect(params()).toMatchObject({ stride: 'four', rowBytes: 1024 });
  const number = sheet().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  sheet().connect({ node: number, port: 'out' }, { node: make, port: 'rowBytes' });
  choose('stride', 'fixed');
  expect(params()).toMatchObject({ stride: 'fixed', rowBytes: 1024 });
});
