/**
 * The drop-to-add popover: the tool's candidate list — only what can take the wire,
 * exact before per-item before chip-and-`any` — and the shared frame's keyboard: the search has
 * the focus, arrows walk the list, Enter chooses, Escape cancels leaving nothing.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { DropAddPopover, type DropEntry } from '@features/node-canvas/picker/drop-add-popover';
import { searchEntries as searchPopover } from '@features/node-canvas/picker/search';
import { CATEGORY_ORDER } from '@shared/tools/bitsmixer/op-spec';
import { allOps, registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { opSignature } from '@/bitsmixer/features/nodes/port-hover';
import type { Entry } from '@/bitsmixer/features/picker/entry';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { renderHook } from '@testing-library/react';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { useEntries } from '@/bitsmixer/features/picker/use-entries';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { goTo, openInstance } from '@/bitsmixer/stores/open-chain';
import { searchSidebarEntries as searchEntries } from '@shared/utils/sidebar-search';
import {
  dropCandidates,
  entryPorts,
  everyCandidate,
  firstOutput,
  type DropCandidate,
} from './drop-add';

void i18n;

beforeAll(() => {
  registerOpTexts();
  window.matchMedia ??= ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  // presence check, not a call: the jsdom element has no scrollIntoView to spy on
  // eslint-disable-next-line @typescript-eslint/unbound-method
  Element.prototype.scrollIntoView ??= () => undefined;
});

/** The picker's op entries, built the picker's way (title = id here: keys need no texts) */
function opEntries(): Entry[] {
  return allOps()
    .filter(spec => !spec.internal)
    .map(spec => ({
      key: spec.id,
      title: spec.id,
      aliases: spec.aliases ?? [],
      description: '',
      node: { kind: 'op', op: spec.id } as NewNode,
      group: spec.category,
      color: '',
      ...opSignature(spec),
    }));
}

const tr = (key: string, values?: Record<string, unknown>) => {
  const v = typeof values?.port === 'string' ? values.port : values?.type;
  return `${key}:${typeof v === 'string' ? v : ''}`;
};
const keys = (c: readonly DropCandidate[]) => c.map(x => x.entry.key);
const find = (c: readonly DropCandidate[], key: string) => c.find(x => x.entry.key === key);

