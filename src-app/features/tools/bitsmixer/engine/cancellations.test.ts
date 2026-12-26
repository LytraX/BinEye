import type { BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { cancellations, workingCancelled, type Marks } from './cancellations';

const node = (id: string, kind: string) =>
  ({
    id,
    kind,
    x: 0,
    y: 0,
    ...(kind === 'op' ? { op: 'bits.logic.xor', params: {} } : {}),
  }) as unknown as BmUiNode;
const edge = (from: string, to: string, port = 'in') => ({
  from: { node: from, port: 'out' },
  to: { node: to, port },
});
/** Two ops, an op after the first, and a view of each kind */
const sheet = {
  nodes: [
    ...['a', 'b', 'c'].map(id => node(id, 'op')),
    ...[node('t', 'monitor.text'), node('d', 'monitor.diff'), node('r', 'reroute')],
  ],
  edges: [edge('a', 'c'), edge('a', 'r'), edge('r', 't'), edge('a', 'd', 'a'), edge('b', 'd', 'b')],
} as unknown as BmSheet;
const hidden = ['t~lines', 'd~diff', 'd~a~detect', 'd~b~detect', 'a~fit~out', 'c~conv~in'];
const graph = {
  nodes: Object.fromEntries(['a', 'b', 'c', ...hidden].map(id => [id, {}])),
  wires: [
    ...[
      ['a', 't~lines'],
      ['a', 'd~a~detect'],
      ['b', 'd~b~detect'],
      ['d~a~detect', 'd~diff'],
      ['d~b~detect', 'd~diff'],
      ['a', 'a~fit~out'],
      ['a', 'c~conv~in'],
      ['c~conv~in', 'c'],
    ].map(([from, to]) => ({ from: `${from}.out`, to: `${to}.in` })),
  ],
};
const marks = (...ids: string[]) => Object.fromEntries(ids.map(id => [id, true])) as Marks;
const rule = (given: Marks, alone: string[] = []) =>
  Object.keys(cancellations(given, new Set(alone), sheet, graph)).sort();

it('has the views and hidden ops of a cancelled node with it, and those of no other', () => {
  expect(rule(marks('a'))).toEqual(
    ['a', 'a~fit~out', 'd', 'd~a~detect', 'd~diff', 'r', 't', 't~lines'].sort()
  );
  expect(rule(marks('b'))).toEqual(['b', 'd', 'd~b~detect', 'd~diff']);
});

it('takes a view with its source, and leaves an op behind it cancelled, its converter too', () => {
  const all = marks('c', 'c~conv~in', 't', 't~lines', 'd', 'd~a~detect', 'd~diff', 'a~fit~out');
  expect(rule(all)).toEqual(['c', 'c~conv~in']);
});

it('keeps a Diff cancelled by its own ring', () => {
  expect(rule(marks('d'), ['d'])).toEqual(['d', 'd~a~detect', 'd~b~detect', 'd~diff']);
  expect(rule(marks('d'))).toEqual([]);
});

it('drops the mark of a hidden op that left the graph', () => {
  expect(rule(marks('a', 't~item'))).not.toContain('t~item');
});

it('has a cancelled node work only for one behind it that is at work and not cancelled', () => {
  const working = (cancelled: Marks, ...running: string[]) =>
    [
      ...workingCancelled(
        cancelled,
        id => (running.includes(id) ? { state: 'running' } : { state: 'done' }),
        graph.wires
      ),
    ].sort();
  // Through the wire's converter, which is the op's behind
  expect(working(marks('a'), 'a', 'c', 'c~conv~in')).toEqual(['a']);
  // A late message after Cancel, the ones behind being cancelled too, or done
  expect(working(marks('a', 'c', 'c~conv~in'), 'a', 'c', 'c~conv~in')).toEqual([]);
  expect(working(marks('a'), 'a')).toEqual([]);
  const wires = [...graph.wires, { from: 'd~diff.changes', to: 'x.in' }];
  const behindDiff = workingCancelled(
    marks('d', 'd~diff', 'd~a~detect', 'd~b~detect'),
    id => (id === 'x' ? { state: 'waiting' } : undefined),
    wires
  );
  expect([...behindDiff].sort()).toEqual(['d', 'd~a~detect', 'd~b~detect', 'd~diff']);
});
