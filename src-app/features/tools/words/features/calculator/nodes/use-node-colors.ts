import { useMemo } from 'react';
import { themeColor } from '@shared/theme/theme';
import type { NodeColorToken } from '../node-types/types';

/** A node's colours (its kind's `colorToken`, see node-types/), and CSS variables for them */
export function useNodeColors(colorToken: NodeColorToken) {
  return useMemo(() => {
    const colors = {
      text: themeColor('tools.words.sheets.calculator.nodes.text'),
      background: themeColor('tools.words.sheets.calculator.nodes.background'),
      accent: themeColor(`tools.words.sheets.calculator.nodes.${colorToken}.accent`),
    };

    return {
      ...colors,
      var: {
        definitions: {
          '--calculator-node-text-color': colors.text,
          '--calculator-node-background-color': colors.background,
          '--calculator-node-accent-color': colors.accent,
        },
        use: {
          text: 'var(--calculator-node-text-color)',
          background: 'var(--calculator-node-background-color)',
          accent: 'var(--calculator-node-accent-color)',
        },
      },
    };
  }, [colorToken]);
}
