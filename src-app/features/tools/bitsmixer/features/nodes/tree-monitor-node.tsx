/**
 * The Tree monitor (bitsmixer-nodes.md 2.5; UI.md, "The Tree monitor"): a record (Parse JSON's
 * output) folded, read a page at a time through windows (`features/tree/use-record.ts`), never
 * whole.
 * - **The bar:** the parsed bytes' size and the items' count.
 * - **The tree:** rows of name, value and fold (`features/tree/tree-view.tsx`), virtual: a
 *   million-item array is one drag of the scrollbar. Keys: arrows, Left and Right fold and unfold,
 *   Home and End.
 * - **The footer:** the selected row's normalized path (RFC 9535 2.7), its bytes
 *   (offset and length in the parsed value), and Copy the path.
 * - **The polish of the other monitors:** the stale layer (a new value keeps the old rows until
 *   it's read), the corner resize, the port on the bar.
 */
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import { ListTree } from '@/bitsmixer/features/lists/list-tree';
import { readListCopy } from '@/bitsmixer/features/lists/list-copy';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import { itemsWord } from '@/bitsmixer/features/lists/list-strip';
import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
  isComplexKey,
  isComputedField,
  isContainer,
  isMarkup,
  jsonItems,
  normalizedPath,
  TRAILER_UTF16BE,
  TRAILER_UTF16LE,
  type PathStep,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import {
  lastIndexedStep,
  xmlKeyChoice,
  xmlKeyPath,
  xmlPathOf,
  xmlPinName,
  xmlPinType,
  type XmlPath,
} from '@/bitsmixer/features/tree/xml-path';
import { xmlRowQueries } from '@/bitsmixer/features/query/xml-queries';
import { cssSelectorOf, htmlRowQueries } from '@/bitsmixer/features/query/html-queries';
import { CutHint, HoverHint } from '@ui/controls/hint-tooltip';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { errorText, opTitle } from '@/bitsmixer/engine/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import { isBuiltRecord, madeByOp } from '@/bitsmixer/features/tree/record-origin';
import { useBuiltFacts } from '@/bitsmixer/features/tree/use-record-origin';
import { nodeAt, type TreeRow } from '@/bitsmixer/features/tree/tree-rows';
import { keyChoice } from '@/bitsmixer/features/tree/pin-key';
import {
  lastArrayStep,
  listIndexPath,
  pinName,
  pinPaths,
  typeOfItem,
} from '@/bitsmixer/features/tree/pin-model';
import { listIndexOf } from '@shared/tools/bitsmixer/projection/list-index';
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
} from '../tree/row-value';
import { PreparedCopy, RowReader, useRowCopy, type ReaderTarget } from '../tree/row-reader';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { literalOf, rowQueries } from '@/bitsmixer/features/query/row-queries';
import { addQuery, queryTarget } from '@/bitsmixer/features/query/add-query';
import { useQueryCounts } from '@/bitsmixer/features/query/use-query-count';
import { deepestPath } from '@/bitsmixer/features/tree/locate';
import { matchKey, recordSources, useHighlight } from '@/bitsmixer/stores/highlight';
import pinStyles from '@/bitsmixer/features/tree/pins.module.scss';
import { pinNodeId, queryProbeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { pageStateKey } from '@/bitsmixer/stores/open-chain';
import { NODE_VIEW, usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import cc from 'classcat';
import { portGlyph } from './node-ports';
import { keyOf } from '@/bitsmixer/features/tree/tree-view/row-text';
import { TREE_ROW_HEIGHT } from '@/bitsmixer/features/tree/tree-view/row-layout';
import { TreeView } from '@/bitsmixer/features/tree/tree-view/tree-view';
import { useOpenTree } from '@/bitsmixer/features/tree/use-open-tree';
import { useRecord, type RecordEnd, type RecordView } from '@/bitsmixer/features/tree/use-record';
import treeStyles from '@/bitsmixer/features/tree/tree-view.module.scss';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { firstOutputPort, outputTypeOf } from '@/bitsmixer/stores/ports';
import {
  MONITOR_IN,
  type PinType,
  type TreeMonitorNode as TreeMonitorModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { TREE_MONITOR_MIN_SIZE } from '../../stores/node-sizes';
import { formatSize } from '@/bitsmixer/utils/format';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { NodeActionButton } from './node-action-button';
import { nodeTitle } from './node-look';
import { monitorHeader } from './monitor-header';
import { MonitorCopyButton, useMonitorCopy } from './monitor-copy-button';
import { formatName } from './record-facts';
import { useCornerResize, useSettled } from './use-corner-resize';
import {
  CornerHandle,
  useReadingAnchor,
  useMonitorInput,
  type MonitorViewProps,
} from './monitor-view';
import { useTreeShown } from '@/bitsmixer/features/tree/tree-folds';
import styles from './bm-node.module.scss';
import { ownerWindowOf, useOwnerDocument } from '@ui/owner-window';

const BAR_HEIGHT = 30;
const copyEncoder = new TextEncoder();

/** The choice a pin inside an array asks for: by position, or by a key */
interface Ask {
  row: number[];
  /** The pin's name and type */
  name: string;
  type: PinType;
  item: RecordItem;
  position: string;
  byKey: string | null;
  preselect: 'position' | 'key';
  /** Where it opens, under the row, in the body's px */
  y: number;
  loading: boolean;
}

/**
 * The row each pin was made on or dropped onto, while its path is the one it was given there
 * (the tree marks it): kept in memory, never saved
 */
const pinRows = new Map<string, { path: string; row: string; epoch: number }>();
const FOOTER_HEIGHT = 26;
const MIN_BODY_HEIGHT = BAR_HEIGHT + FOOTER_HEIGHT + 2 * TREE_ROW_HEIGHT;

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
    // A YAML name that is a mapping or a sequence: no path names it
    if (isComplexKey(child)) return null;
    if (child.keyLength > 0) {
      const name = keyOf(child, record);
      if (name === null) return null;
      steps.push({ name });
    } else steps.push({ index: path[i] });
    item = child;
  }
  return { steps, item };
}

/** A YAML name that is a mapping or a sequence on the way to a row: no path names the row */
export function complexOnPath(
  record: RecordView,
  root: ReturnType<typeof useOpenTree>['root'],
  path: readonly number[] | null
): boolean {
  if (!root || !path) return false;
  for (let i = 0; i < path.length; i++) {
    const parent = nodeAt(root, path.slice(0, i));
    const child = parent ? record.item(parent.first + path[i]) : undefined;
    if (child && isComplexKey(child)) return true;
  }
  return false;
}

/**
 * A built record's part of the bar: the op that built it as the chip, the record's own
 * size (its JSON's, as its port says), and what it was built from ("from 2.5 MiB of JPEG")
 */
function BuiltBar({ facts }: { facts: ReturnType<typeof useBuiltFacts> }) {
  const { t } = useTranslation();
  const K = 'tools.bitsmixer.nodes.tree.built' as const;
  const op = facts?.op ? opTitle(facts.op) : null;
  const inputSize = facts?.inputSize ?? null;
  const from =
    inputSize === null
      ? null
      : facts?.format
        ? t(`${K}.from`, { size: formatSize(inputSize), format: facts.format })
        : t(facts?.inputText ? `${K}.fromText` : `${K}.fromBytes`, { size: formatSize(inputSize) });
  return (
    <>
      <span
        className={treeStyles.format}
        style={{ position: 'relative' }}
        data-bm-tree-format="built"
      >
        {op ?? t(`${K}.record`)}
        <HoverHint hint={() => (op ? t(`${K}.chipHint`, { op }) : t(`${K}.chipHintNone`))} />
      </span>
      {facts?.json?.size != null && (
        <span className={styles.monitorSize} style={{ position: 'relative' }} data-bm-tree-size>
          {formatSize(facts.json.size)}
          <HoverHint hint={() => t(`${K}.size`, { size: formatSize(facts.json?.size ?? 0) })} />
        </span>
      )}
      {from && (
        <span className={styles.monitorAt} style={{ position: 'relative' }} data-bm-tree-source>
          {from}
          <HoverHint
            hint={() =>
              t(`${K}.fromHint`, { op: op ?? t(`${K}.record`), size: formatSize(inputSize ?? 0) })
            }
          />
        </span>
      )}
    </>
  );
}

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
  const bodyRef = useRef<HTMLDivElement>(null);
  const [laidOut, setLaidOut] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (place !== 'sidebar' || !body) return;
    // Pins share the panel's height with the body. The rows and their scrollbar use the space
    // flex layout leaves the body, which can change even when the panel stays the same size.
    const measure = () => {
      const { width, height } = body.getBoundingClientRect();
      setLaidOut(previous =>
        previous?.width === width && previous.height === height ? previous : { width, height }
      );
    };
    measure();
    // The body's own window: drawn in another window, it lays out there
    const win = ownerWindowOf(body);
    if (typeof win.ResizeObserver === 'undefined') return;
    const observer = new win.ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, [place]);
  const noAnchors = useMemo(() => new Map<string, React.RefObject<HTMLElement | null>>(), []);
  // Shared by the monitor's views: the folds, and the white space and comments shown
  const slot = place === 'slot';
  const foldsKey = pageStateKey(node.id);
  const [slotSpace, setSlotSpace] = useState(false);
  const [slotComments, setSlotComments] = useState(false);
  const { edge, noInput, endNode, endPort } = useMonitorInput(node.id, input, visible);
  const source = edge?.from.node ?? null;
  const sourceTitle = useSheetStore(s =>
    source ? nodeTitle(s.nodes.find(n => n.id === source)) : ''
  );
  const sourceResult = useEngineStore(s => (endNode ? s.results[endNode] : undefined));
  const active = endNode !== null && !noInput;
  // A list: an array of its items, read from its index (ListTree), not a record
  const isListValue = useSheetStore(s => (edge ? isList(outputTypeOf(s, edge.from)) : false));
  // Its items' type: a pin on a list's row gives one item of it
  const listItem = useSheetStore(s =>
    edge ? (itemOf(outputTypeOf(s, edge.from)) ?? undefined) : undefined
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

  // ---- highlighting (part 5): the selected row's bytes in the hex and text monitors ----
  // The values the offsets are in: the record, the records a Query read (its matches
  // share their source), and the bytes Parse JSON read (a record starts with them)
  const valuesKey = useSheetStore(s => (slot ? '' : recordSources(s, endNode).join('|')));
  const selOffset = sel?.item.offset ?? -1;
  const selLength = sel?.item.length ?? 0;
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
  useEffect(() => {
    if (made) {
      const h = useHighlight.getState();
      if (h.range?.tree === node.id) h.setRange(null);
      return;
    }
    if (selOffset < 0 || !valuesKey) return;
    useHighlight.getState().setRange({
      values: valuesKey.split('|'),
      offset: selOffset,
      length: selLength,
      tree: node.id,
    });
  }, [selOffset, selLength, valuesKey, node.id, made]);
  // A byte picked in a hex monitor on one of them: the deepest row that holds it
  const pick = useHighlight(s =>
    s.pick && valuesKey.split('|').includes(s.pick.value) ? s.pick : null
  );
  const reveal = tree.reveal;
  // A Query node's matches, while its field has the focus: marked, and the folds
  // opened to the first
  const matches = useHighlight(s =>
    s.matches && valuesKey && s.matches.values.some(v => valuesKey.split('|').includes(v))
      ? s.matches
      : null
  );
  const firstMatch = matches?.first ?? null;
  useEffect(() => {
    if (!firstMatch || !record.trailer) return;
    let gone = false;
    void deepestPath(record, firstMatch.offset).then(p => {
      if (!gone && p) reveal(p);
    });
    return () => {
      gone = true;
    };
    // A new first match only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstMatch?.offset, firstMatch?.length, !!record.trailer]);
  const isMatched = useMemo(
    () =>
      matches ? (it: RecordItem) => matches.keys.has(matchKey(it.offset, it.length)) : undefined,
    [matches]
  );
  useEffect(() => {
    if (!pick || !record.trailer) return;
    let gone = false;
    void deepestPath(record, pick.offset).then(p => {
      if (!gone && p) reveal(p);
    });
    return () => {
      gone = true;
    };
    // A new pick only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.seq]);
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

  // ---- pins ----
  const [ask, setAsk] = useState<Ask | null>(null);
  const missingKey = useEngineStore(s =>
    node.pins
      .filter(p => s.results[pinNodeId(node.id, p.id)]?.error?.key.endsWith('.notFound'))
      .map(p => p.id)
      .join(',')
  );
  const missing = node.pins.filter(p => missingKey.split(',').includes(p.id));
  const [pinnedTick, setPinnedTick] = useState(0);
  // A row is pinned when its own path is a pin's, or (a pin by key) it's the row the pin was made
  // on, in the same value
  const pinPathSet = useMemo(() => new Set(node.pins.map(p => p.path)), [node.pins]);
  const isPinned = (rowPath: readonly number[]): boolean => {
    if (xml) {
      const x = xmlPath(rowPath);
      if (x && pinPathSet.has(x.xpath)) return true;
    } else {
      const s = stepsOf(record, tree.root, rowPath);
      if (s && pinPathSet.has(pinPaths(s.steps, null).position)) return true;
    }
    const key = rowPath.join('/');
    return node.pins.some(p => {
      const at = pinRows.get(`${node.id}/${p.id}`);
      return !!at && at.path === p.path && at.row === key && at.epoch === record.epoch;
    });
  };
  void pinnedTick;

  const addPin = (path: string, name: string, type: PinType, rowPath: number[]) => {
    const id = useSheetStore.getState().addPin(node.id, { name, path, type });
    pinRows.set(`${node.id}/${id}`, { path, row: rowPath.join('/'), epoch: record.epoch });
    setPinnedTick(n => n + 1);
    setAsk(null);
  };

  /** Where the ask opens: under the row */
  const askY = (rowPath: readonly number[]) => {
    const body = bodyRef.current;
    const el = body?.querySelector(`[data-bm-tree-path="${rowPath.join('/')}"]`);
    if (!body || !el) return 40;
    const b = body.getBoundingClientRect();
    const zoom = b.width / body.offsetWidth || 1;
    return (el.getBoundingClientRect().bottom - b.top) / zoom;
  };

  // An XML row's pin: its XPath; in a repeated element, by position or by a key
  const onPinXml = (row: TreeRow, item: RecordItem) => {
    const x = xmlPath(row.path);
    if (!x) return;
    const name = xmlPinName(x.steps);
    const type = xmlPinType(item);
    const at = lastIndexedStep(x.steps);
    if (at < 0) {
      addPin(x.xpath, name, type, row.path);
      return;
    }
    const parentNode = tree.root ? nodeAt(tree.root, row.path.slice(0, at)) : null;
    const parentItem = parentNode ? record.item(parentNode.item) : undefined;
    const rowPath = row.path;
    setAsk({
      row: rowPath,
      name,
      type,
      item,
      position: x.xpath,
      byKey: null,
      preselect: 'position',
      y: askY(rowPath),
      loading: !!parentItem,
    });
    if (!parentItem) return;
    void xmlKeyChoice(record, parentItem, x.steps[at]).then(key => {
      const byKey = key ? xmlKeyPath(x.steps, at, key.filter) : null;
      setAsk(a =>
        a && a.row === rowPath
          ? { ...a, byKey, preselect: byKey && key?.unique ? 'key' : 'position', loading: false }
          : a
      );
    });
  };

  const onPin = (row: TreeRow, item: RecordItem) => {
    if (xml) {
      onPinXml(row, item);
      return;
    }
    if (complexOnPath(record, tree.root, row.path)) {
      enqueueSnackbar(t('tools.bitsmixer.nodes.tree.complexKeyPin'));
      return;
    }
    const s = stepsOf(record, tree.root, row.path);
    if (!s) return;
    const at = lastArrayStep(s.steps);
    const position = pinPaths(s.steps, null).position;
    // A Fields record's array: a list of its first item's type
    const firstItem =
      item.format === FORMAT.fields && item.kind === 'array' && item.count > 0
        ? record.item(item.first)
        : undefined;
    const type = typeOfItem(item, firstItem);
    if (at < 0) {
      addPin(position, pinName(s.steps), type, row.path);
      return;
    }
    // Inside an array: by position, or by a key of the array's item (asked)
    const arrayNode = tree.root ? nodeAt(tree.root, row.path.slice(0, at)) : null;
    const arrayItem = arrayNode ? record.item(arrayNode.item) : undefined;
    const y = askY(row.path);
    const rowPath = row.path;
    setAsk({
      row: rowPath,
      name: pinName(s.steps),
      type,
      item,
      position,
      byKey: null,
      preselect: 'position',
      y,
      loading: !!arrayItem,
    });
    if (!arrayItem) return;
    void keyChoice(record, arrayItem, rowPath[at]).then(key => {
      const byKey = key ? pinPaths(s.steps, { at, name: key.name, raw: key.raw }).byKey : null;
      setAsk(a =>
        a && a.row === rowPath
          ? { ...a, byKey, preselect: byKey && key?.unique ? 'key' : 'position', loading: false }
          : a
      );
    });
  };

  const onDropPin = (pin: string, row: TreeRow) => {
    let path: string;
    if (xml) {
      const x = xmlPath(row.path);
      if (!x) return;
      path = x.xpath;
    } else {
      const s = stepsOf(record, tree.root, row.path);
      if (!s) return;
      path = pinPaths(s.steps, null).position;
    }
    useSheetStore.getState().updatePin(node.id, pin, { path });
    pinRows.set(`${node.id}/${pin}`, { path, row: row.path.join('/'), epoch: record.epoch });
    setPinnedTick(n => n + 1);
  };

  // A pin on a list's row: the item at its index, named by it
  const listPinned = useMemo(() => {
    const at = new Set<number>();
    for (const p of node.pins) {
      const i = listIndexOf(p.path);
      if (i !== null) at.add(i);
    }
    return at;
  }, [node.pins]);
  const onPinItem = (index: number) => {
    if (!listItem) return;
    useSheetStore.getState().addPin(node.id, {
      name: t('tools.bitsmixer.list.pinName', { n: index }),
      path: listIndexPath(index),
      type: listItem as PinType,
    });
  };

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
              ? async () => readListCopy(await runtime.ensureClient(), endNode, listPort)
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
  let empty: string | null = null;
  if (!source) empty = t('tools.bitsmixer.nodes.tree.noInput');
  else if (noInput) empty = t('tools.bitsmixer.strip.noInput');
  else if (record.error?.node && record.error.node !== endNode)
    empty = t('tools.bitsmixer.strip.upstream', { node: sourceTitle });
  else if (record.error) empty = errorText(record.error);
  else if (sourceResult?.error) empty = t('tools.bitsmixer.strip.upstream', { node: sourceTitle });
  else if (isListValue) {
    if (listFacts.state === 'error') empty = errorText(listFacts.error);
    else if (listFacts.state !== 'value') empty = t('tools.bitsmixer.nodes.tree.loading');
    else if (listFacts.facts.info.count === 0) empty = t('tools.bitsmixer.list.noItems');
  } else if (record.notRecord) empty = t('tools.bitsmixer.nodes.tree.notRecord');
  else if (!trailer || !tree.root) empty = t('tools.bitsmixer.nodes.tree.loading');

  return (
    <div className={place === 'node' ? treeStyles.canvasLayout : treeStyles.monitorLayout}>
      <div
        ref={bodyRef}
        className={styles.monitorBody}
        style={{ height: corner.height, minHeight: slot ? undefined : MIN_BODY_HEIGHT }}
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
                    title={t('tools.bitsmixer.nodes.tree.format')}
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
                  title={t('tools.bitsmixer.nodes.tree.documentsHint')}
                  data-bm-tree-documents
                >
                  {t('tools.bitsmixer.nodes.tree.documents', { n: trailer.documents })}
                </span>
              )}
            </>
          )}
          {record.stale && (
            <span className={styles.monitorAt} title={t('tools.bitsmixer.nodes.tree.stale')}>
              …
            </span>
          )}
          <span className={styles.monitorTools} data-bm-monitor-tools>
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
                    key={p.id}
                    className={pinStyles.missingPin}
                    draggable
                    data-bm-missing-pin={p.id}
                    onMouseDown={e => e.stopPropagation()}
                    onDragStart={e => {
                      e.dataTransfer.setData(PIN_DRAG, p.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    title={t('tools.bitsmixer.nodes.tree.pins.dragHint')}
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
                  title={`${path}
${t('tools.bitsmixer.nodes.tree.path')}`}
                  data-bm-tree-path-text
                >
                  {path}
                </span>
                {sel &&
                  (made ? (
                    <span className={treeStyles.range} data-bm-tree-range="made">
                      <HoverHint
                        hint={() =>
                          `${madeText}. ${t('tools.bitsmixer.nodes.tree.built.madeHint')}`
                        }
                      />
                      {madeText}
                    </span>
                  ) : (
                    <span className={treeStyles.range} data-bm-tree-range>
                      <HoverHint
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
                    hint={() =>
                      t(
                        rowCopy.unavailable
                          ? 'ui.clipboard.refused'
                          : 'tools.bitsmixer.nodes.tree.copyPath'
                      )
                    }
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
        {ask && (
          <div
            className={pinStyles.ask}
            style={{ left: 40, top: Math.min(ask.y, bodySize.height - 90) }}
            data-bm-pin-ask
            tabIndex={-1}
            ref={el => el?.focus({ preventScroll: true })}
            onMouseDown={e => e.stopPropagation()}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'Escape') setAsk(null);
              if (e.key === 'Enter' && !ask.loading) {
                const path = ask.preselect === 'key' && ask.byKey ? ask.byKey : ask.position;
                addPin(path, ask.name, ask.type, ask.row);
              }
            }}
            onBlur={e => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAsk(null);
            }}
          >
            <span className={pinStyles.askTitle}>
              {t('tools.bitsmixer.nodes.tree.pins.askTitle')}
            </span>
            <button
              type="button"
              className={cc([
                pinStyles.askOption,
                ask.preselect === 'position' && pinStyles.askPreselected,
              ])}
              data-bm-pin-by="position"
              onClick={() => addPin(ask.position, ask.name, ask.type, ask.row)}
            >
              {t('tools.bitsmixer.nodes.tree.pins.byPosition')}
              <code>{ask.position}</code>
            </button>
            <button
              type="button"
              className={cc([
                pinStyles.askOption,
                ask.preselect === 'key' && pinStyles.askPreselected,
              ])}
              data-bm-pin-by="key"
              disabled={!ask.byKey}
              onClick={() => ask.byKey && addPin(ask.byKey, ask.name, ask.type, ask.row)}
            >
              {t('tools.bitsmixer.nodes.tree.pins.byKey')}
              <code>
                {ask.loading ? '…' : (ask.byKey ?? t('tools.bitsmixer.nodes.tree.pins.noKey'))}
              </code>
            </button>
          </div>
        )}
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
          anchors={pinAnchors ?? noAnchors}
          asWritten={!!trailer && !jsonItems(trailer.format)}
          built={built}
        />
      )}
    </div>
  );
}
/** Memoised: a Report slot gives stable props, so a keystroke elsewhere draws nothing here */
export const TreeMonitorView = memo(TreeMonitorViewImpl);

