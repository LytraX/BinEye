/**
 * The Check monitor's row and ports (task 134 fix 1): a named row keeps its chips, the selected row
 * is one block (its name, chips and failure line), and a letter's port is filled only when wired.
 */
import '@i18n';
import { fireEvent, render } from '@testing-library/react';
import type { CheckRow } from '@/bitsmixer/stores/check';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { CheckRowView, dropPlace, letterPorts } from './check-monitor-node';

// The node's frame isn't rendered here (it reaches the document's links, whose module-level
// `exports` variable Jest's CommonJS wrapper refuses)
jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({ BmNodeFrame: () => null }));

const typing = { type: (l: string) => (l === 'a' || l === 'b' ? 'number' : undefined) };
const NOT_WIRED = { why: { key: 'notWired', values: { input: 'a' } } };

const row = (extra: Partial<CheckRow> = {}): CheckRow => ({
  id: 'r2',
  what: { input: 'a', prop: 'value' },
  test: 'eq',
  against: { kind: 'typed', text: '222' },
  ...extra,
});

/** The element a selector finds, or the test fails here */
function one(root: ParentNode, selector: string): Element {
  const e = root.querySelector(selector);
  if (!e) throw new Error(`nothing at ${selector}`);
  return e;
}

function renderRow(
  r: CheckRow,
  selected = false,
  onSelect = jest.fn(),
  onGrip?: (row: string, e: React.MouseEvent) => void
) {
  return render(
    <CheckRowView
      check="c1"
      row={r}
      index={0}
      count={1}
      info={NOT_WIRED}
      typing={typing}
      letters={['a', 'b']}
      selected={selected}
      onSelect={onSelect}
      open={null}
      onGrip={onGrip}
    />
  );
}

describe('a named row', () => {
  it('shows its name above its chips, and the chips stay', () => {
    const { container } = renderRow(row({ name: 'Testing' }));
    const name = container.querySelector('[data-bm-check-name="r2"]');
    expect(name?.textContent).toBe('Testing');
    for (const chip of ['what-r2', 'is-r2', 'against-r2'])
      expect(container.querySelector(`[data-bm-check-chip="${chip}"]`)).not.toBeNull();
    // The name comes before the chips' line, in the same block
    expect(
      one(container, '[data-bm-check-name="r2"]').compareDocumentPosition(
        one(container, '[data-bm-check-chips="r2"]')
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('a row without a name has no name line, the same chips', () => {
    const { container } = renderRow(row());
    expect(container.querySelector('[data-bm-check-name]')).toBeNull();
    expect(container.querySelectorAll('[data-bm-check-chip]').length).toBe(3);
  });

  it('a double-click on the name renames it; an empty name removes it', () => {
    const { container } = renderRow(row({ name: 'Testing' }));
    fireEvent.doubleClick(one(container, '[data-bm-check-name="r2"]'));
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('Testing');
    // The chips stay while renaming
    expect(container.querySelectorAll('[data-bm-check-chip]').length).toBe(3);
    const update = jest
      .spyOn(useSheetStore.getState(), 'updateCheckRow')
      .mockImplementation(() => undefined);
    fireEvent.change(input, { target: { value: '  ' } });
    fireEvent.blur(input);
    expect(update).toHaveBeenCalledWith('c1', 'r2', { name: undefined });
    update.mockRestore();
  });
});

describe('the selected row', () => {
  it('is one block: its name, chips and failure line inside the selected element', () => {
    const { container } = renderRow(row({ name: 'Testing' }), true);
    const block = one(container, '[data-bm-check-row="r2"]');
    expect(block.getAttribute('data-bm-check-selected')).toBe('true');
    expect(block.querySelector('[data-bm-check-name]')).not.toBeNull();
    expect(block.querySelector('[data-bm-check-chips]')).not.toBeNull();
    expect(block.querySelector('[data-bm-check-line="r2"]')).not.toBeNull();
    // One selected element: the line and the chips aren't selected on their own
    expect(container.querySelectorAll('[data-bm-check-selected]').length).toBe(1);
  });

  it('a row not selected carries no selection', () => {
    const { container } = renderRow(row());
    expect(container.querySelectorAll('[data-bm-check-selected]').length).toBe(0);
  });

  it('a press on the failure line selects the row', () => {
    const onSelect = jest.fn();
    const { container } = renderRow(row(), false, onSelect);
    fireEvent.mouseDown(one(container, '[data-bm-check-line="r2"]'));
    expect(onSelect).toHaveBeenCalledWith('r2');
  });
});

describe("a letter's port", () => {
  it('is the same square for all, filled when wired, hollow when free or kept', () => {
    // a wired, b kept for its rows (its wire removed), c the free one
    const ports = letterPorts(['a', 'b', 'c'], new Set(['a']));
    expect(ports.map(p => p.glyph)).toEqual(['square', 'square', 'square']);
    expect(ports.map(p => p.hollow)).toEqual([false, true, true]);
  });
});

describe('dragging a row (task 135)', () => {
  // Three rows of 24 px, 1 px apart
  const boxes = [0, 25, 50].map(top => ({ top, height: 24 }));

  it('drops in the gap nearest the pointer', () => {
    // Row 0 dragged below row 1's middle: it goes after row 1
    expect(dropPlace(boxes, 0, 40)).toEqual({ gap: 2, to: 1 });
    // ...and past the last row's middle: last
    expect(dropPlace(boxes, 0, 70)).toEqual({ gap: 3, to: 2 });
    // Row 2 dragged above row 0's middle: first
    expect(dropPlace(boxes, 2, 5)).toEqual({ gap: 0, to: 0 });
  });

  it('stays where it is in the gaps on either side of it', () => {
    expect(dropPlace(boxes, 1, 20)).toEqual({ gap: 1, to: 1 });
    expect(dropPlace(boxes, 1, 45)).toEqual({ gap: 2, to: 1 });
  });

  it('a press on the grip starts the drag; the row has one', () => {
    const onGrip = jest.fn();
    const { container } = renderRow(row(), false, jest.fn(), onGrip);
    fireEvent.mouseDown(one(container, '[data-bm-check-grip="r2"]'), { button: 0 });
    expect(onGrip).toHaveBeenCalledWith('r2', expect.anything());
  });
});
