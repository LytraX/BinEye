/**
 * A list typed as lines, one item each (the List input's field, and a list's default or test value
 * on a Chain input): a text area, with the same lines again under it, invisible but for the mark on
 * the line refused, so the mark sits under its line.
 */
import { useTranslation } from 'react-i18next';
import styles from '@/bitsmixer/features/nodes/bm-node.module.scss';

export interface ListLinesFieldProps {
  value: string;
  /** The line refused, from 1, marked under it */
  badLine: number | null;
  label: string;
  onChange: (text: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** The most lines shown before it scrolls */
  maxRows?: number;
  data?: Record<`data-${string}`, string>;
}

export function ListLinesField({
  value,
  badLine,
  label,
  onChange,
  onFocus,
  onBlur,
  maxRows = 12,
  data,
}: ListLinesFieldProps) {
  const { t } = useTranslation();
  const lines = value.split(/\r\n|\r|\n/);
  return (
    <div className={styles.listField}>
      {/* The lines again under the field, the refused one marked: the textarea draws the
          text, this only its mark (the same font and wrapping) */}
      <div className={styles.listFieldMarks} aria-hidden>
        {lines.map((line, i) => (
          <div
            key={i}
            className={i + 1 === badLine ? styles.listFieldBad : undefined}
            data-bm-list-bad-line={i + 1 === badLine ? i + 1 : undefined}
          >
            {line || ' '}
          </div>
        ))}
      </div>
      <textarea
        className={styles.listFieldText}
        value={value}
        rows={Math.min(maxRows, Math.max(3, lines.length))}
        spellCheck={false}
        placeholder={t('tools.bitsmixer.nodes.listInput.placeholder')}
        aria-label={label}
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={e => onChange(e.target.value)}
        {...data}
      />
    </div>
  );
}
