/** A node's colour and title: an op's from its category and texts, the other kinds' own */
import i18n from 'i18next';
import { themeColor } from '@shared/theme/theme';
import { opText, opTitle, specOf, type OpCategory } from '@/bitsmixer/engine/ops';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { chainPortLabel, chainTitle } from '@/bitsmixer/stores/chain-interface';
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

/**
 * The header colours: each op category's, the inputs' (a file: where data comes in) and
 * the monitors' (views: a dark header with light text, so a monitor never reads as an input)
 */
export function categoryColor(category: OpCategory | 'input' | 'monitor'): string {
  return themeColor(`tools.bitsmixer.categories.${category}`);
}

/** The header's text colour: dark on the light headers, light on the monitors' dark one */
export function headerTextColor(node: BmUiNode): string {
  return isMonitorNode(node)
    ? themeColor('tools.bitsmixer.nodes.monitorText')
    : themeColor('tools.bitsmixer.nodes.text');
}

/** The monitors: the Hex, Text and Tree views, the Check monitor, the Entropy and Image views */
export function isMonitorNode(
  node: BmUiNode
): node is Extract<BmUiNode, { kind: `monitor.${string}` }> {
  return (
    node.kind === 'monitor.hex' ||
    node.kind === 'monitor.text' ||
    node.kind === 'monitor.tree' ||
    node.kind === 'monitor.check' ||
    node.kind === 'monitor.entropy' ||
    node.kind === 'monitor.image'
  );
}

export function chainColor(card: { category?: OpCategory | null; colour?: string | null }): string {
  if (card.category && !card.colour) return categoryColor(card.category);
  const token = `tools.bitsmixer.chain.${card.colour ?? 'c1'}`;
  return themeColor(token);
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

export function nodeTitle(node: BmUiNode | undefined): string {
  if (!node) return '';
  if (node.kind === 'tree') return i18n.t('tools.bitsmixer.nodes.treeBuilder.title');
  if (node.kind === 'file') {
    const ref = node.source ? useSourceStore.getState().sources[node.source]?.ref : undefined;
    const name = ref && 'name' in ref && typeof ref.name === 'string' ? ref.name : null;
    return name ?? i18n.t('tools.bitsmixer.nodes.file.title');
  }
  if (node.kind === 'input') return i18n.t('tools.bitsmixer.nodes.input.title');
  if (node.kind === 'input.number') return i18n.t('tools.bitsmixer.nodes.numberInput.title');
  if (node.kind === 'input.list') return i18n.t('tools.bitsmixer.nodes.listInput.title');
  if (node.kind === 'chain') return chainTitle(node.definition);
  if (node.kind === 'chainInput' || node.kind === 'chainOutput') return node.raw.name;
  if (node.kind === 'opaque') return node.raw.type;
  if (node.kind === 'reroute') return i18n.t('tools.bitsmixer.nodes.reroute.title');
  if (node.kind === 'monitor.hex') return i18n.t('tools.bitsmixer.nodes.hex.title');
  if (node.kind === 'monitor.text') return i18n.t('tools.bitsmixer.nodes.text.title');
  if (node.kind === 'monitor.tree') return i18n.t('tools.bitsmixer.nodes.tree.title');
  if (node.kind === 'monitor.check') return i18n.t('tools.bitsmixer.nodes.check.title');
  if (node.kind === 'monitor.entropy') return i18n.t('tools.bitsmixer.nodes.entropy.title');
  if (node.kind === 'monitor.image') return i18n.t('tools.bitsmixer.nodes.image.title');
  if (node.kind === 'monitor.save') return node.title || i18n.t('tools.bitsmixer.nodes.save.title');
  return specOf(node.op) ? opTitle(node.op) : node.op;
}
