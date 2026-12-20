import React, { createRef, useCallback, useMemo, useRef } from 'react';
import { BitInt } from '@shared/tools/words/bitint';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { IntegerWordsSelector } from '@/words/ui/selectors/integer-words-selector/integer-words-selector';
import { ColorRGBASelector } from '@/words/ui/selectors/color-rgba-selector/color-rgba-selector';
import { BitRangeEdit, BitRangeSelector } from '@ui/controls/bit-range-selector/bit-range-selector';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { isKind } from '@shared/tools/words/node-types/models';
import { isColorRGBAInputWidthValid } from '@shared/tools/words/node-types/selector-color-rgba/model';
import { bitRanges } from '@shared/tools/words/node-types/selector-bit-range/model';
import {
  integerWordsPortId,
  sortedSelections,
  wordKey,
} from '@shared/tools/words/node-types/selector-integer-words/ports';
import { NodeBody } from '../base/node-body';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '@features/node-canvas/nodes/node-shell';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import { useIntegerWordsSelectorHandler } from './use-integer-words-selector-handler';
import { useSelectorNodeHandler } from './use-selector-node-handler';
import type { KindNodeProps } from '../../node-types/types';

// Output labels of the Integer Words selector: they start this far left of the node's edge (the
// dot's radius when hovered plus the label offset, connection-dot.tsx), about this wide per
// character (12px semibold digits), with a gap before the blocks
const LABEL_START = 17;
const LABEL_CHAR_WIDTH = 7;
const LABEL_GAP = 6;
/** The words UI's own right padding */
const MIN_LABELS_WIDTH = 40;

const SelectorNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
  titleKey,
  value,
  zIndex,
  onMoreMenu,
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
    inputBits: value?.bits,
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

  // Integer Words: an anchor per selected word, in output order; the words UI places it where
  // the word's dot goes (at its block's height, or below the blocks when it isn't shown)
  const selections = isKind(node, 'selector.integer-words') ? node.selections : undefined;
  const { wordAnchors, wordPortAnchors } = useMemo(() => {
    const byWord = new Map<string, React.RefObject<HTMLDivElement | null>>();
    const byPort = new Map<string, React.RefObject<HTMLDivElement | null>>();
    for (const selection of sortedSelections(selections ?? [])) {
      const ref = createRef<HTMLDivElement>();
      byWord.set(wordKey(selection), ref);
      byPort.set(integerWordsPortId(selection), ref);
    }
    return { wordAnchors: byWord, wordPortAnchors: byPort };
  }, [selections]);

  // Bit Range: an anchor per range (its port id is the range's), at its row's height
  const ranges = isKind(node, 'selector.bit-range') ? bitRanges(node) : undefined;
  const rangeAnchors = useMemo(
    () => new Map((ranges ?? []).map(range => [range.id, createRef<HTMLDivElement>()] as const)),
    [ranges]
  );
  const addBitRange = useCalculatorStore(state => state.addBitRange);
  const updateBitRange = useCalculatorStore(state => state.updateBitRange);
  const removeBitRange = useCalculatorStore(state => state.removeBitRange);
  const handleAddRange = useCallback(() => addBitRange(node.id), [addBitRange, node.id]);
  const handleChangeRange = useCallback(
    (rangeId: string, edit: BitRangeEdit) => updateBitRange(node.id, rangeId, edit),
    [updateBitRange, node.id]
  );
  const handleRemoveRange = useCallback(
    (rangeId: string) => removeBitRange(node.id, rangeId),
    [removeBitRange, node.id]
  );

  // Build the anchor refs map (ColorRGBA rows, Integer Words markers, Bit Range rows)
  const anchorRefs = useMemo(() => {
    const map = new Map<string, React.RefObject<HTMLElement | null>>(wordPortAnchors);
    map.set('output-r', colorRGBARRef);
    map.set('output-g', colorRGBAGRef);
    map.set('output-b', colorRGBABRef);
    map.set('output-a', colorRGBAARef);
    rangeAnchors.forEach((ref, id) => map.set(id, ref));
    return map;
  }, [wordPortAnchors, rangeAnchors]);

  // Room on the right for the longest output label (`low–high`, beside its dot)
  const labelsWidth = useMemo(() => {
    const chars = Math.max(0, ...connectionDefinitions.map(def => def.label?.length ?? 0));
    return Math.max(MIN_LABELS_WIDTH, LABEL_START + chars * LABEL_CHAR_WIDTH + LABEL_GAP);
  }, [connectionDefinitions]);

  const isColorRGBA = isKind(node, 'selector.color-rgba');

  // Calculate minWidth based on input resolution
  const minWidth = useMemo(() => {
    if (isColorRGBA) {
      return 200;
    }
    // Integer Words grows for wide inputs; the Bit Range rows don't depend on the input
    if (!bitIntValue || ranges) return 280;
    const resolution = bitIntValue.getResolution();
    return resolution >= 256 ? 380 : 280;
  }, [bitIntValue, isColorRGBA, ranges]);

  const titleRef = useRef<HTMLSpanElement>(null);
  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={{ ...colors.var.definitions, minWidth } as React.CSSProperties}
    >
      {/* Header */}
      <NodeHeader
        titleRef={titleRef}
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onMorePress={onMoreMenu}
        onDeletePress={onDelete}
      >
        {title}
      </NodeHeader>

      <NodeBody
        {...baseProps}
        node={node}
        titleRef={titleRef}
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
              wordAnchors={wordAnchors}
              paddingRight={labelsWidth}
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
          {ranges && (
            <BitRangeSelector
              ranges={ranges}
              hasInput={value !== null}
              rangeAnchors={rangeAnchors}
              paddingRight={labelsWidth}
              onChange={handleChangeRange}
              onRemove={handleRemoveRange}
              onAdd={handleAddRange}
            />
          )}
        </div>
      </NodeBody>
    </NodeShell>
  );
};

export const SelectorNode = React.memo(SelectorNodeComponent);
