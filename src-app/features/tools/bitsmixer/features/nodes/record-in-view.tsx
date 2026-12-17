import { HoverHint } from '@ui/controls/hint-tooltip';
/**
 * A `record` wired into a Hex or Text view (UI.md, "A record in a Hex or Text
 * view"). A record isn't text: its bytes are the text it was parsed from, then its index, and a
 * Query's or a record pin's record carries the whole source, so its bytes would mislead. The view
 * draws none: one quiet line says what the record is ("Parsed YAML: 214 items from 3.2 KiB of
 * text", a Query's "12 matches"), with the two ways to see it, a Tree view and Format JSON, each
 * added wired from the same output.
 *
 * `RecordChip` is a record's size chip wherever its size would show (the parser's strip, these
 * views' bars): its format and items ("YAML · 214 items", a Query's "12 matches"), the sizes on
 * hover ("3.2 KiB of text, 6.6 KiB in all").
 */

import cc from 'classcat';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { findFreeNear } from '@features/node-canvas/placement/placement';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { MONITOR_IN, type BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { NewNode } from '@/bitsmixer/stores/sheet-store';
import { estimatedSize } from '@/bitsmixer/stores/node-sizes';
import { formatSize } from '@shared/utils/format-size';
import { FORMAT } from '@shared/tools/bitsmixer/record/record';
import { formatName, type RecordFacts } from '@shared/tools/bitsmixer/record/record-facts';
import styles from './bm-node.module.scss';
import { NodeActionButton } from './node-action-button';

export const FORMAT_JSON_OP = 'format.json.format';
/** The room between the view and the new node */
const GAP = 60;

/** The chip's text and its hover, from the facts */
export function recordChipText(facts: RecordFacts): { text: string; hint: string } {
  const t = i18n.t.bind(i18n);
  const text =
    facts.matches !== null
      ? t('tools.bitsmixer.record.chipMatches', {
          count: facts.matches,
          n: facts.matches.toLocaleString('en-US'),
        })
      : t('tools.bitsmixer.record.chip', {
          count: facts.items,
          n: facts.items.toLocaleString('en-US'),
          // A built record isn't a JSON text parsed: it's a record
          format: facts.built
            ? t('tools.bitsmixer.nodes.tree.built.record')
            : formatName(facts.format, facts.dialect),
        });
  const hint = facts.built
    ? t('tools.bitsmixer.record.chipHintBuilt', { total: formatSize(facts.total) })
    : t('tools.bitsmixer.record.chipHint', {
        text: formatSize(facts.text),
        total: formatSize(facts.total),
      });
  return { text, hint };
}

/** The view's line, from the facts */
export function recordLineText(facts: RecordFacts): string {
  const t = i18n.t.bind(i18n);
  if (facts.matches !== null) {
    return t('tools.bitsmixer.record.matches', {
      count: facts.matches,
      n: facts.matches.toLocaleString('en-US'),
    });
  }
  if (facts.built) {
    return t('tools.bitsmixer.record.built', {
      count: facts.items,
      n: facts.items.toLocaleString('en-US'),
    });
  }
  return t('tools.bitsmixer.record.parsed', {
    count: facts.items,
    n: facts.items.toLocaleString('en-US'),
    format: formatName(facts.format, facts.dialect),
    size: formatSize(facts.text),
  });
}

/** A record's size chip: its format and items, the sizes on hover */
export function RecordChip({ facts, className }: { facts: RecordFacts; className: string }) {
  // Re-rendered with the language: the texts follow it
  useTranslation();
  const { text, hint } = recordChipText(facts);
  return (
    <span
      className={className}
      style={{ position: 'relative' }}
      data-bm-size
      data-bm-size-hint={hint}
    >
      {text}
      <HoverHint hint={() => hint} />
    </span>
  );
}

/**
 * Adds a Tree view or Format JSON beside the view `monitor`, wired from what the view is wired
 * from; the new node's id, or null when it couldn't
 */
export function addFromRecord(
  engine: Pick<NodeCanvasEngine, 'getNodeRect' | 'getContainerRect' | 'getViewport'> | null,
  monitor: string,
  kind: 'tree' | 'format',
  inputPort = MONITOR_IN
): string | null {
  const store = useSheetStore.getState();
  const from = store.edges.find(e => e.to.node === monitor && e.to.port === inputPort)?.from;
  const view = store.nodes.find(n => n.id === monitor);
  if (!from || !view) return null;
  const node: NewNode =
    kind === 'tree' ? { kind: 'monitor.tree' } : { kind: 'op', op: FORMAT_JSON_OP };
  const rectOf = (n: BmUiNode) =>
    engine?.getNodeRect(n.id) ?? { x: n.x, y: n.y, ...estimatedSize(n) };
  const size = estimatedSize(node);
  const at0 = rectOf(view);
  const rect = engine?.getContainerRect();
  const vp = engine?.getViewport();
  const within =
    rect && vp
      ? {
          left: -vp.x / vp.zoom,
          top: -vp.y / vp.zoom,
          right: (rect.width - vp.x) / vp.zoom,
          bottom: (rect.height - vp.y) / vp.zoom,
        }
      : undefined;
  const at = findFreeNear(
    size,
    store.nodes.map(rectOf),
    { x: Math.round(at0.x + at0.width + GAP), y: Math.round(at0.y) },
    { within }
  );
  const id = store.addNode(node, at);
  const port = kind === 'tree' ? MONITOR_IN : 'in';
  if (!useSheetStore.getState().connect(from, { node: id, port })) {
    useSheetStore.getState().removeNode(id);
    return null;
  }
  useSheetStore.getState().bringToFront(id);
  return id;
}

interface RecordInViewProps {
  facts: RecordFacts | null;
  height: number;
  /** While the facts are read */
  loading: string;
  onTree?: () => void;
  onFormat?: () => void;
}

/** The view's content for a record: its line and the two actions */
export function RecordInView({ facts, height, loading, onTree, onFormat }: RecordInViewProps) {
  const { t } = useTranslation();
  if (!facts) {
    return (
      <div className={styles.monitorEmpty} style={{ height }}>
        {loading}
      </div>
    );
  }
  const action = (label: string, hint: string, onClick: () => void, name: string) => (
    <NodeActionButton data-bm-record-action={name} hint={hint} onClick={onClick}>
      {label}
    </NodeActionButton>
  );
  return (
    <div
      className={cc([styles.monitorEmpty, styles.monitorRecord])}
      style={{ height }}
      data-bm-record-view
    >
      <span style={{ position: 'relative' }} data-bm-record-line>
        {recordLineText(facts)}
        <HoverHint hint={() => t('tools.bitsmixer.record.why')} />
      </span>
      {(onTree || onFormat) && (
        <span className={styles.monitorRecordActions}>
          {onTree &&
            action(
              t('tools.bitsmixer.record.tree'),
              t('tools.bitsmixer.record.treeHint'),
              onTree,
              'tree'
            )}
          {/* XML and HTML have no single JSON form: Format JSON refuses them */}
          {onFormat &&
            facts.format !== FORMAT.xml &&
            facts.format !== FORMAT.html &&
            action(
              t('tools.bitsmixer.record.format'),
              t('tools.bitsmixer.record.formatHint'),
              onFormat,
              'format'
            )}
        </span>
      )}
    </div>
  );
}
