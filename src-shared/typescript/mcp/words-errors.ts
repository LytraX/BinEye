/**
 * The nodes of an edited calculator that have no value because of what is wired to them or set on
 * them, each with the sentence the app has for it. A node that only waits for another isn't one:
 * the other is named
 */
import type { CalculatorSheetV2 } from '../format/words';
import { JUNCTION_OUT } from '../format/common/junction';
import { portKey } from '../domain/edges';
import { BitOperations } from '../domain/blocks';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import type { DocumentData } from '../tools/words/edit/sheets';
import {
  getInvalidPorts,
  getNodeConnectionDefinitions,
  invalidPortReason,
} from '@/words/features/calculator/helpers/connection-helpers';
import {
  computeNodeValues,
  getNodeValue,
  type PortValues,
} from '@/words/features/calculator/hooks/use-node-values';
import { isKind, modelOf } from '@/words/features/calculator/node-types/models';
import { monitorEmptyState } from '@/words/features/calculator/node-types/monitor-number/model';
import { nodeTitle } from '@/words/features/calculator/node-types/node-titles';
import {
  amountFamilyOf,
  hasTargetWidthPicker,
  targetWidthOf,
} from '@/words/features/calculator/node-types/operation/operations';
import { say } from '../headless/texts';
import type { NodeError } from './bitsmixer-edits';
import { numbersIn } from './words-params';

const FROM_INVALID = 'tools.words.nodes.invalid.source';
const NO_INPUT = 'tools.words.nodes.monitorEmpty.noValue';

type Port = ReturnType<typeof getNodeConnectionDefinitions>[number];

/** The inputs a value waits for; an input the node does without isn't one */
function missingInputs(node: CalculatorNode, inputs: Port[], ports: PortValues): Port[] {
  const missing = inputs.filter(({ id }) => !ports.has(id));
  if (!isKind(node, 'operation')) return missing;
  const { operation, amount } = node;
  if (operation === BitOperations.Mux) {
    const select = missing.filter(({ id }) => id === 'select');
    const picked = Number(ports.get('select')?.value ?? -1n);
    return select.length
      ? select
      : missing.filter(({ id }) => id === inputs.filter(p => p.id !== 'select')[picked]?.id);
  }
  const hasAmount = amountFamilyOf(operation) !== null && amount !== undefined;
  return missing.filter(({ id }) => !(hasAmount && id === 'input-b'));
}

/** What is set so that there is no value: a width or a format nobody picked */
function unset(node: CalculatorNode): string | null {
  if (!isKind(node, 'operation')) return null;
  const of = (name: 'operationTargetBits' | 'floatTargetFormat') =>
    `${say(`tools.words.nodes.${name}`)}: ${say(`tools.words.nodes.${name}Unset`)}`;
  if (hasTargetWidthPicker(node.operation) && targetWidthOf(node.targetBits) === null)
    return of('operationTargetBits');
  if (node.operation === BitOperations.FloatConvert && !node.targetFormat)
    return of('floatTargetFormat');
  return null;
}

/** Why a node that no wrong port explains has no value; null where it has one, or waits for one */
function lacking(node: CalculatorNode, ports: PortValues): string | null {
  const own = getNodeConnectionDefinitions(node);
  // A Reroute shows no value of its own: what it has is what it sends on
  const value = isKind(node, 'reroute') ? ports.get(JUNCTION_OUT) : getNodeValue(node, ports);
  if (isKind(node, 'monitor.color') && value) {
    const empty = monitorEmptyState('monitor.color', value);
    return empty && say(`tools.words.nodes.monitorEmpty.${empty}`);
  }
  if (value && own.every(({ id, type }) => type === 'receiver' || ports.get(id) !== null))
    return null;
  const inputs = own.filter(({ type }) => type === 'receiver');
  const missing = missingInputs(node, inputs, ports);
  if (missing.length) {
    const labels = missing.map(({ label, id }) => label ?? id).join(', ');
    // Where nothing at all is wired, the names of every input say no more
    return inputs.some(({ id }) => ports.has(id)) ? `${say(NO_INPUT)}: ${labels}` : say(NO_INPUT);
  }
  if (inputs.some(({ id }) => ports.get(id) === null)) return null;
  return unset(node) ?? say('cli.describe.valueNone');
}

function errorsOn(sheet: CalculatorSheetV2, references: ReturnType<typeof numbersIn>): NodeError[] {
  const nodes = sheet.nodes as CalculatorNode[];
  const { edges } = sheet;
  const values = computeNodeValues(nodes, edges, references);
  const context = {
    portValues: values.ports,
    nodeBitResolutions: values.bitResolutionMap,
    references,
  };
  const invalid = getInvalidPorts(nodes, edges, context);
  return nodes.flatMap(node => {
    const ports = values.ports.get(node.id);
    // Of a later version: what it needs isn't known here
    if (!ports || !modelOf(node)) return [];
    const own = getNodeConnectionDefinitions(node);
    const wrong = own.filter(({ id }) => invalid.has(portKey({ node: node.id, port: id })));
    const reasons = wrong.flatMap(({ id, label }) => {
      const reason = invalidPortReason(nodes, edges, context, invalid, {
        node: node.id,
        port: id,
      });
      if (!reason || reason.key === FROM_INVALID) return [];
      const text = say(reason.key, reason.values);
      return [own.length > 1 && label ? `${label}: ${text}` : text];
    });
    const text = reasons.length ? reasons.join('; ') : wrong.length ? null : lacking(node, ports);
    if (!text) return [];
    const linked =
      isKind(node, 'number') && node.refId ? references.get(node.refId)?.displayName : undefined;
    const where = `${sheet.displayName}/${nodeTitle(node, linked)}`;
    return [{ node: `${sheet.id}/${node.id}`, text: say('cli.output.at', { node: where, text }) }];
  });
}

/** Those of the calculators that the edits changed, or whose number sheets they did */
export function wordsErrors(before: DocumentData, now: DocumentData): NodeError[] {
  const changed = (id: string) => now.sheets[id] !== before.sheets[id];
  const numbers = numbersIn(now);
  return now.sheetOrder.flatMap(id => {
    const sheet = now.sheets[id];
    if (sheet.type !== 'calculator') return [];
    const reads = (sheet.nodes as CalculatorNode[]).some(
      node => isKind(node, 'number') && node.refId !== null && changed(node.refId)
    );
    return changed(id) || reads ? errorsOn(sheet, numbers) : [];
  });
}
