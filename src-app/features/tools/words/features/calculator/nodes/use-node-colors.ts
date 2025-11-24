import { useMemo } from 'react';
import { themeColor } from '@shared/theme/theme';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';

export function useNodeColors(node: CalculatorNode) {
  return useMemo(() => {
    let nodeTypeKey: string | undefined;

    if (node.type === 'number') {
      if (node.refId) {
        nodeTypeKey = 'numberReference';
      } else if (node.data) {
        nodeTypeKey = 'numberAtomic';
      }
    } else if (node.type === 'operation') {
      nodeTypeKey = 'operationBitwise';
    } else if (node.type === 'mapper') {
      nodeTypeKey = 'mapper';
    } else if (node.type === 'selector') {
      nodeTypeKey = 'selector';
    } else if (node.type === 'monitor') {
      nodeTypeKey = 'monitor';
    }

    if (nodeTypeKey) {
      const colors = {
        text: themeColor('tools.words.sheets.calculator.nodes.text'),
        background: themeColor('tools.words.sheets.calculator.nodes.background'),
        accent: themeColor(`tools.words.sheets.calculator.nodes.${nodeTypeKey}.accent`),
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
    }

    throw new Error(`Unknown node type for colors: ${node.type}`);
  }, [node]);
}