function TreeMonitorComponent(props: BmNodeProps<TreeMonitorModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const barRef = useRef<HTMLDivElement>(null);
  // The corner handle: the rows follow the drag
  const corner = useCornerResize(
    node.id,
    { width: node.width, height: node.height },
    TREE_MONITOR_MIN_SIZE
  );
  // Each pin's port is anchored to its row in the Pins section (refs kept per pin id)
  const pinRefs = useRef(new Map<string, React.RefObject<HTMLElement | null>>());
  const pinKey = node.pins.map(p => `${p.id}:${p.type}`).join(',');
  const anchorRefs = useMemo(() => {
    const m = new Map<string, React.RefObject<HTMLElement | null>>([[MONITOR_IN, barRef]]);
    for (const p of node.pins) {
      let ref = pinRefs.current.get(p.id);
      if (!ref) {
        ref = React.createRef<HTMLElement>();
        pinRefs.current.set(p.id, ref);
      }
      m.set(p.id, ref);
    }
    return m;
    // pinKey: the pins' ids and types
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinKey]);
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      ...node.pins.map(p => ({
        id: p.id,
        type: 'transmitter' as const,
        x: 1,
        y: 0.9,
        dataType: p.type,
        // A list pin's glyph is stacked
        ...portGlyph(p.type),
        description: { key: 'tools.bitsmixer.nodes.tree.pins.port' as TranslationKey },
        positionMode: 'anchor' as const,
        anchorId: p.id,
        anchorVerticalAlign: 'center' as const,
      })),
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
    // pinKey: the pins' ids and types
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pinKey]
  );
  return (
    <BmNodeFrame
      {...props}
      {...monitorHeader(node, t('tools.bitsmixer.nodes.tree.viewOnly'))}
      width={corner.width}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
      menu
    >
      <TreeMonitorView
        node={node}
        place="node"
        size={corner}
        barRef={barRef}
        pinAnchors={anchorRefs}
        corner={
          <CornerHandle
            title={t('tools.bitsmixer.nodes.tree.resize')}
            onMouseDown={corner.onResizeDown}
          />
        }
      />
    </BmNodeFrame>
  );
}

export const TreeMonitorNode = memo(TreeMonitorComponent);
