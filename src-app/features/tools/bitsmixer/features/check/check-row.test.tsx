/**
 * The Check monitor's row and ports: a named row keeps its chips, the selected row
 * is one block (its name, chips and failure line), and a letter's port is filled only when wired.
 */
import { useRef } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { useRowDrag } from '@features/node-canvas/geometry/use-row-drag';
import {
  sameOperand,
  whyNotChecked,
  type CheckRow,
} from '@shared/tools/bitsmixer/projection/check';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { OLD_RESULT_MS, STALE_MS } from '@/bitsmixer/stores/old-results';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { i18n } from '@i18n';
import { asTr } from '@shared/tools/bitsmixer/tr';
import type { RowInfo } from '@shared/tools/bitsmixer/check/row-result';
import { CheckRowView } from './check-row';
import { againstChoices, againstOperand, defaultAgainst } from './operands';
import { dropPlace, letterPorts } from './check-monitor-node';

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
function one<E extends Element = Element>(root: ParentNode, selector: string): E {
  const e = root.querySelector<E>(selector);
  if (!e) throw new Error(`nothing at ${selector}`);
  return e;
}

function renderRow(
  r: CheckRow,
  selected = false,
  onSelect = jest.fn(),
  onGrip?: (row: string, e: React.MouseEvent) => void,
  info: RowInfo = NOT_WIRED
) {
  return render(
    <CheckRowView
      check="c1"
      row={r}
      index={0}
      count={1}
      info={info}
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
  it('is a circle for all, the shape of any type: wired or not is the frame’s', () => {
    const ports = letterPorts(['a', 'b', 'c']);
    expect(ports.map(p => p.glyph)).toEqual(['circle', 'circle', 'circle']);
    expect(ports.some(p => 'hollow' in p)).toBe(false);
  });
});

