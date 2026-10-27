import React, { useMemo, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Typography } from '@mui/joy';
// import { Box } from '@mui/joy';
import cc from 'classcat';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { SignMap } from '@shared/data-access/signmap';
import { isReferencedNumberNode } from '@domain/utils';
// import { NumericControl } from '@ui/numeric-control';
import {
  useCalculatorBitsSheetReference,
  useCalculatorStore,
} from '@/words/stores/calculator-store';
import { CompactNumberInput } from '@/words/ui/compact-number/compact-number-input';
import { BitsSheetRecord } from '@data-access/bitssheet';
import { getNodeConnectionDefinitions } from '../../helpers/connection-helpers';
import { getNumberNodeIntValue } from '../../helpers/node-value-helpers';
import { Label } from '../../ui/connected-controls/label';
import { NodeProps } from '../../types/nodes';
import { useNodeColors } from '../use-node-colors';
import { useActivePointId } from '../use-active-point-id';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import styles from './number-node.module.scss';

export interface NumberNodeProps extends NodeProps {
  value: { value: bigint; bits: BitIntResolution } | null;
}

const NumberNodeComponent: React.FC<NumberNodeProps> = ({
  node,
  zIndex,
  onMoreMenu,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Number) {
    throw new Error('NumberNode can only render nodes of type "number"');
  }

  const { t } = useTranslation();
  const colors = useNodeColors(node);
  const connectionDefinitions = useMemo(() => getNodeConnectionDefinitions(node), [node]);
  const updateNumberNodeDataInt = useCalculatorStore(state => state.updateNumberNodeDataInt);
  const updateNumberNodeData = useCalculatorStore(state => state.updateNumberNodeData);
  const updateNumberNodeReference = useCalculatorStore(state => state.updateNumberNodeReference);
  const updateNodePosition = useCalculatorStore(state => state.updateNodePosition);
  const refNumber = useCalculatorBitsSheetReference(node.refId);
  // A Number Link whose sheet no longer exists
  const isReferenceMissing = isReferencedNumberNode(node) && !refNumber;

  // Get the stored value and interpret it based on signMap
  const intValue = useMemo(() => {
    return getNumberNodeIntValue(node, refNumber);
  }, [node, refNumber]);

  // Memoize handlers to avoid recreating on every render
  const handleValueChange = useCallback(
    (value: bigint, metadata?: { signed: boolean; bits: BitIntResolution }) => {
      if (refNumber) {
        const newSheetData: Partial<BitsSheetRecord> = { int: value };
        if (metadata) {
          refNumber.signMap.setTop(metadata.bits, metadata.signed);
          newSheetData.signMap = refNumber.signMap.getMap();
        }

        updateNumberNodeReference(node.id, newSheetData);

        return;
      }

      // Pass resolution to prevent auto-adjustment
      updateNumberNodeDataInt(node.id, value, metadata?.bits);

      // Update sign map if metadata is provided (auto-adapt mode)
      if (metadata) {
        const signMap = new SignMap();
        signMap.setTop(metadata.bits, metadata.signed);

        updateNumberNodeData(node.id, { signMap });
      }
    },
    [refNumber, updateNumberNodeDataInt, node.id, updateNumberNodeReference, updateNumberNodeData]
  );

  const handleWidthChange = useCallback(
    (widthDelta: number) => {
      // Center the resize by moving node left by half the delta
      const newX = node.x - widthDelta / 2;
      updateNodePosition(node.id, newX, node.y);
    },
    [node.id, node.x, node.y, updateNodePosition]
  );

  // Create refs for elements you want to anchor to
  const mapperLabelRef = useRef<HTMLDivElement>(null);

  // Build the anchor refs map
  const anchorRefs = useMemo(() => {
    const map = new Map<string, React.RefObject<HTMLElement | null>>();
    map.set('mapper-a-anchor', mapperLabelRef); // ID must match anchorId
    return map;
  }, []);

  const activePointId = useActivePointId(baseProps.hoveredPointId, node);

  const handleMissingReferenceAction = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.stopPropagation();
      onMoreMenu?.(e, node.id);
    },
    [onMoreMenu, node.id]
  );

  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={{ ...colors.var.definitions, minWidth: 200 } as React.CSSProperties}
    >
      {/* Header */}
      <NodeHeader
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onMorePress={onMoreMenu}
        onDeletePress={onDelete}
      >
        {refNumber
          ? `"${refNumber.displayName}"`
          : isReferenceMissing
            ? t('tools.words.nodes.numberLink')
            : t('tools.words.nodes.number')}
      </NodeHeader>

      <BaseNode
        {...baseProps}
        nodeId={node.id}
        connectionDefinitions={connectionDefinitions}
        activePointId={activePointId}
        anchorRefs={anchorRefs}
      >
        <div className={cc([nodesStyles.container, styles.container])}>
          {/* Value Input/Display */}
          <div className={styles.content}>
            {isReferenceMissing ? (
              <div className={styles.missingReference}>
                <Typography level="body-sm" color="danger">
                  {t('tools.words.nodes.numberLinkMissing')}
                </Typography>
                {onMoreMenu && (
                  <Button
                    size="sm"
                    variant="soft"
                    color="danger"
                    onClick={handleMissingReferenceAction}
                  >
                    {t('tools.words.nodes.numberLinkMissingAction')}
                  </Button>
                )}
              </div>
            ) : (
              <CompactNumberInput
                type="integer"
                base={10}
                intValue={intValue}
                bits={refNumber?.int.getResolution()}
                signed={refNumber?.signMap.getTop(refNumber.int.getResolution())}
                onChange={handleValueChange}
                onWidthWillChange={handleWidthChange}
              />
            )}
            {/* <Box sx={{ width: '100%' }}>
              <NumericControl
                ref={inputRef}
                label="Inputs count"
                labelProps={{
                  sx: {
                    alignSelf: 'center',
                    color: 'text.secondary',
                  },
                }}
                // value={node.inputCount ?? 2}
                minimumValue={2}
                maximumValue={6}
                onChange={v => {
                  // updateNodeInputCount(node.id, v);
                }}
              />
            </Box> */}
          </div>
          <Label ref={mapperLabelRef} align="right">
            Mapper
          </Label>
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const NumberNode = React.memo(NumberNodeComponent);
