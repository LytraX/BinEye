/**
 * The op node (bitsmixer-nodes.md 4.1): one kind for every op, drawn from its spec (2.2, decision
 * 5). Top to bottom: the input rows (each with its port and its type glyph at the left edge, and
 * the size of what's wired in), the parameter rows in the spec's order (the advanced ones folded
 * under More options), and the result strip with the output's port at its right edge. Texts are
 * the op's (texts.en.json); nothing here is op-specific.
 */
import React, { createRef, memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuChevronUp } from 'react-icons/lu';
import { UnknownNode } from '@features/node-canvas/nodes/unknown-node';
import type { ConnectionPointDefinition, PortGlyph } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { opText, opTitle, specOf, type OpSpec } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import type { OpNode as OpNodeModel } from '@/bitsmixer/stores/types';
import { usePortHead, useWiredSource } from './use-wired-source';
import { formatSize } from '@/bitsmixer/utils/format';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor } from './node-look';
import { ParamRow } from './param-row';
import { ResultStrip } from './result-strip';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { hidingLocks, rowsShown } from '@/bitsmixer/stores/param-rows';
import { paramShown } from '@shared/tools/bitsmixer/op-spec';
import { converterOf, flowOf, missingInput, outputTypeOf } from '@/bitsmixer/stores/ports';
import { convertedType, passesThrough } from '@/bitsmixer/stores/converters';
import { isList, itemOf, takesListWhole } from '@shared/tools/bitsmixer/list-types';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import { itemsWord } from '@/bitsmixer/features/lists/list-strip';
import { isScalar, numberValueShown } from '@/bitsmixer/utils/value-text';
import { ScalarSummary } from './scalar-value';
import { QueryField, countText } from '@/bitsmixer/features/query/query-field';
import { QUERY_OP, useQueryCount } from '@/bitsmixer/features/query/use-query-count';
import { themeColor } from '@shared/theme/theme';
import { passingPair } from '@/bitsmixer/stores/bypass';
import { useParseErrorHighlight } from '@/bitsmixer/features/tree/parse-error-highlight';
import { useItemErrorHighlight } from '@/bitsmixer/features/lists/list-sources';
import { useRecordFacts } from './record-facts';
import { RecordChip } from './record-in-view';
import { COMMENTS_PORT, CommentsStrip } from './comments-strip';
import { DetectedNote } from './detected-note';
import { ArchiveNote } from './archive-note';

const ARCHIVE_NOTE_OPS = new Set(['compress.archive.list', 'compress.archive.extract']);
import styles from './bm-node.module.scss';

const LINE = themeColor('tools.bitsmixer.nodes.line');

/** The op node's narrowest width */
export const OP_NODE_MIN_WIDTH = 300;

/**
 * A value type's glyph in its port's dot (4.1): `bytes` a filled square, `text` a hollow one (a ring
 * in the port's colour, the node's ground inside: task 118 fix 1), `record` the ring with a filled
 * square inside (a box of fields: task 120), `bool` a diamond
 */
export function glyphOf(type: string): PortGlyph | undefined {
  // A list (task 131): its item type's glyph, stacked (portGlyph)
  const item = itemOf(type);
  if (item) return glyphOf(item);
  if (type === 'bytes') return 'square';
  if (type === 'text') return 'hollowSquare';
  if (type === 'record') return 'framedSquare';
  if (type === 'bool') return 'diamond';
  return undefined;
}

/**
 * A port's glyph and whether it's stacked (task 131): a list wire's or a list port's (Join's,
 * Count's: its item type's glyph, a circle when it takes any), else its type's
 */
export function portGlyph(type: string, wholeList = false, items?: readonly string[]) {
  if (wholeList) {
    return { glyph: items?.length === 1 ? glyphOf(items[0]) : undefined, stacked: true };
  }
  return { glyph: glyphOf(type), stacked: itemOf(type) !== null };
}

/** A type's words on a row: "text", or a list's "list of texts" (task 131) */
export function typeWords(t: (k: string, v?: Record<string, unknown>) => string, type: string) {
  const item = itemOf(type);
  if (!item) return t(`tools.bitsmixer.types.${type}`);
  return t('tools.bitsmixer.types.listOf', { items: t(`tools.bitsmixer.types.plural.${item}`) });
}