describe('the drop-to-add candidates', () => {
  it('from a bytes wire: the bytes ports lead, the text ones ride in behind the Decode chip', () => {
    const c = dropCandidates(opEntries(), { direction: 'output', carried: 'bytes' }, tr);
    expect(find(c, 'encode.base64.decode')?.landing).toBe('in'); // its first accepting input
    expect(find(c, 'text.encoding.decode')?.landing).toBe('in');
    const exact = keys(c).indexOf('encode.base64.decode'); // a bytes port: taken as it is
    const chip = keys(c).indexOf('bridge.text.to-number'); // a text port: reached through the chip
    expect(chip).toBeGreaterThanOrEqual(0);
    expect(exact).toBeLessThan(chip); // an exact match leads the chip one
  });

  it('from a text wire: the text ports, and the bytes ones take text as it is', () => {
    const c = dropCandidates(opEntries(), { direction: 'output', carried: 'text' }, tr);
    expect(find(c, 'bridge.text.to-number')).toBeTruthy();
    expect(find(c, 'encode.base64.decode')).toBeTruthy(); // a bytes port takes a text wire: its bytes
    expect(find(c, 'list.choose.filter')).toBeUndefined(); // its input takes a list whole
  });

  it('from Decode image’s Orientation: Turn first, as its input has that name', () => {
    const drag = {
      direction: 'output',
      carried: 'number',
      port: 'orientation',
      category: 'image',
    } as const;
    const c = dropCandidates(opEntries(), drag, tr);
    expect(c[0]).toMatchObject({ entry: { key: 'image.area.turn' }, landing: 'orientation' });
    const other = dropCandidates(opEntries(), { ...drag, port: 'frames' }, tr);
    expect(keys(other)).toEqual(keys(dropCandidates(opEntries(), { ...drag, port: 'out' }, tr)));
    expect(keys(c).filter(key => key !== 'image.area.turn')).toEqual(
      keys(other).filter(key => key !== 'image.area.turn')
    );
  });

  it('the same name is another thing in another category', () => {
    const from = (port: string, category: string) =>
      dropCandidates(opEntries(), { direction: 'output', carried: 'bytes', port, category }, tr);
    expect(from('privateKey', 'pq')[0].entry.key).toMatch(/^pq\..*sign$/);
    expect(from('privateKey', 'pq')[0].landing).toBe('privateKey');
    expect(find(from('publicKey', 'pq'), 'pq.mldsa.verify')?.landing).toBe('publicKey');
    expect(keys(from('key', 'bits'))[0]).not.toMatch(/^token/);
  });

  it('back from Turn’s Orientation: Decode image’s own, not the Frames before it', () => {
    const port = entryPorts({ kind: 'op', op: 'image.area.turn' }, 'in')[1];
    const c = dropCandidates(opEntries(), { direction: 'input', port, category: 'image' }, tr);
    expect(c[0]).toMatchObject({ entry: { key: 'image.file.decode' }, landing: 'orientation' });
  });

  it('from a list wire: what takes it whole first, and per item after it', () => {
    const c = dropCandidates(opEntries(), { direction: 'output', carried: 'list<text>' }, tr);
    const whole = keys(c).indexOf('list.join.join'); // its port takes a list whole
    const each = keys(c).indexOf('text.measure.length'); // text port: the list runs per item
    expect(whole).toBeGreaterThanOrEqual(0);
    expect(each).toBeGreaterThanOrEqual(0);
    expect(whole).toBeLessThan(each);
  });

  it('from a Reroute with nothing on it, anything with an input stands', () => {
    const c = dropCandidates(opEntries(), { direction: 'output', carried: 'any' }, tr);
    expect(find(c, 'encode.base64.decode')).toBeTruthy();
    expect(find(c, 'bridge.text.to-number')).toBeTruthy();
  });

  it('from an empty list input: the outputs it takes, whole before per item', () => {
    const c = dropCandidates(
      opEntries(),
      { direction: 'input', port: { id: 'in', direction: 'in', type: 'list', items: ['text'] } },
      tr
    );
    expect(find(c, 'list.split.split')).toBeTruthy(); // out: a list, its items to show at the wire
    expect(find(c, 'list.join.join')).toBeUndefined(); // its output is bytes, not a list
    expect(find(c, 'bridge.text.to-number')).toBeUndefined(); // a number the port doesn't take
  });

  it('says which port the wire lands on, and what first output feeds back', () => {
    const c = dropCandidates(opEntries(), { direction: 'output', carried: 'bytes' }, tr);
    const b64 = find(c, 'encode.base64.decode');
    expect(b64?.entry.detail).toContain('in');
    expect(firstOutput({ kind: 'op', op: 'encode.base64.decode' })).toBe('out');
    expect(firstOutput({ kind: 'reroute' })).toBe('out');
  });
});

/** A tab holding one instance of a chain with a Chain input and a Chain output, nothing else */
function aTabWithAChain(): void {
  const xy = { x: 0, y: 0 };
  const d = {
    id: `ch-${'c'.repeat(32)}`,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Keyed' },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          id: 'c1',
          type: 'chainInput',
          port: 'i1',
          name: 'In',
          order: 0,
          valueType: 'bytes',
          ...xy,
        },
        {
          id: 'c2',
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'bytes',
          ...xy,
        },
      ],
      edges: [{ from: { node: 'c1', port: 'out' }, to: { node: 'c2', port: 'in' } }],
    },
    sources: [],
    view: { zoom: 1, pan: xy },
  } as unknown as ChainDoc;
  const chain = { ...d, hash: hashChain(d) };
  goTo(0);
  useChainsStore.getState().setVersions({ versions: [chain], bases: {} });
  useSheetStore.setState({
    nodes: [
      {
        id: 'n1',
        kind: 'chain' as const,
        ...xy,
        raw: { id: 'n1', type: 'chain', chain: chain.id, hash: chain.hash, params: {}, ...xy },
        definition: chain,
        params: {},
      },
    ],
    edges: [],
  });
}

/** The picker's own entries, as it lists them now */
function pickerEntries() {
  const { result, unmount } = renderHook(() => useEntries());
  const entries = result.current;
  unmount();
  return entries;
}
/** An empty bytes input (XOR's Key) a drag was pulled from */
const keyPort = { id: 'key', direction: 'in' as const, type: 'bytes', param: true };

