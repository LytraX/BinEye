import React, { useMemo, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Typography } from '@mui/joy';
import cc from 'classcat';
import { LuHash, LuLink, LuUnlink } from 'react-icons/lu';
import { Resolution } from '@shared/format/words';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import type { CompactNumberInputProps } from '@ui/controls/compact-number/compact-number-input/types';
import { numberMonitorRows } from '@shared/tools/words/node-types/monitor-number/number-monitor-rows';
import { integerSignAdjust } from '@shared/utils/integer/convert';
import { getNumberNodeIntValue } from '../../helpers/node-value-helpers';
import { useNumberReference } from '../../hooks/sheet-values';
import {
  isReferencedNumberNode,
  isTopSigned,
  isValueNumberNode,
  numberModel,
} from '@shared/tools/words/node-types/number/model';
import {
  NumberNodeEntry,
  numberNodeEntry,
  NumberNodeEntryState,
} from '@shared/tools/words/node-types/number/entry';
import { nodeTitle } from '@shared/tools/words/node-titles';
import type { KindNodeProps } from '../../node-types/types';
import { Label } from '../../ui/connected-controls/label';
import { useNodeColors } from '../use-node-colors';
import { NodeBody } from '../base/node-body';
import { InputKind } from '../base/input-kind';
import { NodeHeader } from '../base/node-header';
import { HeaderIcon, HeaderMark } from '@features/node-canvas/nodes/header-mark';
import { NodeShell } from '@features/node-canvas/nodes/node-shell';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import styles from './number-node.module.scss';

type NumberInputChange = Parameters<NonNullable<CompactNumberInputProps['onChange']>>[1];

/** A Number Link's sign before its sheet's name: a link, broken when the sheet is gone */
function LinkMark({ missing }: { missing: boolean }) {
  const { t } = useTranslation();
  const Icon = missing ? LuUnlink : LuLink;
  return (
    <HeaderMark>
      <HeaderIcon
        role="img"
        aria-label={t(missing ? 'tools.words.nodes.numberLinkMissing' : 'tools.words.nodes.linked')}
      >
        <Icon aria-hidden />
      </HeaderIcon>
    </HeaderMark>
  );
}

const NumberNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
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
  const colors = useNodeColors(colorToken);
  const connectionDefinitions = useMemo(() => numberModel.ports(node), [node]);
  const setNumberNodeValue = useCalculatorStore(state => state.setNumberNodeValue);
  const setNumberNodeSign = useCalculatorStore(state => state.setNumberNodeSign);
  const setNumberNodeEntry = useCalculatorStore(state => state.setNumberNodeEntry);
  // A Number Link's sheet, from the document store: the node re-renders when that sheet changes
  const refNumber = useNumberReference(node.refId);
  // A Number Link whose sheet no longer exists
  const isReferenceMissing = isReferencedNumberNode(node) && !refNumber;

  // Get the stored value and interpret it based on signMap
  const intValue = useMemo(() => {
    return getNumberNodeIntValue(node, refNumber);
  }, [node, refNumber]);

  // A Number's own value as its rows read it: the bits, their width, the stored sign
  const entryState = useMemo<NumberNodeEntryState | null>(
    () =>
      isValueNumberNode(node)
        ? {
            int: node.int,
            intResolution: node.intResolution as Resolution,
            signed: isTopSigned(node.signMap, node.intResolution),
          }
        : null,
    [node]
  );

  // What the rows read: a Number's own value, or a Number Link's sheet (at the sheet's width,
  // which never adapts); `null` for a Link whose sheet is missing
  const rowState = useMemo<NumberNodeEntryState | null>(
    () =>
      entryState ??
      (refNumber
        ? {
            int: refNumber.int,
            intResolution: refNumber.intResolution,
            signed: isTopSigned(refNumber.signMap, refNumber.intResolution),
          }
        : null),
    [entryState, refNumber]
  );

  // The decimal row, then a row per format: the node's own, linked or not
  const rows = useMemo(
    () => numberMonitorRows(node.converters ?? [], rowState?.signed ?? false),
    [node.converters, rowState]
  );

  /** Write a Number's edit: the sign and width rules are `numberNodeEntry`'s */
  const applyEntry = useCallback(
    (entry: NumberNodeEntry) => {
      if (entryState) setNumberNodeEntry(node.id, numberNodeEntry(entryState, entry));
    },
    [node.id, entryState, setNumberNodeEntry]
  );

  // Memoize handlers to avoid recreating on every render
  const handleValueChange = useCallback(
    (value: bigint, metadata?: NumberInputChange) => {
      if (entryState && metadata) {
        // The input reports the bits of what was typed and the sign it picked for them: read
        // back, that is the typed value. A toggled bit is a pattern at the shown width
        applyEntry(
          metadata.source === 'bit'
            ? { kind: 'word', value }
            : {
                kind: 'decimal',
                value: integerSignAdjust({ value, bits: metadata.bits, signed: metadata.signed }),
              }
        );
        return;
      }

      // A Number Link writes its sheet, at the sheet's resolution
      setNumberNodeValue(node.id, value, metadata?.bits as Resolution | undefined);
      if (metadata) {
        setNumberNodeSign(node.id, metadata.bits, metadata.signed);
      }
    },
    [node.id, entryState, applyEntry, setNumberNodeValue, setNumberNodeSign]
  );

  // The sign chip: a Number's flag, or a Link's sheet top sign (its other signs kept, as the
  // sheet's header chip does); same bits, same width either way
  const handleSignChange = useCallback(
    (signed: boolean) => {
      if (entryState) applyEntry({ kind: 'sign', signed });
      else if (rowState) setNumberNodeSign(node.id, rowState.intResolution, signed);
    },
    [node.id, entryState, rowState, applyEntry, setNumberNodeSign]
  );

  // A format row: on a Number an integer is a pattern and FLOAT the encoding at its width; on a
  // Link both write the sheet at the sheet's width (the inputs refuse wider text)
  const handlePatternChange = useCallback(
    (value: bigint) => {
      if (entryState) applyEntry({ kind: 'pattern', value });
      else setNumberNodeValue(node.id, value);
    },
    [node.id, entryState, applyEntry, setNumberNodeValue]
  );
  const handleFloatChange = useCallback(
    (value: bigint) => {
      if (entryState) applyEntry({ kind: 'word', value });
      else setNumberNodeValue(node.id, value);
    },
    [node.id, entryState, applyEntry, setNumberNodeValue]
  );

  // Create refs for elements you want to anchor to
  const mapperLabelRef = useRef<HTMLDivElement>(null);

  // Build the anchor refs map
  const anchorRefs = useMemo(() => {
    const map = new Map<string, React.RefObject<HTMLElement | null>>();
    map.set('mapper-a-anchor', mapperLabelRef); // ID must match anchorId
    return map;
  }, []);

  const handleMissingReferenceAction = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.stopPropagation();
      onMoreMenu?.(e, node.id);
    },
    [onMoreMenu, node.id]
  );

  const titleRef = useRef<HTMLSpanElement>(null);
  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={{ ...colors.var.definitions, minWidth: 200 } as React.CSSProperties}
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
        {isReferencedNumberNode(node) ? (
          <LinkMark missing={isReferenceMissing} />
        ) : (
          <InputKind node={node} icon={LuHash} />
        )}
        {nodeTitle(node, refNumber?.displayName)}
      </NodeHeader>

      <NodeBody
        {...baseProps}
        node={node}
        titleRef={titleRef}
        connectionDefinitions={connectionDefinitions}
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
              rows.map(row => {
                if (row.decimal) {
                  return (
                    <CompactNumberInput
                      key={row.key}
                      type="integer"
                      base={10}
                      intValue={intValue}
                      bits={refNumber?.intResolution}
                      // A Number shows its stored resolution and sign when not editing (typing
                      // still adapts them; `numberNodeEntry` decides what is stored)
                      displayBits={entryState?.intResolution}
                      displaySigned={entryState?.signed}
                      signed={
                        refNumber
                          ? isTopSigned(refNumber.signMap, refNumber.intResolution)
                          : undefined
                      }
                      onChange={handleValueChange}
                      onSignChange={handleSignChange}
                    />
                  );
                }
                if (!rowState) return null;
                const { int, intResolution } = rowState;
                if (row.type === 'float') {
                  // As the sheet: the encoding of the width, hidden above 256 bits and read-only
                  // above 128
                  return intResolution > 256 ? null : (
                    <CompactNumberInput
                      key={row.key}
                      type="float"
                      base={row.base}
                      intValue={int}
                      bits={intResolution}
                      locked={intResolution > 128}
                      showBits={row.showBits}
                      showBase={row.showBase}
                      showSign={row.showSign}
                      onChange={handleFloatChange}
                    />
                  );
                }
                return (
                  <CompactNumberInput
                    key={row.key}
                    type="integer"
                    base={row.base}
                    intValue={int}
                    // The bits, unsigned, at the stored width. Typing adapts a Number's width; a
                    // Link's is the sheet's, so the input takes no wider pattern
                    signed={false}
                    bits={refNumber ? intResolution : undefined}
                    displayBits={intResolution}
                    showBits={row.showBits}
                    showBase={row.showBase}
                    showSign={row.showSign}
                    onChange={handlePatternChange}
                  />
                );
              })
            )}
          </div>
          <Label ref={mapperLabelRef} align="right">
            {t('tools.words.nodes.mapperPort')}
          </Label>
        </div>
      </NodeBody>
    </NodeShell>
  );
};

export const NumberNode = React.memo(NumberNodeComponent);
