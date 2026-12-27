/** A saved text in an encoding whose tables aren't loaded yet, as it is after a start */
import '@i18n';
import { render, waitFor } from '@testing-library/react';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { InputField } from './input-field';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    inputSent: () => 'sent',
    ensureClient: () =>
      Promise.resolve({
        request: () => ({
          result: Promise.resolve({ bytes: Uint8Array.of(0xd2, 0xbb, 0xb6, 0xfe) }),
        }),
      }),
  },
}));

it('is read once they are, and shown', async () => {
  useSourceStore.getState().put('src-1', {
    ref: {
      id: 'src-1',
      kind: 'data',
      kindVersion: 2,
      mode: 'embedded',
      form: 'text',
      encoding: 'gbk',
      size: 4,
      entry: 'sources/src-1/1.bin',
      masking: null,
    },
    state: 'ready',
    value: { hex: 'd2bbb6fe' },
    size: 4,
  });
  const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  expect(encodingOf('gbk')?.ready).toBe(false);
  const { container } = render(
    <InputField nodeId={id} sourceId="src-1" width={300} maxHeight={200} />
  );
  expect(container.textContent).toContain('Reading…');
  await waitFor(() => expect(container.querySelector('textarea')?.value).toBe('一二'));
});
