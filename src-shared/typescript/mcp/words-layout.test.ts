/**
 * The size a calculator's node is given before it is drawn, and where its ports are then, against
 * the canvas's own (measured-node-sizes.json, written by scripts/e2e/measure-words-node-sizes.mjs)
 */
import fs from 'node:fs';
import path from 'node:path';
import type { CalculatorSheetV2 } from '../format/words';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import measured from '@shared/tools/words/edit/measured-node-sizes.json';
import { getNodeConnectionDefinitions } from '@shared/tools/words/edit/connection-helpers';
import { wordsDrawing } from '@shared/tools/words/edit/node-drawing';
import { caseName, NODE_CASES, sheetOfCases } from './test-nodes';

interface Measured {
  width: number;
  height: number;
  ports: Record<string, number>;
}
const MEASURED = measured as unknown as Record<string, Measured>;

/** How much larger than it is drawn a node may be taken for, and never smaller but by a rounding */
const SPARE = 40;
/** The widest value's lines are given room for all its digits, which a small number hasn't */
const SPARE_WIDEST = 130;

const { data, ids } = sheetOfCases(NODE_CASES);
const sheet = data.sheets.c as CalculatorSheetV2;
const nodes = sheet.nodes as CalculatorNode[];
const drawing = wordsDrawing(nodes, sheet.edges, new Map());
const byId = new Map(nodes.map(node => [node.id, node]));
const cases = NODE_CASES.map((one, i) => ({
  name: caseName(one),
  node: byId.get(ids[i]) as CalculatorNode,
  spare: one.bits === 1024 ? SPARE_WIDEST : SPARE,
  drawn: MEASURED[caseName(one)],
}));

const PORT_OFF = 8;

it('has every case measured', () => {
  expect(Object.keys(MEASURED).sort()).toEqual(cases.map(({ name }) => name).sort());
});

it('has each case measured once', () => {
  const file = path.join(__dirname, '../tools/words/edit/measured-node-sizes.json');
  const lines = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(line => line.includes('"width"'));
  expect(lines).toHaveLength(NODE_CASES.length);
});

it.each(cases)('$name has the size it is drawn with', ({ node, drawn, spare }) => {
  const size = drawing.size(node);
  for (const side of ['width', 'height'] as const) {
    expect(size[side] - drawn[side]).toBeGreaterThanOrEqual(-2);
    expect(size[side] - drawn[side]).toBeLessThanOrEqual(spare);
  }
});

it.each(cases)('$name has its ports where they are drawn', ({ node, drawn }) => {
  const heightOf = drawing.portHeight(node, drawn.height);
  const off = getNodeConnectionDefinitions(node).map(({ id, type }) => {
    const height = heightOf(id, type === 'receiver' ? 'in' : 'out');
    return { id, off: Math.abs(height - drawn.ports[id]) };
  });
  expect(off.filter(port => !(port.off <= PORT_OFF))).toEqual([]);
});
