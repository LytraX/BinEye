/**
 * A Check row's result, as its icon and line show it: from its hidden ops' last value in the engine,
 * or why it isn't checked.
 */
import type { BmErrorInfo } from '../client/types';
import { errorText } from '../ops';
import type { CheckRow, NotChecked, RowEnds } from '../projection/check';
import type { Tr } from '../tr';
import { typeWords } from '../type-words';

const K = 'tools.bitsmixer.nodes.check';

/** A row's result, as its icon and line show it */
export type RowState = 'passed' | 'failed' | 'notChecked' | 'running' | 'off';

export interface RowResult {
  state: RowState;
  /** The line under a failing or not-checked row (the facts' words come later for a failed one) */
  line: string | null;
  /** The row failed on its own error (a refused pattern, a typed value that isn't a number) */
  error: boolean;
}

/** Whether an engine node is one of this row's hidden ops */
export function ofRow(check: string, row: string, node: string | undefined): boolean {
  return !!node && node.startsWith(`${check}~row~${row}~`);
}

/**
 * A row's place in the hidden graph: its ops' ends, or why it isn't checked. Kept as the same
 * object while it doesn't change, so a row's memo holds across the sheet's other changes
 */
export interface RowInfo {
  ends?: RowEnds;
  why?: NotChecked;
}

/** The value of a row's last op, its bool, or the error that stopped it */
export interface RowFinal {
  head: Uint8Array;
  error?: BmErrorInfo;
}

/** A row's result from its last op's value; none yet, or one being worked out, is `running` */
export function rowResult(
  t: Tr,
  check: string,
  row: CheckRow,
  info: RowInfo,
  final: RowFinal | undefined,
  running: boolean
): RowResult {
  const ends = info.ends;
  if (row.disabled) return { state: 'off', line: null, error: false };
  const why = info.why;
  if (why) {
    const key =
      why.key === 'types' && (why.values.type === 'number' || why.values.otherType === 'number')
        ? 'typesNumber'
        : why.key;
    return {
      state: 'notChecked',
      line: t(`${K}.why.${key}`, whyValues(t, why.values)),
      error: false,
    };
  }
  if (!ends || !final || running) return { state: 'running', line: null, error: false };
  if (final.error) {
    const own = ofRow(check, row.id, final.error.node);
    if (!own) {
      return {
        state: 'notChecked',
        line: t(`${K}.why.sourceFailed`, {
          input: row.what.input,
          message: errorText(final.error),
        }),
        error: false,
      };
    }
    return { state: 'failed', line: errorText(final.error), error: true };
  }
  return final.head[0] === 1
    ? { state: 'passed', line: null, error: false }
    : { state: 'failed', line: null, error: false };
}

function whyValues(t: Tr, v: Record<string, string>): Record<string, string> {
  const out = { ...v };
  if (v.test) out.test = t(`${K}.tests.${v.test}`);
  if (v.prop) out.prop = t(`${K}.props.${v.prop}`, { n: '' }).trim();
  for (const k of ['type', 'otherType']) {
    if (v[k]) out[k] = typeWords(t, v[k]);
  }
  return out;
}
