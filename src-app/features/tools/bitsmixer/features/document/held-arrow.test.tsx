/** An arrow held in a stepper of a document that writes its working copy: one step, and the last number written */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { AmountStepper } from '@ui/controls/amount-stepper/amount-stepper';
import { createManifest, serializeManifest } from '@shared/format/bitsmixer';
import type * as DesktopClient from '@shared/tools/bitsmixer/client/desktop';
import { hostStorage } from '@utils/store/host-storage';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type * as DesktopHost from './desktop-host-test-utils';
import { approve, client, contentWith, disk, resetDesktopHost } from './desktop-host-test-utils';
import { Documents } from './document';
import { PERSIST_DELAY_MS, VIEW_PERSIST_DELAY_MS } from './document-limits';
import { useHistoryControls } from './history-controls';
import { BM_SESSION_KEY } from './session-record';

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  ...jest.requireActual<typeof DesktopClient>('@shared/tools/bitsmixer/client/desktop'),
  hasDesktopHost: () => true,
  hostMatch: () => Promise.resolve('same'),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: jest.requireActual<typeof DesktopHost>('./desktop-host-test-utils').runtime,
}));

const FILE = 'C:\\Cases\\A.bitsmixer.bineye';
const REPEAT = 35;
let doc: Documents;
let id = '';

const shift = (): number => {
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  return node?.kind === 'op' ? Number(node.params.shift) : NaN;
};
function Harness() {
  useHistoryControls();
  const shown = useSheetStore(shift);
  return (
    <>
      <AmountStepper
        control={{ max: 9999, disabled: false, shown, clampedFrom: null }}
        min={1}
        typeable
        onAmount={n => useSheetStore.getState().setParam(id, 'shift', n)}
      />
      <button>elsewhere</button>
    </>
  );
}

const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const field = () => screen.getByRole('textbox');
const down = (key = 'ArrowUp', repeat = false) =>
  fireEvent.keyDown(field(), { key, code: key, repeat });
const up = (key = 'ArrowUp') => fireEvent.keyUp(field(), { key, code: key });
/** Its repeats for so long; the key stays down */
async function hold(ms: number, key = 'ArrowUp', goesOn = false): Promise<void> {
  down(key, goesOn);
  for (let at = 0; at < ms; at += REPEAT) {
    await pass(REPEAT);
    down(key, true);
  }
  await pass(REPEAT);
}
async function press(): Promise<void> {
  down();
  await pass(10);
  up();
}
/** The number after each undo, back to the document as it was opened, after redo gave the same */
function undone(): number[] {
  const numbers: number[] = [];
  const last = shift();
  act(() => {
    while (applyHistory('undo')) numbers.push(shift());
    for (const n of [...numbers.slice(0, -1).reverse(), last]) {
      applyHistory('redo');
      expect(shift()).toBe(n);
    }
  });
  return numbers;
}
const numberIn = (content = ''): number => Number(/"shift":\s*(\d+)/.exec(content)?.[1]);
/** What the working copy has once nothing waits any more */
async function written(): Promise<number> {
  await pass(PERSIST_DELAY_MS + 50);
  return numberIn([...disk.work.values()].at(-1));
}

