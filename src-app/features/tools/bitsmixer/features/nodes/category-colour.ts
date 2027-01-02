import { themeCssColor } from '@shared/theme/theme';
import type { NodeCategory } from '@shared/tools/bitsmixer/node-entries';

/**
 * The header colours: each op category's, the inputs' (a file: where data comes in), the
 * requests' and the monitors' (views: a dark header with light text, so a monitor never reads as an input)
 */
export function categoryColor(category: Exclude<NodeCategory, 'chain'>): string {
  return themeCssColor(`tools.bitsmixer.categories.${category}`);
}

/** What a node has its colour by; a chain without a colour of its own has the first one */
export type { NodeCategory };

export const nodeCategoryColor = (category: NodeCategory): string =>
  category === 'chain' ? themeCssColor('nodeCanvas.colours.c1') : categoryColor(category);
