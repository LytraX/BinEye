/**
 * A float operation's format: Auto and its resolution, and the invalid rules (FLOAT_OPERATION.md,
 * "Format and width", "Invalid and empty"). Pure functions of the node and its operands, shared by
 * the compute, the red dots and the body's format control.
 */
import type { StoredFloatFormat } from '@shared/format/document';
import { BitOperations } from '@shared/tools/words/domain/blocks';
import { FLOAT_FORMATS, FloatFormat, FloatFormatName } from '@utils/float/formats';
import type { RoundingMode } from '@utils/float/round';
import type { PortDescription } from '@features/node-canvas/geometry/ports';
import type { ComputedValue } from '../../hooks/use-node-values';
import { FloatOperation, floatOperandPorts, FloatSetting } from './float-operations';

/** The formats in the format picker's order: the 8-bit ones, the 16-bit ones, then by width */
export const FLOAT_FORMAT_ORDER: readonly FloatFormatName[] = [
  'e4m3',
  'e5m2',
  'binary16',
  'bfloat16',
  'binary32',
  'binary64',
  'binary128',
  'binary256',
];

/** The same-width format an untagged pattern of `bits` bits reads in on Auto; none for 1, 512, 1024 */
export function autoFloatFormatForBits(bits: number): FloatFormat | null {
  switch (bits) {
    case 8:
      // the FLOAT default at 8 bits, as in the bits sheet
      return FLOAT_FORMATS.e4m3;
    case 16:
      return FLOAT_FORMATS.binary16;
    case 32:
      return FLOAT_FORMATS.binary32;
    case 64:
      return FLOAT_FORMATS.binary64;
    case 128:
      return FLOAT_FORMATS.binary128;
    case 256:
      return FLOAT_FORMATS.binary256;
    default:
      return null;
  }
}

/** Why one operand can't be read in the node's format: its dot is red with this tooltip */
export type FloatOperandIssue =
  /** "A 16-bit value; binary32 is 32 bits" */
  | { kind: 'width'; bits: number; format: FloatFormat }
  /** "This value is bfloat16; the node reads binary16" (question 2) */
  | { kind: 'tag'; tag: FloatFormatName; format: FloatFormat }
  /** Auto, and A has no same-width format: "No float format has 1024 bits" */
  | { kind: 'no-format'; bits: number };

/** The node's format and what's wrong with its operands */
export interface FloatResolution {
  /** The node is on Auto (no stored `format`) */
  auto: boolean;
  /** The format the node reads in: the stored one, or Auto's; `null` while Auto is unresolved */
  format: FloatFormat | null;
  /** The operands that can't be read in it, by port id; any one means no result */
  issues: ReadonlyMap<string, FloatOperandIssue>;
}

/** The issue of one operand against the node's format, if any */
function operandIssue(
  value: NonNullable<ComputedValue>,
  format: FloatFormat
): FloatOperandIssue | null {
  if (value.bits !== format.bits) return { kind: 'width', bits: value.bits, format };
  if (value.float !== undefined && value.float !== format.name) {
    return { kind: 'tag', tag: value.float, format };
  }
  return null;
}

/**
 * Resolve the node's format from its stored `format` and its operands (by port id; a missing
 * entry or `null` is no value):
 * - a stored format is the format, whatever arrives;
 * - Auto follows A: its tag, else its width's format (E4M3 at 8 bits, binary16 at 16); A at 1, 512
 *   or 1024 bits has none, so A is red; no value at A leaves Auto unresolved, with nothing red.
 * Every operand whose width isn't the format's, or whose tag names another format, is an issue.
 *
 * `ITOF` reads an integer, not a float: Auto is its width's format (int32 gives binary32, as C
 * pairs them), and an integer of any width is a valid input, so A is never red. At 1, 512 or 1024
 * bits there is no same-width format: no result, and the control says so ("Auto (none for 1024
 * bits)") rather than the dot.
 */
export function resolveFloatFormat(
  operation: FloatOperation,
  stored: StoredFloatFormat | undefined,
  operands: ReadonlyMap<string, ComputedValue>
): FloatResolution {
  const issues = new Map<string, FloatOperandIssue>();
  let format: FloatFormat | null;

  if (operation === BitOperations.IntToFloat) {
    if (stored !== undefined) return { auto: false, format: FLOAT_FORMATS[stored], issues };
    const a = operands.get('input-a') ?? null;
    return { auto: true, format: a === null ? null : autoFloatFormatForBits(a.bits), issues };
  }

  if (stored !== undefined) {
    format = FLOAT_FORMATS[stored];
  } else {
    const a = operands.get('input-a') ?? null;
    if (a === null) return { auto: true, format: null, issues };
    format = a.float !== undefined ? FLOAT_FORMATS[a.float] : autoFloatFormatForBits(a.bits);
    if (format === null) {
      issues.set('input-a', { kind: 'no-format', bits: a.bits });
      return { auto: true, format: null, issues };
    }
  }

  for (const port of floatOperandPorts(operation)) {
    const value = operands.get(port) ?? null;
    if (value === null) continue;
    const issue = operandIssue(value, format);
    if (issue !== null) issues.set(port, issue);
  }
  return { auto: stored === undefined, format, issues };
}

/** What the operation computes in: the resolved format and the node's rounding; `null` for none */
export function floatSettingOf(
  resolution: FloatResolution,
  rounding: RoundingMode | undefined
): FloatSetting | null {
  if (resolution.format === null || resolution.issues.size > 0) return null;
  return { format: resolution.format, rounding: rounding ?? 'nearest-even' };
}

/** A red dot's tooltip for an operand issue (FLOAT_OPERATION.md, "Invalid and empty") */
export function floatIssueDescription(issue: FloatOperandIssue): PortDescription {
  switch (issue.kind) {
    case 'width':
      return {
        key: 'tools.words.nodes.operationInvalid.formatWidth',
        values: { bits: issue.bits, format: issue.format.label, formatBits: issue.format.bits },
      };
    case 'tag':
      return {
        key: 'tools.words.nodes.operationInvalid.formatTag',
        values: { tag: FLOAT_FORMATS[issue.tag].label, format: issue.format.label },
      };
    case 'no-format':
      return {
        key: 'tools.words.nodes.operationInvalid.noFormat',
        values: { bits: issue.bits },
      };
  }
}
