/**
 * What a later BinEye wrote, in the stores and the calculator: what keeps it, what takes it away, and
 * a newer node of a known kind, which is an unknown one here. `unknown-fields.model.test.ts` has the
 * edits in any order.
 */
import '@i18n';
import { parseDocument, serializeDocument } from '@shared/format/words';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { isNameable } from '@shared/tools/words/domain/node-names';
import { kindOf } from '@/words/features/calculator/node-types/models';
import { unnamedTitle } from '@/words/features/calculator/node-types/node-titles';
import {
  isReferencedNumberNode,
  isValueNumberNode,
} from '@/words/features/calculator/node-types/number/model';
import { handleConnectionDrop } from '@/words/features/sheets/calculator-sheet/connection-drop';
import { useCalculatorStore } from './calculator-store';
import { useDocumentStore } from './document-store';
import { describeChange, sameDocument, sameToTheReader } from './document/change';
import { numberLinkCount } from '@shared/tools/words/edit/sheets';
import { applyHistory, flushHistory, historySnapshot, markHistorySaved } from './history';
import './persistence';
import { closeDocument, newDocument, openDocument } from './sheet-actions';
import { useViewStateStore } from './view-state-store';

type Fields = Record<string, unknown>;
const at = { x: 0, y: 0 };
const later = { later: { at: 1 } };
const NUMBER = { type: 'number', refId: null, int: '0x5', intResolution: 8, signMap: {}, ...at };

const DOCUMENT = {
  tool: 'words',
  version: 2,
  sheets: [
    {
      id: 'na',
      displayName: 'Number A',
      type: 'number',
      int: '0x1',
      intResolution: 8,
      numberDefinitions: [],
    },
    {
      id: 'ca',
      displayName: 'Calculator A',
      type: 'calculator',
      zoom: 1,
      pan: at,
      nodes: [
        { id: 'n', ...NUMBER, ...later },
        { id: 'led', type: 'monitor', monitorType: 'led', ledColor: 'violet', ...at },
        { id: 'add', type: 'operation', operation: 'add', wrap: true, flags: ['glow'], ...at },
        { id: 'newer', ...NUMBER, kindVersion: 2 },
        { id: 'newer-link', type: 'number', refId: 'na', kindVersion: 2, ...at },
      ],
      edges: [
        { from: { node: 'n', port: 'output' }, to: { node: 'led', port: 'input' }, ...later },
      ],
    },
  ],
  ...later,
};

const doc = () => useDocumentStore.getState();
const saved = () =>
  JSON.parse(serializeDocument(doc().getDocument())) as Fields & { sheets: Fields[] };
const sheet = () => saved().sheets[1] as { nodes: Fields[]; edges: Fields[] };
const node = (id: string) => sheet().nodes.find(n => n.id === id);
const inStore = (id: string) => {
  const ca = doc().sheets.ca;
  if (ca.type !== 'calculator') throw new Error('no calculator');
  return ca.nodes.find(n => n.id === id) as CalculatorNode;
};

beforeEach(() => {
  closeDocument();
  const result = parseDocument(JSON.stringify(DOCUMENT));
  if (!result.success) throw new Error('not read');
  openDocument(result.document, { name: 'a', path: '/a' });
  useCalculatorStore.getState().setSheet('ca');
});

