import { useMemo } from 'react';
import { lineOfColour } from '@shared/theme/node-lines';
import { themeCssColor } from '@shared/theme/theme';
import {
  nodeAccentColor,
  nodeHeaderTextColor,
  type NodeColorToken,
} from '@shared/tools/words/node-types/node-colors';

/** A node's colours (its kind's `colorToken`, see node-types/), and CSS variables for them */
export function useNodeColors(colorToken: NodeColorToken) {
  return useMemo(() => {
    const colors = {
      text: nodeHeaderTextColor(colorToken),
      background: themeCssColor('tools.words.sheets.calculator.nodes.background'),
      header: nodeAccentColor(colorToken),
    };

    return {
      ...colors,
      var: {
        definitions: {
          '--node-text-color': colors.text,
          '--node-background-color': colors.background,
          '--node-header-color': colors.header,
          '--node-accent-color': lineOfColour(colors.header),
        },
        use: {
          text: 'var(--node-text-color)',
          background: 'var(--node-background-color)',
        },
      },
    };
  }, [colorToken]);
}
