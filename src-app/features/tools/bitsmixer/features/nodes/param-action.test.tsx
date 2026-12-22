import '@i18n';
import assert from 'node:assert/strict';
import { act, fireEvent, render, within } from '@testing-library/react';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { useHistoryControls } from '@/bitsmixer/features/document/history-controls';
import { collapse, showOnChain } from '@/bitsmixer/stores/chain-actions';
import { promotedParams } from '@shared/tools/bitsmixer/chain-texts';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { applyHistory, historySnapshot, resetHistory } from '@/bitsmixer/stores/history';
import { goTo } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { sizedParam, type OpParam } from '@shared/tools/bitsmixer/op-spec';
import { ParamRow } from './param-row';

jest.mock('@ui/controls/edge-frame/edge-frame.module.scss', () => ({
  __esModule: true,
  default: { pill: 'pill', chipButton: 'chipButton', chipVerbatim: 'chipVerbatim' },
}));

const sheet = useSheetStore.getState;
const position = { x: 0, y: 0 };
const originalTime = '2024-12-01T04:05:06Z';
const typedTime = '2000-01-01T00:00:00Z';
const originalSeed = '01'.repeat(16);
const typedSeed = 'aa'.repeat(16);

function Rows({
  id,
  op,
  fields,
}: {
  id: string;
  op: string;
  fields: { id: string; param: OpParam }[];
}) {
  useHistoryControls();
  const node = useSheetStore(s => s.nodes.find(n => n.id === id));
  if (node?.kind !== 'op' && node?.kind !== 'chain') throw new Error('Missing node');
  return (
    <div data-node-canvas-node={id}>
      {fields.map(field => (
        <ParamRow
          key={field.id}
          nodeId={id}
          opId={op}
          param={sizedParam({ params: fields.map(f => f.param) }, field.param, node.params)}
          paramId={field.id}
          value={node.params[field.id] ?? field.param.default}
          wiredFrom={null}
        />
      ))}
      <button>Outside</button>
    </div>
  );
}

const cases = [
  {
    op: 'generate.uuid.make',
    edit: 'seed',
    action: 'seed',
    original: originalSeed,
    typed: typedSeed,
    draft: typedSeed,
  },
  {
    op: 'generate.uuid.make',
    edit: 'time',
    action: 'seed',
    original: originalTime,
    typed: typedTime,
    draft: typedTime,
  },
  {
    op: 'date.clock.now',
    edit: 'time',
    action: 'time',
    original: originalTime,
    typed: typedTime,
    draft: typedTime,
  },
  {
    op: 'generate.uuid.make',
    edit: 'seed',
    action: 'seed',
    original: originalSeed,
    typed: typedSeed,
    draft: typedSeed,
    promoted: true,
  },
  {
    op: 'generate.random.bytes',
    edit: 'seed',
    action: 'seed',
    original: 11,
    typed: 123456789,
    draft: '123456789',
  },
  {
    op: 'pq.mlkem.keygen',
    edit: 'seed',
    action: 'seed',
    original: { hex: '0f'.repeat(64) },
    typed: { hex: 'ab'.repeat(64) },
    draft: 'ab'.repeat(64),
  },
  {
    op: 'pq.slhdsa.keygen',
    edit: 'seed',
    action: 'seed',
    original: { hex: '0f'.repeat(48) },
    typed: { hex: 'ab'.repeat(48) },
    draft: 'ab'.repeat(48),
  },
] satisfies {
  op: string;
  edit: string;
  action: string;
  original: BmParam;
  typed: BmParam;
  draft: string;
  promoted?: boolean;
}[];

