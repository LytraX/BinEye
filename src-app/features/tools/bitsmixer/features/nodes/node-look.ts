/** A node's colour and title: an op's from its category and texts, the other kinds' own */
import { themeColor } from '@shared/theme/theme';
import { cardCategory, cardColour } from '@shared/format/bitsmixer/schema';
import { opText, specOf } from '@shared/tools/bitsmixer/ops';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { givenName } from '@shared/tools/bitsmixer/projection/node-names';
import { chainPortLabel } from '@shared/tools/bitsmixer/chain-texts';
import { kindTitle, unnamedNodeTitle } from '@shared/tools/bitsmixer/node-titles';
import { categoryColor } from './category-colour';
import { isMonitorKind, type MonitorKind } from './monitor-icon';
import { useSourceStore } from '@/bitsmixer/stores/source-store';

/** An output's label, as a named input made from it is named. */
export function outputLabel(node: BmUiNode, port: string): string {
  if (node.kind === 'op') {
    const label = opText(node.op, `ports.${port}.label`);
    if (label && label !== `ports.${port}.label`) return label;
  }
  if (node.kind === 'chain') {
    const out = node.definition.sheet.nodes.find(n => n.type === 'chainOutput' && n.port === port);
    if (typeof out?.name === 'string')
      return chainPortLabel(node.definition, { port, name: out.name });
  }
  if (node.kind === 'monitor.tree') {
    const pin = node.pins.find(p => p.id === port);
    if (pin?.name) return pin.name;
  }
  return nodeTitle(node);
}

/** The header's text colour: dark on the light headers, light on the monitors' dark one */
export function headerTextColor(node: BmUiNode): string {
  return isMonitorNode(node)
    ? themeColor('tools.bitsmixer.nodes.monitorText')
    : themeColor('tools.bitsmixer.nodes.text');
}

export function isMonitorNode(node: BmUiNode): node is Extract<BmUiNode, { kind: MonitorKind }> {
  return isMonitorKind(node.kind);
}

export function chainColor(card: { category?: unknown; colour?: unknown }): string {
  const category = cardCategory(card);
  const colour = cardColour(card);
  if (category && !colour) return categoryColor(category);
  return themeColor(`tools.bitsmixer.chain.${colour ?? 'c1'}`);
}

export function nodeAccent(node: BmUiNode): string {
  if (node.kind === 'tree') return categoryColor('record');
  if (node.kind === 'chain') return chainColor(node.definition.card);
  if (node.kind === 'chainInput' || node.kind === 'chainOutput') return chainColor({});
  if (
    node.kind === 'file' ||
    node.kind === 'input' ||
    node.kind === 'input.number' ||
    node.kind === 'input.list'
  )
    return categoryColor('input');
  if (node.kind === 'opaque') return themeColor('tools.bitsmixer.nodes.line');
  // The Reroute: the dot carries no category colour, just the sheet's line
  if (node.kind === 'reroute') return themeColor('tools.bitsmixer.nodes.line');
  if (isMonitorNode(node)) return categoryColor('monitor');
  const spec = specOf(node.op);
  return spec ? categoryColor(spec.category) : themeColor('tools.bitsmixer.nodes.line');
}

/** The word a new Chain input is called by (open-chain.ts): the port's name until someone names it */
export const NEW_INPUT_NAME = 'Input';

/** Whether a name is an input kind's title, a number after it or not: nobody gave it */
export function isDefaultInputTitle(name: string): boolean {
  const word = name.replace(/ \d+$/, '');
  return (
    word === NEW_INPUT_NAME ||
    (['file', 'input', 'input.number', 'input.list'] as const).some(
      kind => kindTitle(kind) === word
    )
  );
}

/** A node's title: the name it was given, else what its kind's title is */
export function nodeTitle(node: BmUiNode | undefined): string {
  return node ? (givenName(node) ?? unnamedTitle(node)) : '';
}

/** A node's title without its name: a File's is its file's name, so nobody has to name a file */
export function unnamedTitle(node: BmUiNode): string {
  const ref =
    node.kind === 'file' && node.source
      ? useSourceStore.getState().sources[node.source]?.ref
      : undefined;
  return unnamedNodeTitle(node, ref);
}
