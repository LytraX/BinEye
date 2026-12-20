/**
 * What a user can set on each kind of node, by the ids an agent's edits and the documentation's
 * pages call them: what each takes, what a node has, and the sheet with another value, made by the
 * store's own functions. Without React, as the command line and the documentation's build read it.
 */
import { nanoid } from 'nanoid';
import {
  BIT_RANGE_MAX_END,
  COMPOSER_WORD_BITS,
  COMPOSER_WORD_COUNTS,
  FLOAT_ROUNDINGS,
  isOperationFlag,
  type BitRange,
  type CalculatorSheetV2,
  type LedColor,
  type NumberSheetV2,
  type Selection,
  type SheetV2,
  type StoredFloatFormat,
} from '@shared/format/words';
import { BitOperations } from '@shared/domain/blocks';
import { JUNCTION_MIN_SEPARATION, normalizeAngle } from '@shared/format/common/junction';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { setNumberSigns } from '@shared/tools/words/edit/number-sheet';
import { BASE_FORMATS } from '@shared/utils/integer/convert';
import * as calculator from './calculator-sheet';
import type { PortValues } from '@shared/tools/words/node-values';
import {
  composerWords,
  isComposerWordsValid,
} from '@shared/tools/words/node-types/composer-integer-words/words';
import { isKind } from '@shared/tools/words/node-types/models';
import { ledColorOf, LED_COLOR_CHOICES } from '@shared/tools/words/node-types/monitor-led/model';
import { NUMBER_MONITOR_DEFAULT_CONVERTERS } from '@shared/tools/words/node-types/monitor-number/model';
import {
  isReferencedNumberNode,
  isTopSigned,
  isValueNumberNode,
  type ValueNumberNode,
} from '@shared/tools/words/node-types/number/model';
import { FLOAT_FORMAT_ORDER } from '@shared/tools/words/node-types/operation/float-format';
import {
  hasRoundingRow,
  isFloatOperation,
} from '@shared/tools/words/node-types/operation/float-operations';
import {
  amountControlFor,
  clampedInputCount,
  getNodeDynamicInputCountDefinitions,
  type OperationNode,
} from '@shared/tools/words/node-types/operation/model';
import {
  hasTargetWidthPicker,
  isWrappingOperation,
  raisableFlags,
  TARGET_WIDTHS,
} from '@shared/tools/words/node-types/operation/operations';
import { bitRanges } from '@shared/tools/words/node-types/selector-bit-range/model';
import { sameSelection } from '@shared/tools/words/node-types/selector-integer-words/ports';

/** What a setting takes, as the node's own control offers it */
export type SettingTakes =
  | { kind: 'switch' }
  | { kind: 'choice'; values: readonly (string | number)[] }
  | { kind: 'range'; min: number; max: number }
  /** Any of them, each once */
  | { kind: 'several'; values: readonly string[] }
  /** The rows of a number: any of the bases, and FLOAT */
  | { kind: 'formats'; values: readonly string[] }
  /**
   * Words of the input: `inputBits` wide, where it has a value. Those it `had` stay, as on the node
   * when a narrower input is wired
   */
  | { kind: 'words'; inputBits?: number; had: readonly Selection[] }
  | { kind: 'bitRanges'; end: number }
  /** The sides of a Reroute's dot, at least `apart` degrees from each other */
  | { kind: 'directions'; apart: number }
  /** A number sheet's id; null for none */
  | { kind: 'numberSheet' };

/** Where a Reroute's wires come in and go out: degrees clockwise from the right */
export interface Directions {
  in: number;
  out: number;
}

export type NumberSheets = ReadonlyMap<string, NumberSheetV2>;

export interface NodeSetting {
  id: string;
  takes: SettingTakes;
  /** What the node has, in the form `set` takes */
  value: unknown;
  /** The input whose wire decides it now, as it does on the node: it can't be set then */
  wired?: string;
  /** The sheet with `given`, this one or the number sheet a link shows; null for what it can't take */
  set(sheet: CalculatorSheetV2, given: unknown): SheetV2 | null;
}

/** A setting whose value is checked by what it takes before `write` gets it */
function checked<V>(
  id: string,
  takes: SettingTakes,
  value: V,
  write: (sheet: CalculatorSheetV2, given: V) => SheetV2 | null
): NodeSetting {
  return {
    id,
    takes,
    value,
    set: (sheet, given) => (accepts(takes, given) ? write(sheet, given as V) : null),
  };
}