describe('a wire that carries counts', () => {
  it('is offered the Entropy view among the first, and "histogram" finds it and the op', () => {
    const entries = pickerEntries();
    const c = dropCandidates(entries, { direction: 'output', carried: 'list<number>' }, tr);
    expect(keys(c).indexOf('monitor.entropy')).toBeGreaterThanOrEqual(0);
    expect(keys(c).indexOf('monitor.entropy')).toBeLessThan(6);
    expect(find(c, 'monitor.entropy')?.landing).toBe('in');
    const found = searchEntries(entries, 'histogram').map(entry => entry.key);
    expect(found.slice(0, 2).sort()).toEqual(['image.analyse.histogram', 'monitor.entropy']);
    // Another list is still measured an item at a time
    const each = dropCandidates(entries, { direction: 'output', carried: 'list<bytes>' }, tr);
    expect(find(each, 'monitor.entropy')).toBeTruthy();
    const bools = dropCandidates(entries, { direction: 'output', carried: 'list<bool>' }, tr);
    expect(find(bools, 'monitor.entropy')).toBeUndefined();
  });
});

describe('the search on a wire', () => {
  const found = (carried: string, query: string) => {
    const all = dropCandidates(pickerEntries(), { direction: 'output', carried }, tr);
    return searchPopover(
      all.map(c => c.entry),
      query
    ).map(e => e.key);
  };

  it('puts what takes the value as it is, by an alias, before a title that needs a converter', () => {
    expect(found('image', 'rotate').slice(0, 2)).toEqual(['image.area.turn', 'bits.rotate.bits']);
    // On bytes the title is the better match, for it takes them as they are
    expect(found('bytes', 'rotate')[0]).toBe('bits.rotate.bits');
  });

  it('puts the whole title first, converter or not', () => {
    expect(found('number', 'compare')[0]).toBe('math.compare.compare');
    expect(found('image', 'entropy')[0]).toBe('analyse.bytes.entropy');
  });

  it('finds the ops inside a picture by what they are looked for', () => {
    expect(found('image', 'hidden')).toEqual(
      expect.arrayContaining(['image.bits.plane', 'image.bits.lowest'])
    );
    expect(found('image', 'swap')).toEqual(
      expect.arrayContaining(['image.channels.split', 'image.channels.join'])
    );
  });
});

