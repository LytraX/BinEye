/** A category's colour, for the stylesheets: `--category` */
import type { CSSProperties } from 'react';
import type { CATEGORIES } from '@shared/tools/bitsmixer/op-spec';
import { categoryColor } from '@/bitsmixer/features/nodes/category-colour';

export function categoryStyle(category: string | undefined): CSSProperties | undefined {
  if (!category) return undefined;
  return {
    '--category': categoryColor(category as (typeof CATEGORIES)[number] | 'input' | 'monitor'),
  } as CSSProperties;
}
