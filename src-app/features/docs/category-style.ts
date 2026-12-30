/**
 * A category's colour, for the stylesheets: `--category` for its lines and marks,
 * `--category-header` for a node's header. An op's category and a BitsMixer node's go by their names,
 * and a node of Words by its colour's, `words/<colour>`.
 */
import type { CSSProperties } from 'react';
import { nodeCategoryColor, type NodeCategory } from '@/bitsmixer/features/nodes/category-colour';
import { lineOfColour } from '@shared/theme/node-lines';
import { nodeAccentColor, type NodeColorToken } from '@shared/tools/words/node-types/node-colors';

const WORDS = 'words/';

export const wordsColorToken = (category: string): NodeColorToken | undefined =>
  category.startsWith(WORDS) ? (category.slice(WORDS.length) as NodeColorToken) : undefined;

export function categoryStyle(category: string | undefined): CSSProperties | undefined {
  if (!category) return undefined;
  const words = wordsColorToken(category);
  const header = words ? nodeAccentColor(words) : nodeCategoryColor(category as NodeCategory);
  return { '--category': lineOfColour(header), '--category-header': header } as CSSProperties;
}
