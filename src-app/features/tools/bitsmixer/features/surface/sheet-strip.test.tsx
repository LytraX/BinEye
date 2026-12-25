/** When closing a sheet asks, and a sheet moved in the order */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DialogSystem } from '@shared/ui/dialog-system';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { collapse } from '@/bitsmixer/stores/chain-actions';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { SheetStrip } from './sheet-strip';

beforeAll(() => {
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
});

const sheet = (id: string) => ({
  ...{ id, displayName: id, nodes: [], edges: [], frames: [] },
  ...{ viewport: { x: 0, y: 0, zoom: 1 }, hideSpeedNotes: false },
});
const place = { x: 0, y: 0, width: 300, height: 200 };

it.each([
  ['no question', () => undefined, null],
  ['its frame', () => useSheetStore.getState().addFrame(place), 'Its frame goes with it.'],
  [
    'its frames',
    () => [1, 2].map(() => useSheetStore.getState().addFrame(place)),
    'Its 2 frames go with it.',
  ],
  [
    'its nodes, frames or not',
    () => {
      useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
      useSheetStore.getState().addFrame(place);
    },
    'Its node goes with it.',
  ],
])('closing a sheet asks with %s', (_, fill, words) => {
  act(() => {
    useDialogStore.setState({ open: false });
    useSheetsStore.getState().loadAll([sheet('One'), sheet('Two')], 'One');
    fill();
    // One that isn't shown is asked for too
    useSheetsStore.getState().select('Two');
  });
  render(
    <>
      <SheetStrip />
      <DialogSystem />
    </>
  );
  fireEvent.click(document.querySelector('[data-sheet-tab-close="One"]') as HTMLElement);
  if (words) expect(screen.getByRole('dialog')).toHaveTextContent(`Close One? ${words}`);
  else expect(screen.queryByText('One')).toBeNull();
});

describe('a sheet moved by its keys', () => {
  const order = () => useSheetsStore.getState().tabs.map(tab => tab.id);
  const drawn = () => screen.getAllByRole('tab').map(tab => tab.dataset.sheetTab);
  function press(id: string, key: string) {
    const tab = document.querySelector<HTMLElement>(`[data-sheet-tab="${id}"]`);
    act(() => tab?.focus());
    fireEvent.keyDown(tab as HTMLElement, { key, ctrlKey: true, shiftKey: true });
  }

  beforeEach(() => {
    act(() => useSheetsStore.getState().loadAll(['1', '2', '3', '4'].map(sheet), '2'));
  });

  it('is there in the document, and back with an undo', () => {
    render(<SheetStrip />);
    press('4', 'ArrowLeft');
    expect([order(), useSheetsStore.getState().activeId]).toEqual([['1', '2', '4', '3'], '2']);
    act(() => {
      flushHistory();
      applyHistory('undo');
    });
    expect(drawn()).toEqual(['1', '2', '3', '4']);
  });

  it('isn’t dragged on once another document is there, with sheets of the same ids', () => {
    render(<SheetStrip />);
    const at = { button: 0, buttons: 1, clientY: 5 };
    const [first] = screen.getAllByRole('tab');
    fireEvent.mouseDown(first, { ...at, clientX: 5 });
    fireEvent.mouseMove(first, { ...at, clientX: 60 });
    const ghost = () => document.querySelector('[data-tab-ghost]');
    expect(ghost()).not.toBeNull();
    act(() => useSheetsStore.getState().loadAll(['1', '2', '3', '4'].map(sheet), '2'));
    expect(ghost()).toBeNull();
  });

  it('goes beside the tab it passed, while the open chain’s sheet has no tab', () => {
    act(() => {
      const op = { kind: 'op', op: 'encode.base64.encode' } as const;
      collapse([useSheetStore.getState().addNode(op, { x: 0, y: 0 })]);
    });
    expect(useOpenChain.getState().levels).toHaveLength(1);
    render(<SheetStrip />);
    expect(drawn()).toEqual(['1', '3', '4']);
    press('1', 'ArrowRight');
    expect([order(), drawn()]).toEqual([
      ['2', '3', '1', '4'],
      ['3', '1', '4'],
    ]);
    press('4', 'ArrowLeft');
    press('4', 'ArrowLeft');
    expect(order()).toEqual(['2', '4', '3', '1']);
    expect(useOpenChain.getState().levels).toHaveLength(1);
  });
});
