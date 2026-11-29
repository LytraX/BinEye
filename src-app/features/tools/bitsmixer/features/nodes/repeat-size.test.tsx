import '@i18n';
import { fireEvent, render } from '@testing-library/react';
import {
  manifestRepeat,
  readRepeat,
  REPEAT_SIZE_LIMIT,
} from '@shared/tools/bitsmixer/projection/repeat-form';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { RepeatPopover } from './repeat-popover';
import { doubleStep, formatSize, groupedBytes, parseSize } from './repeat-size';

// The Repeat popover's size limit, typed as digits, hex or a size with a unit, and
// shown back in that form; its steps double and halve; empty is the engine's default
const MiB = 2 ** 20;

describe('the size limit: reading and showing', () => {
  it('reads digits, hex, and sizes with a binary unit', () => {
    expect(parseSize('0x4000000')).toEqual({ bytes: 64 * MiB, form: 'hex' });
    expect(parseSize('0X4000000')).toEqual({ bytes: 64 * MiB, form: 'hex' });
    expect(parseSize('64M')).toEqual({ bytes: 64 * MiB, form: 'MiB' });
    expect(parseSize('64 mb')).toEqual({ bytes: 64 * MiB, form: 'MiB' });
    expect(parseSize('64MiB')).toEqual({ bytes: 64 * MiB, form: 'MiB' });
    expect(parseSize('1.5 GiB')).toEqual({ bytes: 1.5 * 2 ** 30, form: 'GiB' });
    expect(parseSize('2k')).toEqual({ bytes: 2048, form: 'KiB' });
    expect(parseSize('512 B')).toEqual({ bytes: 512, form: 'B' });
    expect(parseSize('65536')).toEqual({ bytes: 65536, form: 'dec' });
    expect(parseSize('1,048,576')).toEqual({ bytes: MiB, form: 'dec' });
    // A decimal in front of a unit gives whole bytes
    expect(parseSize('1.3 MiB')?.bytes).toBe(1363149);
    for (const bad of ['', 'many', '0x', '0xZZ', '1.5', '1.5 B', '64 XB', '-3', '1e6', '64 MiB!'])
      expect(parseSize(bad)).toBeNull();
  });

  it('shows a size in its form: hex stays hex, a unit stays that unit', () => {
    expect(formatSize(64 * MiB, 'hex')).toBe('0x4000000');
    expect(formatSize(65536, 'dec')).toBe('65536');
    expect(formatSize(1.5 * 2 ** 30, 'GiB')).toBe('1.5 GiB');
    expect(formatSize(1536 * MiB, 'MiB')).toBe('1536 MiB');
    // Below one of its unit: the largest unit it fills
    expect(formatSize(512 * MiB, 'GiB')).toBe('512 MiB');
    // No form (Run with 10×): its largest unit
    expect(formatSize(640 * MiB)).toBe('640 MiB');
    expect(formatSize(REPEAT_SIZE_LIMIT)).toBe('1 PiB');
    expect(formatSize(1)).toBe('1 B');
    expect(groupedBytes(64 * MiB)).toBe('67,108,864');
  });

  it('a step doubles or halves; a big one by 1024', () => {
    expect(doubleStep(64 * MiB, 1, false)).toBe(128 * MiB);
    expect(doubleStep(64 * MiB, -1, false)).toBe(32 * MiB);
    expect(doubleStep(3, -1, false)).toBe(1);
    expect(doubleStep(MiB, 1, true)).toBe(2 ** 30);
  });

  it('keeps its form in the mode, through a save and a load', () => {
    const mode = readRepeat({ until: 'count', max: 8, maxSize: 64 * MiB, sizeForm: 'hex' });
    expect(mode?.sizeForm).toBe('hex');
    const saved = manifestRepeat(mode as NonNullable<typeof mode>);
    expect(saved).toMatchObject({ maxSize: 64 * MiB, sizeForm: 'hex' });
    expect(readRepeat(JSON.parse(JSON.stringify(saved)))).toEqual(mode);
    // A form without a size, or a wrong one, isn't kept
    expect(readRepeat({ sizeForm: 'hex' })?.sizeForm).toBeUndefined();
    expect(readRepeat({ maxSize: 10, sizeForm: 'YiB' })?.sizeForm).toBeUndefined();
  });
});