/** The wired parameters' sources: `param → node`, as a stable string for the selector */
function wiredParams(edges: ReturnType<typeof useSheetStore.getState>['edges'], nodeId: string) {
  return edges
    .filter(e => e.to.node === nodeId)
    .map(e => `${e.to.port}=${e.from.node}`)
    .sort()
    .join('|');
}

/**
 * What's wired into an input, on its row after the port's type (from the wire's source: a pin's is
 * its hidden op's, `useWiredSource`, task 120 fix 2): a record's format and items, a number's or a
 * bool's value (task 131 fix 1), else the value's size. A list says its count in place of the
 * type's words ("list · 12 numbers", `InputType`). Each reads the wired output itself: another
 * output than the source's first (Query's Values, its Count) by its own window.
 */
function InputSize({ nodeId, port }: { nodeId: string; port: string }) {
  const { source, result, value } = useWiredSource(nodeId, port);
  // A record: its format and items, the sizes on hover (task 124 fix 1)
  const isRecord = source?.type === 'record';
  const isQuery = useSheetStore(s => {
    const n = source ? s.nodes.find(x => x.id === source.resultId) : undefined;
    return n?.kind === 'op' && n.op === QUERY_OP;
  });
  const facts = useRecordFacts(
    isRecord ? source.resultId : null,
    isRecord,
    isQuery,
    // Its own output (task 135 fix 1: Detect encoding's Candidates is its second)
    source && !source.first ? source.port : undefined
  );
  if (!source || !result || result.error) return null;
  if (isRecord) {
    return facts ? (
      <>
        <span className={styles.inputSize}>{' · '}</span>
        <RecordChip facts={facts} className={styles.inputSize} />
      </>
    ) : null;
  }
  if (!value) return null;
  if (isScalar(source.type)) {
    return value.head.length > 0 ? (
      <>
        <span className={styles.inputSize}>{' · '}</span>
        <ScalarSummary type={source.type} bytes={value.head} className={styles.inputScalar} />
      </>
    ) : null;
  }
  return (
    <span className={styles.inputSize}>
      {' · '}
      {value.size !== null ? formatSize(value.size) : `≥ ${formatSize(value.known)}`}
    </span>
  );
}

/**
 * An input row's type: the port's words ("text", "list of numbers"), or, with a list wired in, its
 * summary ("list · 12 numbers", task 131 fix 1: the count, never bytes) as the list's strip says
 */
function InputType({ nodeId, port, type }: { nodeId: string; port: string; type: string }) {
  const { t } = useTranslation();
  const { source, result } = useWiredSource(nodeId, port);
  const wiredList = !!source && isList(source.type) && !!result && !result.error;
  const list = useListFacts(
    source?.resultId ?? '',
    source && !source.first ? source.port : undefined,
    wiredList
  );
  if (wiredList && list.state === 'value') {
    const { info } = list.facts;
    return (
      <span data-bm-input-list={info.count}>
        {t('tools.bitsmixer.list.summary', { items: itemsWord(t, info.item, info.count) })}
      </span>
    );
  }
  return (
    <>
      {typeWords(t as never, type)}
      {!isList(type) && <InputSize nodeId={nodeId} port={port} />}
    </>
  );
}

/**
 * The Query node's expression (task 121): its own field (features/query/query-field.tsx); wired,
 * the wire's text, not editable
 */
function QueryExpression({
  nodeId,
  value,
  wired,
  labelRef,
}: {
  nodeId: string;
  value: BmParam | undefined;
  wired: boolean;
  labelRef: React.Ref<HTMLSpanElement>;
}) {
  const { value: wiredValue } = useWiredSource(nodeId, 'expression');
  // Bypassed (task 122): Query doesn't run, so its field asks no count
  const active = useSheetStore(
    s => missingInput(s, nodeId) === null && !isBypassed(s.nodes, nodeId)
  );
  // The wired output's own text (task 131 fix 1: another output than the source's first too)
  const wiredText = wired ? (wiredValue ? utf8.decode(wiredValue.head) : '') : null;
  return (
    <QueryField
      nodeId={nodeId}
      value={typeof value === 'string' ? value : ''}
      wiredText={wiredText}
      active={active}
      labelRef={labelRef}
    />
  );
}

const utf8 = new TextDecoder();

