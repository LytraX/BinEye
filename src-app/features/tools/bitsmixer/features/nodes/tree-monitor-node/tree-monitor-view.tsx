/**
 * The Tree monitor's view: a record (Parse JSON's output) folded, read a page at a time through windows
 * (`features/tree/use-record.ts`), never whole.
 * - **The bar:** the parsed bytes' size and the items' count.
 * - **The tree:** rows of name, value and fold (`features/tree/tree-view/tree-view.tsx`), virtual: a
 *   million-item array is one drag of the scrollbar. Keys: arrows, Left and Right fold and unfold,
 *   Home and End.
 * - **The footer:** the selected row's normalized path (RFC 9535 2.7), its bytes
 *   (offset and length in the parsed value), and Copy the path.
 * - **The stale layer**, as the other monitors have: a new value keeps the old rows until it's read.
 */
import cc from 'classcat';
import { isList, listItemOf } from '@shared/tools/bitsmixer/list-types';
import { ListTree } from '@/bitsmixer/features/lists/list-tree';
import { readListCopy } from '@/bitsmixer/features/lists/list-copy';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import { itemsWord } from '@/bitsmixer/features/lists/list-strip';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MonitorSaveButton,
  useMonitorSaveBlocked,
} from '@/bitsmixer/features/save/monitor-save-button';
import { LuCopy } from 'react-icons/lu';
import { enqueueSnackbar } from 'notistack';
import {
  FLAG,
  FORMAT,
  isComputedField,
  isContainer,
  isMarkup,
  jsonItems,
  normalizedPath,
  TRAILER_UTF16BE,
  TRAILER_UTF16LE,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { xmlPathOf, type XmlPath } from '@/bitsmixer/features/tree/xml-path';
import { xmlRowQueries } from '@/bitsmixer/features/query/xml-queries';
import { cssSelectorOf, htmlRowQueries } from '@/bitsmixer/features/query/html-queries';
import { hintProps } from '@ui/controls/hint-tooltip';
import { CutHint, HoverHint } from '@ui/controls/hint-tooltip';
import { errorText, opTitle } from '@shared/tools/bitsmixer/ops';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { isBuiltRecord, madeByOp } from '@/bitsmixer/features/tree/record-origin';
import { useBuiltFacts } from '@/bitsmixer/features/tree/use-record-origin';
import { nodeAt } from '@/bitsmixer/features/tree/tree-rows';
import { PIN_DRAG } from '@/bitsmixer/features/tree/pin-drag';
import { PinsSection } from '@/bitsmixer/features/tree/pins-section/pins-section';
import { COPY_MAX, itemValueText, type CopyWhat } from '@/bitsmixer/features/tree/copy';
import { CopyMenu, type CopyMenuAt, type QueryEntry } from '@/bitsmixer/features/tree/copy-menu';
import { CopyIndicator, useCopyText } from '@ui/copy-feedback';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import {
  copyRowText,
  cachedRowText,
  combinedCopyTooLarge,
  guardRowRead,
  readRowKey,
  rowHasKey,
  rowValuePages,
  RowValueError,
  type ValuePage,
} from '@/bitsmixer/features/tree/row-value';
import {
  PreparedCopy,
  RowReader,
  useRowCopy,
  type ReaderTarget,
} from '@/bitsmixer/features/tree/row-reader';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { literalOf, rowQueries } from '@/bitsmixer/features/query/row-queries';
import { addQuery, queryTarget } from '@/bitsmixer/features/query/add-query';
import { useQueryCounts } from '@/bitsmixer/features/query/use-query-count';
import pinStyles from '@/bitsmixer/features/tree/pins.module.scss';
import { queryProbeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { pageStateKey } from '@/bitsmixer/stores/open-chain';
import { NODE_VIEW, usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { TREE_ROW_HEIGHT } from '@/bitsmixer/features/tree/tree-view/row-layout';
import { TreeView } from '@/bitsmixer/features/tree/tree-view/tree-view';
import { useOpenTree } from '@/bitsmixer/features/tree/use-open-tree';
import { useRecord, type RecordEnd } from '@/bitsmixer/features/tree/use-record';
import treeStyles from '@/bitsmixer/features/tree/tree-view.module.scss';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { firstOutputPort, outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import type { TreeMonitorNode as TreeMonitorModel } from '@shared/tools/bitsmixer/projection/sheet';
import { formatSize } from '@shared/utils/format-size';
import { NodeActionButton } from '../node-action-button';
import { nodeTitle } from '../node-look';
import { useFailedTitle } from '../error-node-title';
import { useStop, useViewResult } from '../use-wired-source';
import { coverable, CoverAgain } from '@/bitsmixer/features/secrets/view-cover';
import { MonitorCopyButton, useMonitorCopy } from '../monitor-copy-button';
import { formatName } from '@shared/tools/bitsmixer/record/record-facts';
import { useSettled } from '../use-corner-resize';
import { useReadingAnchor, useMonitorInput, type MonitorViewProps } from '../monitor-view';
import { useTreeShown } from '@/bitsmixer/features/tree/tree-folds';
import { useIsOld } from '@/bitsmixer/features/nodes/use-is-late';
import styles from '../bm-node.module.scss';
import { useOwnerDocument } from '@ui/owner-window';
import { complexOnPath, stepsOf } from './tree-steps';
import { useLaidOut } from './use-laid-out';
import { useTreeHighlight } from './use-tree-highlight';
import { useRowPins } from './use-row-pins';
import { pinAsk } from './pin-ask';
import { BuiltBar } from './built-bar';

const BAR_HEIGHT = 30;
const copyEncoder = new TextEncoder();

const FOOTER_HEIGHT = 26;
const MIN_ROWS = { node: 2, sidebar: 1, slot: 0 };

const NO_ANCHORS = new Map<string, React.RefObject<HTMLElement | null>>();

/** The Tree monitor's bar, rows and pins: its node's, and the sidebar's (monitor-view.tsx) */
function TreeMonitorViewImpl({
  node,
  input,
  visible,
  place,
  size: corner,
  barRef: nodeBar,
  corner: cornerHandle,
  viewKey,
  pinAnchors,
}: MonitorViewProps<TreeMonitorModel> & {
  /** The node's pins' ports are anchored to their rows in the Pins section */
  pinAnchors?: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const { t } = useTranslation();
  const ownBar = useRef<HTMLDivElement>(null);
  const barRef = nodeBar ?? ownBar;
  const { bodyRef, laidOut } = useLaidOut(place);
  const ensureClient = useViewClient();
  // Shared by the monitor's views: the folds, and the white space and comments shown
  const slot = place === 'slot';
  const foldsKey = pageStateKey(node.id);
  const [slotSpace, setSlotSpace] = useState(false);
  const [slotComments, setSlotComments] = useState(false);
  const { edge, noInput, endNode, endPort, sourcePort } = useMonitorInput(node.id, input, visible);
  const source = edge?.from.node ?? null;
  // The first output's: the record's or the list's own reads say what another one gave
  const sourceError = useViewResult(sourcePort ? null : endNode)?.error;
  const stop = useStop(endNode, sourcePort, true);
  const sourceCancelled = useEngineStore(s => !!endNode && s.cancelled[endNode] === true);
  const active = endNode !== null && !noInput;
  // A list: an array of its items, read from its index (ListTree), not a record
  const isListValue = useSheetStore(s => (edge ? isList(outputTypeOf(s, edge.from)) : false));
  // Its items' type: a pin on a list's row gives one item of it
  const listItem = useSheetStore(s =>
    edge ? (listItemOf(outputTypeOf(s, edge.from)) ?? undefined) : undefined
  );
  const listPort = useSheetStore(s => {
    if (!edge || !endNode) return undefined;
    const n = s.nodes.find(x => x.id === endNode);
    const first = firstOutputPort(n);
    return endPort !== first ? endPort : undefined;
  });
  const listFacts = useListFacts(endNode ?? '', listPort, isListValue && active);
  const end = useMemo<RecordEnd | null>(
    () => (active && endNode && !isListValue ? { node: endNode, port: endPort } : null),
    [active, endNode, endPort, isListValue]
  );
  const record = useRecord(end);
  const isOld = useIsOld(!record.stale);
  // A record an op built about its input: its own size, its source in words, and the
  // values the op wrote, which aren't in the input
  const built = isBuiltRecord(record.trailer);
  const builtFacts = useBuiltFacts(
    edge?.from ?? null,
    end ? { node: end.node, port: end.port ?? '' } : null,
    built
  );
  // XML's white space between elements: hidden by default, the row menu shows it
  const showSpace = useTreeShown(s => (slot ? slotSpace : s.space[foldsKey] === true));
  // The file's comments as rows: off by default, from the row menu; not saved
  const showComments = useTreeShown(s => (slot ? slotComments : s.comments[foldsKey] === true));
  const tree = useOpenTree(record, !showSpace, showComments, slot ? undefined : foldsKey);
  // A sidebar tab's first row, kept while it stays open on the same value
  const valueKey = useValueKey(endNode, endPort);
  const latestRowScope = useRef({ end, record });
  latestRowScope.current = { end, record };
  const [keptTop, setKeptTop] = useReadingAnchor<number | null>(viewKey, valueKey, null);
  const restoredTop = useRef(keptTop === null);
  useEffect(() => {
    if (!tree.root) return;
    if (!restoredTop.current) {
      restoredTop.current = true;
      if (keptTop !== null) tree.setTop(keptTop);
      return;
    }
    setKeptTop(tree.top);
    // The kept row goes back once the rows are here; after that the view's own is kept
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!tree.root, tree.top]);
  // XML's rows and XPath; HTML's too, with CSS selectors beside
  const xml = isMarkup(record.trailer?.format ?? 0);
  const html = record.trailer?.format === FORMAT.html;
  /** An XML row's XPath (null while its names are read, or none names it) */
  const xmlPath = (rowPath: readonly number[] | null): XmlPath | null => {
    if (!xml) return null;
    const x = xmlPathOf(record, tree.root, rowPath);
    return x && 'xpath' in x ? x : null;
  };

  const bodySize =
    place === 'sidebar' && laidOut ? laidOut : { width: corner.width - 2, height: corner.height };
  const minHeight = BAR_HEIGHT + FOOTER_HEIGHT + MIN_ROWS[place] * TREE_ROW_HEIGHT;
  const viewHeight = bodySize.height - BAR_HEIGHT - FOOTER_HEIGHT;
  // The rows read: the settled size's, so a drag doesn't ask per frame
  const readHeight = useSettled(viewHeight, corner.resizing);
  const xsel = xmlPath(tree.selected);
  const jsel = xml ? null : stepsOf(record, tree.root, tree.selected);
  const sel: { item: RecordItem } | null = xml ? xsel : jsel;
  // The selected row's parents' items, for its path
  useEffect(() => {
    if (!tree.root || !tree.selected) return;
    if (xml) {
      const x = xmlPathOf(record, tree.root, tree.selected);
      if (x && 'need' in x) record.want(x.need.items, x.need.ranges);
      return;
    }
    const want: number[] = [];
    for (let i = 0; i < tree.selected.length; i++) {
      const parent = nodeAt(tree.root, tree.selected.slice(0, i));
      if (parent) want.push(parent.first + tree.selected[i]);
    }
    const ranges = want
      .map(i => record.item(i))
      .filter((it): it is RecordItem => !!it && it.keyLength > 0)
      .map(it => ({ offset: it.keyOffset, length: it.keyLength }));
    record.want(want, ranges);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree.root, tree.selected, record.version]);

  const path = xml ? (xsel?.xpath ?? null) : jsel ? normalizedPath(jsel.steps) : null;

  // A value the op wrote: its range is in the record's own block, past the input, so
  // there's nothing of the input to mark
  // (a Fields record's computed value says so itself, whatever the input's size)
  const made =
    built &&
    sel !== null &&
    (isComputedField(sel.item) || madeByOp(sel.item, builtFacts?.inputSize ?? null));
  // The footer's words (and their hovers, which start with them: a narrow footer cuts them)
  const madeText = builtFacts?.op
    ? t('tools.bitsmixer.nodes.tree.built.made', { op: opTitle(builtFacts.op) })
    : t('tools.bitsmixer.nodes.tree.built.madeNone');
  const rangeText = sel
    ? t('tools.bitsmixer.nodes.tree.range', {
        size: formatSize(sel.item.length),
        offset: `0x${sel.item.offset.toString(16).toUpperCase()}`,
      })
    : '';
  const isMatched = useTreeHighlight({
    node,
    slot,
    endNode,
    record,
    sel,
    made,
    reveal: tree.reveal,
  });
  const copyText = useCopyText();

  // ---- copying a row: its value, its JSON, its key, its path ----
  const [menu, setMenu] = useState<{
    at: CopyMenuAt;
    path: number[];
    item: RecordItem;
    target: ReaderTarget;
    end: RecordEnd;
    valueKey: string | undefined;
    comment?: boolean;
  } | null>(null);
  const rowCopy = useRowCopy();
  const noteChanged = useCallback(
    () => enqueueSnackbar(t('tools.bitsmixer.nodes.tree.copy.changed')),
    [t]
  );
  const isCurrentRowValue = useCallback(
    (key: string | undefined) => {
      const current = latestRowScope.current;
      return (
        !!end &&
        current.end === end &&
        !current.record.stale &&
        current.record.valueKey === key &&
        windowValueKey(useEngineStore.getState().keys, end.node, end.port) === key
      );
    },
    [end]
  );
  const ownerDoc = useOwnerDocument();
  useEffect(() => {
    if (menu && (menu.end !== end || !isCurrentRowValue(menu.valueKey))) {
      if (ownerDoc.activeElement?.closest('[data-menu-root]')) menu.target.restoreFocus();
      setMenu(null);
      noteChanged();
    }
  }, [
    end,
    isCurrentRowValue,
    menu,
    noteChanged,
    record.stale,
    record.valueKey,
    valueKey,
    ownerDoc,
  ]);
  const [combinedLimit, setCombinedLimit] = useState<{ path: string; key?: string } | null>(null);
  const [reader, setReader] = useState<{
    target: ReaderTarget;
    loadKey: () => Promise<string | null>;
    pages: () => AsyncGenerator<ValuePage>;
  } | null>(null);
  const settleReader = () => {
    setReader(null);
    rowCopy.clear();
  };
  useEffect(() => {
    setMenu(null);
    settleReader();
    // Close the reader when the monitor is rewired.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end]);
  // The menu's hidden queries are this view's own: the other view's menu closing keeps them
  const queryOwner = place === 'node' ? NODE_VIEW : (viewKey ?? 'sidebar');
  // ---- queries from the row (): the menu's Query group, each with its count ----
  const canvas = useNodeCanvasEngine();
  const menuQueries = useMemo(() => {
    if (slot || !menu || menu.comment) return [];
    if (xml) {
      const x = xmlPathOf(record, tree.root, menu.path);
      if (!x || !('xpath' in x)) return [];
      const raw = isContainer(menu.item)
        ? undefined
        : record.bytes(menu.item.offset, Math.min(menu.item.length, 4096));
      const value = raw ? itemValueText(menu.item, raw) : null;
      return html ? htmlRowQueries(x, value) : xmlRowQueries(x, value);
    }
    const s = stepsOf(record, tree.root, menu.path);
    if (!s) return [];
    const raw = isContainer(menu.item)
      ? undefined
      : record.bytes(menu.item.offset, menu.item.length);
    return rowQueries(s.steps, raw ? literalOf(menu.item, raw) : null);
    // The menu's row: its items are read (it's on screen)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu]);
  const queryKey = JSON.stringify(menuQueries.map(q => q.expression));
  // Inside a definition they're the version's (its row counts are computed there); the key is
  // read when they're written, so an edit just made has them on its new version
  useEffect(() => {
    if (slot) return;
    const list = JSON.parse(queryKey) as string[];
    usePinDrafts
      .getState()
      .setQueries(pageStateKey(node.id), list.length ? list : null, queryOwner);
  }, [queryKey, node.id, queryOwner, slot]);
  useEffect(
    () => (slot ? undefined : () => usePinDrafts.getState().dropQueries(node.id, queryOwner)),
    [node.id, queryOwner, slot]
  );
  // Each entry's hidden op: its place in the monitor's merged list (the views' menus together)
  const mergedQueries = usePinDrafts(s => s.queries[pageStateKey(node.id)]);
  const probes = useMemo(
    () =>
      menuQueries.map(q => ({
        id: queryProbeId(node.id, mergedQueries?.indexOf(q.expression) ?? -1),
        expression: q.expression,
      })),
    [menuQueries, node.id, mergedQueries]
  );
  const probeCounts = useQueryCounts(probes, menuQueries.length > 0);
  const target = useSheetStore(s => (menu ? queryTarget(s, node.id) : null));
  const targetTitle = useSheetStore(s =>
    target ? nodeTitle(s.nodes.find(n => n.id === target)) : ''
  );
  const queryTitle = target
    ? t('tools.bitsmixer.nodes.tree.query.into', { node: targetTitle })
    : t('tools.bitsmixer.nodes.tree.query.new');
  const queryEntries: QueryEntry[] = menuQueries.map((q, k) => {
    const c = probeCounts[k];
    const count =
      c.state === 'value'
        ? t('tools.bitsmixer.nodes.query.matches', {
            count: c.count,
            n: c.count.toLocaleString('en-US'),
          })
        : c.state === 'error'
          ? t('tools.bitsmixer.nodes.tree.query.error')
          : '…';
    return {
      label: t(`tools.bitsmixer.nodes.tree.query.${q.kind}`, q.values),
      detail: (
        <span className={treeStyles.queryDetail} data-bm-query-entry={q.expression}>
          <code>{q.expression}</code>
          <span className={treeStyles.queryCount}>{count}</span>
        </span>
      ),
      onPick: () => {
        setMenu(null);
        addQuery(canvas, node.id, q.expression);
      },
    };
  });

  const copyRow = (
    rowPath: readonly number[],
    item: RecordItem,
    target: ReaderTarget,
    what: CopyWhat | 'keyValue',
    key: string | undefined
  ) => {
    if (!isCurrentRowValue(key)) {
      noteChanged();
      return;
    }
    return rowCopy.copy(target, () => {
      if (what === 'css' || what === 'path') {
        const x = xml ? xmlPath(rowPath) : null;
        const steps = !xml ? stepsOf(record, tree.root, rowPath) : null;
        const path =
          what === 'css'
            ? x && cssSelectorOf(x)
            : (x?.xpath ?? (steps && normalizedPath(steps.steps)));
        if (path === null) throw new RowValueError('nothing');
        return path;
      }
      if (!record.trailer) throw new RowValueError('changed');
      const cached = cachedRowText(
        (offset, n) => record.bytes(offset, n),
        record.trailer,
        item,
        what
      );
      return (
        cached ??
        copyRowText(
          guardRowRead(
            (offset, n) => record.read(offset, n),
            () => isCurrentRowValue(key)
          ),
          record.trailer,
          item,
          what
        ).catch((error: unknown) => {
          if (what === 'keyValue' && error instanceof RowValueError && error.problem === 'tooLarge')
            setCombinedLimit({ path: rowPath.join('/'), key });
          throw error;
        })
      );
    });
  };

  const { ask, setAsk, missing, isPinned, addPin, onPin, onDropPin, listPinned, onPinItem } =
    useRowPins({ node, record, tree, xml, xmlPath, listItem, bodyRef, t });

  const trailer = record.trailer;
  const copyBlocked = useMonitorSaveBlocked(node.id, input);
  const listInfo = isListValue && listFacts.state === 'value' ? listFacts.facts.info : null;
  // A parser indexes the original text at the beginning of its record.
  const parsedDocument = builtFacts?.parsedDocument;
  const hasDocument = !!trailer && (!built || !!parsedDocument);
  const json = hasDocument || builtFacts?.plistPending ? undefined : builtFacts?.json;
  const flags = trailer?.flags ?? 0;
  const documentEncoding =
    parsedDocument?.encoding ??
    (flags & TRAILER_UTF16LE ? 'utf-16le' : flags & TRAILER_UTF16BE ? 'utf-16be' : 'utf-8');
  const copy = useMonitorCopy(
    isListValue
      ? {
          read:
            listInfo && endNode && !copyBlocked
              ? async () => readListCopy(await ensureClient({ now: true }), endNode, listPort)
              : null,
          tooLarge: !!listInfo && listInfo.count - 1 > COPY_MAX,
        }
      : {
          source: !record.stale && !copyBlocked ? (json?.node ?? endNode) : null,
          port: json ? 'out' : endPort,
          start: 0,
          length: json
            ? (json.size ?? json.known)
            : hasDocument
              ? (parsedDocument?.length ?? trailer.itemsOffset)
              : 0,
          wholeSizeUnknown: !!json && json.size === null,
          format: bytes => {
            const text = new TextDecoder(json ? 'utf-8' : documentEncoding).decode(bytes);
            if (!json && copyEncoder.encode(text).length > COPY_MAX) {
              throw new RowValueError('tooLarge');
            }
            return text;
          },
        }
  );
  // Parse YAML's Document: All (its root has no bytes of its own): every document is shown
  const rootItem = tree.root ? record.item(tree.root.item) : undefined;
  const allDocuments = !!rootItem && (rootItem.flags & FLAG.synthetic) !== 0;
  const failedTitle = useFailedTitle(record.error ?? sourceError ?? stop, source);
  const waits = stop
    ? t('tools.bitsmixer.strip.upstream', { node: failedTitle })
    : t('tools.bitsmixer.nodes.tree.loading');
  let empty: string | null = null;
  if (!source) empty = t('tools.bitsmixer.nodes.tree.noInput');
  else if (noInput) empty = t('tools.bitsmixer.strip.noInput');
  else if (sourceCancelled) empty = t('tools.bitsmixer.strip.cancelled');
  else if (record.error?.node && record.error.node !== endNode)
    empty = t('tools.bitsmixer.strip.upstream', { node: failedTitle });
  else if (record.error) empty = errorText(record.error);
  else if (sourceError) empty = t('tools.bitsmixer.strip.upstream', { node: failedTitle });
  else if (isListValue) {
    if (listFacts.state === 'error') empty = errorText(listFacts.error);
    else if (listFacts.state !== 'value') empty = waits;
    else if (listFacts.facts.info.count === 0) empty = t('tools.bitsmixer.list.noItems');
  } else if (record.notRecord) empty = t('tools.bitsmixer.nodes.tree.notRecord');
  else if (!trailer || !tree.root) empty = waits;

  const copyHint = () =>
    t(rowCopy.unavailable ? 'ui.clipboard.refused' : 'tools.bitsmixer.nodes.tree.copyPath');
  return (
    <div className={place === 'node' ? treeStyles.canvasLayout : treeStyles.monitorLayout}>
      <div
        ref={bodyRef}
        className={cc([styles.monitorBody, isOld && styles.oldView])}
        style={{ height: corner.height, minHeight: slot ? undefined : minHeight }}
        data-bm-tree-monitor={node.id}
      >
        <div
          ref={barRef}
          data-node-canvas-port-row
          className={styles.monitorBar}
          style={{ height: BAR_HEIGHT }}
        >
          {listInfo && (
            <span className={styles.monitorAt} data-bm-tree-count>
              {t('tools.bitsmixer.list.summary', {
                items: itemsWord(t, listInfo.item, listInfo.count),
              })}
              <CutHint />
            </span>
          )}
          {trailer && empty === null && !isListValue && built && <BuiltBar facts={builtFacts} />}
          {trailer && empty === null && !isListValue && (
            <>
              {!built && (
                <>
                  <span
                    className={treeStyles.format}
                    {...hintProps({ help: t('tools.bitsmixer.nodes.tree.format') })}
                    data-bm-tree-format
                  >
                    {formatName(trailer.format, trailer.dialect)}
                  </span>
                  <span className={styles.monitorSize} data-bm-tree-size>
                    {formatSize(trailer.itemsOffset)}
                  </span>
                </>
              )}
              <span className={styles.monitorAt} data-bm-tree-count>
                {t('tools.bitsmixer.nodes.tree.items', { count: trailer.itemCount })}
                <CutHint />
              </span>
              {trailer.format === FORMAT.yaml && trailer.documents > 1 && !allDocuments && (
                <span
                  className={styles.monitorAt}
                  {...hintProps({ help: t('tools.bitsmixer.nodes.tree.documentsHint') })}
                  data-bm-tree-documents
                >
                  {t('tools.bitsmixer.nodes.tree.documents', { n: trailer.documents })}
                </span>
              )}
            </>
          )}
          {isOld && (
            <span
              className={styles.monitorAt}
              {...hintProps({ state: t('tools.bitsmixer.nodes.tree.stale') })}
            >
              …
            </span>
          )}
          <span className={styles.monitorTools} data-monitor-tools>
            {/* Writing a query is easy to find: a new Query node on this record */}
            {!slot && trailer && empty === null && !isListValue && (
              <NodeActionButton
                data-bm-tree-query
                hint={t('tools.bitsmixer.nodes.tree.queryActionHint')}
                onClick={() => addQuery(canvas, node.id, '', { fresh: true })}
              >
                {t('tools.bitsmixer.nodes.tree.queryAction')}
              </NodeActionButton>
            )}
            <MonitorCopyButton
              kind="tree"
              copy={copy}
              blocked={copyBlocked}
              disabled={!copy.ready}
            />
            <CoverAgain />
            <MonitorSaveButton node={node.id} input={input} />
          </span>
        </div>
        {listInfo && empty === null && endNode ? (
          <ListTree
            monitor={node.id}
            node={endNode}
            port={listPort}
            info={listInfo}
            pinned={listPinned}
            onPin={slot ? undefined : onPinItem}
            width={bodySize.width}
            height={bodySize.height - BAR_HEIGHT}
          />
        ) : empty !== null || !tree.root ? (
          <div className={styles.monitorEmpty} style={{ height: viewHeight }}>
            {empty}
          </div>
        ) : (
          <TreeView
            width={bodySize.width}
            height={viewHeight}
            readHeight={readHeight}
            record={record}
            root={tree.root}
            top={tree.top}
            selected={tree.selected}
            onTop={tree.setTop}
            pinned={isPinned}
            matched={isMatched}
            onSelect={tree.select}
            onToggle={tree.toggleRow}
            onPin={slot ? undefined : onPin}
            onDropPin={slot ? undefined : onDropPin}
            onCopy={(row, item, target) =>
              void copyRow(row.path, item, target, 'value', record.valueKey)
            }
            onRowMenu={(row, item, at, target) => {
              if (!end || !isCurrentRowValue(record.valueKey)) {
                noteChanged();
                return;
              }
              setMenu({
                at,
                path: row.path,
                item,
                target,
                end,
                valueKey: record.valueKey,
                comment: row.comment !== undefined,
              });
            }}
          >
            {missing.length > 0 && (
              <div className={pinStyles.missing} data-bm-tree-missing>
                {missing.map(p => (
                  <span
                    data-node-control
                    key={p.id}
                    className={pinStyles.missingPin}
                    draggable
                    data-bm-missing-pin={p.id}
                    onMouseDown={e => e.stopPropagation()}
                    onDragStart={e => {
                      e.dataTransfer.setData(PIN_DRAG, p.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    {...hintProps({ help: t('tools.bitsmixer.nodes.tree.pins.dragHint') })}
                  >
                    {p.name}
                  </span>
                ))}
              </div>
            )}
          </TreeView>
        )}
        {/* A list's own footer is ListTree's */}
        {!listInfo && (
          <div className={treeStyles.footer} style={{ height: FOOTER_HEIGHT }}>
            {path ? (
              <>
                <span
                  className={treeStyles.path}
                  // The path first: a narrow footer cuts it with an ellipsis
                  {...hintProps({
                    state: path,
                    help: t('tools.bitsmixer.nodes.tree.path'),
                  })}
                  data-bm-tree-path-text
                >
                  {path}
                </span>
                {sel &&
                  (made ? (
                    <span className={treeStyles.range} data-bm-tree-range="made">
                      <HoverHint
                        kind="both"
                        stateHint={() => madeText}
                        hint={() =>
                          `${madeText}. ${t('tools.bitsmixer.nodes.tree.built.madeHint')}`
                        }
                      />
                      {madeText}
                    </span>
                  ) : (
                    <span className={treeStyles.range} data-bm-tree-range>
                      <HoverHint
                        kind="both"
                        stateHint={() => rangeText}
                        hint={() => `${rangeText}. ${t('tools.bitsmixer.nodes.tree.rangeHint')}`}
                      />
                      {rangeText}
                    </span>
                  ))}
                <button
                  type="button"
                  className={styles.monitorIcon}
                  aria-label={t('tools.bitsmixer.nodes.tree.copyPath')}
                  aria-disabled={rowCopy.unavailable || undefined}
                  aria-description={rowCopy.unavailable ? t('ui.clipboard.refused') : undefined}
                  onMouseDown={e => e.stopPropagation()}
                  onClick={event => {
                    if (!rowCopy.unavailable) copyText(event.currentTarget, path);
                  }}
                >
                  <CopyIndicator>
                    <LuCopy />
                  </CopyIndicator>
                  <HoverHint
                    kind="both"
                    stateHint={() => (rowCopy.unavailable ? copyHint() : null)}
                    hint={copyHint}
                  />
                </button>
              </>
            ) : (
              <span className={treeStyles.quiet}>
                {complexOnPath(record, tree.root, tree.selected)
                  ? t('tools.bitsmixer.nodes.tree.complexKey')
                  : t('tools.bitsmixer.nodes.tree.noSelection')}
              </span>
            )}
          </div>
        )}
        {ask && pinAsk({ t, ask, bodySize, setAsk, addPin })}
        <CopyMenu
          at={menu?.at ?? null}
          hasKey={!!menu && rowHasKey(menu.item)}
          hasPath={!menu?.comment}
          clipboardUnavailable={rowCopy.unavailable}
          keyTooLarge={!!menu && menu.item.keyLength > COPY_MAX}
          keyValueTooLarge={
            !!menu &&
            (combinedCopyTooLarge(menu.item, trailer, (o, n) => record.bytes(o, n)) ||
              (combinedLimit?.path === menu.path.join('/') && combinedLimit.key === valueKey))
          }
          valueTooLarge={
            !!menu && !(built && isContainer(menu.item)) && menu.item.length > COPY_MAX
          }
          onView={() => {
            if (!menu) return;
            setMenu(null);
            if (!record.trailer || menu.end !== end || !isCurrentRowValue(menu.valueKey)) {
              noteChanged();
              return;
            }
            const { item, target } = menu;
            const { trailer } = record;
            const read = guardRowRead(
              (offset, length) => record.read(offset, length),
              () => isCurrentRowValue(menu.valueKey)
            );
            settleReader();
            setReader({
              target,
              loadKey: () => readRowKey(read, item),
              pages: () => rowValuePages(read, trailer, item),
            });
          }}
          onCopyKeyValue={() => {
            if (menu) void copyRow(menu.path, menu.item, menu.target, 'keyValue', menu.valueKey);
            setMenu(null);
          }}
          asWritten={menu?.comment || (!!trailer && !jsonItems(trailer.format))}
          xml={xml}
          html={html}
          showSpace={showSpace}
          onShowSpace={() => {
            if (slot) setSlotSpace(value => !value);
            else useTreeShown.getState().toggle('space', foldsKey);
            setMenu(null);
          }}
          comments={xml ? 0 : (trailer?.comments ?? 0)}
          showComments={showComments}
          onShowComments={() => {
            if (slot) setSlotComments(value => !value);
            else useTreeShown.getState().toggle('comments', foldsKey);
            setMenu(null);
          }}
          onClose={() => setMenu(null)}
          onPick={what => {
            if (menu) void copyRow(menu.path, menu.item, menu.target, what, menu.valueKey);
            setMenu(null);
          }}
          queries={queryEntries}
          queryTitle={queryTitle}
        />
        {reader && <RowReader {...reader} onClose={settleReader} />}
        {rowCopy.prepared && <PreparedCopy target={rowCopy.prepared} onClose={rowCopy.clear} />}
        {copy.prepared}
        {cornerHandle}
      </div>
      {!slot && (
        <PinsSection
          tree={node.id}
          pins={node.pins}
          xml={xml}
          hasInput={isListValue ? !!listInfo && empty === null : !!trailer && empty === null}
          item={isListValue ? listItem : undefined}
          anchors={pinAnchors ?? NO_ANCHORS}
          asWritten={!!trailer && !jsonItems(trailer.format)}
          built={built}
        />
      )}
    </div>
  );
}
/** Memoised: a Report slot gives stable props, so a keystroke elsewhere draws nothing here */
export const TreeMonitorView = coverable(memo(TreeMonitorViewImpl), {
  foot: ({ node, pinAnchors, place }) =>
    place !== 'slot' && (
      <PinsSection
        tree={node.id}
        pins={node.pins}
        hasInput
        anchors={pinAnchors ?? NO_ANCHORS}
        asWritten={false}
        built={false}
      />
    ),
});
