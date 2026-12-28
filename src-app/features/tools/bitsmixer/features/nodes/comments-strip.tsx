/**
 * A parser's Comments output (UI.md, "The Comments output"): its port's row says how
 * many comments the file has ("12 comments"), from the record's trailer (its root is an array of
 * them, so the count is its items less one). Asked again when the node's value key changes, as a
 * Query's count is.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { decodeTrailer, TRAILER_SIZE } from '@shared/tools/bitsmixer/record/record';
import { outputName } from '@shared/tools/bitsmixer/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { missingInput } from '@/bitsmixer/stores/ports';
import { useStop } from './use-wired-source';
import styles from './bm-node.module.scss';

/** The port of every parser's comments */
export const COMMENTS_PORT = 'comments';

type CommentsCount = { state: 'idle' | 'running' } | { state: 'value'; count: number };

/** The comments a parser node's Comments output holds; idle while it has no input */
export function useCommentsCount(nodeId: string, active: boolean): CommentsCount {
  const valueKey = useValueKey(nodeId);
  const [count, setCount] = useState<CommentsCount>({ state: 'idle' });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!active) {
      setCount({ state: 'idle' });
      return;
    }
    setCount(c => (c.state === 'value' ? c : { state: 'running' }));
    let gone = false;
    const cancels: (() => void)[] = [];
    const failed = (e: unknown) => {
      if (gone || !(e instanceof BmError)) return;
      if (e.code === 'engine-gone') {
        setTimeout(() => {
          if (!gone) setRetry(n => n + 1);
        }, 100);
        return;
      }
      // The parse failed: the node's strip says why
      if (e.code === 'op-error' || e.code === 'refused') setCount({ state: 'idle' });
    };
    void runtime.ensureClient().then(client => {
      if (gone) return;
      const first = client.request(nodeId, COMMENTS_PORT, 0, 1, { priority: 11 });
      cancels.push(() => first.cancel());
      first.result.then(w => {
        if (gone || w.size === null || w.size < TRAILER_SIZE) return;
        const tr = client.request(nodeId, COMMENTS_PORT, w.size - TRAILER_SIZE, TRAILER_SIZE, {
          priority: 11,
        });
        cancels.push(() => tr.cancel());
        tr.result.then(t => {
          if (gone) return;
          const trailer = decodeTrailer(t.bytes);
          if (trailer) setCount({ state: 'value', count: trailer.itemCount - 1 });
        }, failed);
      }, failed);
    });
    return () => {
      gone = true;
      for (const c of cancels) c();
    };
  }, [nodeId, active, valueKey, retry]);

  return count;
}

/** The Comments port's row: its name and its count, with the port's anchor */
export function CommentsStrip({
  nodeId,
  opId,
  idleText,
  ref,
}: {
  nodeId: string;
  opId: string;
  idleText?: string;
  ref?: React.Ref<HTMLDivElement>;
}) {
  const { t } = useTranslation();
  const active = useSheetStore(s => missingInput(s, nodeId) === null) && idleText === undefined;
  const count = useCommentsCount(nodeId, active);
  const stop = useStop(nodeId, COMMENTS_PORT);
  let text: React.ReactNode = idleText ?? t('tools.bitsmixer.types.record');
  if (count.state === 'value') {
    text = t('tools.bitsmixer.nodes.comments.count', {
      count: count.count,
      n: count.count.toLocaleString('en-US'),
    });
  } else if (count.state === 'running' && !stop) {
    text = '…';
  }
  return (
    <div
      ref={ref}
      data-node-canvas-port-row
      className={`${styles.outputRow} ${styles.namedRow}`}
      data-bm-comments-port={count.state === 'value' ? String(count.count) : count.state}
    >
      <span className={styles.stripName} data-bm-output-name>
        {outputName(opId, COMMENTS_PORT)}
      </span>
      <span className={idleText !== undefined ? styles.stripQuiet : styles.inputType}>{text}</span>
    </div>
  );
}