function setup({ op, edit, action, original, draft, promoted }: (typeof cases)[number]) {
  const source = sheet().addNode({ kind: 'op', op }, position);
  if (op === 'generate.uuid.make') {
    sheet().setParam(source, 'version', 'v7');
    sheet().setParam(source, 'time', originalTime);
    sheet().setParam(source, 'seed', originalSeed);
  }
  sheet().setParam(source, edit, original);
  const spec = specOf(op);
  assert(spec, `Missing spec for ${op}`);
  let id = source;
  let editId = edit;
  let actionId = action;
  let fields = spec.params
    .filter(p => p.id === edit || p.id === action)
    .map(param => ({ id: param.id, param }));
  if (promoted) {
    expect(collapse([source])).toBe(true);
    expect(showOnChain(source, 'seed', 'Promoted seed')).toBe(true);
    expect(showOnChain(source, 'time', 'Promoted time')).toBe(true);
    goTo(0);
    const chain = sheet().nodes.find(n => n.kind === 'chain');
    if (!chain) throw new Error('Missing chain');
    id = chain.id;
    const promotedFields = promotedParams(chain.definition);
    editId = actionId = promotedFields[0].id;
    fields = promotedFields;
  }
  resetHistory();
  const { container, getByText } = render(<Rows id={id} op={op} fields={fields} />);
  const row = (key: string) => {
    const element = container.querySelector<HTMLElement>(`[data-bm-param="${key}"]`);
    assert(element, `Missing parameter row ${key}`);
    return element;
  };
  const values = () => {
    const node = sheet().nodes.find(n => n.id === id);
    if (node?.kind !== 'op' && node?.kind !== 'chain') throw new Error('Missing node');
    return node.params;
  };
  const read = () => values()[editId] ?? original;
  const before = values();
  const view =
    typeof original === 'number'
      ? within(row(editId)).getByText(String(original))
      : row(editId).querySelector<HTMLElement>('[role="button"]');
  assert(view, 'Missing field view');
  fireEvent.click(view);
  const editor = row(editId).querySelector('textarea');
  assert(editor, 'Missing field editor');
  act(() => editor.focus());
  expect(document.activeElement).toBe(editor);
  fireEvent.input(editor, { target: { value: draft } });
  const actionButton = within(row(actionId)).getByRole('button', {
    name: /^(Generate|Set to now)$/,
  });
  const pressAction = () => {
    fireEvent.pointerDown(actionButton);
    fireEvent.mouseDown(actionButton, { button: 0 });
    fireEvent.click(actionButton);
  };
  return {
    actionButton,
    actionRow: row(actionId),
    before,
    editId,
    editor,
    id,
    pressAction,
    read,
    values,
    outside: getByText('Outside'),
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  useChainsStore.getState().reset();
  useSheetsStore.getState().loadAll(
    [
      {
        id: 'a',
        displayName: 'Sheet',
        nodes: [],
        edges: [],
        viewport: { ...position, zoom: 1 },
        hideSpeedNotes: false,
      },
    ],
    'a'
  );
});

afterEach(() => {
  resetHistory();
  jest.useRealTimers();
});

it('fills a number field at rest without starting an edit', () => {
  const { actionButton, actionRow, editor, pressAction, read } = setup(cases[4]);
  fireEvent.keyDown(editor, { key: 'Escape' });
  expect(actionRow.querySelector('textarea')).toBeNull();
  expect(read()).toBe(11);
  const dragged = jest.fn();
  actionRow.addEventListener('mousedown', dragged);
  act(() => actionButton.focus());
  expect(read()).toBe(11);
  pressAction();
  expect(read()).not.toBe(11);
  expect(actionRow.querySelector('textarea')).toBeNull();
  act(() => expect(applyHistory('undo')).toBe(true));
  expect(read()).toBe(11);
  expect(applyHistory('undo')).toBe(false);
});

describe.each(cases)('$op $edit (promoted: $promoted)', fields => {
  it('renders the parameter action as the first item of the field’s own pill', () => {
    const { actionButton, actionRow } = setup(fields);
    expect(actionRow.querySelectorAll('.pill')).toHaveLength(1);
    expect(actionButton.closest('.pill')?.firstElementChild).toBe(actionButton);
    expect(actionButton).toHaveClass('chipButton', 'chipVerbatim');
    expect(actionButton.closest('.pill')).toBeInTheDocument();
    expect(actionButton).not.toHaveAttribute('data-bm-node-action');
  });

  it('stores the draft during the typing pause and undoes the fill separately', () => {
    const field = setup(fields);
    expect(field.read()).toEqual(fields.original);
    act(() => jest.advanceTimersByTime(600));
    expect(document.activeElement).toBe(field.editor);
    expect(field.read()).toEqual(fields.typed);
    field.pressAction();
    act(() => jest.runAllTicks());
    expect(field.read()).not.toEqual(fields.typed);
    act(() => expect(applyHistory('undo')).toBe(true));
    expect(field.read()).toEqual(fields.typed);
    act(() => expect(applyHistory('undo')).toBe(true));
    expect(field.values()).toEqual(field.before);
  });

  it('replaces active typing and undoes the fill in one step', () => {
    const field = setup(fields);
    act(() => jest.advanceTimersByTime(200));
    field.pressAction();
    expect(field.editor).not.toBeInTheDocument();
    const filled = field.values();
    expect(filled).not.toEqual(field.before);
    expect(field.read()).not.toEqual(fields.typed);
    act(() => field.outside.focus());
    act(() => jest.advanceTimersByTime(600));
    expect(field.values()).toEqual(filled);
    act(() => expect(applyHistory('undo')).toBe(true));
    expect(field.values()).toEqual(field.before);
    expect(applyHistory('undo')).toBe(false);
  });

  it('includes the active draft in a snapshot before the timer', () => {
    const field = setup(fields);
    expect(field.read()).toEqual(fields.original);
    let snapshot!: ReturnType<typeof historySnapshot>;
    act(() => {
      snapshot = historySnapshot();
    });
    expect(snapshot.sheets.a.nodes.find(node => node.id === field.id)).toMatchObject({
      params: { [field.editId]: fields.typed },
    });
    expect(field.read()).toEqual(fields.typed);
    expect(document.activeElement).toBe(field.editor);
  });
});
