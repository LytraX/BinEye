/**
 * A List's lines in its field: past 4 KiB the document moves them into an entry, whose bytes the
 * field keeps or reads, never showing the list as empty; and nothing is typed over lines not read.
 */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ListInputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { rewriteHistorySource, resetHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { ListLinesField } from './list-lines-field';
import { ListProblem } from './list-problem';
import { useListLines } from './use-list-lines';

const mockEntries: Record<string, string> = {};
const mockSyncs = new Set<() => void>();
let mockRead = (name: string) => Promise.resolve(mockEntries[name]);
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve({
        readInputBytes: async (value: { entry: { name: string } }, at: number, count: number) =>
          new TextEncoder().encode(await mockRead(value.entry.name)).slice(at, at + count),
      }),
    onSyncChange: (fn: () => void) => {
      mockSyncs.add(fn);
      return () => mockSyncs.delete(fn);
    },
  },
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { docId: 'doc-1', forget: () => undefined },
}));

const drawn: string[] = [];
function Field({ node }: { node: ListInputNode }) {
  const { field, ...problem } = useListLines(node);
  if (!field.readOnly) drawn.push(field.value);
  return (
    <>
      <ListLinesField {...field} />
      <p>
        <ListProblem {...problem} />
      </p>
    </>
  );
}

const LONG = Array.from({ length: 1000 }, (_, i) => `item ${i}`).join('\n');
/** A source over an entry, as the document writes and opens one */
function entry(name: string, text: string): SourceRuntime {
  mockEntries[name] = text;
  const { length: size } = new TextEncoder().encode(text);
  const ref = { id: 'src-l', kind: 'data', kindVersion: 1, mode: 'embedded', form: 'text', size };
  return {
    ref: { ...ref, entry: name },
    state: 'ready',
    value: { entry: { name } },
    size,
  } as unknown as SourceRuntime;
}
const put = (source: SourceRuntime) => useSourceStore.getState().put('src-l', source);
const source = () => useSourceStore.getState().sources['src-l'];

/** The List's field, over `first` */
function field(first: SourceRuntime) {
  const id = useSheetStore.getState().addNode({ kind: 'input.list' }, { x: 0, y: 0 });
  put(first);
  useSheetStore.getState().setSource(id, 'src-l');
  const node = useSheetStore.getState().nodes.find(n => n.id === id) as ListInputNode;
  const { container } = render(<Field node={node} />);
  const area = container.querySelector('textarea') as HTMLTextAreaElement;
  return { area, says: () => container.querySelector('p')?.textContent };
}
const settle = () => act(() => new Promise(resolve => setTimeout(resolve)));

beforeEach(() => {
  mockRead = name => Promise.resolve(mockEntries[name]);
  drawn.length = 0;
  useSheetStore.getState().reset();
  useSourceStore.getState().reset();
  resetHistory();
});

it('keeps the lines typed when the document moves them into an entry, after the field is left', async () => {
  const { area } = field(entry('one', 'a'));
  await settle();
  act(() => area.focus());
  fireEvent.input(area, { target: { value: LONG } });
  const reads = jest.fn(mockRead);
  mockRead = reads;
  act(() => {
    const moved = entry('two', LONG);
    rewriteHistorySource(source().ref, moved);
    put(moved);
  });
  act(() => area.blur());
  await settle();
  expect(area.value).toBe(LONG);
  expect(area.readOnly).toBe(false);
  expect(reads).not.toHaveBeenCalled();
});

it('reads the lines of a document opened, and takes no typing before they are there', async () => {
  let give!: (text: string) => void;
  mockRead = () => new Promise(resolve => (give = resolve));
  const { area } = field(entry('three', LONG));
  await settle();
  act(() => area.focus());
  expect([area.value, area.readOnly]).toEqual(['', true]);
  give(LONG);
  await settle();
  expect(area.value).toBe(LONG);
  expect(area.readOnly).toBe(false);
  // A caret put in the field as it takes typing is put in this text
  expect(new Set(drawn)).toEqual(new Set([LONG]));
});

it('shows the last of its values, whichever is read first', async () => {
  const give: Record<string, () => void> = {};
  mockRead = name => new Promise(resolve => (give[name] = () => resolve(mockEntries[name])));
  const { area } = field(entry('four', 'first'));
  await settle();
  give.four();
  await settle();
  act(() => put(entry('five', 'second')));
  await settle();
  // The first is still shown, and isn't typed over the second
  expect([area.value, area.readOnly]).toEqual(['first', true]);
  act(() => put(entry('seven', 'last')));
  await settle();
  give.seven();
  await settle();
  give.five();
  await settle();
  expect([area.value, area.readOnly]).toEqual(['last', false]);
});

it('says why lines couldn’t be read', async () => {
  mockRead = () => Promise.reject(new Error('gone'));
  const { area, says } = field(entry('six', LONG));
  await settle();
  expect(says()).toBe('The value couldn’t be read: goneTry again');
  expect(area.readOnly).toBe(true);
  mockRead = () => Promise.resolve('');
  act(() => mockSyncs.forEach(fn => fn()));
  await settle();
  expect(says()).toBe('The items couldn’t be readTry again');
});

it.each(['Try again', 'the engine’s sync'])(
  'reads lines that couldn’t be read again: %s',
  async by => {
    mockRead = () => Promise.reject(new Error('gone'));
    const { area, says } = field(entry('eight', LONG));
    await settle();
    expect(area.value).toBe('');
    mockRead = name => Promise.resolve(mockEntries[name]);
    if (by === 'Try again') fireEvent.click(screen.getByRole('button', { name: by }));
    else act(() => mockSyncs.forEach(fn => fn()));
    await settle();
    expect([area.value, area.readOnly, says()]).toEqual([LONG, false, '']);
    expect(mockSyncs.size).toBe(0);
  }
);
