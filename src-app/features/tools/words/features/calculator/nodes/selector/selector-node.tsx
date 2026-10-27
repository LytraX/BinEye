import React, { useMemo, useRef } from 'react';
import { BitInt } from '@shared/data-access/bitint';
import { CalculatorNodeTypes, CalculatorNodeSelectorTypes } from '@shared/tools/words/domain/nodes';
import { IntegerWordsSelector } from '@/words/ui/selectors/integer-words-selector/integer-words-selector';
import { ColorRGBASelector } from '@/words/ui/selectors/color-rgba-selector/color-rgba-selector';
import { isColorRGBAInputWidthValid } from '../../helpers/connection-helpers';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import { useIntegerWordsSelectorHandler } from './use-integer-words-selector-handler';
import { useSelectorNodeHandler } from './use-selector-node-handler';
import styles from './selector-node.module.scss';
import { SelectorNodeProps } from './types';

const SelectorNodeComponent: React.FC<SelectorNodeProps> = ({
  node,
  value,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Selector) {
    throw new Error('SelectorNode can only render nodes of type "selector"');
  }

  const { colors, title, connectionDefinitions, activePointId } = useSelectorNodeHandler({
    node,
    hoveredPointId: baseProps.hoveredPointId,
  });

  // Convert value to BitInt - memoize by actual value/bits to prevent unnecessary re-renders
  const bitIntValue = useMemo(() => {
    if (value?.value === undefined) return null;
    return new BitInt(value.value, value.bits);
  }, [value?.value, value?.bits]);

  // Integer Words Selector Handler
  const { selectedWords, handleToggleWord } = useIntegerWordsSelectorHandler({
    node,
    value: bitIntValue,
  });

  // Create refs for ColorRGBA selector anchor points
  const colorRGBARRef = useRef<HTMLDivElement>(null);
  const colorRGBAGRef = useRef<HTMLDivElement>(null);
  const colorRGBABRef = useRef<HTMLDivElement>(null);
  const colorRGBAARef = useRef<HTMLDivElement>(null);

  // Build the anchor refs map for ColorRGBA selector
  const anchorRefs = useMemo(() => {
    const map = new Map<string, React.RefObject<HTMLElement | null>>();
    map.set('output-r', colorRGBARRef);
    map.set('output-g', colorRGBAGRef);
    map.set('output-b', colorRGBABRef);
    map.set('output-a', colorRGBAARef);
    return map;
  }, []);

  // Calculate minWidth based on input resolution
  const minWidth = useMemo(() => {
    if (node.selectorType === CalculatorNodeSelectorTypes.ColorRGBA) {
      return 200;
    }
    if (!bitIntValue) return 280;
    const resolution = bitIntValue.getResolution();
    return resolution >= 256 ? 380 : 280;
  }, [bitIntValue, node.selectorType]);

  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={{ ...colors.var.definitions, minWidth } as React.CSSProperties}
    >
      {/* Header */}
      <NodeHeader
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onDeletePress={onDelete}
      >
        {title}
      </NodeHeader>

      <BaseNode
        {...baseProps}
        nodeId={node.id}
        connectionDefinitions={connectionDefinitions}
        activePointId={activePointId}
        anchorRefs={anchorRefs}
      >
        <div className={nodesStyles.container}>
          {/* Render selector based on type */}
          {node.selectorType === CalculatorNodeSelectorTypes.IntegerWords && (
            <IntegerWordsSelector
              value={bitIntValue}
              selectedWords={selectedWords}
              onToggleWord={handleToggleWord}
              maxWidth={minWidth - 40}
            />
          )}
          {node.selectorType === CalculatorNodeSelectorTypes.ColorRGBA && (
            <ColorRGBASelector
              value={
                bitIntValue && isColorRGBAInputWidthValid(bitIntValue.getResolution())
                  ? bitIntValue
                  : null
              }
              rRef={colorRGBARRef}
              gRef={colorRGBAGRef}
              bRef={colorRGBABRef}
              aRef={colorRGBAARef}
            />
          )}
          {node.selectorType === CalculatorNodeSelectorTypes.BitRange && (
            <div className={styles.placeholder}>
              <span>Bit Range Selector (Coming Soon)</span>
            </div>
          )}
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const SelectorNode = React.memo(SelectorNodeComponent);
