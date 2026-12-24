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
        frames: [],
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

/** The bytes fields whose length can vary or that had no Generate: what an empty one gets */
const GENERATED = [
  ['cipher.aes.encrypt', 'key', 32],
  ['cipher.aes.encrypt', 'iv', 16],
  ['cipher.aes.encrypt', 'nonce', 12],
  ['cipher.chacha20.crypt', 'key', 32],
  ['cipher.chacha20.crypt', 'nonce', 12],
  ['cipher.chacha20.poly1305-encrypt', 'key', 32],
  ['cipher.chacha20.poly1305-encrypt', 'nonce', 12],
  ['cipher.des.encrypt', 'key', 8],
  ['cipher.des.encrypt', 'iv', 8],
  ['cipher.blowfish.encrypt', 'key', 16],
  ['cipher.blowfish.encrypt', 'iv', 8],
  ['cipher.rc4.crypt', 'key', 16],
  ['hash.hmac.digest', 'key', 64],
  ['hash.blake2.blake2b', 'key', 32],
  ['hash.blake2.blake2s', 'key', 32],
  ['hash.blake3.digest', 'key', 32],
  ['kdf.pbkdf2.derive', 'salt', 16],
  ['kdf.hkdf.derive', 'salt', 16],
  ['kdf.scrypt.derive', 'salt', 16],
] as const;

/** The values that show a parameter another one hides */
const SHOWN_BY: Record<string, Record<string, BmParam>> = {
  'cipher.aes.encrypt nonce': { mode: 'gcm' },
  'hash.blake3.digest key': { mode: 'keyed' },
};

/** The op's one field, holding `bytes` bytes of 0xaa */
function bytesField(
  op: string,
  param: string,
  bytes: number,
  others: Record<string, BmParam> = SHOWN_BY[`${op} ${param}`] ?? {}
) {
  const id = sheet().addNode({ kind: 'op', op }, position);
  for (const [other, value] of Object.entries(others)) sheet().setParam(id, other, value);
  const held = { hex: 'aa'.repeat(bytes) };
  sheet().setParam(id, param, held);
  const field = specOf(op)?.params.find(p => p.id === param);
  assert(field, `Missing ${op} ${param}`);
  resetHistory();
  const { container, getByRole, queryByRole } = render(
    <Rows id={id} op={op} fields={[{ id: param, param: field }]} />
  );
  const stored = () => {
    const node = sheet().nodes.find(n => n.id === id);
    if (node?.kind !== 'op') throw new Error('Missing node');
    return node.params[param];
  };
  return {
    held,
    stored,
    size: () => {
      const value = stored();
      assert(typeof value === 'object' && 'hex' in value);
      return value.hex.length / 2;
    },
    action: () => queryByRole('button', { name: 'Generate' }),
    press: () => {
      const button = getByRole('button', { name: 'Generate' });
      fireEvent.pointerDown(button);
      fireEvent.mouseDown(button, { button: 0 });
      fireEvent.click(button);
    },
    type: (draft: string) => {
      const view = container.querySelector('[data-bm-param] [role="button"]');
      assert(view, 'Missing field view');
      fireEvent.click(view);
      const editor = container.querySelector('textarea');
      assert(editor, 'Missing field editor');
      act(() => editor.focus());
      fireEvent.input(editor, { target: { value: draft } });
    },
  };
}

describe('the length Generate gives a bytes field', () => {
  it.each(GENERATED)('%s %s, empty: %i bytes, undone in one step', (op, param, bytes) => {
    const field = bytesField(op, param, 0);
    field.press();
    expect(field.size()).toBe(bytes);
    act(() => expect(applyHistory('undo')).toBe(true));
    expect(field.stored()).toEqual(field.held);
    expect(applyHistory('undo')).toBe(false);
  });

  it.each([
    ['cipher.aes.encrypt', 'key', 16],
    ['cipher.aes.encrypt', 'key', 24],
    ['cipher.aes.encrypt', 'nonce', 16],
    ['cipher.des.encrypt', 'key', 8],
    ['cipher.blowfish.encrypt', 'key', 5],
    ['hash.hmac.digest', 'key', 20],
    ['kdf.pbkdf2.derive', 'salt', 64],
  ])('%s %s keeps a held length of %i', (op, param, bytes) => {
    const field = bytesField(op, param, bytes);
    field.press();
    expect(field.size()).toBe(bytes);
    expect(field.stored()).not.toEqual(field.held);
    act(() => expect(applyHistory('undo')).toBe(true));
    expect(field.stored()).toEqual(field.held);
  });

  it.each([
    ['des', 8],
    ['tdes2key', 16],
    ['tdes3key', 24],
  ])('a DES key has the length of its variant, %s: %i', (variant, bytes) => {
    // Held: the length of another variant
    const field = bytesField('cipher.des.encrypt', 'key', bytes === 8 ? 24 : 8, { variant });
    field.press();
    expect(field.size()).toBe(bytes);
  });

  it.each([
    ['cipher.aes.encrypt', 'key', 20, 32],
    ['cipher.chacha20.crypt', 'nonce', 8, 12],
    ['hash.blake3.digest', 'key', 16, 32],
    // Allowed, and longer than Generate's most
    ['cipher.aes.encrypt', 'nonce', 65, 12],
    ['kdf.pbkdf2.derive', 'salt', 65, 16],
  ])('%s %s with %i bytes gets %i', (op, param, bytes, given) => {
    const field = bytesField(op, param, bytes);
    field.press();
    expect(field.size()).toBe(given);
  });

  it.each([
    ['a length the field takes', 'bb'.repeat(16), 16],
    ['a length it doesn’t take', 'bb'.repeat(5), 24],
    ['half a byte', 'bbb', 24],
    ['no hex', 'xyz', 24],
    ['nothing', '', 24],
  ])('a draft of %s, over a stored key of 24 bytes', (_, draft, given) => {
    const field = bytesField('cipher.aes.encrypt', 'key', 24);
    field.type(draft);
    field.press();
    expect(field.size()).toBe(given);
    act(() => expect(applyHistory('undo')).toBe(true));
    expect(field.stored()).toEqual(field.held);
  });

  it.each([
    'cipher.aes.decrypt',
    'cipher.chacha20.poly1305-decrypt',
    'cipher.des.decrypt',
    'cipher.blowfish.decrypt',
  ])('%s has no Generate', op => {
    const params = specOf(op)?.params ?? [];
    expect(params.some(p => p.id === 'key')).toBe(true);
    expect(params.filter(p => p.action)).toEqual([]);
    expect(bytesField(op, 'key', 0).action()).toBeNull();
  });
});