describe('Quick add offers what the picker lists', () => {
  beforeEach(aTabWithAChain);
  afterEach(() => goTo(0));

  it('offers Chain input and Chain output inside a definition, both ways, found by "chain"', () => {
    expect(openInstance('n1')).toBe(true);
    const entries = pickerEntries();
    const fromInput = dropCandidates(entries, { direction: 'input', port: keyPort }, tr);
    expect(find(fromInput, 'chainInput')?.landing).toBe('out');
    const fromOutput = dropCandidates(entries, { direction: 'output', carried: 'bytes' }, tr);
    expect(find(fromOutput, 'chainOutput')?.landing).toBe('in');
    // The popover's own search, as typed: "chain"
    const onPick = jest.fn();
    render(
      <DropAddPopover
        entries={fromInput.map(c => c.entry)}
        at={{ x: 0, y: 0 }}
        onPick={onPick}
        onCancel={jest.fn()}
      />
    );
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'chain' } });
    const rows = Array.from(
      document.querySelectorAll('[data-drop-add-popover] [data-drop-add-row]')
    ).map(r => r.textContent ?? '');
    expect(rows.some(r => r.includes('Chain input'))).toBe(true);
  });

  it('fits a new Chain input or output to any value type its first wire carries', () => {
    expect(openInstance('n1')).toBe(true);
    const entries = pickerEntries();
    for (const type of ['text', 'number', 'record', 'list<bytes>']) {
      const port = { id: 'x', direction: 'in' as const, type };
      expect(
        find(dropCandidates(entries, { direction: 'input', port }, tr), 'chainInput')
      ).toBeTruthy();
      expect(
        find(dropCandidates(entries, { direction: 'output', carried: type }, tr), 'chainOutput')
      ).toBeTruthy();
    }
  });

  it('lists the document’s chain in the Chains group, offered where its ports fit', () => {
    const entries = pickerEntries();
    const chain = entries.find(e => e.key === `chain:ch-${'c'.repeat(32)}`);
    expect(chain).toMatchObject({ group: 'chains', inDocument: true, title: 'Keyed' });
    // A bytes wire lands on its bytes input, as on an op's
    const c = dropCandidates(entries, { direction: 'output', carried: 'bytes' }, tr);
    expect(find(c, chain?.key ?? '')?.landing).toBe('i1');
    // From an empty bytes input: its bytes output feeds it
    const back = dropCandidates(entries, { direction: 'input', port: keyPort }, tr);
    expect(find(back, chain?.key ?? '')?.landing).toBe('o1');
    // Quick add has it, and the picker's search finds it by its name
    expect(everyCandidate(entries).map(x => x.entry.key)).toContain(chain?.key);
    expect(searchEntries(entries, 'keyed').map(e => e.key)).toContain(chain?.key);
  });

  it('finds a user chain by its name, never by its id', () => {
    const entries = pickerEntries();
    const key = `chain:ch-${'c'.repeat(32)}`;
    for (const query of ['ch', 'in', 'cc', 'ch-ccc'])
      expect(searchEntries(entries, query).map(e => e.key)).not.toContain(key);
    expect(searchEntries(entries, 'key').map(e => e.key)).toContain(key);
  });

  it('offers no chain inside its own definition', () => {
    expect(openInstance('n1')).toBe(true);
    expect(pickerEntries().some(e => e.key.startsWith('chain:'))).toBe(false);
  });

  it('offers no Chain input or output on a sheet', () => {
    const entries = pickerEntries();
    const c = [
      ...dropCandidates(entries, { direction: 'input', port: keyPort }, tr),
      ...dropCandidates(entries, { direction: 'output', carried: 'bytes' }, tr),
    ];
    expect(keys(c)).not.toContain('chainInput');
    expect(keys(c)).not.toContain('chainOutput');
  });

  it.each([
    ['on a sheet', false],
    ['inside a definition', true],
  ])('offers every picker entry %s for a wire that fits it', (_, inside) => {
    if (inside) expect(openInstance('n1')).toBe(true);
    const missing: string[] = [];
    // The wire its first port's glyph stands for: a list glyph of no item type, a list of its items
    const typeOf = (port: { type: string; items?: readonly string[] }) =>
      port.type === 'list' ? `list<${port.items?.[0] ?? 'bytes'}>` : port.type;
    for (const entry of pickerEntries()) {
      if (entry.searchOnly || entry.node.kind === 'reroute') continue;
      // A new group has no variable to wire yet
      if (entry.key === 'variables') continue;
      const input = entry.inputs[0];
      const output = entry.outputs[0];
      if (!input && !output) {
        missing.push(`${entry.key} (no ports)`);
        continue;
      }
      if (input) {
        const carried = input.type === 'any' ? 'bytes' : typeOf(input);
        const c = dropCandidates([entry], { direction: 'output', carried }, tr);
        if (!find(c, entry.key)) missing.push(`${entry.key} from a ${carried} wire`);
      }
      if (output) {
        const port = { id: 'x', direction: 'in' as const, type: 'any' };
        const c = dropCandidates([entry], { direction: 'input', port }, tr);
        if (!find(c, entry.key)) missing.push(`${entry.key} into an input`);
      }
    }
    expect(missing).toEqual([]);
  });

  it.each([
    ['on a sheet', false],
    ['inside a definition', true],
  ])('offers every picker entry %s from a right-click on the empty canvas', (_, inside) => {
    if (inside) expect(openInstance('n1')).toBe(true);
    const entries = pickerEntries();
    const listed = entries.filter(e => !e.searchOnly).map(e => e.key);
    const offered = everyCandidate(entries).map(c => c.entry.key);
    // Every entry, each made as the picker makes it
    expect([...offered].sort()).toEqual([...listed].sort());
    // In the picker's grouped order: the inputs, wiring, monitors, the chains, then the categories
    // in theirs, each group whole
    const groupOf = new Map(entries.map(e => [e.key, e.group as string]));
    const runs = offered
      .map(k => groupOf.get(k) as string)
      .filter((g, k, all) => k === 0 || all[k - 1] !== g);
    const order = ['inputs', 'requests', 'wiring', 'monitors', 'chains', ...CATEGORY_ORDER];
    expect(runs).toEqual(order.filter(g => runs.includes(g)));
    // The inputs first: the Input, the Number and List inputs, a definition's ports among them
    const first = everyCandidate(entries)
      .slice(0, inside ? 5 : 4)
      .map(c => c.node.kind);
    expect(first).toEqual(
      inside
        ? ['input', 'input.number', 'input.list', 'chainInput', 'chainOutput']
        : ['file', 'input', 'input.number', 'input.list']
    );
    for (const c of everyCandidate(entries))
      expect(c.node).toBe(entries.find(e => e.key === c.entry.key)?.node);
    const kinds = everyCandidate(entries).map(c => c.node.kind);
    expect(kinds.includes('chainInput')).toBe(inside);
    expect(kinds.includes('chainOutput')).toBe(inside);
    expect(kinds.includes('file')).toBe(!inside);
  });
});

