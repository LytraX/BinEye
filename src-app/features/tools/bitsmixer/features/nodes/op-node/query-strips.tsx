/**
 * The Query node's own parts, its expression and its outputs' strips, and the strip of the matches of
 * the other ops that count them.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { outputName } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { usePortHead, useWiredSource } from '../use-wired-source';
import { ResultStrip } from '../result-strip';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { missingInput, wireIsEmpty } from '@/bitsmixer/stores/ports';
import { numberValueShown } from '@shared/tools/bitsmixer/value-text';
import { QueryField, countText } from '@/bitsmixer/features/query/query-field';
import { useQueryCount } from '@/bitsmixer/features/query/use-query-count';
import { QUERY_OP } from '@shared/tools/bitsmixer/record/record-facts';
import styles from '../bm-node.module.scss';

/**
 * The Query node's expression: its own field (features/query/query-field.tsx); wired,
 * the wire's text, not editable
 */
export function QueryExpression({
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
  const { result, value: wiredValue } = useWiredSource(nodeId, 'expression');
  const nothing = useSheetStore(s => wired && wireIsEmpty(s, { node: nodeId, port: 'expression' }));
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
      wiredEmpty={nothing || !!result?.error}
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
 * Query's outputs: the matches' strip says how many (the record's own bytes start with
 * the whole source, which would say nothing), and the count's row its number, each with its port
 */
export function QueryStrips({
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
export function MatchesStrip({
  nodeId,
  opId,
  port,
  first,
  name,
  idleText,
  note,
  ref,
}: {
  nodeId: string;
  opId: string;
  port: string;
  first: boolean;
  name?: string;
  idleText?: string;
  /** A note after the count (List archive's format found on Detect) */
  note?: React.ReactNode;
  ref?: React.Ref<HTMLDivElement>;
}) {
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
}
