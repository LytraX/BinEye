/**
 * A category's colour, for the stylesheets: `--category`. An op's category goes by its name, and a
 * node of Words by its colour's, `words/<colour>`.
 */
import type { CSSProperties } from 'react';
import type { CATEGORIES } from '@shared/tools/bitsmixer/op-spec';
import { categoryColor } from '@/bitsmixer/features/nodes/category-colour';
import {
  nodeAccentColor,
  type NodeColorToken,
} from '@/words/features/calculator/node-types/node-colors';

const WORDS = 'words/';

export const wordsColorToken = (category: string): NodeColorToken | undefined =>
  category.startsWith(WORDS) ? (category.slice(WORDS.length) as NodeColorToken) : undefined;

export function categoryStyle(category: string | undefined): CSSProperties | undefined {
  if (!category) return undefined;
  const words = wordsColorToken(category);
  return {
    '--category': words
      ? nodeAccentColor(words)
      : categoryColor(category as (typeof CATEGORIES)[number] | 'input' | 'monitor'),
  } as CSSProperties;
}