describe('a new Input opens in Text, Hex only for a pick onto a bytes port', () => {
  beforeEach(() => useSheetStore.setState({ nodes: [], edges: [], nextId: 1 }));
  /** The mode a new Input's source is typed in, as its editor reads it */
  const modeOfNew = (node: NewNode) => {
    const id = useSheetStore.getState().addNode(node, { x: 0, y: 0 });
    const made = useSheetStore.getState().nodes.find(n => n.id === id) as { source: string };
    return lookOf(useSourceStore.getState().sources[made.source]?.ref).mode;
  };
  const inputEntry = () => pickerEntries().find(e => e.node.kind === 'input') as Entry;

  it('from the sidebar, a click or a drop: the picker entry’s node', () => {
    expect(modeOfNew(inputEntry().node)).toBe('text');
  });

  it('from Quick add on the empty canvas', () => {
    const cand = everyCandidate(pickerEntries()).find(c => c.node.kind === 'input');
    expect(cand && modeOfNew(cand.node)).toBe('text');
  });

  it('from a wire picked off a hash’s input (bytes): Hex', () => {
    const port = { id: 'in', direction: 'in' as const, type: 'bytes' };
    const cand = find(dropCandidates([inputEntry()], { direction: 'input', port }, tr), 'input');
    expect(cand?.node).toEqual({ kind: 'input', mode: 'hex' });
    expect(cand && modeOfNew(cand.node)).toBe('hex');
  });

  it('from a wire picked off a text port or an input that takes anything: Text', () => {
    for (const type of ['text', 'any']) {
      const port = { id: 'in', direction: 'in' as const, type };
      const cand = find(dropCandidates([inputEntry()], { direction: 'input', port }, tr), 'input');
      expect(cand && modeOfNew(cand.node)).toBe('text');
    }
  });

  it('an Input saved without a mode (an older document’s) keeps Hex', () => {
    expect(lookOf({ id: 's', kind: 'data', kindVersion: 1, mode: 'inline', value: '' }).mode).toBe(
      'hex'
    );
  });
});

