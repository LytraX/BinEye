/** A saved text in an encoding whose tables aren't loaded yet, as it is after a start */
import '@i18n';
import { act, render, waitFor } from '@testing-library/react';
import type * as Encodings from '@shared/tools/bitsmixer/encodings/encodings';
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

const mockTables = {
  here: false,
  come: (): unknown => undefined,
  fail: (_: Error): unknown => undefined,
};
jest.mock('@shared/tools/bitsmixer/encodings/encodings', () => {
  const actual = jest.requireActual<typeof Encodings>(
    '@shared/tools/bitsmixer/encodings/encodings'
  );
  // One object for each encoding, as the real ones are
  const made = new Map<string, Encodings.TextEncoding>();
  const later = (id: string | null | undefined) => {
    const encoding = actual.encodingOf(id);
    if (!encoding || !actual.isCjkKind(encoding.kind)) return encoding;
    const known = made.get(encoding.id);
    if (known) return known;
    const own: Encodings.TextEncoding = Object.create(encoding, {
      ready: { get: () => mockTables.here },
    });
    made.set(encoding.id, own);
    return own;
  };
  return {
    ...actual,
    encodingOf: later,
    encodingOrDefault: (id: string) => later(actual.encodingOrDefault(id).id),
    loadEncoding: async (id: string) => {
      await actual.loadEncoding(id);
      await new Promise<void>((come, fail) => Object.assign(mockTables, { come, fail }));
      mockTables.here = true;
      return later(id);
    },
  };
});

const nothing = () => undefined;
beforeEach(() => {
  window.matchMedia = (() => ({
    addEventListener: nothing,
    removeEventListener: nothing,
  })) as never;
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => jest.restoreAllMocks());

function savedText(form: 'hex' | 'text') {
  mockTables.here = false;
  useSourceStore.getState().put('src-1', {
    ref: {
      id: 'src-1',
      kind: 'data',
      kindVersion: 2,
      mode: 'embedded',
      form,
      encoding: 'gbk',
      size: 4,
      entry: 'sources/src-1/1.bin',
      masking: null,
    },
    state: 'ready',
    value: { hex: 'd2bbb6fe' },
    size: 4,
  });
  return useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
}

it.each(['hex', 'text'] as const)('is read once they are, and shown (%s)', async form => {
  const id = savedText(form);
  expect(encodingOf('gbk')?.ready).toBe(false);
  const { container, unmount } = render(
    <InputField nodeId={id} sourceId="src-1" width={300} maxHeight={200} />
  );
  const isHere = () => useSourceStore.getState().sources['src-1']?.state === 'ready';
  await waitFor(() => expect(isHere()).toBe(true));
  await act(() => new Promise(done => setTimeout(done, 20)));
  // The value is here and its tables aren't
  await waitFor(() => expect(container.textContent).toContain('Reading…'));
  expect(container.querySelector('textarea')).toBeNull();
  mockTables.come();
  const field = await waitFor(() => {
    const found = container.querySelector('textarea');
    if (!found) throw new Error('still reading');
    return found;
  });
  expect(encodingOf('gbk')?.ready).toBe(true);
  if (form === 'text') expect(field.value).toBe('一二');
  unmount();
});

it('is shown in Hex when they can’t be loaded, and Text says why it’s off', async () => {
  jest.spyOn(console, 'warn').mockImplementation(nothing);
  const id = savedText('text');
  const { container, unmount } = render(
    <InputField nodeId={id} sourceId="src-1" width={300} maxHeight={200} />
  );
  await waitFor(() => expect(container.textContent).toContain('Reading…'));
  await act(() => new Promise(done => setTimeout(done, 20)));
  mockTables.fail(new Error('offline'));
  await waitFor(() => expect(container.textContent).not.toContain('Reading…'));
  expect(container.querySelector('textarea')).not.toBeNull();
  const text = container.querySelector('[role="radio"][aria-disabled="true"], button[disabled]');
  expect(text?.textContent).toBe('Text');
  unmount();
});
