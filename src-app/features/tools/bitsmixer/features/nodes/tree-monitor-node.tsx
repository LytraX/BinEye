/**
 * The Tree monitor (bitsmixer-nodes.md 2.5; UI.md, "The Tree monitor"): a record (Parse JSON's
 * output) folded, read a page at a time through windows (`features/tree/use-record.ts`), never
 * whole.
 * - **The bar:** the parsed bytes' size and the values' count.
 * - **The tree:** rows of name, value and fold (`features/tree/tree-view.tsx`), virtual: a
 *   million-item array is one drag of the scrollbar. Keys: arrows, Left and Right fold and unfold,
 *   Home and End.
 * - **The footer:** the selected row's normalized path (RFC 9535 2.7), with Copy, and its bytes
 *   (offset and length in the parsed value).
 * - **The polish of the other monitors:** the stale layer (a new value keeps the old rows until
 *   it's read), the corner resize, the port on the bar.
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCheck, LuCopy, LuEye } from 'react-icons/lu';
import { normalizedPath, type PathStep, type RecordItem } from '@shared/bitsmixer/record/record';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { errorText } from '@/bitsmixer/engine/ops';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { nodeAt } from '@/bitsmixer/features/tree/tree-rows';
import { keyOf, TreeView } from '@/bitsmixer/features/tree/tree-view';
import { useOpenTree } from '@/bitsmixer/features/tree/use-open-tree';
import { useRecord, type RecordEnd, type RecordView } from '@/bitsmixer/features/tree/use-record';
import treeStyles from '@/bitsmixer/features/tree/tree-view.module.scss';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { missingInput } from '@/bitsmixer/stores/ports';
import {
  MONITOR_IN,
  TREE_MONITOR_MIN_SIZE,
  type TreeMonitorNode as TreeMonitorModel,
} from '@/bitsmixer/stores/types';
import { formatSize } from '@/bitsmixer/utils/format';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor, headerTextColor, nodeTitle } from './node-look';
import styles from './bm-node.module.scss';

const BAR_HEIGHT = 30;
const FOOTER_HEIGHT = 26;

/** The steps of a path of positions, from the items read (null while one isn't here) */
export function stepsOf(
  record: RecordView,
  root: ReturnType<typeof useOpenTree>['root'],
  path: readonly number[] | null
): { steps: PathStep[]; item: RecordItem } | null {
  if (!root || !path || !record.trailer) return null;
  const steps: PathStep[] = [];
  let item = record.item(root.item);
  if (!item) return null;
  for (let i = 0; i < path.length; i++) {
    const parent = nodeAt(root, path.slice(0, i));
    if (!parent) return null;
    const child = record.item(parent.first + path[i]);
    if (!child) return null;
    if (child.keyLength > 0) {
      const name = keyOf(child, record);
      if (name === null) return null;
      steps.push({ name });
    } else steps.push({ index: path[i] });
    item = child;
  }
  return { steps, item };
}

