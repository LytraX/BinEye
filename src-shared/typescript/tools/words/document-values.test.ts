/** A document's values as a list and a link read them: their names, their addresses, their numbers */
import '@shared/i18n/init';
import { JUNCTION_IN, JUNCTION_OUT } from '@shared/format/common/junction';
import { parseDocument } from '@shared/format/words';
import { documentValues, wholeNumber } from './document-values';

const at = { x: 0, y: 0 };
const number = (id: string, int: string, intResolution: number, more: object = {}) => ({
  ...at,
  ...{ id, type: 'number', refId: null, int, intResolution, signMap: {} },
  ...more,
});
const operation = (id: string, name: string, more: object = {}) => ({
  ...at,
  ...{ id, type: 'operation', operation: name },
  ...more,
});
const wire = (from: string, to: string, port: string, fromPort = 'output') => ({
  from: { node: from, port: fromPort },
  to: { node: to, port },
});

function sheetsOf(nodes: object[], edges: object[] = [], sheets: object[] = []) {
  const text = JSON.stringify({
    tool: 'words',
    version: 2,
    sheets: [
      ...sheets,
      {
        ...{ id: 'calc', displayName: 'Keys', type: 'calculator', zoom: 1, pan: { x: 0, y: 0 } },
        ...{ nodes, edges },
      },
    ],
  });
  const parsed = parseDocument(text);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
  return parsed.document.sheets;
}
const values = (...given: Parameters<typeof sheetsOf>) => documentValues(sheetsOf(...given));

const numberSheet = {
  ...{ id: 'sheet', displayName: 'Rounds', type: 'number', int: '0xff', intResolution: 8 },
  ...{ signMap: { '0:8': true }, numberDefinitions: [] },
};

const said = (value: ReturnType<ReturnType<typeof values>['at']>) =>
  value &&
  (whole => (whole.ok ? [whole.text, whole.bits, whole.signed] : whole.why))(
    wholeNumber(value.value)
  );