describe('the popover’s Size limit row', () => {
  const B64E = 'encode.base64.encode';
  let anchor: HTMLElement;
  beforeEach(() => {
    useSheetStore.getState().reset();
    anchor = document.createElement('div');
    document.body.append(anchor);
  });
  afterEach(() => anchor.remove());

  const nodeOf = (id: string) => useSheetStore.getState().nodes.find(n => n.id === id) as OpNode;
  const row = () => document.querySelector('[data-bm-repeat-size]') as HTMLElement;
  const view = () => row().querySelector('[role=button]') as HTMLElement;
  const editor = () => row().querySelector('textarea') as HTMLTextAreaElement;
  const apply = () => document.querySelector('[data-bm-repeat-apply]') as HTMLButtonElement;
  const type = (text: string) => {
    fireEvent.click(view());
    fireEvent.change(editor(), { target: { value: text } });
    fireEvent.keyDown(editor(), { key: 'Enter' });
  };
  const open = (id: string) =>
    render(<RepeatPopover nodeId={id} ids={[id]} anchorEl={anchor} onClose={() => undefined} />);

  it('empty is the default; typed in hex, it stays hex and is saved with its form', () => {
    const id = useSheetStore.getState().addNode({ kind: 'op', op: B64E }, { x: 0, y: 0 });
    const { unmount } = open(id);
    expect(view().textContent).toBe('Default (64 MiB)');
    type('0x4000000');
    expect(view().textContent).toBe('0x4000000');
    fireEvent.click(apply());
    expect(nodeOf(id).repeat).toMatchObject({ maxSize: 64 * MiB, sizeForm: 'hex' });
    unmount();
    // Reopened: as it was typed
    open(id);
    expect(view().textContent).toBe('0x4000000');
  });

  it('a unit stays a unit; Up doubles; out of range is red and not taken; emptied, the default', () => {
    const id = useSheetStore.getState().addNode({ kind: 'op', op: B64E }, { x: 0, y: 0 });
    open(id);
    type('1.5 GiB');
    expect(view().textContent).toBe('1.5 GiB');
    fireEvent.keyDown(view(), { key: 'ArrowUp' });
    expect(view().textContent).toBe('3 GiB');
    fireEvent.keyDown(view(), { key: 'ArrowDown' });
    fireEvent.keyDown(view(), { key: 'ArrowDown' });
    expect(view().textContent).toBe('768 MiB');
    type('2 PiB');
    expect(view().getAttribute('aria-invalid')).toBe('true');
    type('0');
    expect(view().getAttribute('aria-invalid')).toBe('true');
    type('768 MiB');
    fireEvent.click(apply());
    expect(nodeOf(id).repeat).toMatchObject({ maxSize: 768 * MiB, sizeForm: 'MiB' });
  });

  it('emptied: the default again, with no size and no form', () => {
    const store = useSheetStore.getState();
    const id = store.addNode({ kind: 'op', op: B64E }, { x: 0, y: 0 });
    store.setRepeat([id], { until: 'count', max: 2, maxSize: 640 * MiB });
    open(id);
    // Run with 10× wrote no form: its largest unit
    expect(view().textContent).toBe('640 MiB');
    type('');
    expect(view().textContent).toBe('Default (64 MiB)');
    fireEvent.click(apply());
    expect(nodeOf(id).repeat?.maxSize).toBeUndefined();
    expect(nodeOf(id).repeat?.sizeForm).toBeUndefined();
  });
});
