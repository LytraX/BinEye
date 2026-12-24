/** When closing a sheet asks */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DialogSystem } from '@shared/ui/dialog-system';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { SheetStrip } from './sheet-strip';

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
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  const sheet = (id: string) => ({
    ...{ id, displayName: id, nodes: [], edges: [], frames: [] },
    ...{ viewport: { x: 0, y: 0, zoom: 1 }, hideSpeedNotes: false },
  });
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
