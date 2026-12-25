import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@i18n';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import { applyHistory, historyStepIds, resetHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { ParamRow } from './param-row';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy({}, { get: () => () => new Promise(() => undefined) }),
}));

it('makes one step of a slow double click on Channels’ switches', async () => {
  registerOpTexts();
  useSheetStore.getState().reset();
  const op = 'image.channels.select';
  const id = useSheetStore.getState().addNode({ kind: 'op', op }, { x: 0, y: 0 });
  const param = specOf(op)?.params.find(p => p.id === 'channels') as OpParam;
  function Row() {
    const node = useSheetStore(s => s.nodes.find(n => n.id === id));
    const value = node?.kind === 'op' ? node.params.channels : undefined;
    return (
      <ParamRow nodeId={id} opId={op} param={param} value={value ?? 'rgba'} wiredFrom={null} />
    );
  }
  const kept = () => {
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    return node?.kind === 'op' ? (node.params.channels ?? 'rgba') : null;
  };
  render(<Row />);
  resetHistory();
  const red = screen.getByRole('switch', { name: 'Red' });
  fireEvent.click(red, { detail: 1 });
  await waitFor(() => expect(kept()).toBe('gba'));
  fireEvent.click(red, { detail: 2 });
  expect(kept()).toBe('r');
  expect(historyStepIds().undo).toHaveLength(1);
  act(() => void applyHistory('undo'));
  expect(kept()).toBe('rgba');
});