describe("a Words document's values", () => {
  it('are listed by sheet, each with its name, what its node is and its address', () => {
    const list = values(
      [number('key', '0x20', 8, { name: 'Key length' }), number('plain', '0x1', 16)],
      [],
      [numberSheet]
    ).list();
    expect(list.map(({ name }) => name)).toEqual(['Rounds', 'Keys']);
    expect(list[0].values).toMatchObject([{ sheet: 'sheet', label: 'Rounds' }]);
    expect(list[0].values[0].node).toBeUndefined();
    expect(list[1].values).toMatchObject([
      { sheet: 'calc', node: 'key', port: 'output', label: 'Key length', kind: 'Number' },
      { sheet: 'calc', node: 'plain', port: 'output', label: 'Number' },
    ]);
    expect(list[1].values[1].kind).toBeUndefined();
  });

  it('are found by address whatever their name is now', () => {
    const place = { sheet: 'calc', node: 'key', port: 'output' };
    const found = (name: string) => values([number('key', '0x20', 8, { name })]).at(place);
    expect(found('Key length')?.label).toBe('Key length');
    expect(found('Length')?.label).toBe('Length');
    expect(said(found('Length'))).toEqual(['32', 8, false]);
  });

  it('are none where the sheet, the node or the output is gone', () => {
    const doc = values([number('key', '0x20', 8)], [], [numberSheet]);
    expect(doc.at({ sheet: 'other', node: 'key', port: 'output' })).toBeUndefined();
    expect(doc.at({ sheet: 'calc', node: 'other', port: 'output' })).toBeUndefined();
    expect(doc.at({ sheet: 'calc', node: 'key', port: 'carry' })).toBeUndefined();
    expect(doc.at({ sheet: 'sheet', node: 'key' })).toBeUndefined();
  });

  it('read a number sheet and a signed number as they are signed', () => {
    const doc = values([number('n', '0xf6', 8, { signMap: { '0:8': true } })], [], [numberSheet]);
    expect(said(doc.at({ sheet: 'sheet' }))).toEqual(['-1', 8, true]);
    expect(said(doc.at({ sheet: 'calc', node: 'n', port: 'output' }))).toEqual(['-10', 8, true]);
  });

  it('have what a node computes, and none for a division by zero or an input with no wire', () => {
    const doc = values(
      [
        ...[number('a', '0x64', 8), number('zero', '0x0', 8), number('b', '0x5', 8)],
        ...[operation('by', 'div'), operation('byZero', 'div'), operation('open', 'div')],
      ],
      [
        ...[wire('a', 'by', 'input-a'), wire('b', 'by', 'input-b')],
        ...[wire('a', 'byZero', 'input-a'), wire('zero', 'byZero', 'input-b')],
      ]
    );
    const result = (node: string) => said(doc.at({ sheet: 'calc', node, port: 'output' }));
    expect(result('by')).toEqual(['20', 8, false]);
    expect(result('byZero')).toBe('none');
    expect(result('open')).toBe('none');
  });

  it('name the outputs of a node beside its first', () => {
    const doc = values([operation('sum', 'half-adder')]);
    const [{ values: list }] = doc.list();
    expect(list.map(({ port, label }) => [port, label])).toEqual([
      ['output', 'HA'],
      ['carry-out', 'HA: carry-out'],
    ]);
  });

  it('have a monitor by the sign it shows, with no output to name', () => {
    const doc = values(
      [
        number('n', '0xff', 8),
        { ...at, id: 'm', type: 'monitor', monitorType: 'number', signed: true, name: 'Result' },
      ],
      [wire('n', 'm', 'input')]
    );
    expect(said(doc.at({ sheet: 'calc', node: 'm' }))).toEqual(['-1', 8, true]);
  });

  it('list no Reroute and no Number Link, but give their values to a link made before', () => {
    const doc = values(
      [
        { ...at, id: 'link', type: 'number', refId: 'sheet' },
        { ...at, id: 'bend', type: 'reroute' },
        number('n', '0x7', 8),
      ],
      [wire('n', 'bend', JUNCTION_IN)],
      [numberSheet]
    );
    expect(doc.list()[1].values.map(({ node }) => node)).toEqual(['n']);
    const given = (node: string, port: string) => said(doc.at({ sheet: 'calc', node, port }));
    expect(given('link', 'output')).toEqual(['-1', 8, true]);
    expect(given('bend', JUNCTION_OUT)).toEqual(['7', 8, false]);
  });

  it('are worked out again when only a number sheet that they read has changed', () => {
    const sheets = sheetsOf(
      [
        { ...at, id: 'link', type: 'number', refId: 'sheet' },
        number('two', '0x2', 8),
        operation('sum', 'add'),
      ],
      [wire('link', 'sum', 'input-a'), wire('two', 'sum', 'input-b')],
      [{ ...numberSheet, int: '0x5', signMap: {} }]
    );
    const sum = (of: typeof sheets) =>
      said(documentValues(of).at({ sheet: 'calc', node: 'sum', port: 'output' }));
    expect(sum(sheets)).toEqual(['7', 8, false]);
    const [rounds, calculator] = sheets;
    expect(sum([{ ...rounds, int: 6n } as typeof rounds, calculator])).toEqual(['8', 8, false]);
  });

  it('are whole numbers from 8 to 1024 bits, and say what they are otherwise', () => {
    const wide = values([number('n', `0x${'f'.repeat(256)}`, 1024)]).at({
      ...{ sheet: 'calc', node: 'n', port: 'output' },
    });
    expect(said(wide)).toEqual([(2n ** 1024n - 1n).toString(), 1024, false]);
    expect(wholeNumber({ value: 1n, bits: 1, signed: false })).toEqual({
      ok: false,
      why: 'narrow',
    });
    expect(wholeNumber({ value: 1n, bits: 64, signed: false, float: 'binary64' })).toEqual({
      ok: false,
      why: 'float',
    });
    expect(wholeNumber(null)).toEqual({ ok: false, why: 'none' });
  });
});
