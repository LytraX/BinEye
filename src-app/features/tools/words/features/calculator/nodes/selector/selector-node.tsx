import React, { useMemo, useRef } from 'react';
import { BitInt } from '@shared/data-access/bitint';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { IntegerWordsSelector } from '@/words/ui/selectors/integer-words-selector/integer-words-selector';
import { ColorRGBASelector } from '@/words/ui/selectors/color-rgba-selector/color-rgba-selector';
import { isKind } from '../../node-types/models';
import { isColorRGBAInputWidthValid } from '../../node-types/selector-color-rgba/model';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import { useIntegerWordsSelectorHandler } from './use-integer-words-selector-handler';
import { useSelectorNodeHandler } from './use-selector-node-handler';
import styles from './selector-node.module.scss';
import type { KindNodeProps } from '../../node-types/types';

const SelectorNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
  titleKey,
  value,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Selector) {
    throw new Error('SelectorNode can only render nodes of type "selector"');
  }

  const { colors, title, connectionDefinitions } = useSelectorNodeHandler({
    node,
    colorToken,
    titleKey,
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

  const isColorRGBA = isKind(node, 'selector.color-rgba');

  // Calculate minWidth based on input resolution
  const minWidth = useMemo(() => {
    if (isColorRGBA) {
      return 200;
    }
    if (!bitIntValue) return 280;
    const resolution = bitIntValue.getResolution();
    return resolution >= 256 ? 380 : 280;
  }, [bitIntValue, isColorRGBA]);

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
        anchorRefs={anchorRefs}
      >
        <div className={nodesStyles.container}>
          {/* Render selector based on type */}
          {isKind(node, 'selector.integer-words') && (
            <IntegerWordsSelector
              value={bitIntValue}
              selectedWords={selectedWords}
              onToggleWord={handleToggleWord}
              maxWidth={minWidth - 40}
            />
          )}
          {isColorRGBA && (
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
          {isKind(node, 'selector.bit-range') && (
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
