/**
 * The op node (bitsmixer-nodes.md 4.1): one kind for every op, drawn from its spec (2.2, decision
 * 5). Top to bottom: the input rows (each with its port and its type glyph at the left edge, and
 * the size of what's wired in), the parameter rows in the spec's order (the advanced ones folded
 * under More options), and the result strip with the output's port at its right edge. Texts are
 * the op's (texts.en.json); nothing here is op-specific.
 */
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import React, { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NodeFold } from './node-fold';
import { UnknownNode } from '@features/node-canvas/nodes/unknown-node';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { opText, opTitle, outputName, specOf } from '@/bitsmixer/engine/ops';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import type { OpNode as OpNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import { usePortHead, useWiredSource } from './use-wired-source';
import { formatSize } from '@/bitsmixer/utils/format';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor } from './node-look';
import { ParamRow } from './param-row';
import { ResultStrip } from './result-strip';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { nodePoint, usePortAnchors, useNodePortWiring, useVisiblePortRows } from './node-ports';
import { missingInput } from '@/bitsmixer/stores/ports';
import { isList, takesListWhole } from '@shared/tools/bitsmixer/list-types';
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
import { typeWords } from './type-words';
import { NoSlotsNote, TemplateSlotRow, WireNotice } from './template-slots';
import { TemplateField } from './template-editor';
import {
  nodeSpec,
  TEMPLATE_OP,
  templatePortId,
  templateRules,
  templateSlotOf,
  templateSyntaxOf,
  templateTextOf,
} from '@shared/tools/bitsmixer/projection/template';
import { slotWord, type SlotSyntax } from '@shared/tools/bitsmixer/projection/text-slots';
import { templateRemovedWires } from '@/bitsmixer/stores/template-edits';
import { TEMPLATE_DEFAULT_SIZE, TEMPLATE_MIN_SIZE } from '@/bitsmixer/stores/node-sizes';
import { useCornerResize } from './use-corner-resize';

import { useChainValues, useShownDefinition, withChainValues } from './promote-menu';
import { outputsShownOf } from '@/bitsmixer/stores/param-rows';
import { promotionOf } from '@/bitsmixer/stores/chain-actions';
import styles from './bm-node.module.scss';

const ARCHIVE_NOTE_OPS = new Set(['compress.archive.list', 'compress.archive.extract']);

const LINE = themeColor('tools.bitsmixer.nodes.line');

/** The op node's narrowest width */
export const OP_NODE_MIN_WIDTH = 300;

/**
 * What's wired into an input, on its row after the port's type (from the wire's source: a pin's is
 * its hidden op's, `useWiredSource`): a record's format and items, a number's or a
 * bool's value, else the value's size. A list says its count in place of the
 * type's words ("list · 12 numbers", `InputType`). Each reads the wired output itself: another
 * output than the source's first (Query's Values, its Count) by its own window.
 */
