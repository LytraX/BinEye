import { themeColor } from '@shared/theme/theme';
import type { CATEGORIES } from '@shared/tools/bitsmixer/op-spec';

/**
 * The header colours: each op category's, the inputs' (a file: where data comes in) and
 * the monitors' (views: a dark header with light text, so a monitor never reads as an input)
 */
export function categoryColor(category: (typeof CATEGORIES)[number] | 'input' | 'monitor'): string {
  return themeColor(`tools.bitsmixer.categories.${category}`);
}