const isWhole = (given: unknown): given is number => Number.isInteger(given);

function accepts(takes: SettingTakes, given: unknown): boolean {
  switch (takes.kind) {
    case 'switch':
      return typeof given === 'boolean';
    case 'choice':
      return takes.values.includes(given as string | number);
    case 'range':
      return isWhole(given) && given >= takes.min && given <= takes.max;
    case 'several':
    case 'formats':
      return (
        Array.isArray(given) &&
        new Set(given).size === given.length &&
        given.every(one => takes.values.includes(one as string))
      );
    case 'words':
      return (
        Array.isArray(given) &&
        given.every(
          one =>
            isWordOf(one, takes.inputBits) ||
            takes.had.some(had => sameSelection(had, (one ?? {}) as Selection))
        )
      );
    case 'bitRanges':
      return Array.isArray(given) && given.every(one => isRange(one, takes.end));
    case 'directions':
      return areDirections(given, takes.apart);
    case 'numberSheet':
      return given === null || typeof given === 'string';
  }
}

/** The sizes of the selector's rows: an 8-bit input has its halves too */
const WORD_SIZES: readonly number[] = [4, 8, 16, 32, 64, 128, 256, 512, 1024];

function isWordOf(given: unknown, inputBits: number | undefined): given is Selection {
  const { bits, index } = (given ?? {}) as Partial<Selection>;
  if (!isWhole(bits) || !isWhole(index) || index < 0 || !WORD_SIZES.includes(bits)) return false;
  const most = inputBits ?? (bits === 4 ? 8 : BIT_RANGE_MAX_END);
  return (index + 1) * bits <= most && (bits !== 4 || most === 8);
}

function areDirections(given: unknown, apart: number): given is Directions {
  const { in: into, out } = (given ?? {}) as Partial<Directions>;
  if (!isWhole(into) || !isWhole(out)) return false;
  const gap = normalizeAngle(out - into);
  return gap >= apart && gap <= 360 - apart;
}

const RANGE_ID = /^[\w-]{1,64}$/;

function isRange(given: unknown, end: number): boolean {
  const { id, start, length } = (given ?? {}) as Partial<BitRange>;
  return (
    isWhole(start) &&
    isWhole(length) &&
    start >= 0 &&
    length >= 1 &&
    start + length <= end &&
    (id === undefined || (typeof id === 'string' && RANGE_ID.test(id) && id !== 'input'))
  );
}

/** The format that follows the input's width */
const AUTO_FORMAT = 'auto';

function operationSettings(node: OperationNode, ports: PortValues | undefined): NodeSetting[] {
  const { id, operation } = node;
  const list: (NodeSetting | false | null)[] = [];
  const inputs = getNodeDynamicInputCountDefinitions(node);
  list.push(
    inputs.supportsDynamicInputs &&
      checked(
        'inputs',
        { kind: 'range', min: inputs.minInputs, max: inputs.maxInputs },
        clampedInputCount(node),
        (sheet, count) => calculator.setInputCount(sheet, id, count)
      ),
    isFloatOperation(operation) &&
      checked<StoredFloatFormat | typeof AUTO_FORMAT>(
        'format',
        { kind: 'choice', values: [AUTO_FORMAT, ...FLOAT_FORMAT_ORDER] },
        node.format ?? AUTO_FORMAT,
        (sheet, format) =>
          calculator.setOperationFormat(sheet, id, format === AUTO_FORMAT ? null : format)
      ),
    operation === BitOperations.FloatConvert &&
      checked(
        'targetFormat',
        { kind: 'choice', values: FLOAT_FORMAT_ORDER },
        node.targetFormat,
        (sheet, format) => (format ? calculator.setOperationTargetFormat(sheet, id, format) : null)
      ),
    hasTargetWidthPicker(operation) &&
      checked(
        'targetBits',
        { kind: 'choice', values: TARGET_WIDTHS },
        node.targetBits,
        (sheet, bits) => (bits ? calculator.setOperationTargetBits(sheet, id, bits) : null)
      ),
    operation === BitOperations.FloatToInt &&
      checked('unsigned', { kind: 'switch' }, node.unsigned === true, (sheet, on) =>
        calculator.setOperationUnsigned(sheet, id, on)
      ),
    hasRoundingRow(operation) &&
      checked(
        'rounding',
        { kind: 'choice', values: FLOAT_ROUNDINGS },
        node.rounding ?? 'nearest-even',
        (sheet, rounding) => calculator.setOperationRounding(sheet, id, rounding)
      )
  );
  const amount = amountControlFor(node, ports);
  list.push(
    amount && {
      ...checked(
        'amount',
        { kind: 'range', min: 0, max: amount.max },
        node.amount,
        (sheet, given) =>
          given === undefined ? null : calculator.setOperationAmount(sheet, id, given)
      ),
      ...(amount.disabled ? { wired: 'input-b' } : {}),
    },
    isWrappingOperation(operation) &&
      checked('wrap', { kind: 'switch' }, node.wrap === true, (sheet, on) =>
        calculator.setOperationWrap(sheet, id, on)
      )
  );
  const flags = raisableFlags(operation);
  // The wrapping operations have their flags' rows only while they wrap
  const hasFlags = flags.length > 0 && (!isWrappingOperation(operation) || node.wrap === true);
  list.push(
    hasFlags &&
      checked(
        'flags',
        { kind: 'several', values: flags },
        (node.flags ?? []).filter(isOperationFlag),
        (sheet, given) => calculator.setOperationFlags(sheet, id, given)
      )
  );
  return list.filter(setting => !!setting);
}

