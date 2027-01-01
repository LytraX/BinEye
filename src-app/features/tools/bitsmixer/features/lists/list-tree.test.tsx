import assert from 'node:assert/strict';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import english from '@shared/i18n/languages/en/tools/bitsmixer';
import ui from '@shared/i18n/languages/en/ui';
import { LIST_TRAILER, type ListInfo } from '@shared/tools/bitsmixer/list-value';
import { runtime } from '@/bitsmixer/engine/runtime';
import { COPY_MAX } from '@/bitsmixer/features/tree/copy';
import { ListTree } from './list-tree';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: jest.fn() },
}));

const i18n = createInstance();
const writeText = jest.fn().mockResolvedValue(undefined);
const request = jest.fn();
const entries = ['View full value', 'Copy value', 'Copy as JSON', 'Copy path'];
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const ClipboardConstructor = Object.getOwnPropertyDescriptor(window, 'ClipboardItem');

class ClipboardItemStub {
  constructor(readonly parts: Record<string, Promise<Blob>>) {}
}

beforeAll(async () => {
  await i18n.init({
    lng: 'en',
    resources: { en: { translation: { ui, tools: { bitsmixer: english } } } },
  });
  Object.defineProperty(window, 'ClipboardItem', { configurable: true, value: ClipboardItemStub });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText,
      async write([item]: ClipboardItemStub[]) {
        const blob = await item.parts['text/plain'];
        const text = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') resolve(reader.result);
            else reject(new Error('Clipboard item did not contain text'));
          };
          reader.onerror = reject;
          reader.readAsText(blob);
        });
        await writeText(text);
      },
    },
  });
});

afterAll(() => {
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
  if (ClipboardConstructor) Object.defineProperty(window, 'ClipboardItem', ClipboardConstructor);
  else Reflect.deleteProperty(window, 'ClipboardItem');
});

beforeEach(() => {
  writeText.mockClear();
  request.mockReset();
  jest.spyOn(runtime, 'ensureClient').mockResolvedValue({
    request,
  } as unknown as Awaited<ReturnType<typeof runtime.ensureClient>>);
});

function show(item: ListInfo['item'], bytes: Uint8Array, length = bytes.length) {
  const info: ListInfo = {
    item,
    source: false,
    count: 4,
    indexOffset: length * 4,
    stride: length,
    base: 0,
    lastLength: length,
    skipped: 0,
    firstSkipped: 0,
    size: length * 4 + LIST_TRAILER,
  };
  request.mockImplementation(() => ({ result: Promise.resolve({ bytes }) }));
  const sheetMenu = jest.fn();
  const { container } = render(
    <I18nextProvider i18n={i18n}>
      <div onContextMenu={sheetMenu}>
        <ListTree monitor="tree" node="list" port="out" info={info} width={280} height={180} />
      </div>
    </I18nextProvider>
  );
  const row = container.querySelector('[data-bm-list-row="3"]');
  const footer = container.querySelector('button[data-bm-list-copy]');
  assert(row && footer);
  const rowActions = () => row.querySelector('[data-bm-row-actions]');
  const open = async () => {
    await waitFor(() => expect(row.textContent).not.toBe('3…'));
    expect(fireEvent.contextMenu(row, { clientX: 40, clientY: 40 })).toBe(false);
    expect(sheetMenu).not.toHaveBeenCalled();
  };
  return { open, footer, rowActions };
}

const text = 'line\n"quoted"';
const wide = new Uint8Array(20);
wide.set([0, 0, 128, 0]);
const wideBody = new DataView(wide.buffer, 4);
wideBody.setBigUint64(0, 1n, true);
wideBody.setBigUint64(8, 1n, true);
const digits = '18446744073709551617';
const cases = [
  ['text', new TextEncoder().encode(text), text, JSON.stringify(text)],
  ['number', wide, digits, digits],
  ['bool', Uint8Array.of(0), 'false', 'false'],
  ['bytes', Uint8Array.of(0, 171, 255), '00abff', '"00abff"'],
] as const;

it.each(cases)('copies a %s row using the shared menu', async (item, bytes, value, json) => {
  const { open, footer, rowActions } = show(item, bytes);
  await open();
  const menu = screen.getByText(entries[0]).parentElement?.parentElement;
  assert(menu);
  expect(
    Array.from(menu.children)
      .map(el => el.textContent)
      .filter(Boolean)
  ).toEqual(entries);
  expect(screen.queryByText('Copy key')).not.toBeInTheDocument();
  expect(screen.queryByText('Copy key and value')).not.toBeInTheDocument();
  expect(writeText).not.toHaveBeenCalled();
  expect(screen.getByText('[3]')).toBeInTheDocument();

  fireEvent.click(screen.getByText('Copy value'));
  await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(value));
  await waitFor(() => expect(rowActions()).toHaveAttribute('data-copy-complete'));
  expect(footer).not.toHaveAttribute('data-copy-complete');
  fireEvent.click(footer);
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
  expect(writeText).toHaveBeenLastCalledWith(value);
  await waitFor(() => expect(footer).toHaveAttribute('data-copy-complete'));
  expect(screen.queryByText('Copied')).not.toBeInTheDocument();

  await open();
  fireEvent.click(screen.getByText('Copy as JSON'));
  await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(json));
  await open();
  request.mockClear();
  fireEvent.click(screen.getByText('Copy path'));
  await waitFor(() => expect(writeText.mock.calls).toEqual([[value], [value], [json], ['$[3]']]));
  expect(request).not.toHaveBeenCalled();
});

it('disables copies that need to read an oversized item', async () => {
  const { open, footer, rowActions } = show(
    'text',
    new TextEncoder().encode('prefix'),
    COPY_MAX + 1
  );
  await open();
  request.mockClear();
  expect(footer).toBeDisabled();
  for (const label of entries.slice(1, 3)) {
    const item = screen.getByText(label);
    expect(item.parentElement).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(item);
  }
  expect(writeText).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Copy path'));
  await waitFor(() => expect(rowActions()).toHaveAttribute('data-copy-complete'));
  expect(writeText.mock.calls).toEqual([['$[3]']]);
  expect(request).not.toHaveBeenCalled();
});

test('the rows of a list stay while the next one of the same output is read', async () => {
  const list = (indexOffset: number): ListInfo => ({
    item: 'text',
    source: false,
    count: 1,
    indexOffset,
    stride: 3,
    base: 0,
    lastLength: 3,
    skipped: 0,
    firstSkipped: 0,
    size: indexOffset + LIST_TRAILER,
  });
  const view = (info: ListInfo, node = 'list') => (
    <I18nextProvider i18n={i18n}>
      <ListTree monitor="tree" node={node} port="out" info={info} width={280} height={180} />
    </I18nextProvider>
  );
  const answer = (word: string) =>
    request.mockImplementation(() => ({
      result: Promise.resolve({ bytes: new TextEncoder().encode(word) }),
    }));
  answer('one');
  const { container, rerender } = render(view(list(3)));
  const row = () => container.querySelector('[data-bm-list-row="0"]')?.textContent;
  await waitFor(() => expect(row()).toContain('one'));

  // Two lists come before the rows of either are read
  request.mockImplementation(() => ({ result: new Promise(() => undefined) }));
  rerender(view(list(4)));
  rerender(view(list(5)));
  expect(row()).toContain('one');

  answer('two');
  rerender(view(list(6)));
  expect(row()).toContain('one');
  await waitFor(() => expect(row()).toContain('two'));
  request.mockImplementation(() => ({ result: new Promise(() => undefined) }));
  rerender(view(list(6), 'another'));
  expect(row()).toBe('0…');
});
