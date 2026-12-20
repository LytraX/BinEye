import React, { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from '@i18n';
import { BitInt } from '@shared/tools/words/bitint';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { ColorRGBASelector } from '@/words/ui/selectors/color-rgba-selector/color-rgba-selector';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import { nodeEdges } from '@shared/domain/edges';
import { selectSheetSources } from '../../hooks/sheet-values';
import {
  ComposerWords,
  composerWords,
  composerWordsBodyMinHeight,
} from '@shared/tools/words/node-types/composer-integer-words/words';
import { isKind, modelOf } from '@shared/tools/words/node-types/models';
import { NodeBody } from '../base/node-body';
import { NodeHeader } from '../base/node-header';
import { NodeShell } from '@features/node-canvas/nodes/node-shell';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import { useNodeColors } from '../use-node-colors';
import type { KindNodeProps } from '../../node-types/types';
import styles from './composer-node.module.scss';
import { IntegerWordsComposerControls } from './integer-words-composer-controls';

/** Wide enough for the longest title, "Color RGBA Composer" (the selector's 200 cuts it) */
const MIN_WIDTH = 210;

/** Integer Words: room for the input labels on the left, the selects and the output dot */
const INTEGER_WORDS_MIN_WIDTH = 300;

/**
 * Composers (docs/en/architecture/sheets/calculator/nodes/COMPOSER.md): inputs on the left, one
 * output on the right. The Integer Words Composer shows its word count and size, the Color RGBA
 * Composer the composed color's channels.
 */
const ComposerNodeComponent: React.FC<KindNodeProps> = ({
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
  if (node.type !== CalculatorNodeTypes.Composer) {
    throw new Error('ComposerNode can only render nodes of type "composer"');
  }

  const { t } = useTranslation();
  const colors = useNodeColors(colorToken);
  const connectionDefinitions = useMemo(() => modelOf(node)?.ports(node) ?? [], [node]);

  // Whether any input is connected (a boolean, so edge changes elsewhere don't re-render it)
  const sheetId = useCalculatorStore(state => state.sheetId);
  const hasInput = useDocumentStore(state =>
    nodeEdges(selectSheetSources(state, sheetId), node.id).some(edge => edge.to.node === node.id)
  );

  // Integer Words: its settings
  const updateComposerWords = useCalculatorStore(state => state.updateComposerWords);
  const words = useMemo(
    () => (isKind(node, 'composer.integer-words') ? composerWords(node) : null),
    [node]
  );
  const handleWordsChange = useCallback(
    (change: Partial<ComposerWords>) => updateComposerWords(node.id, change),
    [node.id, updateComposerWords]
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

  const titleRef = useRef<HTMLSpanElement>(null);
  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={
        {
          ...colors.var.definitions,
          minWidth: words ? INTEGER_WORDS_MIN_WIDTH : MIN_WIDTH,
        } as React.CSSProperties
      }
    >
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
        {t(titleKey)}
      </NodeHeader>

      <NodeBody
        {...baseProps}
        node={node}
        titleRef={titleRef}
        connectionDefinitions={connectionDefinitions}
        anchorRefs={anchorRefs}
      >
        <div
          className={nodesStyles.container}
          style={words ? { minHeight: composerWordsBodyMinHeight(words.wordCount) } : undefined}
        >
          {words && <IntegerWordsComposerControls words={words} onChange={handleWordsChange} />}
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
      </NodeBody>
    </NodeShell>
  );
};

export const ComposerNode = React.memo(ComposerNodeComponent);
