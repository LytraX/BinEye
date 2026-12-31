import '@i18n';
import type { DocSheet } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { applyHistory, flushHistory, resetHistory } from './history';
import { nameNode } from './node-name';
import { clearSecrets, forgetSecret, secretOf, setSecret, useSecrets } from './secrets';
import { currentSheet, useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';

const sheet = useSheetStore.getState;
const currentGraph = () => projectGraph(currentSheet());
const sheets = useSheetsStore.getState;
const add = (name?: string) =>
  sheet().addNode({ kind: 'secret', ...(name ? { name } : {}) }, { x: 0, y: 0 });
const nameOf = (id: string) => {
  const node = sheet().nodes.find(n => n.id === id);
  return node?.kind === 'secret' ? node.name : null;
};
const undo = () => {
  flushHistory();
  applyHistory('undo');
};
const EMPTY: DocSheet = {
  id: 'sheet-1',
  displayName: 'First',
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  hideSpeedNotes: false,
  frames: [],
};

beforeEach(() => {
  clearSecrets();
  sheets().loadAll([EMPTY], EMPTY.id);
  resetHistory();
});

it('a renamed node takes its value along, and an undo brings it back', () => {
  const id = add('ONE');
  setSecret('ONE', 'first');
  flushHistory();
  expect(nameNode(id, 'TWO')).toBeNull();
  expect(useSecrets.getState().values).toEqual({ TWO: 'first' });
  undo();
  expect(nameOf(id)).toBe('ONE');
  expect(useSecrets.getState().values).toEqual({ ONE: 'first' });
});

it('the old name keeps its value while another node has it, on another sheet too', () => {
  add('ONE');
  sheets().add();
  const other = add('ONE');
  setSecret('ONE', 'first');
  nameNode(other, 'TWO');
  expect(useSecrets.getState().values).toEqual({ ONE: 'first', TWO: 'first' });
});

it('a node that takes the name of another has that one’s value, and its own after an undo', () => {
  add('ONE');
  const second = add('TWO');
  setSecret('ONE', 'first');
  setSecret('TWO', 'second');
  flushHistory();
  nameNode(second, 'ONE');
  expect(useSecrets.getState().values).toEqual({ ONE: 'first' });
  undo();
  expect(nameOf(second)).toBe('TWO');
  expect(useSecrets.getState().values).toEqual({ ONE: 'first', TWO: 'second' });
});

it('Forget takes away what a rename put aside too', () => {
  add('ONE');
  const second = add('TWO');
  setSecret('ONE', 'first');
  setSecret('TWO', 'second');
  flushHistory();
  nameNode(second, 'ONE');
  forgetSecret('ONE');
  undo();
  expect(nameOf(second)).toBe('TWO');
  expect(useSecrets.getState().values).toEqual({ TWO: 'second' });
  forgetSecret('TWO');
  expect(useSecrets.getState().values).toEqual({});
});

it('a switch of sheets is no rename, though their nodes have the same ids', () => {
  const first = add('ONE');
  setSecret('ONE', 'first');
  const tab = sheets().add();
  const second = add('TWO');
  expect(second).toBe(first);
  setSecret('TWO', 'second');
  sheets().select(EMPTY.id);
  sheets().select(tab);
  expect(useSecrets.getState().values).toEqual({ ONE: 'first', TWO: 'second' });
});

it('a new Secret isn’t one that another sheet has', () => {
  expect(nameOf(add())).toBe('SECRET');
  sheets().add();
  expect(nameOf(add())).toBe('SECRET_2');
});

it('its name follows a variable’s rules, can’t be emptied, and can be another Secret’s', () => {
  const id = add('ONE');
  add('TWO');
  expect(nameNode(id, 'MY KEY')).toMatch(/letters, digits/);
  expect(nameNode(id, '')).toBeNull();
  expect(nameOf(id)).toBe('ONE');
  expect(nameNode(id, 'TWO')).toBeNull();
  expect(nameOf(id)).toBe('TWO');
  const input = sheet().addNode({ kind: 'input' }, { x: 0, y: 0 });
  nameNode(input, 'Key');
  expect(nameNode(id, 'Key')).toMatch(/Another node/);
});

it('the value is in the engine’s graph alone, never in the sheet or its steps', () => {
  const id = add('ONE');
  setSecret('ONE', 'unusual');
  flushHistory();
  expect(currentGraph().nodes[id]).toEqual({
    type: 'input',
    secret: true,
    value: { hex: '756e757375616c', valueType: 'text' },
  });
  expect(JSON.stringify(sheet().nodes)).not.toMatch(/unusual|756e75/);
  forgetSecret('ONE');
  expect(secretOf('ONE')).toBeUndefined();
  expect(currentGraph().nodes[id]).toMatchObject({ value: { missing: 'ONE' } });
});