function InputSize({ nodeId, port }: { nodeId: string; port: string }) {
  const { source, result, value } = useWiredSource(nodeId, port);
  // A record: its format and items, the sizes on hover
  const isRecord = source?.type === 'record';
  const isQuery = useSheetStore(s => {
    const n = source ? s.nodes.find(x => x.id === source.resultId) : undefined;
    return n?.kind === 'op' && n.op === QUERY_OP;
  });
  const facts = useRecordFacts(
    isRecord ? source.resultId : null,
    isRecord,
    isQuery,
    // Its own output (Detect encoding's Candidates is its second)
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
 * summary ("list · 12 numbers": the count, never bytes) as the list's strip says
 */
export function InputType({ nodeId, port, type }: { nodeId: string; port: string; type: string }) {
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
 * The Query node's expression: its own field (features/query/query-field.tsx); wired,
 * the wire's text, not editable
 */
function QueryExpression({
  nodeId,
  value,
  wired,
  readOnly,
  labelRef,
}: {
  nodeId: string;
  value: BmParam | undefined;
  wired: boolean;
  /** Shown on the chain and opened from an instance: the instance's value, set on the chain */
  readOnly: boolean;
  labelRef: React.Ref<HTMLSpanElement>;
}) {
  const { value: wiredValue } = useWiredSource(nodeId, 'expression');
  // Bypassed: Query doesn't run, so its field asks no count
  const active = useSheetStore(
    s => missingInput(s, nodeId) === null && !isBypassed(s.nodes, nodeId)
  );
  // The wired output's own text (another output than the source's first too)
  const wiredText = wired ? (wiredValue ? utf8.decode(wiredValue.head) : '') : null;
  return (
    <QueryField
      nodeId={nodeId}
      value={typeof value === 'string' ? value : ''}
      wiredText={wiredText}
      active={active}
      labelRef={labelRef}
      readOnly={readOnly}
    />
  );
}

const utf8 = new TextDecoder();

function isBypassed(nodes: ReturnType<typeof useSheetStore.getState>['nodes'], id: string) {
  const n = nodes.find(x => x.id === id);
  return n?.kind === 'op' && n.bypass === true;
}

/**
 * A bypassed node's pass-through line: a quiet curve in the wire's colour from its main
 * input's row at the left edge to its output's row at the right edge, under the rows, so the value
 * is seen going around. Measured from the rows' boxes, again when the node's size changes
 */
export function PassLine({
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
 * Query's outputs: the matches' strip says how many (the record's own bytes start with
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
    // Bypassed: the record goes on whole, as any record's strip shows it; the count
    // gives no value
    return (
      <>
        <div
          ref={anchorRefs.get('count') as React.Ref<HTMLDivElement>}
          data-node-canvas-port-row
          className={`${styles.outputRow} ${styles.namedRow}`}
          data-bm-query-count-port
        >
          <span className={styles.stripName} data-bm-output-name>
            {outputName(QUERY_OP, 'count')}
          </span>
          <span className={styles.stripQuiet}>{t('tools.bitsmixer.bypass.noValue')}</span>
        </div>
        <ResultStrip
          ref={anchorRefs.get('values') as React.Ref<HTMLDivElement>}
          nodeId={nodeId}
          opId={QUERY_OP}
          port="values"
          name={outputName(QUERY_OP, 'values')}
          idleText={t('tools.bitsmixer.bypass.noValue')}
        />
        <ResultStrip
          ref={anchorRefs.get('out') as React.Ref<HTMLDivElement>}
          nodeId={nodeId}
          opId={QUERY_OP}
          name={outputName(QUERY_OP, 'out')}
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
        data-node-canvas-port-row
        className={`${styles.outputRow} ${styles.namedRow}`}
        data-bm-query-count-port
      >
        <span className={styles.stripName} data-bm-output-name>
          {outputName(QUERY_OP, 'count')}
        </span>
        <span className={styles.inputType}>
          {count.state === 'value'
            ? count.count.toLocaleString('en-US')
            : t('tools.bitsmixer.types.number')}
        </span>
      </div>
      {/* Values: the matches as a list of the item type */}
      <ResultStrip
        ref={anchorRefs.get('values') as React.Ref<HTMLDivElement>}
        nodeId={nodeId}
        opId={QUERY_OP}
        port="values"
        name={outputName(QUERY_OP, 'values')}
      />
      <ResultStrip
        ref={anchorRefs.get('out') as React.Ref<HTMLDivElement>}
        nodeId={nodeId}
        opId={QUERY_OP}
        name={outputName(QUERY_OP, 'out')}
        summary={text || '…'}
      />
    </>
  );
}

/**
 * A record of matches beside a Count (Find all's and Find bytes' Matches): its strip says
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
    name?: string;
    idleText?: string;
    /** A note after the count (List archive's format found on Detect) */
    note?: React.ReactNode;
  }
>(function MatchesStrip({ nodeId, opId, port, first, name, idleText, note }, ref) {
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
      name={name}
      {...(first ? {} : { port })}
      {...(idleText !== undefined ? { idleText } : summary !== undefined ? { summary } : {})}
      {...(note ? { note } : {})}
    />
  );
});

/** Template's slots: a row each, its port at the left edge; a note while there are none */
function TemplateSlots({
  nodeId,
  params,
  syntax,
  types,
  anchorRefs,
}: {
  nodeId: string;
  params: Readonly<Record<string, BmParam>>;
  syntax: SlotSyntax;
  types: ReadonlyMap<string, string>;
  anchorRefs: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const rules = useMemo(() => templateRules(params), [params]);
  if (!rules.length) return <NoSlotsNote syntax={syntax} />;
  return (
    <>
      {rules.map(rule => {
        const port = templatePortId(rule.name);
        return (
          <TemplateSlotRow
            key={rule.name}
            nodeId={nodeId}
            rule={rule}
            syntax={syntax}
            wiredType={types.get(port)}
            labelRef={anchorRefs.get(port) as React.Ref<HTMLSpanElement>}
            typeView={<InputType nodeId={nodeId} port={port} type={types.get(port) ?? 'any'} />}
          />
        );
      })}
    </>
  );
}

/** The wires the last edit of the template took away, until the next edit */
function TemplateWiresNotice({ params }: { params: object }) {
  const { t } = useTranslation();
  const removed = templateRemovedWires.get(params);
  return removed ? (
    <WireNotice text={t('tools.bitsmixer.nodes.template.wiresRemoved', { count: removed })} />
  ) : null;
}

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
  // A parser's error at a byte: marked in the hex and text monitors on its input
  useParseErrorHighlight(node.id, node.op);
  // An item's error in a run per item: its bytes marked in the views of its list's source
  useItemErrorHighlight(node.id);
  const { wired, wiredOuts, types } = useNodePortWiring(node.id);

  // The outputs drawn: one with visibleWhen while its parameter has the value (AES
  // encrypt's Tag, for GCM), and always while it's wired; an internal one never
  // A definition may leave a parameter at its default unsaved (a built-in chain's): shown as it.
  // Opened from an instance, a shown row's value is the instance's own where it sets one: the
  // rows, the outputs and the fields follow what the engine computes there
  const chainValues = useChainValues(node.id);
  const { params: shownParams, forms: shownForms } = useMemo(
    () => withChainValues({ ...defaultParams(spec), ...node.params }, node.forms, chainValues),
    [spec, node.params, node.forms, chainValues]
  );
  const outputsShown = useMemo(
    () => outputsShownOf(spec, shownParams, wiredOuts),
    [spec, shownParams, wiredOuts]
  );

  const { locks, shownIds } = useVisiblePortRows(spec, shownParams, wired, wiredOuts);
  // Inside a chain's definition: its rows can be shown on the chain (promote-menu.tsx)
  const definition = useShownDefinition();

  // Template's inputs are its slots, by name (projection/template.ts)
  const isTemplate = spec.id === TEMPLATE_OP;
  const syntax = templateSyntaxOf(shownParams);
  // The Template's corner: its width and its editor's height
  const corner = useCornerResize(
    node.id,
    {
      width: node.width ?? TEMPLATE_DEFAULT_SIZE.width,
      height: node.height ?? TEMPLATE_DEFAULT_SIZE.height,
    },
    TEMPLATE_MIN_SIZE
  );
  const inputs = nodeSpec(spec, shownParams).inputs;
  const anchorIds = useMemo(
    () => [
      ...inputs.map(p => p.id),
      ...spec.params.filter(p => p.port).map(p => p.id),
      ...spec.outputs.map(p => p.id),
    ],
    [spec, inputs]
  );
  const anchorRefs = usePortAnchors(anchorIds);
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(() => {
    const tip = (port: string): { key: TranslationKey } => ({
      key: `tools.bitsmixer.ops.${spec.id}.ports.${port}.tooltip` as TranslationKey,
    });
    return [
      ...inputs.map(p =>
        isTemplate
          ? // A slot takes any value: its glyph is its wire's type
            nodePoint(p.id, 'receiver', 0.2, 'any', types.ins.get(p.id), {
              key: 'tools.bitsmixer.nodes.template.slot',
              values: { slot: slotWord(templateSlotOf(p.id) ?? p.id, syntax) },
            })
          : nodePoint(
              p.id,
              'receiver',
              0.2,
              p.type,
              types.ins.get(p.id),
              tip(p.id),
              true,
              takesListWhole(p),
              p.items
            )
      ),
      ...spec.params
        .filter(p => p.port && shownIds.has(p.id))
        .map(p =>
          nodePoint(
            p.id,
            'receiver',
            0.5,
            p.port?.type,
            types.ins.get(p.id),
            {
              key: `tools.bitsmixer.ops.${spec.id}.params.${p.id}.tooltip` as TranslationKey,
            },
            true,
            !!p.port && takesListWhole(p.port)
          )
        ),
      ...outputsShown.map(p =>
        nodePoint(p.id, 'transmitter', 0.9, p.type, types.outs.get(p.id), tip(p.id))
      ),
    ];
  }, [spec, inputs, isTemplate, syntax, types, shownIds, outputsShown]);

  const isQuery = spec.id === QUERY_OP;
  // A node drawing two or more outputs names each; one alone says only its value
  const nameOf = (port: string) =>
    outputsShown.length > 1 ? outputName(spec.id, port) : undefined;
  // List archive and Extract file on Detect: the format found, on the first strip
  const archiveNote =
    ARCHIVE_NOTE_OPS.has(spec.id) && (shownParams.format ?? 'detect') === 'detect' ? (
      <ArchiveNote nodeId={node.id} />
    ) : null;
  // The Template's text and syntax are its editor, not rows
  const visible = spec.params.filter(
    p => shownIds.has(p.id) && !(isTemplate && (p.id === 'template' || p.id === 'syntax'))
  );
  const basic = visible.filter(p => !p.advanced);
  const advanced = visible.filter(p => p.advanced);
  const row = (p: (typeof visible)[number]) =>
    isQuery && p.id === 'expression' ? (
      <div key={p.id} data-bm-param={p.id} data-node-canvas-port-row>
        <QueryExpression
          nodeId={node.id}
          value={shownParams[p.id]}
          wired={wired.has(p.id)}
          readOnly={chainValues.has(p.id)}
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
        value={shownParams[p.id]}
        form={shownForms?.[p.id]}
        wiredFrom={wired.get(p.id) ?? null}
        lockedBy={locks.get(p.id) ?? null}
        promotable={definition ? node : undefined}
        promotedAs={promotionOf(definition ?? undefined, node.id, p.id)?.name}
        onChain={
          chainValues.has(p.id) ? (chainValues.get(p.id)?.wired ? 'wired' : 'value') : undefined
        }
      />
    );

  // Bypassed: the pair the value goes through, drawn across; the other outputs give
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
      {...(isTemplate ? { width: corner.width } : {})}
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
        {isTemplate && (
          <TemplateSlots
            nodeId={node.id}
            params={shownParams}
            syntax={syntax}
            types={types.ins}
            anchorRefs={anchorRefs}
          />
        )}
        {!isTemplate &&
          spec.inputs.map(p => (
            <div
              key={p.id}
              ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
              className={styles.inputRow}
              data-node-canvas-port-row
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
        {isTemplate && <TemplateWiresNotice params={node.params} />}
        {isTemplate && (
          <TemplateField
            nodeId={node.id}
            value={templateTextOf(shownParams)}
            syntax={syntax}
            height={corner.height}
            {...(definition ? { promotable: node } : {})}
          />
        )}
        {advanced.length > 0 && (
          <NodeFold
            open={!!node.advanced}
            label={t(
              node.advanced
                ? 'tools.bitsmixer.nodes.fewerOptions'
                : 'tools.bitsmixer.nodes.moreOptions'
            )}
            onToggle={() => useSheetStore.getState().setAdvanced(node.id, !node.advanced)}
          />
        )}
        {node.advanced && advanced.map(row)}
      </div>
      {isQuery ? (
        <QueryStrips nodeId={node.id} anchorRefs={anchorRefs} bypassed={pair !== null} />
      ) : (
        outputsShown.map(p =>
          // A parser's comments: their count on the port's row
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
            // output, a second record, is one object of its own
            p.id === spec.outputs.find(o => o.type === 'record')?.id &&
            spec.outputs.some(o => o.id === 'count' && o.type === 'number') ? (
            <MatchesStrip
              key={p.id}
              ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
              nodeId={node.id}
              opId={spec.id}
              port={p.id}
              name={nameOf(p.id)}
              first={p.id === spec.outputs[0].id}
              // List archive on Detect: the format found, on its first strip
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
              name={nameOf(p.id)}
              // Each output its own value: another output than the first is read by
              // its own window (Find all's Values and Count, Find bytes' Matches)
              {...(p.id !== spec.outputs[0].id ? { port: p.id } : {})}
              {...(p.previewSummary ? { previewSummary: p.previewSummary } : {})}
              {...(pair && p.id !== pair.to
                ? { idleText: t('tools.bitsmixer.bypass.noValue') }
                : {})}
              // Decode text on Detect: the encoding it picked
              {...(spec.id === 'text.encoding.decode' && node.params.encoding === 'detect'
                ? { note: <DetectedNote nodeId={node.id} /> }
                : {})}
              // List archive and Extract file on Detect: the format found
              {...(p.id === spec.outputs[0].id && archiveNote ? { note: archiveNote } : {})}
              // JWT Decode's claims are read, never checked
              {...(spec.id === 'token.jwt.decode' && p.id === 'payload'
                ? {
                    note: (
                      <span
                        className={styles.stripNote}
                        title={t('tools.bitsmixer.nodes.unverified.hint')}
                      >
                        {t('tools.bitsmixer.nodes.unverified.note')}
                      </span>
                    ),
                  }
                : {})}
            />
          )
        )
      )}
      {isTemplate && (
        <span
          className={styles.resize}
          title={t('tools.bitsmixer.nodes.input.resize')}
          onMouseDown={corner.onResizeDown}
          data-bm-template-resize
        />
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
