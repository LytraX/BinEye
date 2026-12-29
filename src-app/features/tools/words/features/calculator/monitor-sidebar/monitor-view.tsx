/**
 * A monitor in a tab of the monitor sidebar (MONITOR.md, "In the monitor sidebar"): the node's own body,
 * under a bar with its value's width, a Number's formats and Copy. It reads its monitor and its value
 * alone, so nothing else on the sheet draws it.
 */
import { memo, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuCopy } from 'react-icons/lu';
import { useShallow } from 'zustand/react/shallow';
import type { CalculatorNode, CalculatorNodeId } from '@shared/tools/words/domain/nodes';
import type { SheetId } from '@shared/tools/words/domain/sheet';
import {
  type MonitorKind,
  monitorEmptyState,
} from '@shared/tools/words/node-types/monitor-number/model';
import { useClipboardRefusal } from '@ui/clipboard';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { ContextMenu } from '@ui/menu';
import {
  selectCalculatorSheet,
  useDocumentStore,
  type DocumentData,
} from '@/words/stores/document-store';
import { selectSheetValues, sheetNodes } from '../hooks/sheet-values';
import { definitionOf } from '../node-types/registry';
import { MonitorBody, monitorSettings } from '../nodes/monitor/monitor-body';
import { MonitorFormats } from '../nodes/monitor/monitor-formats';
import styles from './monitor-view.module.scss';

interface MonitorViewProps {
  sheetId: SheetId;
  id: CalculatorNodeId;
  kind: MonitorKind;
  /** The panel's content, in CSS px */
  width: number;
  /** Where the view's scroll position is kept while its tab is open, under `viewKey` */
  scrolled: Map<string, number>;
  viewKey: string;
}

const nodeIn = (state: DocumentData, sheetId: SheetId, id: CalculatorNodeId) =>
  sheetNodes(selectCalculatorSheet(state, sheetId)).find(node => node.id === id);

/** What the node's Copy All Values copies */
function copyTextNow(sheetId: SheetId, id: CalculatorNodeId): string | null {
  const state = useDocumentStore.getState();
  const node = nodeIn(state, sheetId, id);
  const { nodeValues, ports } = selectSheetValues(state, sheetId);
  return (
    (node && definitionOf(node)?.copyText?.(node, nodeValues.get(id) ?? null, ports.get(id))) ??
    null
  );
}

export const MonitorView = memo(function MonitorView({
  sheetId,
  id,
  kind,
  width,
  scrolled,
  viewKey,
}: MonitorViewProps) {
  const settings = useDocumentStore(
    useShallow(state => monitorSettings(nodeIn(state, sheetId, id) ?? ({ id } as CalculatorNode)))
  );
  const value = useDocumentStore(
    state => selectSheetValues(state, sheetId).nodeValues.get(id) ?? null
  );
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = scrolled.get(viewKey) ?? 0;
  }, [scrolled, viewKey]);
  const { t } = useTranslation();
  return (
    <>
      <div className={styles.bar} data-words-monitor-bar>
        <span className={styles.width}>
          {value && t('tools.words.nodes.monitorBits', { count: value.bits })}
        </span>
        <span className={styles.tools} data-monitor-tools>
          {kind === 'monitor.number' && <Formats id={id} converters={settings.converters} />}
          <Copy
            empty={monitorEmptyState(kind, value) !== null}
            text={() => copyTextNow(sheetId, id)}
          />
        </span>
      </div>
      <div className={styles.frame}>
        {/* A press in the view gives it the focus, so the keys are the panel's and not the sheet's */}
        <div
          ref={content}
          className={styles.body}
          tabIndex={-1}
          data-words-monitor-view={kind}
          onScroll={e => scrolled.set(viewKey, e.currentTarget.scrollTop)}
        >
          <MonitorBody {...settings} kind={kind} value={value} room={width} />
        </div>
        <FlexyScrollbar contentRef={content} orientation="vertical" overlay visibleWhileScrolling />
      </div>
    </>
  );
});

function Formats({ id, converters }: { id: CalculatorNodeId; converters?: readonly string[] }) {
  const { t } = useTranslation();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={styles.formats}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {t('tools.words.converters.many')}
        <LuChevronDown aria-hidden />
      </button>
      <ContextMenu
        anchorEl={button.current}
        open={open}
        onClose={() => setOpen(false)}
        placement="bottom-end"
      >
        <ContextMenu.Surface display="flex" flexWrap="wrap" gap={0.5}>
          <MonitorFormats id={id} converters={converters} />
        </ContextMenu.Surface>
      </ContextMenu>
    </>
  );
}

function Copy({ empty, text }: { empty: boolean; text: () => string | null }) {
  const { t } = useTranslation();
  const copy = useCopyText();
  const refused = useClipboardRefusal(state => state.text);
  const reason = refused ? t('ui.clipboard.refused') : undefined;
  return (
    <button
      type="button"
      className={styles.copy}
      aria-label={t('ui.copy')}
      aria-description={reason}
      disabled={empty && !refused}
      aria-disabled={refused || undefined}
      onClick={e => {
        const copied = refused ? null : text();
        if (copied !== null) copy(e.currentTarget, copied);
      }}
    >
      <CopyIndicator>
        <LuCopy />
      </CopyIndicator>
      {reason && <HoverHint kind="state" hint={() => reason} />}
    </button>
  );
}