const FORMATS: SettingTakes = { kind: 'formats', values: [...BASE_FORMATS, 'FLOAT'] };

/** A Number's own sign, and a link's, which is its sheet's */
function signOf(node: CalculatorNode, numbers: NumberSheets): NodeSetting | null {
  const write = (
    { signMap, intResolution }: Pick<ValueNumberNode, 'signMap' | 'intResolution'>,
    put: (sheet: CalculatorSheetV2, signed: Record<string, boolean>) => SheetV2
  ) =>
    checked('signed', { kind: 'switch' }, isTopSigned(signMap, intResolution), (sheet, signed) =>
      put(sheet, { [`0:${intResolution}`]: signed })
    );
  if (isValueNumberNode(node))
    return write(node, (sheet, signMap) =>
      calculator.setNumberNodeValue(sheet, node.id, { signMap })
    );
  const linked = isReferencedNumberNode(node) && numbers.get(node.refId);
  return linked
    ? write(linked, (_, sign) => setNumberSigns(linked, { ...linked.signMap, ...sign }))
    : null;
}

function numberSettings(node: CalculatorNode, numbers: NumberSheets): NodeSetting[] {
  if (!isKind(node, 'number')) return [];
  const { id, refId } = node;
  const sign = signOf(node, numbers);
  return [
    ...(sign ? [sign] : []),
    checked('formats', FORMATS, node.converters ?? [], (sheet, formats) =>
      calculator.setNumberNodeFormats(sheet, id, formats)
    ),
    checked('link', { kind: 'numberSheet' }, refId, (sheet, given) => {
      if (given !== null)
        return numbers.has(given) ? calculator.linkNumberNode(sheet, id, given) : null;
      // As the menu's Unlink: the Number keeps what its sheet had
      const { int, intResolution, signMap } = numbers.get(refId ?? '') ?? {
        ...{ int: 0n, intResolution: 8 as const, signMap: {} },
      };
      return calculator.unlinkNumberNode(sheet, id, { int, intResolution, signMap });
    }),
  ];
}

/** The ranges the list names: one without an id keeps that of the range at its place */
function givenRanges(had: readonly BitRange[], given: readonly Partial<BitRange>[]): BitRange[] {
  const taken = new Set(given.map(({ id }) => id));
  return given.map(({ id, start, length }, i) => {
    const there = had[i]?.id;
    const own = id ?? (there !== undefined && !taken.has(there) ? there : nanoid());
    return { id: own, start: start as number, length: length as number };
  });
}

function setRanges(
  sheet: CalculatorSheetV2,
  id: string,
  had: readonly BitRange[],
  given: readonly Partial<BitRange>[]
): CalculatorSheetV2 | null {
  const ranges = givenRanges(had, given);
  if (new Set(ranges.map(range => range.id)).size < ranges.length) return null;
  return calculator.setBitRanges(sheet, id, ranges);
}

