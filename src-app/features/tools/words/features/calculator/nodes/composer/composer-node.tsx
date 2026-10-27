import React, { useMemo, useRef } from 'react';
import { useTranslation } from '@i18n';
import { BitInt } from '@shared/data-access/bitint';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { ColorRGBASelector } from '@/words/ui/selectors/color-rgba-selector/color-rgba-selector';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { nodeEdges } from '../../graph/edges';
import { sheetEdges } from '../../hooks/sheet-values';
import { isKind, modelOf } from '../../node-types/models';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '../base/node-shell';
import nodesStyles from '../nodes.module.scss';
import { BaseNode } from '../base/base-node';
import { useNodeColors } from '../use-node-colors';
import type { KindNodeProps } from '../../node-types/types';
import styles from './composer-node.module.scss';

/** Wide enough for the longest title, "Color RGBA Composer" (the selector's 200 cuts it) */
const MIN_WIDTH = 210;

/**
 * Composers (docs/en/architecture/sheets/calculator/nodes/COMPOSER.md): inputs on the left, one
 * output on the right. The Color RGBA Composer shows the composed color's channels.
 */
const ComposerNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
  titleKey,
  value,
  zIndex,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Composer) {
    throw new Error('ComposerNode can only render nodes of type "composer"');
  }

  const { t } = useTranslation();
  const colors = useNodeColors(colorToken);
  const connectionDefinitions = useMemo(() => modelOf(node)?.ports(node) ?? [], [node]);

  // Whether any input is connected (a boolean, so edge changes elsewhere don't re-render it)
  const sheetId = useCalculatorStore(state => state.sheetId);
  const hasInput = useDocumentStore(state =>
    nodeEdges(sheetEdges(selectCalculatorSheet(state, sheetId)), node.id).some(
      edge => edge.to.node === node.id
    )
  );

  const bitIntValue = useMemo(() => (value ? new BitInt(value.value, value.bits) : null), [value]);

  // Color RGBA: the channel rows are the input dots' anchors
  const rRef = useRef<HTMLDivElement>(null);
  const gRef = useRef<HTMLDivElement>(null);
  const bRef = useRef<HTMLDivElement>(null);
  const aRef = useRef<HTMLDivElement>(null);
  const anchorRefs = useMemo(
    () =>
      new Map<string, React.RefObject<HTMLElement | null>>([
        ['input-r', rRef],
        ['input-g', gRef],
        ['input-b', bRef],
        ['input-a', aRef],
      ]),
    []
  );

  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={{ ...colors.var.definitions, minWidth: MIN_WIDTH } as React.CSSProperties}
    >
      <NodeHeader
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={baseProps.spacePressed}
        onDragStart={baseProps.onDragStart}
        onDeletePress={onDelete}
      >
        {t(titleKey)}
      </NodeHeader>

      <BaseNode
        {...baseProps}
        nodeId={node.id}
        connectionDefinitions={connectionDefinitions}
        anchorRefs={anchorRefs}
      >
        <div className={nodesStyles.container}>
          {isKind(node, 'composer.color-rgba') && (
            <ColorRGBASelector
              value={bitIntValue}
              rRef={rRef}
              gRef={gRef}
              bRef={bRef}
              aRef={aRef}
              dotsSide="left"
            />
          )}
          {!hasInput && (
            <div className={styles.emptyState}>
              <span className={styles.emptyText}>
                {t('tools.words.nodes.integerWords.noInput')}
              </span>
            </div>
          )}
        </div>
      </BaseNode>
    </NodeShell>
  );
};

export const ComposerNode = React.memo(ComposerNodeComponent);
