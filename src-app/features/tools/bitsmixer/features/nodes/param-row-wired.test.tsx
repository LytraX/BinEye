/**
 * A wired parameter's row shows the wire's value, disabled (UI.md, wired parameters): Extract
 * file's Entry wired from a text shows that text, not its own empty field; a list of
 * texts shows the list's summary; a number wired into a text-control parameter (Range's From) or a
 * stepper (Caesar's Shift) shows the number. Unwired, the row's own value.
 */
import { render, waitFor } from '@testing-library/react';
import { i18n } from '@i18n';
import { registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { emptyInlineSource } from '@/bitsmixer/stores/source-store';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { dropRefusal } from '@/bitsmixer/stores/ports';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { fromRecordText } from '@/bitsmixer/features/sheets/bitsmixer-sheet/drop-hint';
import { dropHintText } from '@shared/tools/bitsmixer/edit/wire-words';
import { ParamRow, wiredText } from './param-row';

void i18n;

// Nothing here asks a window: every wire is from a node's first output, its strip result
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual('@/bitsmixer/engine/runtime'),
  runtime: new Proxy({}, { get: () => () => new Promise(() => undefined) }),
}));

beforeAll(() => registerOpTexts());

beforeEach(() => {
  useBmSettings.getState().setSheetSetting('insertConverters', true);
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
});

const add = (node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) =>
  useSheetStore.getState().addNode(node, { x: 0, y: 0 });
const wire = (from: string, fromPort: string, to: string, toPort: string) =>
  expect(
    useSheetStore.getState().connect({ node: from, port: fromPort }, { node: to, port: toPort })
  ).toBe(true);
/** An op that gives a text, with an Input before it */
function textOp(): string {
  const [source, input] = [emptyInlineSource('text'), add({ kind: 'input' })];
  useSheetStore.setState(s => ({
    nodes: s.nodes.map(n => (n.id === input ? ({ ...n, source } as typeof n) : n)),
  }));
  const op = add({ kind: 'op', op: 'text.case.change' });
  wire(input, 'out', op, 'in');
  return op;
}
const strip = (head: Uint8Array, size = head.length): StripResult => ({
  head,
  size,
  known: Math.min(size, head.length),
  state: 'done' as StripResult['state'],
});
const utf8 = (s: string) => new TextEncoder().encode(s);
/** A number value (ENGINE.md, "The number value"): kind 0, unsigned, 8 bits, its byte */
const int = (n: number) => new Uint8Array([0, 0, 8, 0, n]);

function renderRow(node: string, opId: string, paramId: string, wiredFrom: string | null) {
  const param = specOf(opId)?.params.find(p => p.id === paramId);
  if (!param) throw new Error(`no ${opId}.${paramId}`);
  const n = useSheetStore.getState().nodes.find(x => x.id === node);
  const value = n?.kind === 'op' ? n.params[paramId] : undefined;
  return render(
    <ParamRow
      nodeId={node}
      opId={opId}
      param={param}
      value={value ?? (param.default as never)}
      wiredFrom={wiredFrom}
    />
  );
}

const field = (c: HTMLElement) => c.querySelector('[data-bm-text-field]');