function setWords(
  sheet: CalculatorSheetV2,
  id: string,
  had: readonly Selection[],
  given: readonly Selection[]
): CalculatorSheetV2 {
  const changed = [
    ...had.filter(one => !given.some(other => sameSelection(one, other))),
    ...given.filter(
      (one, i) =>
        !had.some(other => sameSelection(one, other)) &&
        !given.slice(0, i).some(other => sameSelection(one, other))
    ),
  ];
  return changed.reduce((on, word) => calculator.toggleSelection(on, id, word), sheet);
}

/**
 * A node's settings, in an order each can be set in: one that another waits for (Wrap, before the
 * flags) comes first. `ports` are the values on the node's ports, `numbers` the number sheets
 */
export function nodeSettings(
  node: CalculatorNode,
  ports: PortValues | undefined,
  numbers: NumberSheets
): NodeSetting[] {
  const { id } = node;
  if (isKind(node, 'operation')) return operationSettings(node, ports);
  if (isKind(node, 'number')) return numberSettings(node, numbers);
  if (isKind(node, 'switch'))
    return [
      checked('on', { kind: 'switch' }, node.on, (sheet, on) =>
        calculator.setSwitchNodeOn(sheet, id, on)
      ),
    ];
  if (isKind(node, 'selector.integer-words')) {
    const had = node.selections ?? [];
    const inputBits = ports?.get('input')?.bits;
    return [
      checked('words', { kind: 'words', inputBits, had }, had, (sheet, given) =>
        setWords(sheet, id, had, given)
      ),
    ];
  }
  if (isKind(node, 'selector.bit-range')) {
    const had = bitRanges(node);
    return [
      checked('ranges', { kind: 'bitRanges', end: BIT_RANGE_MAX_END }, had, (sheet, given) =>
        setRanges(sheet, id, had, given)
      ),
    ];
  }
  if (isKind(node, 'composer.integer-words')) {
    const { wordCount, wordBits } = composerWords(node);
    return [
      checked(
        'wordCount',
        {
          kind: 'choice',
          values: COMPOSER_WORD_COUNTS.filter(count =>
            isComposerWordsValid({ wordBits, wordCount: count })
          ),
        },
        wordCount,
        (sheet, count) => calculator.setComposerWords(sheet, id, { wordCount: count })
      ),
      checked(
        'wordBits',
        {
          kind: 'choice',
          values: COMPOSER_WORD_BITS.filter(bits =>
            isComposerWordsValid({ wordBits: bits, wordCount })
          ),
        },
        wordBits,
        (sheet, bits) => calculator.setComposerWords(sheet, id, { wordBits: bits })
      ),
    ];
  }
  if (isKind(node, 'monitor.number'))
    return [
      checked('signed', { kind: 'switch' }, node.signed ?? true, (sheet, signed) =>
        calculator.setMonitorSigned(sheet, id, signed)
      ),
      checked(
        'formats',
        FORMATS,
        node.converters ?? NUMBER_MONITOR_DEFAULT_CONVERTERS,
        (sheet, formats) => calculator.setMonitorFormats(sheet, id, formats)
      ),
    ];
  if (isKind(node, 'monitor.led'))
    return [
      checked(
        'color',
        { kind: 'choice', values: LED_COLOR_CHOICES },
        // A colour of a later version as it is saved, so that another one given is a change
        (node.ledColor as LedColor | undefined) ?? ledColorOf(node),
        (sheet, color) => calculator.setLedMonitorColor(sheet, id, color)
      ),
    ];
  if (isKind(node, 'reroute')) {
    const has: Directions = { in: node.angleIn, out: node.angleOut };
    return [
      checked(
        'directions',
        { kind: 'directions', apart: JUNCTION_MIN_SEPARATION },
        has,
        (sheet, given) =>
          calculator.setRerouteDirections(sheet, id, { angleIn: given.in, angleOut: given.out })
      ),
    ];
  }
  return [];
}

/** A node's settings by their ids, for a description that can be given back; one unset is left out */
export const settingValues = (settings: readonly NodeSetting[]): Record<string, unknown> =>
  Object.fromEntries(
    settings.flatMap(({ id, value }) =>
      value === undefined || (id === 'link' && value === null) ? [] : [[id, value]]
    )
  );
