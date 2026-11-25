/**
 * An Input without a value says why on the node (task 141 fix 2): every source state's own words in
 * the field, never "no value" alone; a node whose source isn't in the document says so and is typed
 * into at once, the first edit giving it a new, empty inline source (nothing guessed).
 */
import { act, fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { InputField } from './input-field';
import { useInputBytes } from './use-input-bytes';
import { lookOf } from './input-value';

void i18n;

jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/document/web-storage', () => ({
  getHandle: () => Promise.resolve(null),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy(
    {},
    {
      get: (_t, k) => (k === 'ensureClient' ? () => new Promise(() => undefined) : () => undefined),
    }
  ),
}));

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

const inline = {
  id: 'src-1',
  kind: 'data',
  kindVersion: 1,
  mode: 'inline',
  form: 'text',
  value: '',
};
const embedded = {
  id: 'src-1',
  kind: 'data',
  kindVersion: 1,
  mode: 'embedded',
  form: 'hex',
  size: 9000,
  entry: 'sources/src-1/1.bin',
  masking: null,
};

/** An Input node reading src-1, its source in this state; the field's reason text */
function reasonOf(s: Omit<SourceRuntime, 'ref'> & { ref?: object }): string | null {
  useSourceStore.getState().put('src-1', { ref: inline, ...s } as SourceRuntime);
  const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
  useSheetStore.setState(st => ({
    nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source: 'src-1' } as typeof n) : n)),
  }));
  const { container, unmount } = render(
    <InputField nodeId={id} sourceId="src-1" width={300} maxHeight={200} />
  );
  const text = container.querySelector('[data-bm-input-reason]')?.textContent ?? null;
  unmount();
  return text;
}

describe('an Input without a value says why (task 141 fix 2)', () => {
  const none = { value: null, size: null };
  it.each([
    [
      'error (an entry missing from the file)',
      { ...none, ref: embedded, state: 'error', detail: 'entryMissing' },
      'This embedded input is missing from the file; an antivirus may have removed it',
    ],
    ['error (in words)', { ...none, state: 'error', detail: 'Disk full' }, 'Disk full'],
    [
      'unsupported-here (newer)',
      { ...none, state: 'unsupported-here', detail: 'newer' },
      'This needs a newer BinEye',
    ],
    [
      'unsupported-here (an encoding)',
      {
        ...none,
        ref: { ...inline, encoding: 'x-mars' },
        state: 'unsupported-here',
        detail: 'encoding',
      },
      'This text is in x-mars, an encoding this BinEye doesn’t have: a newer BinEye reads it',
    ],
    ['resolving (a text’s encoding loading)', { ...none, state: 'resolving' }, 'Reading…'],
    [
      'missing',
      { ...none, ref: { ...embedded, name: 'a.bin' }, state: 'missing' },
      'a.bin isn’t where the sheet says',
    ],
    [
      'needs-permission',
      { ...none, ref: { ...embedded, name: 'a.bin' }, state: 'needs-permission' },
      'The browser needs your permission to read a.bin again',
    ],
    [
      'awaiting-approval',
      { ...none, ref: { ...embedded, name: 'a.bin' }, state: 'awaiting-approval' },
      'This sheet links to a.bin. Read it?',
    ],
    [
      'blocked',
      { ...none, ref: { ...embedded, name: 'a.bin' }, state: 'blocked', detail: 'locked' },
      'Another program has a.bin locked',
    ],
    [
      'changed',
      { ...none, ref: { ...embedded, name: 'a.bin' }, state: 'changed' },
      'a.bin changed on disk while it was read. Reload to use it',
    ],
  ])('%s', (_name, s, words) => {
    expect(reasonOf(s as never)).toBe(words);
  });
});

describe('an Input whose source isn’t in the document (task 141 fix 2)', () => {
  it('says so, and the first edit gives it a new, empty inline source', () => {
    // The user's sheet: the node names src-1, which the document doesn't hold; src-2 is another's
    useSourceStore.getState().put('src-2', {
      ref: { ...inline, id: 'src-2', value: 'other' },
      state: 'ready',
      value: { hex: '6f74686572' },
      size: 5,
    } as SourceRuntime);
    const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    const made = (useSheetStore.getState().nodes.find(n => n.id === id) as { source: string })
      .source;
    useSourceStore.getState().remove(made);
    useSheetStore.setState(st => ({
      nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source: 'src-1' } as typeof n) : n)),
    }));
    const { container } = render(
      <InputField nodeId={id} sourceId="src-1" width={300} maxHeight={200} />
    );
    expect(container.querySelector('[data-bm-input-absent]')?.textContent).toBe(
      'This Input’s value isn’t in the document: type a new one or load a file'
    );
    // An editor, at once (not the "no value" line)
    expect(container.querySelector('[data-bm-input-reason]')).toBeNull();
    // Its Hex | Text switch is an edit: the node gets a new source, never src-1 or src-2
    act(() => {
      const text = container.querySelector('[data-bm-input-mode="text"]');
      if (!text) throw new Error('no Text chip');
      fireEvent.click(text);
    });
    const node = useSheetStore.getState().nodes.find(n => n.id === id) as { source: string };
    expect(node.source).not.toBe('src-1');
    expect(node.source).not.toBe('src-2');
    const src = useSourceStore.getState().sources[node.source];
    expect(src.state).toBe('ready');
    expect(src.ref).toMatchObject({ kind: 'data', mode: 'inline', form: 'text', value: '' });
    // The other Input's value is untouched
    expect(useSourceStore.getState().sources['src-2'].size).toBe(5);
  });

  it('the hook types into it: the bytes typed go into the new source', () => {
    const id = useSheetStore.getState().addNode({ kind: 'input' }, { x: 0, y: 0 });
    const made = (useSheetStore.getState().nodes.find(n => n.id === id) as { source: string })
      .source;
    useSourceStore.getState().remove(made);
    useSheetStore.setState(st => ({
      nodes: st.nodes.map(n => (n.id === id ? ({ ...n, source: 'src-7' } as typeof n) : n)),
    }));
    let value: ReturnType<typeof useInputBytes> | null = null;
    function Probe({ sourceId }: { sourceId: string }) {
      value = useInputBytes(id, sourceId, lookOf(undefined));
      return null;
    }
    render(<Probe sourceId="src-7" />);
    const v = value as unknown as ReturnType<typeof useInputBytes>;
    expect(v.state).toBe('absent');
    act(() => {
      v.bytes?.replace(0, 0, new Uint8Array([0x48, 0x69]));
      v.edited();
    });
    const node = useSheetStore.getState().nodes.find(n => n.id === id) as { source: string };
    expect(node.source).not.toBe('src-7');
    expect(useSourceStore.getState().sources[node.source].value).toEqual({ hex: '4869' });
  });
});
