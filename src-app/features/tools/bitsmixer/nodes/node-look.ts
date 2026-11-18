/** A node's colour and title: an op's from its category and texts, the other kinds' own */
import i18n from 'i18next';
import { themeColor } from '@shared/theme/theme';
import { opTitle, specOf, type OpCategory } from '../engine/ops';
import type { BmUiNode } from '../store/types';

export function categoryColor(category: OpCategory | 'source' | 'monitor'): string {
  return themeColor(`tools.bitsmixer.categories.${category}`);
}

export function nodeAccent(node: BmUiNode): string {
  if (node.kind === 'file') return categoryColor('source');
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
