/**
 * An Input whose sheet is shown again: its field is made anew and its value read again, and until
 * the bytes are here it's as high as it was, with the source's size and its line ends.
 */
import '@i18n';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { FIELD_BAR_HEIGHT, hexFieldLayout } from '@shared/tools/bitsmixer/input-field-layout';
import { STEADY_MS } from '@/bitsmixer/utils/use-steady-text';
import { hexCharWidth } from '@/bitsmixer/features/hex/hex-render';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { InputField } from './input-field';

let mockAnswer: () => void = () => undefined;
const mockBytes = new TextEncoder().encode('one\r\ntwo\r\nthree\r\n'.repeat(4));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    inputSent: () => 'sent',
    ensureClient: () =>
      Promise.resolve({
        request: () => ({
          result: new Promise(done => (mockAnswer = () => done({ bytes: mockBytes }))),
        }),
      }),
  },
}));

/** What the browser would lay the field out at */
const LAID_OUT = 137;
const nothing = () => undefined;
let id = '';

beforeEach(() => {
  window.matchMedia = (() => ({
    addEventListener: nothing,
    removeEventListener: nothing,
  })) as never;
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(LAID_OUT);
  useSourceStore.getState().reset();
  useSheetStore.getState().reset();
});
afterEach(() => {
  cleanup();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function refOf(form: 'hex' | 'text', entry = '1'): SourceDoc {
  return {
    id: 'src-1',
    kind: 'data',
    kindVersion: 2,
    mode: 'embedded',
    form,
    size: mockBytes.length,
    entry: `sources/src-1/${entry}.bin`,
    masking: null,
  };
}

function put(ref: SourceDoc) {
  useSourceStore.getState().put('src-1', {
    ref,
    state: 'ready',
    value: { entry: { doc: 'doc-1', name: `sources/src-1/1.bin`, mask: null } },
    size: mockBytes.length,
  });
  id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
}

function show(width = 300) {
  const { container, unmount } = render(
    <InputField nodeId={id} sourceId="src-1" width={width} maxHeight={200} />
  );
  const field = container.firstElementChild;
  if (!(field instanceof HTMLElement)) throw new Error('no field');
  return { field, unmount };
}

/** Shown with its value, as it is before the switch to another sheet */
async function shown(): Promise<void> {
  const { field, unmount } = show();
  await waitFor(() => {
    mockAnswer();
    expect(field.querySelector('textarea')).not.toBeNull();
  });
  await waitFor(() => expect(field.style.minHeight).toBe(''));
  unmount();
}

it('is as high in Hex as its value makes it, the first time too', () => {
  put(refOf('hex'));
  const { field } = show();
  const { height } = hexFieldLayout(mockBytes.length, 300, 200, hexCharWidth());
  expect(height).toBeGreaterThan(0);
  expect(field.style.minHeight).toBe(`${FIELD_BAR_HEIGHT + height}px`);
  expect(field.textContent).toContain(`${mockBytes.length} B`);
});

it('keeps the height and the line ends it had in Text', async () => {
  put(refOf('text'));
  await shown();
  const { field } = show();
  expect(field.querySelector('textarea')).toBeNull();
  expect(field.style.minHeight).toBe(`${LAID_OUT}px`);
  expect(field.textContent).toContain('CRLF');
  expect(field.textContent).toContain(`${mockBytes.length} B`);
});

it('keeps none for another width or another value', async () => {
  put(refOf('text'));
  await shown();
  const wider = show(400);
  expect(wider.field.style.minHeight).toBe('');
  wider.unmount();
  put(refOf('text', '2'));
  const { field } = show();
  expect(field.style.minHeight).toBe('');
  expect(field.textContent).not.toContain('CRLF');
});

it('says that it reads only when that lasts', async () => {
  jest.useFakeTimers();
  put(refOf('hex'));
  const { field } = show();
  const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
  await wait(STEADY_MS - 1);
  expect(field.textContent).not.toContain('Reading…');
  await wait(1);
  expect(field.textContent).toContain('Reading…');
});

it('has its copy button until it says that it reads, and copies nothing before the bytes', () => {
  put(refOf('hex'));
  const { field } = show();
  const button = field.querySelector('[data-bm-input-copy]');
  if (!(button instanceof HTMLButtonElement)) throw new Error('no copy button');
  expect(button.disabled).toBe(false);
  expect(() => fireEvent.click(button)).not.toThrow();
});
