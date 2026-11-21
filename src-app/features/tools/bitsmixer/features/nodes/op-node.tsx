/**
 * The op node (bitsmixer-nodes.md 4.1): one kind for every op, drawn from its spec (2.2, decision
 * 5). Top to bottom: the input rows (each with its port and its type glyph at the left edge, and
 * the size of what's wired in), the parameter rows in the spec's order (the advanced ones folded
 * under More options), and the result strip with the output's port at its right edge. Texts are
 * the op's (texts.en.json); nothing here is op-specific.
 */
import React, { createRef, memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuChevronUp } from 'react-icons/lu';
import { UnknownNode } from '@features/node-canvas/nodes/unknown-node';
import type { ConnectionPointDefinition, PortGlyph } from '@features/node-canvas/geometry/ports';
import type { TranslationKey } from '@i18n';
import { opText, opTitle, specOf, type OpSpec } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { OpNode as OpNodeModel } from '@/bitsmixer/stores/types';
import { useWiredSource } from './use-wired-source';
import { formatSize } from '@/bitsmixer/utils/format';
import { BmNodeFrame, type BmNodeProps } from './bm-node-frame';
import { categoryColor } from './node-look';
import { ParamRow } from './param-row';
import { ResultStrip } from './result-strip';
import type { BmParam } from '@shared/bitsmixer/client/types';
import { missingInput } from '@/bitsmixer/stores/ports';
import { QueryField, countText } from '@/bitsmixer/features/query/query-field';
import { QUERY_OP, useQueryCount } from '@/bitsmixer/features/query/use-query-count';
import styles from './bm-node.module.scss';

/** The op node's narrowest width */
export const OP_NODE_MIN_WIDTH = 300;

/**
 * A value type's glyph in its port's dot (4.1): `bytes` a filled square, `text` a hollow one (a ring
 * in the port's colour, the node's ground inside: task 118 fix 1), `record` the ring with a filled
 * square inside (a box of fields: task 120), `bool` a diamond
 */
export function glyphOf(type: string): PortGlyph | undefined {
  if (type === 'bytes') return 'square';
  if (type === 'text') return 'hollowSquare';
  if (type === 'record') return 'framedSquare';
  if (type === 'bool') return 'diamond';
  return undefined;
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
 * The size of what's wired into an input, from the wire's source result (a pin's is its hidden
 * op's: `useWiredSource`, task 120 fix 2)
 */
function InputSize({ nodeId, port }: { nodeId: string; port: string }) {
  const { source, result } = useWiredSource(nodeId, port);
  if (!source || !result || result.error) return null;
  return (
    <span className={styles.inputSize}>
      {' · '}
      {result.size !== null ? formatSize(result.size) : `≥ ${formatSize(result.known)}`}
    </span>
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
}: {
  nodeId: string;
  value: BmParam | undefined;
  wired: boolean;
}) {
  const { result } = useWiredSource(nodeId, 'expression');
  const active = useSheetStore(s => missingInput(s, nodeId) === null);
  const wiredText = wired ? (result && !result.error ? utf8.decode(result.head) : '') : null;
  return (
    <QueryField
      nodeId={nodeId}
      value={typeof value === 'string' ? value : '$'}
      wiredText={wiredText}
      active={active}
    />
  );
}

const utf8 = new TextDecoder();

/**
 * Query's outputs (task 121): the matches' strip says how many (the record's own bytes start with
 * the whole source, which would say nothing), and the count's row its number, each with its port
 */
function QueryStrips({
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
      <ResultStrip
        ref={anchorRefs.get('out') as React.Ref<HTMLDivElement>}
        nodeId={nodeId}
        opId={QUERY_OP}
        summary={text || '…'}
      />
    </>
  );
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
  const wiredKey = useSheetStore(s => wiredParams(s.edges, node.id));
  const wired = useMemo(
    () => new Map(wiredKey ? wiredKey.split('|').map(p => p.split('=') as [string, string]) : []),
    [wiredKey]
  );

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
        glyph: glyphOf(p.type),
        description: tip(p.id),
        positionMode: 'anchor' as const,
        anchorId: p.id,
        anchorVerticalAlign: 'center' as const,
      })),
      ...spec.params
        .filter(p => p.port)
        .map(p => ({
          id: p.id,
          type: 'receiver' as const,
          x: 0,
          y: 0.5,
          dataType: p.port?.type,
          glyph: glyphOf(p.port?.type ?? 'bytes'),
          hollow: !wired.has(p.id),
          description: {
            key: `tools.bitsmixer.ops.${spec.id}.params.${p.id}.tooltip` as TranslationKey,
          },
          positionMode: 'anchor' as const,
          anchorId: p.id,
          anchorVerticalAlign: 'center' as const,
        })),
      ...spec.outputs.map(p => ({
        id: p.id,
        type: 'transmitter' as const,
        x: 1,
        y: 0.9,
        dataType: p.type,
        glyph: glyphOf(p.type),
        description: tip(p.id),
        positionMode: 'anchor' as const,
        anchorId: p.id,
        anchorVerticalAlign: 'center' as const,
      })),
    ];
  }, [spec, wired]);

  const isQuery = spec.id === QUERY_OP;
  const visible = spec.params.filter(
    p => !p.visibleWhen || node.params[p.visibleWhen.param] === p.visibleWhen.equals
  );
  const basic = visible.filter(p => !p.advanced);
  const advanced = visible.filter(p => p.advanced);
  const row = (p: (typeof visible)[number]) =>
    isQuery && p.id === 'expression' ? (
      <div key={p.id} ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}>
        <QueryExpression nodeId={node.id} value={node.params[p.id]} wired={wired.has(p.id)} />
      </div>
    ) : (
      <ParamRow
        key={p.id}
        ref={p.port ? (anchorRefs.get(p.id) as React.Ref<HTMLDivElement>) : undefined}
        nodeId={node.id}
        opId={spec.id}
        param={p}
        value={node.params[p.id]}
        form={node.forms?.[p.id]}
        wiredFrom={wired.get(p.id) ?? null}
      />
    );

  return (
    <BmNodeFrame
      {...props}
      title={opTitle(spec.id)}
      opId={spec.id}
      accent={categoryColor(spec.category)}
      minWidth={OP_NODE_MIN_WIDTH}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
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
              {t(`tools.bitsmixer.types.${p.type}`)}
              <InputSize nodeId={node.id} port={p.id} />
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
        <QueryStrips nodeId={node.id} anchorRefs={anchorRefs} />
      ) : (
        spec.outputs.map(p => (
          <ResultStrip
            key={p.id}
            ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
            nodeId={node.id}
            opId={spec.id}
          />
        ))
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