function isBypassed(nodes: ReturnType<typeof useSheetStore.getState>['nodes'], id: string) {
  const n = nodes.find(x => x.id === id);
  return n?.kind === 'op' && n.bypass === true;
}

/**
 * A bypassed node's pass-through line (task 122): a quiet curve in the wire's colour from its main
 * input's row at the left edge to its output's row at the right edge, under the rows, so the value
 * is seen going around. Measured from the rows' boxes, again when the node's size changes
 */
function PassLine({
  fromRef,
  toRef,
}: {
  fromRef: React.RefObject<HTMLElement | null> | undefined;
  toRef: React.RefObject<HTMLElement | null> | undefined;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [geo, setGeo] = useState<{ w: number; y1: number; y2: number } | null>(null);
  useLayoutEffect(() => {
    const box = svg.current?.parentElement;
    if (!box) return;
    const measure = () => {
      const from = fromRef?.current;
      const to = toRef?.current;
      if (!from || !to) return;
      const b = box.getBoundingClientRect();
      // The canvas's zoom scales the boxes; the line is drawn in the node's own pixels
      const scale = box.offsetWidth > 0 ? b.width / box.offsetWidth : 1;
      const mid = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return (r.top + r.height / 2 - b.top) / scale;
      };
      const next = { w: box.offsetWidth, y1: mid(from), y2: mid(to) };
      setGeo(g =>
        g && g.w === next.w && Math.abs(g.y1 - next.y1) < 0.5 && Math.abs(g.y2 - next.y2) < 0.5
          ? g
          : next
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [fromRef, toRef]);
  const d = geo
    ? `M 0 ${geo.y1} C ${geo.w * 0.42} ${geo.y1}, ${geo.w * 0.58} ${geo.y2}, ${geo.w} ${geo.y2}`
    : '';
  return (
    <svg ref={svg} className={styles.passLine} aria-hidden data-export="skip" data-bm-pass-line>
      {geo && (
        <path
          d={d}
          fill="none"
          stroke={LINE}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeOpacity={0.7}
        />
      )}
    </svg>
  );
}

/**
 * Query's outputs (task 121): the matches' strip says how many (the record's own bytes start with
 * the whole source, which would say nothing), and the count's row its number, each with its port
 */
function QueryStrips({
  nodeId,
  anchorRefs,
  bypassed,
}: {
  nodeId: string;
  anchorRefs: Map<string, React.RefObject<HTMLElement | null>>;
  bypassed: boolean;
}) {
  const { t } = useTranslation();
  if (bypassed) {
    // Bypassed (task 122): the record goes on whole, as any record's strip shows it; the count
    // gives no value
    return (
      <>
        <div
          ref={anchorRefs.get('count') as React.Ref<HTMLDivElement>}
          className={styles.outputRow}
          data-bm-query-count-port
        >
          <span className={styles.stripQuiet}>{t('tools.bitsmixer.bypass.noValue')}</span>
          <span className={styles.inputLabel}>{opText(QUERY_OP, 'ports.count.label')}</span>
        </div>
        <ResultStrip
          ref={anchorRefs.get('values') as React.Ref<HTMLDivElement>}
          nodeId={nodeId}
          opId={QUERY_OP}
          port="values"
          idleText={t('tools.bitsmixer.bypass.noValue')}
        />
        <ResultStrip
          ref={anchorRefs.get('out') as React.Ref<HTMLDivElement>}
          nodeId={nodeId}
          opId={QUERY_OP}
        />
      </>
    );
  }
  return <QueryStripsOn nodeId={nodeId} anchorRefs={anchorRefs} />;
}

function QueryStripsOn({
  nodeId,
  anchorRefs,
}: {
  nodeId: string;
  anchorRefs: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const { t } = useTranslation();
  const active = useSheetStore(s => missingInput(s, nodeId) === null);
  const count = useQueryCount(nodeId, active);
  const text = countText(t as never, count);
  return (
    <>
      <div
        ref={anchorRefs.get('count') as React.Ref<HTMLDivElement>}
        className={styles.outputRow}
        data-bm-query-count-port
      >
        <span className={styles.inputType}>
          {count.state === 'value'
            ? count.count.toLocaleString('en-US')
            : t('tools.bitsmixer.types.number')}
        </span>
        <span className={styles.inputLabel}>{opText(QUERY_OP, 'ports.count.label')}</span>
      </div>
      {/* Values (task 131): the matches as a list of the item type */}
      <ResultStrip
        ref={anchorRefs.get('values') as React.Ref<HTMLDivElement>}
        nodeId={nodeId}
        opId={QUERY_OP}
        port="values"
      />
      <ResultStrip
        ref={anchorRefs.get('out') as React.Ref<HTMLDivElement>}
        nodeId={nodeId}
        opId={QUERY_OP}
        summary={text || '…'}
      />
    </>
  );
}

/**
 * A record of matches beside a Count (task 132: Find all's and Find bytes' Matches): its strip says
 * how many, from the Count output's own value, as Query's does (the record's bytes start with the
 * whole input, which would say nothing)
 */
const MatchesStrip = React.forwardRef<
  HTMLDivElement,
  {
    nodeId: string;
    opId: string;
    port: string;
    first: boolean;
    idleText?: string;
    /** A note after the count (task 141 fix 1: List archive's format found on Detect) */
    note?: React.ReactNode;
  }
>(function MatchesStrip({ nodeId, opId, port, first, idleText, note }, ref) {
  const { t } = useTranslation();
  const result = useEngineStore(s => s.results[nodeId]);
  const ready = !!result && !result.error && result.state !== 'error';
  const count = usePortHead(ready ? nodeId : null, 'count');
  const n = count ? numberValueShown(count.head) : null;
  const summary =
    n !== null ? t('tools.bitsmixer.nodes.query.matches', { count: Number(n), n }) : undefined;
  return (
    <ResultStrip
      ref={ref}
      nodeId={nodeId}
      opId={opId}
      {...(first ? {} : { port })}
      {...(idleText !== undefined ? { idleText } : summary !== undefined ? { summary } : {})}
      {...(note ? { note } : {})}
    />
  );
});

function OpBody({
  node,
  spec,
  props,
}: {
  node: OpNodeModel;
  spec: OpSpec;
  props: BmNodeProps<OpNodeModel>;
}) {
  const { t } = useTranslation();
  // A parser's error at a byte: marked in the hex and text monitors on its input (task 124)
  useParseErrorHighlight(node.id, node.op);
  // An item's error in a run per item: its bytes marked in the views of its list's source (task 131)
  useItemErrorHighlight(node.id);
  const wiredKey = useSheetStore(s => wiredParams(s.edges, node.id));
  // The types its wires carry and its outputs give in this sheet (task 131): a list's glyph is
  // stacked; a list where it runs per item
  const typesKey = useSheetStore(s => {
    const flow = flowOf(s, node.id);
    const ins = s.edges
      .filter(e => e.to.node === node.id)
      .map(e => {
        // A wire's converter that runs (task 136): the port gets what it gives
        const carried = outputTypeOf(s, e.from);
        const conv = converterOf(s, e);
        return `${e.to.port}=${conv && !passesThrough(conv) ? convertedType(carried, conv.op) : carried}`;
      })
      .sort();
    const outs = Object.entries(flow.outputs).map(([k, v]) => `${k}=${v}`);
    return `${ins.join(',')}|${outs.join(',')}`;
  });
  const types = useMemo(() => {
    const [ins, outs] = typesKey.split('|');
    const parse = (x: string) =>
      new Map(x ? x.split(',').map(p => p.split('=') as [string, string]) : []);
    return { ins: parse(ins), outs: parse(outs) };
  }, [typesKey]);
  const wired = useMemo(
    () => new Map(wiredKey ? wiredKey.split('|').map(p => p.split('=') as [string, string]) : []),
    [wiredKey]
  );

  // The outputs drawn (task 139): one with visibleWhen while its parameter has the value (AES
  // encrypt's Tag, for GCM), and always while it's wired; an internal one never
  const wiredOutsKey = useSheetStore(s =>
    [...new Set(s.edges.filter(e => e.from.node === node.id).map(e => e.from.port))]
      .sort()
      .join('|')
  );
  const wiredOuts = useMemo(() => new Set(wiredOutsKey.split('|')), [wiredOutsKey]);
  const outputsShown = useMemo(() => {
    return spec.outputs.filter(
      p =>
        !p.internal && (!p.visibleWhen || wiredOuts.has(p.id) || paramShown(spec, p, node.params))
    );
  }, [spec, node.params, wiredOuts]);

  // The rows shown (task 133 fix 1): a wired parameter's row always, whatever hides it; and the
  // settings that would hide one, or a wired output (task 140), locked with their labels
  const shownKey = rowsShown(spec, node.params, wired).join('|');
  const shownIds = useMemo(() => new Set(shownKey.split('|')), [shownKey]);
  const locks = useMemo(() => hidingLocks(spec, wired, wiredOuts), [spec, wired, wiredOuts]);

  // One anchor per input row, per wirable parameter's row, and for the strip (the output)
  const anchorRefs = useMemo(() => {
    const refs = new Map<string, React.RefObject<HTMLElement | null>>();
    for (const p of spec.inputs) refs.set(p.id, createRef<HTMLDivElement>());
    for (const p of spec.params) if (p.port) refs.set(p.id, createRef<HTMLDivElement>());
    for (const p of spec.outputs) refs.set(p.id, createRef<HTMLDivElement>());
    return refs;
  }, [spec]);

  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(() => {
    const tip = (port: string): { key: TranslationKey } => ({
      key: `tools.bitsmixer.ops.${spec.id}.ports.${port}.tooltip` as TranslationKey,
    });
    return [
      ...spec.inputs.map(p => ({
        id: p.id,
        type: 'receiver' as const,
        x: 0,
        y: 0.2,
        dataType: p.type,
        ...portGlyph(types.ins.get(p.id) ?? p.type, takesListWhole(p), p.items),
        description: tip(p.id),
        positionMode: 'anchor' as const,
        anchorId: p.id,
        anchorVerticalAlign: 'center' as const,
      })),
      // A hidden row's port is hidden too (task 133 fix 1); a wired one's row is never hidden
      ...spec.params
        .filter(p => p.port && shownIds.has(p.id))
        .map(p => ({
          id: p.id,
          type: 'receiver' as const,
          x: 0,
          y: 0.5,
          dataType: p.port?.type,
          ...portGlyph(types.ins.get(p.id) ?? p.port?.type ?? 'bytes'),
          description: {
            key: `tools.bitsmixer.ops.${spec.id}.params.${p.id}.tooltip` as TranslationKey,
          },
          positionMode: 'anchor' as const,
          anchorId: p.id,
          anchorVerticalAlign: 'center' as const,
        })),
      // An internal output (task 134: Equal's Same for) is the page's own nodes' to read: no port;
      // one hidden by its parameter neither (task 139)
      ...outputsShown.map(p => ({
        id: p.id,
        type: 'transmitter' as const,
        x: 1,
        y: 0.9,
        dataType: p.type,
        ...portGlyph(types.outs.get(p.id) ?? p.type),
        description: tip(p.id),
        positionMode: 'anchor' as const,
        anchorId: p.id,
        anchorVerticalAlign: 'center' as const,
      })),
    ];
  }, [spec, types, shownIds, outputsShown]);

  const isQuery = spec.id === QUERY_OP;
  // List archive and Extract file on Detect (task 141 fix 1): the format found, on the first strip
  const archiveNote =
    ARCHIVE_NOTE_OPS.has(spec.id) && (node.params.format ?? 'detect') === 'detect' ? (
      <ArchiveNote nodeId={node.id} />
    ) : null;
  const visible = spec.params.filter(p => shownIds.has(p.id));
  const basic = visible.filter(p => !p.advanced);
  const advanced = visible.filter(p => p.advanced);
  const row = (p: (typeof visible)[number]) =>
    isQuery && p.id === 'expression' ? (
      <div key={p.id} data-bm-param={p.id}>
        <QueryExpression
          nodeId={node.id}
          value={node.params[p.id]}
          wired={wired.has(p.id)}
          labelRef={anchorRefs.get(p.id) as React.Ref<HTMLSpanElement>}
        />
      </div>
    ) : (
      <ParamRow
        key={p.id}
        ref={p.port ? (anchorRefs.get(p.id) as React.Ref<HTMLSpanElement>) : undefined}
        nodeId={node.id}
        opId={spec.id}
        param={p}
        value={node.params[p.id]}
        form={node.forms?.[p.id]}
        wiredFrom={wired.get(p.id) ?? null}
        lockedBy={locks.get(p.id) ?? null}
      />
    );

  // Bypassed (task 122): the pair the value goes through, drawn across; the other outputs give
  // no value
  const pair = passingPair(node);
  const bypassed = node.bypass === true;

  return (
    <BmNodeFrame
      {...props}
      title={opTitle(spec.id)}
      opId={spec.id}
      accent={categoryColor(spec.category)}
      minWidth={OP_NODE_MIN_WIDTH}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
      menu
      bypassed={bypassed}
      underlay={
        pair ? (
          <PassLine fromRef={anchorRefs.get(pair.from)} toRef={anchorRefs.get(pair.to)} />
        ) : undefined
      }
    >
      <div className={styles.body}>
        {spec.inputs.map(p => (
          <div
            key={p.id}
            ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
            className={styles.inputRow}
          >
            <span className={styles.inputLabel}>{opText(spec.id, `ports.${p.id}.label`)}</span>
            <span className={styles.inputType}>
              <InputType
                nodeId={node.id}
                port={p.id}
                type={
                  types.ins.get(p.id) ??
                  (p.type === 'list' ? `list<${p.items?.[0] ?? 'bytes'}>` : p.type)
                }
              />
            </span>
          </div>
        ))}
        {basic.map(row)}
        {advanced.length > 0 && (
          <button
            type="button"
            className={styles.moreOptions}
            onMouseDown={e => e.stopPropagation()}
            onClick={() => useSheetStore.getState().setAdvanced(node.id, !node.advanced)}
          >
            {node.advanced ? <LuChevronUp /> : <LuChevronDown />}
            {node.advanced
              ? t('tools.bitsmixer.nodes.fewerOptions')
              : t('tools.bitsmixer.nodes.moreOptions')}
          </button>
        )}
        {node.advanced && advanced.map(row)}
      </div>
      {isQuery ? (
        <QueryStrips nodeId={node.id} anchorRefs={anchorRefs} bypassed={pair !== null} />
      ) : (
        outputsShown.map(p =>
          // A parser's comments (task 127): their count on the port's row
          p.id === COMMENTS_PORT && p.type === 'record' ? (
            <CommentsStrip
              key={p.id}
              ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
              nodeId={node.id}
              opId={spec.id}
              {...(pair ? { idleText: t('tools.bitsmixer.bypass.noValue') } : {})}
            />
          ) : p.type === 'record' &&
            // The first record output is the matches the Count counts: List archive's Archive
            // output (task 147), a second record, is one object of its own
            p.id === spec.outputs.find(o => o.type === 'record')?.id &&
            spec.outputs.some(o => o.id === 'count' && o.type === 'number') ? (
            <MatchesStrip
              key={p.id}
              ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
              nodeId={node.id}
              opId={spec.id}
              port={p.id}
              first={p.id === spec.outputs[0].id}
              // List archive on Detect (task 141 fix 1): the format found, on its first strip
              {...(p.id === spec.outputs[0].id && archiveNote ? { note: archiveNote } : {})}
              {...(pair && p.id !== pair.to
                ? { idleText: t('tools.bitsmixer.bypass.noValue') }
                : {})}
            />
          ) : (
            <ResultStrip
              key={p.id}
              ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
              nodeId={node.id}
              opId={spec.id}
              // Each output its own value (task 132): another output than the first is read by
              // its own window (Find all's Values and Count, Find bytes' Matches)
              {...(p.id !== spec.outputs[0].id ? { port: p.id } : {})}
              {...(pair && p.id !== pair.to
                ? { idleText: t('tools.bitsmixer.bypass.noValue') }
                : {})}
              // Decode text on Detect (task 135): the encoding it picked
              {...(spec.id === 'text.encoding.decode' && node.params.encoding === 'detect'
                ? { note: <DetectedNote nodeId={node.id} /> }
                : {})}
              // List archive and Extract file on Detect (task 141 fix 1): the format found
              {...(p.id === spec.outputs[0].id && archiveNote ? { note: archiveNote } : {})}
            />
          )
        )
      )}
    </BmNodeFrame>
  );
}

function OpNodeComponent(props: BmNodeProps<OpNodeModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const spec = specOf(node.op);
  if (!spec) {
    // An op this build doesn't know: an opaque frame, kept as it is (D7)
    return (
      <UnknownNode
        {...props}
        kindName={node.op}
        text={t('tools.bitsmixer.nodes.unknownOp', { op: node.op })}
      />
    );
  }
  return <OpBody node={node} spec={spec} props={props} />;
}

export const OpNode = memo(OpNodeComponent);
