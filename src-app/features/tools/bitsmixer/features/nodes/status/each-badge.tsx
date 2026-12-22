/**
 * The each badge beside a node's title (bitsmixer-lists.md 2.4): "each · 12", a run per item, the
 * rule on hover. On an Arithmetic that adds or multiplies the items of a list with nothing in B, it
 * can be pressed: what was meant is often the list's total, so its popover offers Reduce.
 */
import React, { useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { opText, specOf } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { shownReadOnly, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { putReduce, reduceFor } from '@/bitsmixer/features/sheets/bitsmixer-sheet/insert-parse';
import styles from './status.module.scss';

interface EachBadgeProps {
  nodeId: string;
  opId?: string;
  /** The ports that get a list */
  ports: readonly string[];
  /** The list's items, when a run has counted them */
  items?: number;
}

/** Keep the header's drag from starting on the badge */
const stop = (e: React.MouseEvent) => e.stopPropagation();

export function EachBadge({ nodeId, opId, ports, items }: EachBadgeProps) {
  const { t } = useTranslation();
  const readOnly = useOpenChain(shownReadOnly);
  const total = useSheetStore(s => reduceFor(s, nodeId));
  const label = items
    ? t('tools.bitsmixer.list.eachCount', { n: items.toLocaleString('en-US') })
    : t('tools.bitsmixer.list.each');
  const nameOf = (port: string) => {
    if (!opId) return port;
    const isParam = specOf(opId)?.params.some(p => p.id === port);
    return opText(opId, `${isParam ? 'params' : 'ports'}.${port}.label`);
  };
  const hint = (
    <HoverHint
      hint={() => t('tools.bitsmixer.list.eachHint', { ports: ports.map(nameOf).join(', ') })}
    />
  );
  if (total && !readOnly)
    return (
      <ReduceBadge nodeId={nodeId} total={total}>
        {label}
        {hint}
      </ReduceBadge>
    );
  return (
    <span
      className={cc([styles.badge, styles.eachBadge])}
      data-bm-each-badge={nodeId}
      onMouseDown={stop}
    >
      {label}
      {hint}
    </span>
  );
}

function ReduceBadge({
  nodeId,
  total,
  children,
}: {
  nodeId: string;
  total: 'sum' | 'product';
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <span
        ref={anchor}
        className={cc([styles.badge, styles.eachBadge, styles.pressable, open && styles.open])}
        role="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-bm-each-badge={nodeId}
        tabIndex={0}
        onKeyDown={e => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.stopPropagation();
          setOpen(o => !o);
        }}
        onMouseDown={stop}
        onClick={e => {
          e.stopPropagation();
          setOpen(o => !o);
        }}
      >
        {children}
      </span>
      <ContextMenu
        open={open}
        anchorEl={anchor.current}
        placement="bottom-start"
        onClose={() => setOpen(false)}
      >
        <ContextMenu.Surface>
          <div
            className={styles.popover}
            role="dialog"
            aria-label={t('tools.bitsmixer.list.useReduce')}
            onMouseDown={stop}
          >
            <div className={styles.line}>
              <span className={styles.lineText}>
                {total === 'sum'
                  ? t('tools.bitsmixer.list.eachSum')
                  : t('tools.bitsmixer.list.eachProduct')}
              </span>
              <span className={styles.actions}>
                <button
                  type="button"
                  className={styles.action}
                  data-bm-use-reduce={nodeId}
                  onClick={() => {
                    setOpen(false);
                    putReduce(engine, nodeId);
                  }}
                >
                  {t('tools.bitsmixer.list.useReduce')}
                </button>
              </span>
            </div>
          </div>
        </ContextMenu.Surface>
      </ContextMenu>
    </>
  );
}
