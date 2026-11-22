/**
 * A number or a bool shown as a value (task 131 fix 1; UI.md, "Numbers and bools"), never as the
 * bytes of its internal form: `ScalarSummary` in a strip, an input row or a wired parameter ("12"
 * with `uint8` quiet beside it, "true"); `ScalarInView` in a Hex or Text view, one line in place
 * of the bytes ("Number: 12, uint8"), as a record has its line there (task 124 fix 1).
 */
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { boolShown, numberShown } from '@/bitsmixer/utils/value-text';
import styles from './bm-node.module.scss';

type T = ReturnType<typeof useTranslation>['t'];

/** A number's or a bool's text and kind, or why it has none */
export function scalarParts(
  t: T,
  type: 'number' | 'bool',
  bytes: Uint8Array
): { text: string; kind: string | null } | null {
  if (type === 'bool') {
    const b = boolShown(bytes);
    return b ? { text: b, kind: null } : null;
  }
  const n = numberShown(bytes);
  if (!n) return null;
  if ('unknown' in n) return { text: t('tools.bitsmixer.list.unknownNumber'), kind: null };
  return n;
}

/** A value's text and its kind, quiet, for a strip or a row */
export function ScalarSummary({
  type,
  bytes,
  className,
}: {
  type: 'number' | 'bool';
  bytes: Uint8Array;
  className: string;
}) {
  const { t } = useTranslation();
  const parts = scalarParts(t, type, bytes);
  if (!parts) return null;
  return (
    <>
      <span className={className} data-bm-scalar={parts.text}>
        {parts.text}
      </span>
      {parts.kind && (
        <span className={styles.scalarKind} data-bm-scalar-kind>
          {parts.kind}
        </span>
      )}
    </>
  );
}

/** The one line a Hex or Text view shows for a number or a bool */
export function scalarLine(t: T, type: 'number' | 'bool', bytes: Uint8Array): string | null {
  const parts = scalarParts(t, type, bytes);
  if (!parts) return null;
  return parts.kind
    ? t('tools.bitsmixer.scalar.numberLine', { value: parts.text, kind: parts.kind })
    : type === 'bool'
      ? t('tools.bitsmixer.scalar.boolLine', { value: parts.text })
      : t('tools.bitsmixer.scalar.numberOnly', { value: parts.text });
}

export function ScalarInView({
  type,
  bytes,
  height,
  loading,
}: {
  type: 'number' | 'bool';
  /** The value's first bytes; undefined while they're read */
  bytes: Uint8Array | undefined;
  height: number;
  loading: string;
}) {
  const { t } = useTranslation();
  const line = bytes ? scalarLine(t, type, bytes) : null;
  return (
    <div
      className={cc([styles.monitorEmpty, styles.monitorScalar])}
      style={{ height }}
      data-bm-scalar-view={type}
    >
      {line === null ? (
        loading
      ) : (
        <span style={{ position: 'relative' }} data-bm-scalar-line>
          {line}
          <HoverHint
            hint={() =>
              type === 'number'
                ? t('tools.bitsmixer.scalar.numberWhy')
                : t('tools.bitsmixer.scalar.boolWhy')
            }
          />
        </span>
      )}
    </div>
  );
}
