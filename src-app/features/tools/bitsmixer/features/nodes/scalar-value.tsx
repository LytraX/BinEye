/**
 * A number or a bool shown as a value (UI.md, "Numbers and bools"), never as the
 * bytes of its internal form: `ScalarSummary` in a strip, an input row or a wired parameter ("12"
 * with `uint8` quiet beside it, "true"); `ScalarInView` in a Hex or Text view, in place of the
 * bytes: the value large, its kind small under it.
 */
import cc from 'classcat';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuCheck, LuCopy } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useClipboardRefusal, writeTextClipboard, type ClipboardStatus } from '@ui/clipboard';
import {
  FALLBACK_CHAR_WIDTH_RATIO,
  measureCharWidthRatio,
} from '@ui/controls/compact-number/shared/utils';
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

/** The scalar view's value: its font's range in px at 100 % (UI.md, "Numbers and bools") */
export const SCALAR_MIN_PX = 14;
export const SCALAR_MAX_PX = 48;
/** Its line height, in em */
export const SCALAR_LINE = 1.25;
/** The view's padding on each side, and the kind's line under the value with its gap, in px */
export const SCALAR_PAD = 24;
export const SCALAR_KIND_PX = 22;

export interface ScalarLayout {
  /** The value's font size, in px */
  fontSize: number;
  /** The lines the value takes, wrapped by characters at the floor */
  lines: number;
  /** The most lines shown: past them the value ends in an ellipsis, its full text on hover */
  maxLines: number;
  /** Whether the value is cut */
  cut: boolean;
}

/**
 * The value's size in a view of `width` by `height` px: as large as fits on one line, within
 * [SCALAR_MIN_PX, SCALAR_MAX_PX]; a value too long for one line at the floor wraps by characters,
 * and one too long for the view's lines is cut with an ellipsis. `ratio` is the monospace font's
 * glyph width in em.
 */
export function scalarLayout(
  chars: number,
  width: number,
  height: number,
  ratio: number
): ScalarLayout {
  const w = Math.max(1, width - 2 * SCALAR_PAD);
  const h = Math.max(1, height - 2 * 8 - SCALAR_KIND_PX);
  const n = Math.max(1, chars);
  const fit = Math.min(w / (n * ratio), h / SCALAR_LINE);
  const fontSize = Math.max(SCALAR_MIN_PX, Math.min(SCALAR_MAX_PX, Math.floor(fit)));
  const perLine = Math.max(1, Math.floor(w / (fontSize * ratio)));
  const lines = Math.ceil(n / perLine);
  const maxLines = Math.max(1, Math.floor(h / (fontSize * SCALAR_LINE)));
  return { fontSize, lines: Math.min(lines, maxLines), maxLines, cut: lines > maxLines };
}

/** The text the view's Copy copies: the value as shown, without its kind */
export function scalarCopyText(
  t: T,
  type: 'number' | 'bool',
  bytes: Uint8Array | undefined
): string | null {
  if (!bytes) return null;
  return scalarParts(t, type, bytes)?.text ?? null;
}

/**
 * A number or a bool in a Hex or Text view, like Words' numbers: the value large
 * in monospace, centred, as large as the view fits; under it, small and quiet, its kind. The value
 * is selectable text.
 */
export function ScalarInView({
  type,
  bytes,
  width,
  height,
  loading,
}: {
  type: 'number' | 'bool';
  /** The value's first bytes; undefined while they're read */
  bytes: Uint8Array | undefined;
  /** The view's size, in px at 100 % */
  width: number;
  height: number;
  loading: string;
}) {
  const { t } = useTranslation();
  const parts = bytes ? scalarParts(t, type, bytes) : null;
  if (!parts) {
    return (
      <div
        className={cc([styles.monitorEmpty, styles.monitorScalar])}
        style={{ height }}
        data-bm-scalar-view={type}
      >
        {loading}
      </div>
    );
  }
  const ratio = measureCharWidthRatio() ?? FALLBACK_CHAR_WIDTH_RATIO;
  const layout = scalarLayout(parts.text.length, width, height, ratio);
  const kind =
    parts.kind ??
    (type === 'bool'
      ? t('tools.bitsmixer.scalar.boolKind')
      : t('tools.bitsmixer.scalar.numberKind'));
  return (
    <div
      className={styles.scalarView}
      style={{ height }}
      data-bm-scalar-view={type}
      data-bm-scalar-size={layout.fontSize}
      data-bm-scalar-lines={layout.lines}
      data-bm-scalar-cut={layout.cut || undefined}
    >
      <span
        className={styles.scalarValue}
        style={{
          fontSize: layout.fontSize,
          WebkitLineClamp: layout.maxLines,
          maxHeight: layout.maxLines * layout.fontSize * SCALAR_LINE,
        }}
        onMouseDown={e => e.stopPropagation()}
        data-bm-scalar-line
      >
        {parts.text}
        {layout.cut && <HoverHint hint={() => parts.text} />}
      </span>
      <span className={styles.scalarViewKind} data-bm-scalar-kind>
        {kind}
        <HoverHint
          hint={() =>
            type === 'number'
              ? t('tools.bitsmixer.scalar.numberWhy')
              : t('tools.bitsmixer.scalar.boolWhy')
          }
        />
      </span>
    </div>
  );
}

/**
 * A view's Copy for a number or a bool: the value as shown, without its kind.
 * The view's tools for bytes are hidden for a value; this one stays.
 */
export function ScalarCopy({
  type,
  bytes,
}: {
  type: 'number' | 'bool';
  bytes: Uint8Array | undefined;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ClipboardStatus | null>(null);
  const refused = useClipboardRefusal(s => s.text);
  const text = scalarCopyText(t, type, bytes);
  return (
    <span className={styles.monitorTools}>
      <button
        type="button"
        className={styles.monitorIcon}
        disabled={text === null}
        aria-disabled={refused || undefined}
        aria-label={t('tools.bitsmixer.scalar.copy')}
        data-bm-scalar-copy
        onMouseDown={e => e.stopPropagation()}
        onClick={() => {
          if (text === null || refused) return;
          void writeTextClipboard(text).then(result => {
            setStatus(result);
            if (result === 'copied') setTimeout(() => setStatus(null), 1200);
          });
        }}
      >
        {status === 'copied' ? <LuCheck /> : <LuCopy />}
        <HoverHint hint={() => t('tools.bitsmixer.scalar.copy')} />
      </button>
      {(refused || status) && (
        <span role="status">
          {t(`tools.bitsmixer.nodes.tree.copy.${refused ? 'refused' : status}`)}
        </span>
      )}
    </span>
  );
}