describe('what a later BinEye wrote', () => {
  it('stays on a Number that becomes a link and a Number again', () => {
    doc().linkNumberNode('ca', 'n', 'na');
    expect(node('n')).toEqual({ id: 'n', type: 'number', refId: 'na', ...at, ...later });
    doc().unlinkNumberNode('ca', 'n', { int: 7n, intResolution: 8, signMap: {} });
    expect(node('n')).toEqual({ id: 'n', ...NUMBER, int: '0x7', ...later });
  });

  it('stays on a wire that is picked up and put back, and goes with it', () => {
    const [from, to] = [
      { node: 'n', port: 'output' },
      { node: 'led', port: 'input' },
    ];
    handleConnectionDrop({ from, to, pickedUp: to, sockets: { toTwin: true } });
    expect(sheet().edges).toEqual([{ from, to, toTwin: true, ...later }]);
    handleConnectionDrop({ from, to: null, pickedUp: to, sockets: {} });
    handleConnectionDrop({ from, to, pickedUp: null, sockets: {} });
    expect(sheet().edges).toEqual([{ from, to }]);
  });

  it('a light’s colour stays until another is picked', () => {
    doc().setMonitorSigned('ca', 'led', false);
    expect(node('led')?.ledColor).toBe('violet');
    doc().setLedMonitorColor('ca', 'led', 'red');
    expect(node('led')?.ledColor).toBe('red');
    flushHistory();
    applyHistory('undo');
    expect(node('led')?.ledColor).toBe('violet');
    doc().setLedMonitorColor('ca', 'led', 'green');
    expect(node('led')).not.toHaveProperty('ledColor');
  });

  it('flags stay beside the ones that are switched', () => {
    doc().setOperationFlags('ca', 'add', ['overflow', 'carry']);
    expect(node('add')?.flags).toEqual(['carry', 'overflow', 'glow']);
    doc().setOperationWrap('ca', 'add', false);
    expect(node('add')?.flags).toEqual(['glow']);
  });

  it('is not a step when it alone differs', () => {
    const before = doc();
    const ca = before.sheets.ca;
    if (ca.type !== 'calculator') throw new Error('no calculator');
    const [edge] = ca.edges;
    const nodes = ca.nodes.map(n => (n.id === 'n' ? { ...n, extra: { later: 2 } } : n));
    const changed = {
      ...ca,
      extra: { frames: [] },
      nodes: nodes as typeof ca.nodes,
      edges: [{ ...edge, extra: { later: 2 } }],
    };
    const { sheetOrder, sheets } = before;
    const without = { sheetOrder, sheets: { ...sheets, ca: changed } };
    expect(sameToTheReader(before, without)).toBe(true);
    // But the file doesn't have it
    expect(sameDocument(before, without)).toBe(false);

    // Beside an edit, the edit alone has the name
    const moved = {
      ...changed,
      nodes: changed.nodes.map(n => (n.id === 'n' ? { ...n, x: 9 } : n)),
    };
    expect(
      describeChange(before, { sheetOrder, sheets: { ...sheets, ca: moved } }, 'ca')
    ).toMatchObject({ action: 'moveNode', nodes: ['n'] });
  });

  it('is not in the file when the save had the wire without it', () => {
    const unsaved = () => useViewStateStore.getState().isUnsaved;
    const [from, to] = [
      { node: 'n', port: 'output' },
      { node: 'led', port: 'input' },
    ];
    doc().disconnectReceiver('ca', to);
    flushHistory();
    doc().connect('ca', from, to);
    flushHistory();
    markHistorySaved(historySnapshot());
    expect(unsaved()).toBe(false);
    applyHistory('undo');
    applyHistory('undo');
    expect(sheet().edges).toEqual([{ from, to, ...later }]);
    expect(unsaved()).toBe(true);
    // A step from here on is judged the same way
    applyHistory('redo');
    applyHistory('redo');
    expect(unsaved()).toBe(false);
  });

  it('goes with its document', () => {
    newDocument('calculator');
    expect(Object.keys(saved())).toEqual(['tool', 'version', 'sheets']);
  });
});

describe('a newer node of a known kind', () => {
  it('is an unknown one to the calculator', () => {
    for (const id of ['newer', 'newer-link']) {
      const newer = inStore(id);
      expect(kindOf(newer)).toBeNull();
      expect(isValueNumberNode(newer) || isReferencedNumberNode(newer)).toBe(false);
      expect(isNameable(newer)).toBe(false);
      expect(unnamedTitle(newer)).toBe('number');
    }
    expect(numberLinkCount(doc(), 'na')).toBe(0);
  });

  it('takes no value, and is moved as it is', () => {
    useCalculatorStore.getState().setNumberNodeValue('newer', 9n);
    useCalculatorStore.getState().setNumberNodeValue('newer-link', 9n);
    doc().moveNode('ca', 'newer', 30, 40);
    expect(node('newer')).toEqual({ id: 'newer', ...NUMBER, kindVersion: 2, x: 30, y: 40 });
    expect(saved().sheets[0].int).toBe('0x1');
  });
});