function TreeMonitorComponent(props: BmNodeProps<TreeMonitorModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const barRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const edge = useSheetStore(s =>
    s.edges.find(e => e.to.node === node.id && e.to.port === MONITOR_IN)
  );
  const endNode = useSheetStore(s =>
    edge ? engineEndOf(s, { node: edge.from.node, port: edge.from.port }).node : null
  );
  const endPort = useSheetStore(s =>
    edge ? engineEndOf(s, { node: edge.from.node, port: edge.from.port }).port : undefined
  );
  const source = edge?.from.node ?? null;
  const sourceTitle = useSheetStore(s =>
    source ? nodeTitle(s.nodes.find(n => n.id === source)) : ''
  );
  const sourceResult = useEngineStore(s => (endNode ? s.results[endNode] : undefined));
  const noInput = useSheetStore(s => missingInput(s, node.id) !== null);
  const active = endNode !== null && !noInput;
  const end = useMemo<RecordEnd | null>(
    () => (active && endNode ? { node: endNode, port: endPort } : null),
    [active, endNode, endPort]
  );
  const record = useRecord(end);
  const tree = useOpenTree(record);
  const [copied, setCopied] = useState(false);

  const viewHeight = node.height - BAR_HEIGHT - FOOTER_HEIGHT;
  const sel = stepsOf(record, tree.root, tree.selected);
  // The selected row's parents' items, for its path
  useEffect(() => {
    if (!tree.root || !tree.selected) return;
    const want: number[] = [];
    for (let i = 0; i < tree.selected.length; i++) {
      const parent = nodeAt(tree.root, tree.selected.slice(0, i));
      if (parent) want.push(parent.first + tree.selected[i]);
    }
    const ranges = want
      .map(i => record.item(i))
      .filter((it): it is RecordItem => !!it && it.keyLength > 0)
      .map(it => ({ offset: it.offset - it.keyDelta, length: it.keyLength }));
    record.want(want, ranges);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree.root, tree.selected, record.version]);

  const path = sel ? normalizedPath(sel.steps) : null;
  const copyPath = () => {
    if (!path) return;
    void navigator.clipboard.writeText(path).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  // The corner handle, as the other monitors'
  const onResizeDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const shell = bodyRef.current?.closest<HTMLElement>('[data-node-canvas-node]');
    const body = bodyRef.current;
    if (!shell || !body) return;
    const zoom = shell.getBoundingClientRect().width / shell.offsetWidth || 1;
    const start = { x: e.clientX, y: e.clientY, w: node.width, h: node.height };
    let next = { w: node.width, h: node.height };
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return done();
      next = {
        w: Math.max(TREE_MONITOR_MIN_SIZE.width, start.w + (ev.clientX - start.x) / zoom),
        h: Math.max(TREE_MONITOR_MIN_SIZE.height, start.h + (ev.clientY - start.y) / zoom),
      };
      shell.style.width = `${next.w}px`;
      body.style.height = `${next.h}px`;
    };
    const done = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', done);
      window.removeEventListener('blur', done);
      useSheetStore.getState().resizeNode(node.id, next.w, next.h);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', done);
    window.addEventListener('blur', done);
  };

  const anchorRefs = useMemo(
    () => new Map<string, React.RefObject<HTMLElement | null>>([[MONITOR_IN, barRef]]),
    []
  );
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      {
        id: MONITOR_IN,
        type: 'receiver',
        x: 0,
        y: 0.05,
        dataType: 'record',
        glyph: 'framedSquare',
        description: { key: 'tools.bitsmixer.nodes.tree.input' as TranslationKey },
        positionMode: 'anchor',
        anchorId: MONITOR_IN,
        anchorVerticalAlign: 'center',
      },
    ],
    []
  );

  const trailer = record.trailer;
  let empty: string | null = null;
  if (!source) empty = t('tools.bitsmixer.nodes.tree.noInput');
  else if (noInput) empty = t('tools.bitsmixer.strip.noInput');
  else if (record.error?.node && record.error.node !== endNode)
    empty = t('tools.bitsmixer.strip.upstream', { node: sourceTitle });
  else if (record.error) empty = errorText(record.error);
  else if (sourceResult?.error) empty = t('tools.bitsmixer.strip.upstream', { node: sourceTitle });
  else if (record.notRecord) empty = t('tools.bitsmixer.nodes.tree.notRecord');
  else if (!trailer || !tree.root) empty = t('tools.bitsmixer.nodes.tree.loading');

  return (
    <BmNodeFrame
      {...props}
      title={t('tools.bitsmixer.nodes.tree.title')}
      accent={categoryColor('monitor')}
      textColor={headerTextColor(node)}
      icon={
        <span className={styles.viewGlyph} title={t('tools.bitsmixer.nodes.tree.viewOnly')}>
          <LuEye aria-hidden />
        </span>
      }
      width={node.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div
        ref={bodyRef}
        className={styles.monitorBody}
        style={{ height: node.height }}
        data-bm-tree-monitor={node.id}
      >
        <div ref={barRef} className={styles.monitorBar} style={{ height: BAR_HEIGHT }}>
          {trailer && empty === null && (
            <>
              <span className={styles.monitorSize}>{formatSize(trailer.itemsOffset)}</span>
              <span className={styles.monitorAt} data-bm-tree-count>
                {t('tools.bitsmixer.nodes.tree.items', { count: trailer.itemCount })}
              </span>
            </>
          )}
          {record.stale && (
            <span className={styles.monitorAt} title={t('tools.bitsmixer.nodes.tree.stale')}>
              …
            </span>
          )}
        </div>
        {empty !== null || !tree.root ? (
          <div className={styles.monitorEmpty} style={{ height: viewHeight }}>
            {empty}
          </div>
        ) : (
          <TreeView
            width={node.width - 2}
            height={viewHeight}
            record={record}
            root={tree.root}
            top={tree.top}
            selected={tree.selected}
            onTop={tree.setTop}
            onSelect={tree.select}
            onToggle={tree.toggleRow}
          />
        )}
        <div className={treeStyles.footer} style={{ height: FOOTER_HEIGHT }}>
          {path ? (
            <>
              <span
                className={treeStyles.path}
                title={t('tools.bitsmixer.nodes.tree.path')}
                data-bm-tree-path-text
              >
                {path}
              </span>
              {sel && (
                <span className={treeStyles.range} data-bm-tree-range>
                  <HoverHint hint={() => t('tools.bitsmixer.nodes.tree.rangeHint')} />
                  {t('tools.bitsmixer.nodes.tree.range', {
                    size: formatSize(sel.item.length),
                    offset: `0x${sel.item.offset.toString(16).toUpperCase()}`,
                  })}
                </span>
              )}
              <button
                type="button"
                className={styles.monitorIcon}
                aria-label={t('tools.bitsmixer.nodes.tree.copyPath')}
                onMouseDown={e => e.stopPropagation()}
                onClick={copyPath}
              >
                {copied ? <LuCheck /> : <LuCopy />}
                <HoverHint hint={() => t('tools.bitsmixer.nodes.tree.copyPath')} />
              </button>
            </>
          ) : (
            <span className={treeStyles.quiet}>{t('tools.bitsmixer.nodes.tree.noSelection')}</span>
          )}
        </div>
        <span
          className={styles.resize}
          title={t('tools.bitsmixer.nodes.tree.resize')}
          onMouseDown={onResizeDown}
        />
      </div>
    </BmNodeFrame>
  );
}

export const TreeMonitorNode = memo(TreeMonitorComponent);
