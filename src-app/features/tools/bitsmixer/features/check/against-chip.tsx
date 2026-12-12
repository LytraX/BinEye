/**
 * A Check row's *against*: a value typed, or another input.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import Checkbox from '@mui/joy/Checkbox';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { Segmented } from '@ui/controls/segmented/segmented';
import { TextField } from '@ui/controls/text-field/text-field';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  againstType,
  asUtf8,
  caseFold,
  rowNodeId,
  typedBytesHex,
  type CheckRow,
} from '@shared/tools/bitsmixer/projection/check';
import { QueryField } from '@/bitsmixer/features/query/query-field';
import { ChoiceChip } from './choice-chip';
import { operandWords, typedWords, type Typing } from './check-words';
import { asTr } from '@/bitsmixer/utils/tr';
import styles from './check.module.scss';
import { againstChoices, againstOperand, defaultAgainst } from './operands';
import { TypedEditor } from './typed-editor';

const K = 'tools.bitsmixer.nodes.check';

const KINDS = [
  'string',
  'number',
  'bool',
  'null',
  'object',
  'array',
  'element',
  'attribute',
  'text',
  'comment',
];

export function AgainstChip({
  check,
  row,
  subject,
  leftType,
  typing,
  letters,
  update,
}: {
  check: string;
  row: CheckRow;
  subject: string | undefined;
  leftType: string | undefined;
  typing: Typing;
  letters: readonly string[];
  update: (p: Partial<CheckRow>) => void;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  void leftType;
  const a = row.against ?? { kind: 'typed' as const, text: '' };
  // The record an against path runs on (its letter's wire, as the engine has it)
  const rightLetter = a.kind === 'input' ? a.operand.input : null;
  const rightEnd = useSheetStore(s => {
    const e = rightLetter
      ? s.edges.find(x => x.to.node === check && x.to.port === rightLetter)
      : undefined;
    const end = e && engineEndOf(s, e.from);
    return end ? `${end.node}.${end.port}` : null;
  });
  const rightInput = useMemo(() => {
    if (!rightEnd) return null;
    const dot = rightEnd.lastIndexOf('.');
    return { node: rightEnd.slice(0, dot), port: rightEnd.slice(dot + 1) };
  }, [rightEnd]);
  const typed = a.kind === 'typed' ? a : { kind: 'typed' as const, text: '' };
  const setTyped = (patch: Partial<typeof typed>) =>
    update({ against: { ...typed, ...patch, kind: 'typed' } });

  // is of type: a kind, picked
  if (row.test === 'ofType') {
    return (
      <ChoiceChip<string>
        label={typed.text || t(`${K}.typed.empty`)}
        choices={KINDS.map(k => ({ value: k, label: t(`${K}.kinds.${k}`) }))}
        current={typed.text || null}
        onPick={k => setTyped({ text: k })}
        hint={t(`${K}.against`)}
        tone={typed.text ? 'value' : 'bad'}
        data={`against-${row.id}`}
      />
    );
  }
  const inputChoices = againstChoices(t, row, subject, letters, typing);
  const utf8 = asUtf8(
    subject,
    againstType(row, l => typing.type(l))
  );
  const shown =
    a.kind === 'input'
      ? `${operandWords(t, a.operand)}${utf8 ? ` ${t(`${K}.typed.asUtf8`)}` : ''}`
      : typedWords(row, subject ?? 'text') || t(`${K}.typed.empty`);
  const empty = a.kind === 'typed' && !typedWords(row, subject ?? 'text');
  const badHex =
    a.kind === 'typed' && subject === 'bytes' && typedBytesHex(a.text, a.form ?? 'hex') === null;
  return (
    <ChoiceChip<string>
      label={
        row.test === 'within' ? (
          <>
            <span className={styles.tolerance}>{row.tolerance?.trim() || '0'}</span> {shown}
          </>
        ) : (
          shown
        )
      }
      choices={inputChoices}
      current={a.kind === 'input' ? `${a.operand.input}:${a.operand.prop}` : null}
      onPick={v => {
        const operand = againstOperand(v, row, subject, a.kind === 'input' ? a.operand : undefined);
        update({ against: { kind: 'input', operand } });
      }}
      hint={t(`${K}.against`)}
      tone={empty || badHex ? 'bad' : 'value'}
      data={`against-${row.id}`}
      stayOpen
    >
      <div className={styles.editor} data-bm-check-editor={row.id}>
        {inputChoices.length === 0 && subject === 'record' && (
          // A tree compares with another tree only: with none wired, the popover says so
          <div className={styles.menuNote} data-bm-check-note={row.id}>
            {t(`${K}.typed.noTree`)}
          </div>
        )}
        {inputChoices.length > 0 && subject !== 'record' && (
          <Segmented<'typed' | 'input'>
            options={[
              { value: 'typed', label: t(`${K}.typed.value`) },
              { value: 'input', label: t(`${K}.typed.input`) },
            ]}
            value={a.kind}
            label={t(`${K}.against`)}
            onChange={v => {
              if (v === 'typed') return update({ against: { kind: 'typed', text: '' } });
              const operand = defaultAgainst(inputChoices, row, subject);
              if (operand) update({ against: { kind: 'input', operand } });
            }}
          />
        )}
        {a.kind === 'input' && a.operand.prop === 'path' && (
          <QueryField
            nodeId={rowNodeId(check, row.id, 'rq')}
            value={a.operand.path ?? ''}
            wiredText={null}
            active={!!rightInput}
            bind={{
              input: rightInput,
              label: t(`${K}.typed.pathLabel`),
              commit: text => update({ against: { ...a, operand: { ...a.operand, path: text } } }),
            }}
          />
        )}
        {a.kind === 'typed' && subject !== 'record' && (
          <TypedEditor
            check={check}
            row={row}
            subject={subject}
            setTyped={setTyped}
            update={update}
          />
        )}
        <CaseToggle row={row} subject={utf8 ? 'bytes' : subject} update={update} />
        {row.test === 'within' && (
          <TextField
            value={row.tolerance ?? '0'}
            label={t(`${K}.typed.tolerance`)}
            lines={false}
            placeholder="0.005"
            onChange={v => update({ tolerance: v })}
          />
        )}
      </div>
    </ChoiceChip>
  );
}

/**
 * A row's Ignore case: text's by Unicode's simple case folding, on every
 * comparison; bytes' Ignore ASCII case, A–Z and a–z only. Its hover says which, and how to compare
 * bytes as text
 */
function CaseToggle({
  row,
  subject,
  update,
}: {
  row: CheckRow;
  subject: string | undefined;
  update: (p: Partial<CheckRow>) => void;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const fold = caseFold(row.test, subject);
  if (!fold) return null;
  const ascii = fold === 'ascii';
  return (
    <span className={styles.caseToggle} data-bm-check-case={fold}>
      <Checkbox
        size="sm"
        label={t(ascii ? `${K}.typed.ignoreAsciiCase` : `${K}.typed.ignoreCase`)}
        checked={!!row.ignoreCase}
        onChange={e => update({ ignoreCase: e.target.checked || undefined })}
      />
      <HoverHint
        hint={() => t(ascii ? `${K}.typed.ignoreAsciiCaseHint` : `${K}.typed.ignoreCaseHint`)}
      />
    </span>
  );
}
