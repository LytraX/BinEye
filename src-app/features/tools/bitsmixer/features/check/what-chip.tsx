/**
 * A Check row's *what*: an input or a property of it, a path in a tree in Query's own field.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Segmented } from '@ui/controls/segmented/segmented';
import { TextField } from '@ui/controls/text-field/text-field';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  rowNodeId,
  type CheckItemType,
  type CheckOperand,
  type CheckRow,
} from '@shared/tools/bitsmixer/projection/check';
import { QueryField } from '@/bitsmixer/features/query/query-field';
import { ChoiceChip } from './choice-chip';
import { operandWords, type Typing } from '@shared/tools/bitsmixer/check/check-words';
import { asTr } from '@shared/tools/bitsmixer/tr';
import styles from './check.module.scss';
import { operandChoices, operandOf, testsFor } from './operands';

const K = 'tools.bitsmixer.nodes.check';

export function WhatChip({
  check,
  row,
  typing,
  letters,
  openRequest,
  onRename,
}: {
  check: string;
  row: CheckRow;
  typing: Typing;
  letters: readonly string[];
  openRequest?: number;
  onRename: () => void;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const choices = operandChoices(t, letters, typing);
  const set = (what: CheckOperand) => {
    const tests = testsFor(what, typing);
    const patch: Partial<CheckRow> = { what };
    if (!tests.includes(row.test) && tests.length) patch.test = tests[0];
    useSheetStore.getState().updateCheckRow(check, row.id, patch);
  };
  const qid = rowNodeId(check, row.id, 'q');
  const srcEnd = useSheetStore(s => {
    const e = s.edges.find(x => x.to.node === check && x.to.port === row.what.input);
    return e ? engineEndOf(s, e.from) : null;
  });
  const input = useMemo(
    () => (srcEnd ? { node: srcEnd.node, port: srcEnd.port } : null),
    // the end's node and port
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [srcEnd?.node, srcEnd?.port]
  );
  return (
    <span
      data-node-control
      className={styles.chipWrap}
      onDoubleClick={e => (e.stopPropagation(), onRename())}
    >
      <ChoiceChip
        label={operandWords(t, row.what)}
        choices={choices}
        current={`${row.what.input}:${row.what.prop}`}
        onPick={v => set(operandOf(v, row.what))}
        hint={t(`${K}.what`)}
        tone="what"
        data={`what-${row.id}`}
        openRequest={openRequest}
        // A path, a match count or an item: its field is under the choices, so it stays open
        stayOpen={v => /:(path|matches|item)$/.test(v)}
      >
        {(row.what.prop === 'path' || row.what.prop === 'matches') && (
          <div className={styles.editor}>
            <QueryField
              nodeId={qid}
              value={row.what.path ?? ''}
              wiredText={null}
              active={!!input}
              bind={{
                input,
                label: t(`${K}.typed.pathLabel`),
                commit: text => set({ ...row.what, path: text }),
              }}
            />
            {row.what.prop === 'path' && (
              <Segmented<CheckItemType>
                options={(['text', 'number', 'bool', 'bytes'] as const).map(v => ({
                  value: v,
                  label: t(`${K}.itemTypes.${v}`),
                }))}
                value={row.what.itemType ?? 'text'}
                label={t(`${K}.itemTypeHint`)}
                onChange={v => set({ ...row.what, itemType: v })}
              />
            )}
          </div>
        )}
        {row.what.prop === 'item' && (
          <div className={styles.editor}>
            <TextField
              value={String(row.what.index ?? 0)}
              label={t(`${K}.typed.index`)}
              lines={false}
              check={v => (/^-?\d+$/.test(v.trim()) ? null : t(`${K}.typed.index`))}
              onChange={v => set({ ...row.what, index: Number(v.trim()) })}
            />
          </div>
        )}
      </ChoiceChip>
    </span>
  );
}
