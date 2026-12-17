import { themeColor } from '@shared/theme/theme';
import type { NodeCategory } from '@shared/tools/bitsmixer/node-entries';
import type { CATEGORIES } from '@shared/tools/bitsmixer/op-spec';

/**
 * The header colours: each op category's, the inputs' (a file: where data comes in) and
 * the monitors' (views: a dark header with light text, so a monitor never reads as an input)
 */
export function categoryColor(category: (typeof CATEGORIES)[number] | 'input' | 'monitor'): string {
  return themeColor(`tools.bitsmixer.categories.${category}`);
}

/** What a node has its colour by; a chain without a colour of its own has the first one */
export type { NodeCategory };

export const nodeCategoryColor = (category: NodeCategory): string =>
  category === 'chain' ? themeColor('tools.bitsmixer.chain.c1') : categoryColor(category);