describe('the popover frame', () => {
  const entries: DropEntry[] = [
    { key: 'reroute', title: 'Reroute', aliases: ['dot'], pinned: true },
    { key: 'b64', title: 'Base64 decode', aliases: ['unbase64'] },
    { key: 'split', title: 'Split', aliases: ['lines'] },
  ];
  const at = { x: 40, y: 40 };

  it('opens with the search focused, the pinned entry first', () => {
    const onPick = jest.fn();
    render(<DropAddPopover entries={entries} at={at} onPick={onPick} onCancel={jest.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
    const rows = () =>
      Array.from(document.querySelectorAll('[data-drop-add-popover] [data-drop-add-row]'));
    expect(rows()[0]?.textContent).toContain('Reroute');
    // Enter takes the first choice with nothing typed
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ key: 'reroute' }));
  });

  it('finds by title and alias, keeps the pinned entry on top, and walks with the arrows', () => {
    const onPick = jest.fn();
    render(<DropAddPopover entries={entries} at={at} onPick={onPick} onCancel={jest.fn()} />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'lines' } });
    const rows = Array.from(
      document.querySelectorAll('[data-drop-add-popover] [data-drop-add-row]')
    );
    expect(rows).toHaveLength(2); // Reroute stays, Split is found by its alias
    expect(rows[1]?.textContent).toContain('Split');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'split' }));
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'reroute' }));
  });

  it('Enter takes the pinned entry when the search finds it', () => {
    const onPick = jest.fn();
    render(<DropAddPopover entries={entries} at={at} onPick={onPick} onCancel={jest.fn()} />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'dot' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'reroute' }));
  });

  it('Enter takes nothing when the search finds nothing, until an arrow chooses a row', () => {
    const onPick = jest.fn();
    render(<DropAddPopover entries={entries} at={at} onPick={onPick} onCancel={jest.fn()} />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'nothing like it' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'reroute' }));
  });

  it('a command is the first row with its keys, found by its words, and no pinned entry', () => {
    const onPick = jest.fn();
    const paste = { key: 'paste', title: 'Paste lines', command: ['Ctrl', 'V'] };
    render(
      <DropAddPopover entries={[paste, ...entries]} at={at} onPick={onPick} onCancel={jest.fn()} />
    );
    const input = screen.getByRole('textbox');
    const rows = () =>
      Array.from(document.querySelectorAll('[data-drop-add-row]')).map(row => row.textContent);
    expect(rows()).toEqual(['Paste linesCtrl+V', 'Reroute', 'Base64 decode', 'Split']);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'paste' }));
    fireEvent.change(input, { target: { value: 'base' } });
    expect(rows()).toEqual(['Reroute', 'Base64 decode']);
    fireEvent.change(input, { target: { value: 'paste' } });
    expect(rows()).toEqual(['Reroute', 'Paste linesCtrl+V']);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'paste' }));
  });

  it('typing gives what it gives without the command, but where it’s meant', () => {
    useSheetStore.setState({ nodes: [], edges: [], nextId: 1 });
    const adds = everyCandidate(pickerEntries()).map(c => c.entry);
    const paste = { key: 'paste', title: 'Paste picture', command: ['Ctrl', 'V'] };
    const onPick = jest.fn<undefined, [DropEntry]>();
    const { rerender } = render(
      <DropAddPopover entries={adds} at={at} onPick={onPick} onCancel={jest.fn()} />
    );
    const input = screen.getByRole('textbox');
    const enter = (query: string) => {
      fireEvent.change(input, { target: { value: query } });
      fireEvent.keyDown(input, { key: 'Enter' });
      return onPick.mock.lastCall?.[0].title;
    };
    const typed = ['p', 'pa', 'par', 'pi', 'f', 'e', 't'];
    const without = typed.map(enter);
    expect(without.slice(0, 2)).toEqual(['PEM decode', 'Pad text']);
    rerender(
      <DropAddPopover entries={[paste, ...adds]} at={at} onPick={onPick} onCancel={jest.fn()} />
    );
    expect(typed.map(enter)).toEqual(without);
    for (const query of ['pas', 'paste', 'Paste picture']) {
      expect(enter(query)).toBe('Paste picture');
      // The highlight and the first row agree
      expect(document.querySelector('[data-drop-add-row]')).toHaveTextContent('Paste picture');
    }
  });

  it('the highlight stays on its row when the entries change', () => {
    const onPick = jest.fn();
    const list = (...shown: DropEntry[]) => (
      <DropAddPopover entries={shown} at={at} onPick={onPick} onCancel={jest.fn()} />
    );
    const [reroute, b64, split] = entries;
    const { rerender } = render(list(b64, split));
    const input = screen.getByRole('textbox');
    const enter = () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      return (onPick.mock.lastCall as [DropEntry])[0].key;
    };
    rerender(list(reroute, b64, split));
    expect(enter()).toBe('b64');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    rerender(list(b64, split));
    expect(enter()).toBe('split');
    fireEvent.change(input, { target: { value: 'line' } });
    rerender(list({ key: 'first', title: 'Line' }, b64, split));
    expect(enter()).toBe('split');
    // Gone: the best of what is left
    rerender(list({ key: 'first', title: 'Line' }, b64));
    expect(enter()).toBe('first');
  });

  it('a press beside the search leaves it the focus', () => {
    render(
      <DropAddPopover
        carrying="The wire carries bytes"
        entries={entries}
        at={at}
        onPick={jest.fn()}
        onCancel={jest.fn()}
      />
    );
    // `false`: the press's own action, which takes the focus, is stopped
    expect(fireEvent.mouseDown(screen.getByText('The wire carries bytes'))).toBe(false);
    expect(fireEvent.mouseDown(screen.getByRole('textbox'))).toBe(true);
  });

  it('Escape cancels, leaving nothing picked', () => {
    const onPick = jest.fn();
    const onCancel = jest.fn();
    render(<DropAddPopover entries={entries} at={at} onPick={onPick} onCancel={onCancel} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });

  it('its list scrolls under the app’s scrollbar, the rows still the list’s own children', () => {
    render(<DropAddPopover entries={entries} at={at} onPick={jest.fn()} onCancel={jest.fn()} />);
    const bar = document.querySelector('[data-drop-add-popover] [data-flexy-scrollbar="vertical"]');
    expect(bar).not.toBeNull();
    const list = document.querySelector('[data-drop-add-row]')?.parentElement as HTMLElement;
    // The bar sits beside the list, in its frame: the arrows' row index is the list's child index
    expect(bar?.parentElement).toBe(list.parentElement);
    expect(Array.from(list.children).every(c => c.hasAttribute('data-drop-add-row'))).toBe(true);
  });

  it('a click on a row chooses it', () => {
    const onPick = jest.fn();
    render(<DropAddPopover entries={entries} at={at} onPick={onPick} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByText('Base64 decode'));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ key: 'b64' }));
  });
});