describe('a wired parameter shows the wired value', () => {
  it('Extract file’s Entry, wired from a text, shows that text, disabled', async () => {
    const name = textOp();
    const extract = add({ kind: 'op', op: 'compress.archive.extract' });
    wire(name, 'out', extract, 'entry');
    useEngineStore.setState({ results: { [name]: strip(utf8('README.txt')) } });
    const { container } = renderRow(extract, 'compress.archive.extract', 'entry', name);
    await waitFor(() => expect(field(container)?.textContent).toContain('README.txt'));
    // Its own field, disabled: not the parameter's empty text
    expect(field(container)?.textContent).not.toContain('empty');
    expect(container.querySelector('[aria-disabled="true"], [disabled]')).not.toBeNull();
  });

  it('unwired, Entry shows its own text', () => {
    const extract = add({ kind: 'op', op: 'compress.archive.extract' });
    useSheetStore.getState().setParam(extract, 'entry', 'notes/a.txt');
    const { container } = renderRow(extract, 'compress.archive.extract', 'entry', null);
    expect(field(container)?.textContent).toContain('notes/a.txt');
  });

  it('a list of names shows the list’s summary', async () => {
    const list = add({ kind: 'op', op: 'list.make.lines' });
    const extract = add({ kind: 'op', op: 'compress.archive.extract' });
    wire(list, 'out', extract, 'entry');
    useEngineStore.setState({ results: { [list]: strip(utf8('x')) } });
    const { container } = renderRow(extract, 'compress.archive.extract', 'entry', list);
    // Not a text field: the list is run per item
    await waitFor(() => expect(field(container)).toBeNull());
  });

  it('a list wired into a bytes parameter isn’t shown as its stored bytes', async () => {
    const list = add({ kind: 'op', op: 'list.make.lines' });
    wire(textOp(), 'out', list, 'in');
    const xor = add({ kind: 'op', op: 'bits.logic.xor' });
    wire(list, 'out', xor, 'key');
    useEngineStore.setState({ results: { [list]: strip(utf8('abBML1')) } });
    const { container } = renderRow(xor, 'bits.logic.xor', 'key', list);
    await waitFor(() =>
      expect(container.querySelector('[data-bm-param]')?.textContent).toBe('Key')
    );
  });

  it('a number wired into a text-control parameter or a stepper shows the number', async () => {
    const n = add({ kind: 'input.number' } as never);
    const range = add({ kind: 'op', op: 'generate.list.range' });
    const caesar = add({ kind: 'op', op: 'cipher.rot.caesar' });
    wire(n, 'out', range, 'from');
    wire(n, 'out', caesar, 'shift');
    useEngineStore.setState({ results: { [n]: strip(int(7)) } });
    for (const [node, op, p] of [
      [range, 'generate.list.range', 'from'],
      [caesar, 'cipher.rot.caesar', 'shift'],
    ]) {
      const { container, unmount } = renderRow(node, op, p, n);
      await waitFor(() =>
        expect(container.querySelector('[data-bm-scalar]')?.getAttribute('data-bm-scalar')).toBe(
          '7'
        )
      );
      expect(field(container)).toBeNull();
      unmount();
    }
  });

  it('a value that failed is no value, never an empty one', async () => {
    const from = textOp();
    const error = { key: 'engine.errors.ioError', values: {} };
    useEngineStore.setState({
      results: { [from]: { ...strip(new Uint8Array(0)), state: 'error', error } },
    });
    for (const [op, param] of [
      ['bits.logic.xor', 'key'],
      ['compress.archive.extract', 'entry'],
    ]) {
      const to = add({ kind: 'op', op });
      wire(from, 'out', to, param);
      const { container, unmount } = renderRow(to, op, param, from);
      const words = () => container.querySelector('[data-bm-wired-state="empty"]')?.textContent;
      await waitFor(() => expect(words()).toBe('no value'));
      unmount();
    }
  });

  it('a record refused on Entry says to pin the entry’s name', () => {
    useBmSettings.getState().setSheetSetting('insertConverters', false);
    const parse = add({ kind: 'op', op: 'parse.json.parse' });
    const extract = add({ kind: 'op', op: 'compress.archive.extract' });
    const to = { node: extract, port: 'entry' };
    const refusal = dropRefusal(useSheetStore.getState(), { node: parse, port: 'out' }, to);
    expect(refusal).toEqual({ kind: 'formatJson' });
    const instead = fromRecordText('compress.archive.extract', 'entry');
    expect(instead).toMatch(/^Pin the entry's name instead/);
    if (!refusal) return;
    const words = i18n.t('tools.bitsmixer.sheet.drop.instead', {
      why: dropHintText(i18n.t.bind(i18n), refusal, ''),
      instead,
    });
    expect(words).toBe(
      `Add Format JSON or turn on converter chips to write this record as text. ${String(instead)}`
    );
    // Another parameter has no such words
    expect(fromRecordText('compress.archive.extract', 'occurrence')).toBeNull();
  });

  it('a text longer than its head ends in an ellipsis, never half a character', () => {
    expect(wiredText({ head: utf8('README.txt'), size: 10 })).toBe('README.txt');
    // "αβ" is 4 bytes; a head of 3 cuts β in two
    expect(wiredText({ head: utf8('αβ').slice(0, 3), size: 4 })).toBe('α…');
  });
});

describe('a one-line text parameter (`"lines": false`) has no Lines chip, typed or wired', () => {
  const linesChip = (c: HTMLElement) =>
    c.querySelector(`[aria-description="${i18n.t('controls.textField.linesHint')}"]`);

  it('PEM encode’s Label, typed: one line; JWT sign’s Header, JSON, keeps the chip', () => {
    const pem = add({ kind: 'op', op: 'encode.pem.encode' });
    const typed = renderRow(pem, 'encode.pem.encode', 'label', null);
    expect(field(typed.container)?.textContent).toContain('CERTIFICATE');
    expect(linesChip(typed.container)).toBeNull();
    typed.unmount();
    const jwt = add({ kind: 'op', op: 'token.jwt.sign' });
    const header = renderRow(jwt, 'token.jwt.sign', 'header', null);
    expect(linesChip(header.container)).not.toBeNull();
  });

  it('PEM encode’s Label, wired from a text: the wired text on one line', async () => {
    const name = textOp();
    const pem = add({ kind: 'op', op: 'encode.pem.encode' });
    wire(name, 'out', pem, 'label');
    useEngineStore.setState({ results: { [name]: strip(utf8('PUBLIC KEY')) } });
    const { container } = renderRow(pem, 'encode.pem.encode', 'label', name);
    await waitFor(() => expect(field(container)?.textContent).toContain('PUBLIC KEY'));
    expect(linesChip(container)).toBeNull();
  });
});
