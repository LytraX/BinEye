import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { defaultRepeat, untilFailsOffered } from '@shared/tools/bitsmixer/edit/repeat';
import { DEFAULT_REPEAT } from '@shared/tools/bitsmixer/projection/repeat-form';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { draftChange, RepeatPopover } from './repeat-popover';

// The Repeat popover is a draft. Opening it, and choosing in it, change nothing:
// the node and the sheet's nodes stay as they were (so nothing runs and the document isn't
// marked) until Repeat or Apply; Escape discards the draft. Until it fails isn't offered on an op
// that never fails, and the defaults are per op.
describe('the Repeat popover', () => {
  const B64E = 'encode.base64.encode';
  const B64D = 'encode.base64.decode';
  let anchor: HTMLElement;
  beforeEach(() => {
    useSheetStore.getState().reset();
    anchor = document.createElement('div');
    document.body.append(anchor);
  });
  afterEach(() => anchor.remove());

  const nodeOf = (id: string) => useSheetStore.getState().nodes.find(n => n.id === id) as OpNode;
  const popover = () => document.querySelector('[data-bm-repeat-popover]') as HTMLElement;
  const segment = (label: string) =>
    [...popover().querySelectorAll('[role=radio]')].find(e =>
      e.textContent?.startsWith(label)
    ) as HTMLElement;
  const applyButton = () => popover().querySelector('[data-bm-repeat-apply]') as HTMLButtonElement;

  it('defaults per op: until it fails on a decoder, N times = 2 on an encoder', () => {
    expect(defaultRepeat(specOf(B64D))).toEqual(DEFAULT_REPEAT);
    expect(defaultRepeat(specOf(B64E))).toEqual({ ...DEFAULT_REPEAT, until: 'count', max: 2 });
    expect(defaultRepeat(specOf('bytes.order.reverse')).until).toBe('count');
    expect(defaultRepeat(specOf('bits.logic.xor')).until).toBe('count');
    expect(untilFailsOffered(specOf(B64D))).toBe(true);
    expect(untilFailsOffered(specOf(B64E))).toBe(false);
  });

  it('a draft changes nothing until Repeat; Until it fails is greyed on an encoder', () => {
    const id = useSheetStore.getState().addNode({ kind: 'op', op: B64E }, { x: 0, y: 0 });
    const nodes = useSheetStore.getState().nodes;
    const onClose = jest.fn();
    render(<RepeatPopover nodeId={id} ids={[id]} anchorEl={anchor} onClose={onClose} />);
    expect(useSheetStore.getState().nodes).toBe(nodes);
    // Until it fails: shown, not offered, and a click on it does nothing
    const fails = segment('It fails');
    expect(fails.getAttribute('aria-disabled')).toBe('true');
    expect(segment('N times').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(fails);
    expect(segment('N times').getAttribute('aria-checked')).toBe('true');
    // A choice in the draft: still nothing on the node
    fireEvent.click(segment('Nothing changes'));
    expect(segment('Nothing changes').getAttribute('aria-checked')).toBe('true');
    expect(useSheetStore.getState().nodes).toBe(nodes);
    expect(nodeOf(id).repeat).toBeUndefined();
    expect(applyButton().textContent).toBe('Repeat');
    fireEvent.click(applyButton());
    expect(nodeOf(id).repeat).toEqual({ ...DEFAULT_REPEAT, until: 'same', max: 2 });
    expect(onClose).toHaveBeenCalled();
  });

  it('Escape discards the draft: the node is as it was', () => {
    const id = useSheetStore.getState().addNode({ kind: 'op', op: B64D }, { x: 0, y: 0 });
    const nodes = useSheetStore.getState().nodes;
    const onClose = jest.fn();
    render(<RepeatPopover nodeId={id} ids={[id]} anchorEl={anchor} onClose={onClose} />);
    expect(segment('It fails').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(segment('N times'));
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalled();
    expect(useSheetStore.getState().nodes).toBe(nodes);
    expect(nodeOf(id).repeat).toBeUndefined();
  });

  it('on a node that repeats: Apply only when the draft differs, and once', () => {
    const store = useSheetStore.getState();
    const id = store.addNode({ kind: 'op', op: B64D }, { x: 0, y: 0 });
    store.setRepeat([id], { until: 'count', max: 2 });
    const nodes = useSheetStore.getState().nodes;
    render(<RepeatPopover nodeId={id} ids={[id]} anchorEl={anchor} onClose={() => undefined} />);
    expect(applyButton().textContent).toBe('Apply');
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(segment('It fails'));
    fireEvent.click(segment('N times'));
    // Back where it was: nothing to apply
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(segment('It fails'));
    expect(useSheetStore.getState().nodes).toBe(nodes);
    fireEvent.click(applyButton());
    expect(nodeOf(id).repeat?.until).toBe('fails');
  });

  // Max is a number field; Escape while typing in it puts its value back and leaves
  // the popover open, the next Escape closes it
  it('Max: a step changes the draft; Escape in the typed field keeps the popover', () => {
    const id = useSheetStore.getState().addNode({ kind: 'op', op: B64E }, { x: 0, y: 0 });
    const onClose = jest.fn();
    render(<RepeatPopover nodeId={id} ids={[id]} anchorEl={anchor} onClose={onClose} />);
    const field = popover().querySelector('[data-bm-repeat-max] [role=button]') as HTMLElement;
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field.textContent).toBe('3');
    expect(nodeOf(id).repeat).toBeUndefined();
    fireEvent.click(field);
    const editor = popover().querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: '40' } });
    act(() => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(
      (popover().querySelector('[data-bm-repeat-max] [role=button]') as HTMLElement).textContent
    ).toBe('3');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalled();
    fireEvent.click(applyButton());
    expect(nodeOf(id).repeat?.max).toBe(3);
  });

  it('draftChange: the whole draft for a node not repeating, null when nothing differs', () => {
    expect(draftChange(undefined, DEFAULT_REPEAT)).toEqual(DEFAULT_REPEAT);
    expect(draftChange(DEFAULT_REPEAT, DEFAULT_REPEAT)).toBeNull();
    expect(draftChange(DEFAULT_REPEAT, { ...DEFAULT_REPEAT, max: 5 })).toEqual({
      ...DEFAULT_REPEAT,
      max: 5,
    });
  });
});
