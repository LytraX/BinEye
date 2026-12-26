import '@i18n';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { NodeMenu } from './node-menu';

beforeAll(() => registerOpTexts());

it('in a built-in chain’s definition the selection can only be copied', () => {
  const chain = { id: 'encode.fixture.hex', hash: 'sha256:0' };
  const levels = [{ chain, instance: null, sourceIds: new Map() }];
  const store = useSheetStore.getState();
  const op = store.addNode({ kind: 'op', op: 'bytes.order.reverse' }, { x: 0, y: 0 });
  const dot = store.addNode({ kind: 'reroute' }, { x: 200, y: 0 });
  store.setSelected([op, dot]);
  useOpenChain.setState({ levels });
  render(<NodeMenu nodeId={op} at={{ anchor: { x: 0, y: 0 } }} onClose={() => undefined} />, {
    wrapper: MemoryRouter,
  });
  const reasons = screen
    .getAllByRole('menuitem')
    .slice(0, 9)
    .map(item => [item.dataset.selectionAction, item.textContent.includes('Built in: read-only')]);
  expect(Object.fromEntries(reasons)).toEqual({
    collapse: true,
    save: false,
    bypass: true,
    connected: false,
    frame: true,
    copy: false,
    cut: true,
    duplicate: true,
    delete: true,
  });
  act(() => useOpenChain.setState({ levels: [] }));
});
