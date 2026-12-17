/**
 * The editor of a Check row's typed value: a number by the reader, text, a pattern, bytes as hex or
 * text, a bool.
 */
import { useTranslation } from 'react-i18next';
import Checkbox from '@mui/joy/Checkbox';
import Select from '@mui/joy/Select';
import Option from '@mui/joy/Option';
import selectStyles from '@ui/controls/borderless-select/borderless-select.module.scss';
import { Segmented } from '@ui/controls/segmented/segmented';
import { TextField } from '@ui/controls/text-field/text-field';
import { BytesField } from '@ui/controls/bytes-field/bytes-field';
import {
  rowNodeId,
  typedBytesHex,
  type CheckReader,
  type CheckRow,
} from '@shared/tools/bitsmixer/projection/check';
import { RegexField } from '@/bitsmixer/features/nodes/regex-field';
import { asTr } from '@shared/tools/bitsmixer/tr';
import styles from './check.module.scss';
import { useOwnerDocument } from '@ui/owner-window';

const K = 'tools.bitsmixer.nodes.check';

export function TypedEditor({
  check,
  row,
  subject,
  setTyped,
  update,
}: {
  check: string;
  row: CheckRow;
  subject: string | undefined;
  setTyped: (p: { text?: string; form?: 'hex' | 'text'; bool?: boolean }) => void;
  update: (p: Partial<CheckRow>) => void;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const a = row.against?.kind === 'typed' ? row.against : { kind: 'typed' as const, text: '' };
  if (row.test === 'matches') {
    return (
      <div data-bm-popover-keep>
        <RegexField
          nodeId={check}
          opId="text.regex.test"
          param="pattern"
          value={a.text}
          label={t(`${K}.tests.matches`)}
          bind={{
            commit: text => setTyped({ text }),
            flags: f =>
              update({
                ignoreCase: f.ignoreCase || undefined,
                multiLine: f.multiLine || undefined,
                dotAll: f.dotAll || undefined,
              }),
            errorNode: rowNodeId(check, row.id, 'T'),
          }}
        />
        <span className={styles.toggles}>
          {(['ignoreCase', 'multiLine', 'dotAll'] as const).map(f => (
            <Checkbox
              key={f}
              size="sm"
              label={t(`tools.bitsmixer.ops.text.regex.test.params.${f}.label`)}
              checked={!!row[f]}
              onChange={e => update({ [f]: e.target.checked || undefined })}
            />
          ))}
        </span>
      </div>
    );
  }
  if (subject === 'bool') {
    return (
      <Segmented<'true' | 'false'>
        options={[
          { value: 'true', label: t(`${K}.typed.true`) },
          { value: 'false', label: t(`${K}.typed.false`) },
        ]}
        value={a.bool === false ? 'false' : 'true'}
        label={t(`${K}.against`)}
        onChange={v => setTyped({ bool: v === 'true', text: v })}
      />
    );
  }
  if (subject === 'bytes') {
    const form = a.form ?? 'hex';
    return (
      <BytesField
        hex={typedBytesHex(a.text, form) ?? ''}
        form={form}
        label={t(`${K}.typed.formHint`)}
        onChange={hex => setTyped({ text: form === 'hex' ? hex : bytesText(hex) })}
        onFormChange={f =>
          setTyped({
            form: f,
            text:
              f === 'hex'
                ? (typedBytesHex(a.text, form) ?? '')
                : bytesText(typedBytesHex(a.text, form) ?? ''),
          })
        }
      />
    );
  }
  const number = subject === 'number';
  return (
    <>
      <TextField
        value={a.text}
        label={number ? t(`${K}.typed.number`) : t(`${K}.typed.text`)}
        // A number is one line; a text may hold line breaks
        lines={!number}
        placeholder={t(`${K}.typed.placeholder`)}
        onChange={text => setTyped({ text })}
      />
      {number && <ReaderChoices row={row} update={update} />}
    </>
  );
}

/**
 * The reader's choices for a typed number (and *is number*): Text to number's decimal mark, group
 * separator and *As*
 */
function ReaderChoices({ row, update }: { row: CheckRow; update: (p: Partial<CheckRow>) => void }) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const ownerBody = useOwnerDocument().body;
  const reader = row.reader ?? {};
  const P = 'tools.bitsmixer.ops.bridge.text.to-number.params';
  const set = (patch: Partial<CheckReader>) => {
    const next: CheckReader = { ...reader, ...patch };
    // The defaults aren't stored
    if (next.mark === 'dot') delete next.mark;
    if (next.group === 'none') delete next.group;
    if (next.as === 'automatic') delete next.as;
    update({ reader: Object.keys(next).length ? next : undefined });
  };
  const group = reader.group ?? 'none';
  const mark = reader.mark ?? 'dot';
  return (
    <div className={styles.reader} data-bm-check-reader={row.id}>
      <Segmented<'dot' | 'comma'>
        options={(['dot', 'comma'] as const).map(v => ({
          value: v,
          label: t(`${P}.mark.values.${v}`),
        }))}
        value={mark}
        label={t(`${K}.typed.mark`)}
        onChange={v => set({ mark: v })}
      />
      <label className={styles.readerRow}>
        <span className={styles.readerLabel}>{t(`${K}.typed.group`)}</span>
        <Select<NonNullable<CheckReader['group']>>
          size="sm"
          className={selectStyles.select}
          value={group}
          aria-label={t(`${K}.typed.group`)}
          data-bm-check-group={row.id}
          slotProps={{ listbox: { container: ownerBody } }}
          onChange={(_e, v) => v !== null && set({ group: v })}
        >
          {GROUPS.map(v => (
            <Option key={v} value={v} disabled={v !== 'none' && v === mark}>
              {t(`${P}.group.values.${v}`)}
            </Option>
          ))}
        </Select>
      </label>
      <Segmented<NonNullable<CheckReader['as']>>
        options={(['automatic', 'integer', 'floating'] as const).map(v => ({
          value: v,
          label: t(`${P}.as.values.${v}`),
        }))}
        value={reader.as ?? 'automatic'}
        label={t(`${K}.typed.as`)}
        onChange={v => set({ as: v })}
      />
    </div>
  );
}

const GROUPS = ['none', 'comma', 'dot', 'space', 'apostrophe', 'underscore'] as const;

/** Hex as the text it is in UTF-8 (the bytes field's text form) */
function bytesText(hex: string): string {
  const b = new Uint8Array((hex.match(/../g) ?? []).map(x => parseInt(x, 16)));
  return new TextDecoder().decode(b);
}
