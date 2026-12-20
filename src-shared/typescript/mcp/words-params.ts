/**
 * The settings of a calculator's node as an agent's edits give them, by the ids `describe_op` and
 * `describe_document` have: one that the node's own control wouldn't take is refused with what it
 * takes
 */
import type { CalculatorSheetV2 } from '../format/words';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import * as sheets from '../tools/words/edit/sheets';
import { edgeTo, samePort, type Edge } from '../domain/edges';
import { sameData } from '@shared/utils/same-data';
import { computeNodeValues } from '@/words/features/calculator/hooks/use-node-values';
import {
  nodeSettings,
  type NodeSetting,
  type NumberSheets,
} from '@/words/features/calculator/node-types/node-settings';
import { ValueProblem } from '../headless/document';
import { EditFailure, fail } from './bitsmixer-edits';
import { kindName } from '@/words/features/calculator/node-types/models';
import { typeIdOf } from '@/words/features/calculator/node-types/type-ids';
import { takesText } from './words-nodes';

export const numbersIn = (data: sheets.DocumentData): NumberSheets =>
  new Map(sheets.sheetList(data).flatMap(s => (s.type === 'number' ? [[s.id, s] as const] : [])));

const sheetIn = (data: sheets.DocumentData, id: string) => data.sheets[id] as CalculatorSheetV2;

function settingsIn(data: sheets.DocumentData, on: string, id: string): NodeSetting[] {
  const { nodes, edges } = sheetIn(data, on);
  const list = nodes as CalculatorNode[];
  const numbers = numbersIn(data);
  const { ports } = computeNodeValues(list, edges, numbers);
  const node = list.find(n => n.id === id);
  return node ? nodeSettings(node, ports.get(id), numbers) : [];
}

/** The document with one setting of a node at `given`; `numberSheet` finds a sheet an edit names */
export function withParam(
  data: sheets.DocumentData,
  { sheet, id }: { sheet: string; id: string },
  param: string,
  given: unknown,
  numberSheet: (given: unknown) => string
): sheets.DocumentData {
  const settings = settingsIn(data, sheet, id);
  const setting = settings.find(one => one.id === param);
  if (!setting) {
    const node = sheetIn(data, sheet).nodes.find(n => n.id === id) as CalculatorNode;
    return fail(settings.length ? 'mcp.edits.words.noParam' : 'mcp.edits.words.noParams', {
      param,
      type: typeIdOf(node) ?? kindName(node),
      params: settings.map(one => one.id).join(', '),
    });
  }
  const value =
    setting.takes.kind === 'numberSheet' && typeof given === 'string' && given
      ? numberSheet(given)
      : given;
  if (sameData(setting.value, value)) return data;
  if (setting.wired) fail('mcp.edits.words.wired', { param, port: setting.wired });
  const next = setting.set(sheetIn(data, sheet), value);
  if (!next) throw new ValueProblem(takesText(setting));
  return sheets.addSheet(data, next);
}

/**
 * The document with every setting of `params`. One can wait for another, whatever their order: the
 * flags for Wrap, a composer's words for their size
 */
export function withParams(
  data: sheets.DocumentData,
  at: { sheet: string; id: string },
  params: object,
  numberSheet: (given: unknown) => string
): sheets.DocumentData {
  let now = data;
  // The link first: a sign given with it is the linked sheet's, and linking drops the node's own
  let waiting = Object.entries(params).sort(
    ([a], [b]) => Number(b === 'link') - Number(a === 'link')
  );
  while (waiting.length) {
    let refused: EditFailure | ValueProblem | undefined;
    const left = waiting.filter(([param, value]) => {
      try {
        now = withParam(now, at, param, value, numberSheet);
        return false;
      } catch (error) {
        if (!(error instanceof EditFailure || error instanceof ValueProblem)) throw error;
        refused ??= error;
        return true;
      }
    });
    if (refused && left.length === waiting.length) throw refused;
    waiting = left;
  }
  return now;
}

/** The wires of a sheet that a change of it took away: their inputs are gone, or their outputs */
export function wiresGone(
  before: sheets.DocumentData,
  after: sheets.DocumentData,
  on: string
): Edge[] {
  const left = sheetIn(after, on).edges;
  return sheetIn(before, on).edges.filter(edge => {
    const there = edgeTo(left, edge.to);
    return !there || !samePort(there.from, edge.from);
  });
}
