/** Make image's Fixed starts from the number that Auto worked out, in one step of Undo */
import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { specOf } from '@shared/tools/bitsmixer/ops';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';
import { applyHistory, resetHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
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
function choose(param: string, value: string) {
  const spec = specOf(MAKE)?.params.find(p => p.id === param);
  if (!spec) throw new Error(param);
  const { unmount } = render(
    <ParamRow nodeId={make} opId={MAKE} param={spec} value={params()[param]} wiredFrom={null} />
  );
  fireEvent.click(screen.getByText(new RegExp(`${value}$`)));
  unmount();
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
