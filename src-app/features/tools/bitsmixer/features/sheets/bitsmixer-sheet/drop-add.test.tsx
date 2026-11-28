/**
 * The drop-to-add popover (task 160): the tool's candidate list — only what can take the wire,
 * exact before per-item before chip-and-`any` — and the shared frame's keyboard: the search has
 * the focus, arrows walk the list, Enter chooses, Escape cancels leaving nothing.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { DropAddPopover, type DropEntry } from '@features/node-canvas/picker/drop-add-popover';
import { allOps, registerOpTexts } from '@/bitsmixer/engine/ops';
import { opSignature } from '@/bitsmixer/features/nodes/port-hover';
import type { Entry } from '@/bitsmixer/features/picker/picker';
import type { NewNode } from '@/bitsmixer/stores/sheet-store';
import { dropCandidates, firstOutput, type DropCandidate } from './drop-add';

void i18n;

// What the picker's module graph reaches and Jest doesn't load (as in picker-glyphs.test.tsx)
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
}));
jest.mock('@/bitsmixer/features/document/links', () => ({ parentDir: (p: string) => p }));
jest.mock('@/bitsmixer/features/nodes/status/source-status', () => ({
  SourceStatus: () => null,
  useSourceReason: () => null,
}));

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

describe('the drop-to-add candidates (task 160)', () => {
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

describe('the popover frame (task 160)', () => {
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
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ key: 'split' }));
  });

  it('Escape cancels, leaving nothing picked', () => {
    const onPick = jest.fn();
    const onCancel = jest.fn();
    render(<DropAddPopover entries={entries} at={at} onPick={onPick} onCancel={onCancel} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });

  it('a click on a row chooses it', () => {
    const onPick = jest.fn();
    render(<DropAddPopover entries={entries} at={at} onPick={onPick} onCancel={jest.fn()} />);
    fireEvent.click(screen.getByText('Base64 decode'));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ key: 'b64' }));
  });
});
