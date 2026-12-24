/** A frame's edits as the document hears them, on a sheet and in a chain's definition */
import '@i18n';
import {
  chainWith,
  instanceOf,
  openInStores,
  sheetWith,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { hashChain } from '@shared/format/bitsmixer';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import {
  applyHistoryStep,
  flushHistory,
  historyActionLabel,
  historyDirty,
  useHistoryStore,
} from './history';
import { useChainsStore } from './chains';
import { goTo, onChainViewChanged, openInstance, shownReadOnly, useOpenChain } from './open-chain';
import { useSheetStore } from './sheet-store';

const sheet = useSheetStore.getState;
const PLACE = { x: -50, y: -80, width: 500, height: 300 };
const label = () => {
  const { undo } = useHistoryStore.getState();
  return undo && historyActionLabel(undo.name);
};
const builtIn = (() => {
  const card = { name: 'Hex', category: 'encode', colour: null };
  const chain = { ...chainWith(), id: 'encode.fixture.hex', card };
  const frames = [{ id: 'f1', title: 'Steps', colour: 'c2', ...PLACE }];
  const framed = { ...chain, sheet: { ...chain.sheet, frames } } as unknown as ChainDoc;
  return { ...framed, hash: hashChain(framed) };
})();

beforeEach(() => {
  goTo(0);
  const chain = chainWith();
  const uses = [
    instanceOf(chain, { id: 'one' }),
    instanceOf(chain, { id: 'two', x: 900 }),
    instanceOf(builtIn, { id: 'own', x: 1800 }),
  ];
  openInStores(sheetWith(uses, [], [chain, builtIn]));
});

it('is a change of its own, noticed without another', () => {
  jest.useFakeTimers();
  expect(historyDirty()).toBe(false);
  sheet().addFrame(PLACE);
  jest.advanceTimersByTime(2000);
  jest.useRealTimers();
  expect(historyDirty()).toBe(true);
  expect(label()).toBe('Add frame');
});

it('in a chain used twice is in the chain, once, and changes no version', () => {
  const { hash } = useChainsStore.getState().versions[0];
  let viewed = 0;
  const off = onChainViewChanged(() => viewed++);
  openInstance('one');
  const id = sheet().addFrame(PLACE) ?? '';
  flushHistory();
  sheet().changeFrame(id, 'renameFrame', { title: 'Encoding' });
  flushHistory();
  // An edit of the chain, not a pan of its view
  expect(viewed).toBe(0);
  off();
  goTo(0);
  openInstance('two');
  expect(sheet().frames).toEqual([{ id, title: 'Encoding', colour: 'c1', ...PLACE }]);
  const { versions } = useChainsStore.getState();
  expect(versions.filter(one => one.id !== builtIn.id)).toHaveLength(1);
  expect(versions[0].hash).toBe(hash);
  expect(historyDirty()).toBe(true);
  applyHistoryStep('undo');
  applyHistoryStep('undo');
  expect(historyDirty()).toBe(false);
  goTo(0);
  openInstance('one');
  expect(sheet().frames).toEqual([]);
});

it('in a built-in chain is shown, and isn’t changed', () => {
  openInstance('own');
  expect(useOpenChain.getState().levels).toHaveLength(1);
  expect(shownReadOnly()).toBe(true);
  const { frames, nodes } = sheet();
  expect(frames).toMatchObject([{ id: 'f1', title: 'Steps', ...PLACE }]);
  expect(sheet().addFrame(PLACE)).toBeNull();
  sheet().changeFrame('f1', 'renameFrame', { title: 'Mine' });
  sheet().moveFrames([{ id: 'f1', x: 0, y: 0 }], [{ id: 'hex', x: 9, y: 9 }]);
  sheet().removeFrame('f1');
  expect(sheet().frames).toEqual(frames);
  expect(sheet().nodes).toEqual(nodes);
  flushHistory();
  expect(historyDirty()).toBe(false);
  sheet().selectFrame('f1');
  expect(sheet().selectedFrame).toBe('f1');
});
