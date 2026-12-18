import { slotWord } from '@shared/tools/bitsmixer/projection/text-slots';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import { reportCommand } from '../features/report/report-commands';
import { applyHistory, flushHistory, resetHistory } from './history';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { useSheetStore } from './sheet-store';
import { TEMPLATE_OP } from '@shared/tools/bitsmixer/projection/template';

it('keeps canvas and sidebar edits, toolbar actions, ports and wires in the same history', () => {
  const sheet = useSheetStore.getState;
  sheet().reset();
  const source = sheet().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  const read = () => sheet().nodes.find(n => n.id === id) as ReportNode;
  const canvas = { read, edit: (text: string) => sheet().editReport(id, { text }) };
  const sidebar = { read, edit: (text: string) => sheet().editReport(id, { text }) };
  resetHistory();
  interface State {
    text: string;
    ports: string[];
    wires: string[];
  }
  let expected: State = { text: '', ports: [], wires: [] };
  const undo: State[] = [];
  let seed = 0x6ab159d3;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let step = 0; step < 120; step++) {
    const view = next() >>> 31 ? canvas : sidebar;
    const action = (next() >>> 16) % 4;
    if (action === 0 && undo.length) {
      expect(applyHistory('undo')).toBe(true);
      expected = undo.pop() ?? expected;
    } else {
      undo.push(expected);
      const { text } = expected;
      if (action === 1) {
        const name = `slot_${step}`;
        const port = reportPortId(name);
        const updated = text + '\n' + slotWord(name);
        sheet().editReport(id, { text: updated }, { name, from: { node: source, port: 'out' } });
        expected = {
          text: updated,
          ports: [...expected.ports, port],
          wires: [...expected.wires, port],
        };
      } else if (action === 2) {
        const updated = reportCommand('bold', text, 0, 0).text;
        view.edit(updated);
        expected = { ...expected, text: updated };
      } else {
        const updated = `## Entry ${step}`;
        view.edit(updated);
        expected = { text: updated, ports: [], wires: [] };
      }
      flushHistory();
    }
    expect(canvas.read().text).toBe(expected.text);
    expect(sidebar.read().text).toBe(expected.text);
    expect(
      portsOf(read())
        .filter(port => port.direction === 'in')
        .map(port => port.id)
    ).toEqual(expected.ports);
    expect(
      sheet()
        .edges.filter(edge => edge.to.node === id)
        .map(edge => edge.to.port)
    ).toEqual(expected.wires);
  }
});

it.each(['report', 'template'] as const)('keeps the %s wire during typing and undo', kind => {
  const sheet = useSheetStore.getState;
  sheet().reset();
  const src = sheet().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const node = sheet().addNode(
    kind === 'report' ? { kind: 'monitor.report' } : { kind: 'op', op: TEMPLATE_OP },
    { x: 0, y: 0 }
  );
  const edit = (name: string, options = '') => {
    const text = '${' + name + options + '}';
    if (kind === 'report') sheet().editReport(node, { text });
    else sheet().editTemplate(node, text);
  };
  edit('name');
  sheet().connect({ node: src, port: 'out' }, { node, port: 'slot:name' });
  resetHistory();
  for (const name of ['n', 'ne', 'new']) {
    edit(name);
    flushHistory();
    expect(sheet().edges).toMatchObject([
      { from: { node: src, port: 'out' }, to: { node, port: 'slot:' + name } },
    ]);
  }
  for (const options of [' |', ' | a', ' | as=', ' | as=hex']) {
    edit('new', options);
    expect(sheet().edges[0].to.port).toBe('slot:new');
  }
  flushHistory();
  expect(applyHistory('undo')).toBe(true);
  expect(applyHistory('undo')).toBe(true);
  expect(sheet().edges[0].to.port).toBe('slot:ne');
});