beforeEach(async () => {
  jest.useFakeTimers();
  resetDesktopHost();
  hostStorage.removeItem(BM_SESSION_KEY);
  useDocStore.getState().set({ message: null, reopen: null, path: null, dirty: false });
  disk.files.set(FILE, contentWith(serializeManifest(createManifest()), new Map()));
  approve(FILE);
  Object.assign(window, { bineye: {} });
  doc = new Documents();
  doc.start();
  await doc.flush();
  await doc.openPath(FILE);
  id = useSheetStore.getState().addNode({ kind: 'op', op: 'cipher.rot.caesar' }, { x: 0, y: 0 });
  useSheetStore.getState().setParam(id, 'shift', 1);
  flushHistory();
  await doc.flush();
  await pass(2 * VIEW_PERSIST_DELAY_MS);
  resetHistory();
  render(<Harness />);
  act(() => field().focus());
});
afterEach(() => {
  doc.retire();
  Reflect.deleteProperty(window, 'bineye');
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it.each([50, 150, 250, 350])('a press, and a hold %i ms after it: two steps', async gap => {
  await press();
  await pass(gap);
  await hold(1500);
  up();
  expect(shift()).toBeGreaterThan(40);
  expect(undone()).toEqual([2, 1]);
  expect(await written()).toBe(shift());
});

it('up, then at once down: two steps', async () => {
  await hold(1000);
  up();
  const most = shift();
  await hold(700, 'ArrowDown');
  up('ArrowDown');
  expect(shift()).toBeLessThan(most);
  expect(undone()).toEqual([most, 1]);
  expect(await written()).toBe(shift());
});

it('nothing is written while the key is held, however long, and soon after it', async () => {
  await press();
  await hold(5000);
  expect(numberIn([...disk.work.values()].at(-1))).toBe(1);
  up();
  expect(await written()).toBe(shift());
});

it('a look around before it, whose write is due meanwhile', async () => {
  await press();
  await pass(PERSIST_DELAY_MS + 50);
  act(() => useSheetStore.getState().setViewport({ x: 5, y: 5, zoom: 1 }));
  await pass(VIEW_PERSIST_DELAY_MS - 200);
  await hold(1000);
  up();
  expect(undone()).toEqual([2, 1]);
});

it('a write that waited for another one, and whose turn comes meanwhile', async () => {
  const { docSave } = client;
  let go = (): void => undefined;
  const gate = new Promise<void>(resolve => (go = resolve));
  jest.spyOn(client, 'docSave').mockImplementationOnce(async (...args) => {
    await gate;
    return docSave(...args);
  });
  await press();
  await pass(PERSIST_DELAY_MS + 10);
  await press();
  await pass(PERSIST_DELAY_MS + 10);
  await hold(500);
  go();
  await hold(500, 'ArrowUp', true);
  up();
  expect(undone()).toEqual([3, 2, 1]);
  expect(await written()).toBe(shift());
});

describe('written after every end of it', () => {
  const chord = (key: string) => fireEvent.keyDown(field(), { key, code: 'KeyZ', ctrlKey: true });
  it.each<[string, () => unknown]>([
    ['the window loses the focus, with no key-up', () => fireEvent.blur(window)],
    ['a press elsewhere, with no key-up', () => fireEvent.pointerDown(document.body)],
    ['Tab', () => down('Tab')],
    ['Enter', () => down('Enter')],
    ['Escape', () => down('Escape')],
  ])('%s', async (_, end) => {
    await press();
    await hold(700);
    act(() => void end());
    expect(await written()).toBe(shift());
    expect(undone()).toEqual([2, 1]);
  });

  it('undo with the key down', async () => {
    await press();
    await hold(700);
    act(() => void chord('z'));
    act(() => void applyHistory('undo'));
    expect(shift()).toBe(2);
    expect(await written()).toBe(2);
  });
});

it('a Save in the middle writes the number of that moment', async () => {
  await press();
  await hold(700);
  const now = shift();
  await act(() => doc.save());
  expect(numberIn(disk.files.get(FILE))).toBe(now);
  down('ArrowUp', true);
  await pass(REPEAT);
  up();
  expect(shift()).toBe(now + 1);
  expect(await written()).toBe(now + 1);
  expect(useDocStore.getState().dirty).toBe(true);
});

it('closing the window in the middle writes the number of that moment', async () => {
  await press();
  await hold(700);
  await act(async () => void (await window.bineye?.beforeClose?.()));
  expect(numberIn([...disk.work.values()].at(-1))).toBe(shift());
  expect(shift()).toBeGreaterThan(20);
});

it.each([100, 400])('a number typed, and a hold %i ms after it: one step', async gap => {
  fireEvent.input(field(), { target: { value: '30' } });
  await pass(gap);
  await hold(1500);
  up();
  expect(shift()).toBeGreaterThan(60);
  expect(undone()).toEqual([1]);
  expect(await written()).toBe(shift());
});

describe('the repeats that a slow page still has to write are the hold’s', () => {
  it.each<[string, () => unknown]>([
    ['Tab', () => down('Tab')],
    ['Enter', () => down('Enter')],
    ['a press elsewhere', () => fireEvent.pointerDown(screen.getByText('elsewhere'))],
    ['the other arrow', () => down('ArrowDown')],
    ['the key let go', () => up()],
  ])('%s', async (_, end) => {
    await hold(300);
    const drawn = shift();
    for (let i = 0; i < 3; i++) down('ArrowUp', true);
    end();
    const most = drawn + 3;
    act(() => {
      field().blur();
      flushHistory();
      useSheetStore.getState().setParam(id, 'shift', 500);
      flushHistory();
    });
    // The other arrow's own step comes before these: a browser draws between the two listeners of its
    // key, and a test doesn't
    expect(undone().slice(-2)).toEqual([most, 1]);
  });

  it('undo’s keys take back all of it', async () => {
    await hold(300);
    for (let i = 0; i < 3; i++) down('ArrowUp', true);
    fireEvent.keyDown(field(), { key: 'z', code: 'KeyZ', ctrlKey: true });
    act(() => void applyHistory('undo'));
    expect(shift()).toBe(1);
  });
});
