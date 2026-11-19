/** A node's colour and title: an op's from its category and texts, the other kinds' own */
import i18n from 'i18next';
import { themeColor } from '@shared/theme/theme';
import { opTitle, specOf, type OpCategory } from '../engine/ops';
import type { BmUiNode } from '../store/types';

/**
 * The header colours: each op category's, the inputs' (a file: where data comes in) and
 * the monitors' (views: a dark header with light text, so a monitor never reads as an input)
 */
export function categoryColor(category: OpCategory | 'input' | 'monitor'): string {
  return themeColor(`tools.bitsmixer.categories.${category}`);
}

/** The header's text colour: dark on the light headers, light on the monitors' dark one */
export function headerTextColor(node: BmUiNode): string {
  return node.kind === 'monitor.hex'
    ? themeColor('tools.bitsmixer.nodes.monitorText')
    : themeColor('tools.bitsmixer.nodes.text');
}

export function nodeAccent(node: BmUiNode): string {
  if (node.kind === 'file') return categoryColor('input');
  if (node.kind === 'monitor.hex') return categoryColor('monitor');
  const spec = specOf(node.op);
  return spec ? categoryColor(spec.category) : themeColor('tools.bitsmixer.nodes.line');
}

export function nodeTitle(node: BmUiNode | undefined): string {
  if (!node) return '';
  if (node.kind === 'file') return node.file?.name ?? i18n.t('tools.bitsmixer.nodes.file.title');
  if (node.kind === 'monitor.hex') return i18n.t('tools.bitsmixer.nodes.hex.title');
  return specOf(node.op) ? opTitle(node.op) : node.op;
}
