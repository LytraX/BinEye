import { act, fireEvent, render, screen } from '@testing-library/react';
import '@i18n';
import { CONVOLVE, KERNEL_TEXTS } from '@shared/tools/bitsmixer/convolve-kernels';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import { applyHistory, resetHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { ParamRow } from './param-row';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy({}, { get: () => () => new Promise(() => undefined) }),
}));

it('Your own in Convolve’s list starts from the kernel chosen before, in one step', () => {
  registerOpTexts();
  useSheetStore.getState().reset();
  const id = useSheetStore.getState().addNode({ kind: 'op', op: CONVOLVE }, { x: 0, y: 0 });
  const param = specOf(CONVOLVE)?.params.find(p => p.id === 'kernel') as OpParam;
  const params = () => {
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    return node?.kind === 'op' ? node.params : {};
  };
  function Row() {
    useSheetStore(s => s.nodes);
    return (
      <ParamRow
        nodeId={id}
        opId={CONVOLVE}
        param={param}
        value={params().kernel ?? 'sharpen'}
        wiredFrom={null}
      />
    );
  }
  const choose = (name: string) => {
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(screen.getByRole('option', { name }));
  };
  render(<Row />);
  choose('Sobel across');
  resetHistory();
  choose('Your own');
  expect(params()).toMatchObject({ kernel: 'own', weights: KERNEL_TEXTS.sobelAcross });
  act(() => void applyHistory('undo'));
  expect(params().kernel).toBe('sobelAcross');
  expect(params().weights ?? KERNEL_TEXTS.sharpen).toBe(KERNEL_TEXTS.sharpen);
});