describe('dragging a row', () => {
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

  it.each(['drop', 'Escape', 'outside'])('runs a Check row drag through %s', outcome => {
    const drop = jest.fn();
    const select = jest.fn();
    const rows = [row({ id: 'r1' }), row({ id: 'r2' }), row({ id: 'r3' })];
    function List() {
      const list = useRef<HTMLDivElement>(null);
      const drag = useRowDrag(
        list,
        'data-bm-check-row',
        (id, items, point) => {
          const from = rows.findIndex(row => row.id === id);
          const { gap, to } = dropPlace(
            items.map(item => item.rect),
            from,
            point.y
          );
          return from === to
            ? null
            : { target: to, edge: items[gap]?.rect.top ?? items.at(-1)?.rect.bottom ?? 0 };
        },
        drop
      );
      return (
        <div ref={list} data-check-test-list>
          {rows.map((entry, index) => (
            <CheckRowView
              key={entry.id}
              check="c1"
              row={entry}
              index={index}
              count={rows.length}
              info={NOT_WIRED}
              typing={typing}
              letters={['a', 'b']}
              selected={false}
              onSelect={select}
              open={null}
              onGrip={drag.start}
            />
          ))}
          {drag.state?.lineY != null && <span data-check-test-drop />}
        </div>
      );
    }
    const { container } = render(<List />);
    const list = one(container, '[data-check-test-list]');
    jest.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    rows.forEach(({ id }, index) => {
      const block = one(list, `[data-bm-check-row="${id}"]`);
      jest
        .spyOn(block, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, index * 25, 100, 24));
    });
    fireEvent.mouseDown(one(list, '[data-bm-check-grip="r1"]'), {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.mouseMove(window, { buttons: 1, clientX: 10, clientY: 70 });
    expect(list.querySelector('[data-check-test-drop]')).not.toBeNull();
    if (outcome === 'Escape') fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.mouseUp(window, { clientX: outcome === 'outside' ? -5 : 10, clientY: 70 });
    expect(list.querySelector('[data-check-test-drop]')).toBeNull();
    if (outcome === 'drop') expect(drop).toHaveBeenCalledWith('r1', 2);
    else expect(drop).not.toHaveBeenCalled();
  });
});

describe("the = menu's inputs", () => {
  const t = asTr(i18n.t.bind(i18n));
  const types: Record<string, string> = {
    a: 'text',
    b: 'bytes',
    c: 'text',
    d: 'record',
    e: 'record',
    f: 'list<text>',
  };
  const many = { type: (l: string) => types[l] };
  const letters = ['a', 'b', 'c', 'd', 'e', 'f'];
  const values = (r: CheckRow, subject: string) =>
    againstChoices(t, r, subject, letters, many).map(c => c.value);

  it('never offers the row’s own operand', () => {
    for (const l of letters) {
      const r = row({ what: { input: l, prop: 'value' } });
      expect(values(r, types[l])).not.toContain(`${l}:value`);
    }
    expect(values(row({ what: { input: 'a', prop: 'length' } }), 'number')).not.toContain(
      'a:length'
    );
  });

  it('offers the row’s own input’s other properties: a length = a size, f first = f last', () => {
    const length = againstChoices(
      t,
      row({ what: { input: 'a', prop: 'length' } }),
      'number',
      letters,
      many
    );
    expect(length.map(c => c.value)).toContain('a:size');
    // The letter's heading moves to its first choice left
    expect(length.find(c => c.value === 'a:size')?.group).toMatch(/^a · /);
    expect(values(row({ what: { input: 'f', prop: 'first' } }), 'text')).toEqual(
      expect.arrayContaining(['f:last', 'f:item', 'a:value'])
    );
    // An item, or a path, of the row's own: its index or path is set after
    expect(values(row({ what: { input: 'f', prop: 'item', index: 2 } }), 'text')).toContain(
      'f:item'
    );
  });

  it('text offers text and bytes, the bytes “as UTF-8”; bytes the same the other way', () => {
    const a = againstChoices(
      t,
      row({ what: { input: 'a', prop: 'value' } }),
      'text',
      letters,
      many
    );
    expect(a.map(c => c.value)).toEqual(expect.arrayContaining(['c:value', 'b:value']));
    expect(a.find(c => c.value === 'b:value')?.detail).toContain('as UTF-8');
    expect(a.find(c => c.value === 'c:value')?.detail ?? '').not.toContain('as UTF-8');
    expect(values(row({ what: { input: 'b', prop: 'value' } }), 'bytes')).toEqual(
      expect.arrayContaining(['a:value', 'c:value'])
    );
  });

  it('a record offers the other record, so the menu isn’t empty', () => {
    expect(values(row({ what: { input: 'd', prop: 'value' } }), 'record')).toContain('e:value');
  });

  it('a list’s first and its item 0, its last and its item -1, are left out as the row’s own', () => {
    expect(values(row({ what: { input: 'f', prop: 'item', index: 0 } }), 'text')).not.toContain(
      'f:first'
    );
    expect(values(row({ what: { input: 'f', prop: 'item', index: -1 } }), 'text')).not.toContain(
      'f:last'
    );
    // An item is picked, then its index set: from the row's first, it starts at item 1
    const first = row({ what: { input: 'f', prop: 'first' } });
    expect(values(first, 'text')).toContain('f:item');
    expect(againstOperand('f:item', first, 'text')).toEqual({ input: 'f', prop: 'item', index: 1 });
  });

  describe('Another input: the operand it starts with', () => {
    const wiredAs = (types: Record<string, string>) => ({ type: (l: string) => types[l] });
    const rows = [
      row({ what: { input: 'a', prop: 'path', path: '$.x', itemType: 'text' } }),
      row({ what: { input: 'a', prop: 'item', index: 2 } }),
    ];
    const typesOf = (r: CheckRow) => (r.what.prop === 'path' ? 'record' : 'list<text>');
    const start = (r: CheckRow, types: Record<string, string>) => {
      const typing = wiredAs(types);
      const op = defaultAgainst(
        againstChoices(t, r, 'text', Object.keys(types), typing),
        r,
        'text'
      );
      if (!op) throw new Error('no operand to start with');
      return op;
    };
    const checked = (r: CheckRow, operand: CheckRow['what'], types: Record<string, string>) =>
      whyNotChecked(
        { ...r, against: { kind: 'input', operand } },
        { type: l => types[l], noValue: () => false }
      );

    it('with b wired: b', () => {
      for (const r of rows) {
        const types = { a: typesOf(r), b: 'text' };
        const op = start(r, types);
        expect(op).toEqual({ input: 'b', prop: 'value' });
        expect(checked(r, op, types)).toBeNull();
      }
    });

    it('with only a wired: an operand of a that reads another value', () => {
      for (const r of rows) {
        const types = { a: typesOf(r) };
        const op = start(r, types);
        expect(op.input).toBe('a');
        expect(sameOperand(op, r.what)).toBe(false);
        expect(checked(r, op, types)).toBeNull();
      }
      expect(start(rows[0], { a: 'record' })).toEqual({
        input: 'a',
        prop: 'path',
        path: '',
        itemType: 'text',
      });
      expect(start(rows[1], { a: 'list<text>' })).toEqual({ input: 'a', prop: 'first' });
    });

    it('a pick on the row’s own input never carries the row’s path or index; another input does', () => {
      expect(againstOperand('a:path', rows[0], 'text')).toMatchObject({ path: '' });
      expect(againstOperand('b:path', rows[0], 'text')).toMatchObject({ path: '$.x' });
      expect(againstOperand('a:item', rows[1], 'text')).toMatchObject({ index: 0 });
      expect(againstOperand('b:item', rows[1], 'text')).toMatchObject({ index: 2 });
      // From an against operand of the same path as the row's
      const prev = { input: 'b', prop: 'path' as const, path: '$.x', itemType: 'text' as const };
      expect(againstOperand('a:path', rows[0], 'number', prev)).toEqual({
        input: 'a',
        prop: 'path',
        path: '',
        itemType: 'number',
      });
    });
  });

  it('a record with no other tree wired: the popover says what to do, never opens empty', () => {
    const r = row({ what: { input: 'd', prop: 'value' }, against: undefined });
    const only = { type: (l: string) => (l === 'd' ? 'record' : l === 'a' ? 'text' : undefined) };
    expect(againstChoices(t, r, 'record', ['a', 'd'], only)).toEqual([]);
    const view = render(
      <CheckRowView
        check="c1"
        row={r}
        index={0}
        count={1}
        info={{ why: { key: 'recordAgainst', values: {} } }}
        typing={only}
        letters={['a', 'd']}
        selected={false}
        onSelect={jest.fn()}
        open={null}
      />
    );
    fireEvent.click(one(view.container, '[data-bm-check-chip="against-r2"]'));
    const menu = one(document, '[data-bm-check-menu="against-r2"]');
    expect(menu.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(one(menu, '[data-bm-check-note="r2"]').textContent).toBe(
      'Nothing to compare with: wire another tree to the Check, then pick it here (a tree compares with a tree)'
    );
    // With another tree wired, the line gives way to the tree
    view.rerender(
      <CheckRowView
        check="c1"
        row={r}
        index={0}
        count={1}
        info={{ why: { key: 'recordAgainst', values: {} } }}
        typing={{ type: (l: string) => (l === 'a' || l === 'd' ? 'record' : undefined) }}
        letters={['a', 'd']}
        selected={false}
        onSelect={jest.fn()}
        open={null}
      />
    );
    expect(document.querySelector('[data-bm-check-note="r2"]')).toBeNull();
    expect(document.querySelector('[data-bm-check-choice="a:value"]')).not.toBeNull();
    view.unmount();
  });

  it('a row with the same operand on both sides says why under it', () => {
    const r = row({ against: { kind: 'input', operand: { input: 'a', prop: 'value' } } });
    const view = render(
      <CheckRowView
        check="c1"
        row={r}
        index={0}
        count={1}
        info={{ why: { key: 'sameOperand', values: { input: 'a' } } }}
        typing={typing}
        letters={['a', 'b']}
        selected={false}
        onSelect={jest.fn()}
        open={null}
      />
    );
    expect(one(view.container, '[data-bm-check-line="r2"]').textContent).toBe(
      'Both sides read the same value of a: compare it with another input, or another property of it'
    );
    expect(one(view.container, '[data-bm-check-row]').getAttribute('data-bm-check-state')).toBe(
      'notChecked'
    );
  });

  it('a test that takes no input offers none', () => {
    expect(values(row({ what: { input: 'a', prop: 'value' }, test: 'empty' }), 'text')).toEqual([]);
  });
});

describe("a row's result while the next one is worked out", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    act(() => useEngineStore.getState().reset());
    jest.useRealTimers();
  });

  it("stays as a strip's does: as it was, then shown as old, then it goes", () => {
    const store = useEngineStore.getState();
    const final = 'c1~row~r2~t';
    store.setKeys({ [final]: 'k1' });
    store.setResult(final, {
      state: 'done',
      size: 1,
      head: new Uint8Array([1]),
      known: 1,
      key: 'k1',
    });
    const ends = { final, finalPort: 'out', left: { node: 'a', port: 'out' } };
    const { container } = renderRow(row(), false, undefined, undefined, { ends });
    const says = () => {
      const { bmCheckState, bmOld } = one<HTMLElement>(container, '[data-bm-check-row]').dataset;
      return [bmCheckState, bmOld && 'old'].filter(Boolean).join(' ');
    };
    expect(says()).toBe('passed');
    act(() => {
      store.setKeys({ [final]: 'k2' });
      store.mergeStatus({ [final]: { state: 'running' } }, 2);
    });
    expect(says()).toBe('passed');
    act(() => jest.advanceTimersByTime(OLD_RESULT_MS));
    expect(says()).toBe('passed old');
    act(() => jest.advanceTimersByTime(STALE_MS - OLD_RESULT_MS));
    expect(says()).toBe('running');
  });
});
