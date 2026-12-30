/**
 * The rows of an op's or a chain's node before it's drawn: the header, its inputs, the parameters
 * it shows, More options and its outputs, from the op's spec or the chain's definition. The heights
 * and the widths are the canvas's (bm-node.module.scss and the controls' own), which
 * measured-node-sizes.test.ts holds them to for every op.
 *
 * A wired row is taken as high as one that isn't, but for a number's, which is drawn as plain text. A
 * long text wired into a text parameter is drawn up to two lines higher: what comes over a wire isn't
 * known here.
 */
import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { chainPortLabel, promotedParams } from '@shared/tools/bitsmixer/chain-texts';
import { legend } from '@shared/tools/bitsmixer/date-pattern-legend';
import { encodingOrDefault } from '@shared/tools/bitsmixer/encodings/encodings';
import type { OpParam, OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { fakeFieldsSize } from '@shared/tools/bitsmixer/projection/fake-fields';
import { opText, specOf, valueTexts } from '@shared/tools/bitsmixer/ops';
import {
  outputsShownOf,
  paramRows,
  rowsShown,
  type Wired,
} from '@shared/tools/bitsmixer/param-rows';
import { DECODE_IMAGE, READ_QR } from '@shared/tools/bitsmixer/projection/converters';
import { chainPorts } from '@shared/tools/bitsmixer/projection/chain-interface';
import { defaultParams, isDefaultValue } from '@shared/tools/bitsmixer/projection/op-defaults';
import { QUERY_OP } from '@shared/tools/bitsmixer/record/record-facts';
import { textColumns } from '@shared/docs/text-format';
import { wrappedRows } from '@shared/tools/bitsmixer/input-field-layout';
import { breaksAtSpaces, SHOWN_BYTES, SHOWN_CHARS, shownText } from '@shared/utils/field-text';
import { textWidth } from '@shared/utils/text-width';

/** The op node's narrowest width */
export const OP_NODE_MIN_WIDTH = 300;
/** A node's header */
export const NODE_HEADER = 26;
/** An output's strip */
export const STRIP = 42;
/** An input's row, and a parameter's whose control is no higher */
export const ROW = 28;
/** The padding above the rows and under them */
const BODY_TOP = 6;
const BODY_BOTTOM = 4;
/** More options, or Fewer options */
const FOLD = 24;
/** A chain without ports: its words and the button that opens it */
const EMPTY_CHAIN = 64;

const NO_WIRES: Wired = new Set<string>();

const FRAME = 2;
/** A row's padding at both sides, and the least room between its label and its control */
const ROW_SIDES = 32;
const ROW_GAP = 16;
/** From a tall row's top to the middle of its label's line, where its port is */
const TALL_LABEL = 18;
/** A wired number's row: the number as text, without the field */
const WIRED_NUMBER = 32;

/** A field's line past the first, and how many characters of it fit a line at its least width */
const FIELD_LINE = 17.3;
const TEXT_COLUMNS = 32;
const BYTES_PER_LINE = 16;

/** A text field's character, and its frame with its padding, both sides */
const FIELD_CHAR = 7.04;
const FIELD_SIDES = 14;

interface Control {
  /** The least it is drawn with: it takes the rest of its row */
  width: number;
  height: number;
  /** Its height once its width is known, where its text wraps in it */
  heightIn?: (width: number) => number;
}

interface Row extends Control {
  id: string;
  /** From the row's top to its port */
  port: number;
}

/** A row's height in a node this wide */
const rowHeight = (row: Row, width: number): number => row.heightIn?.(width) ?? row.height;

export interface NodeRows {
  width: number;
  height: number;
  /** How far down the node each port is */
  ports: ReadonlyMap<string, number>;
}

/** The lines of a drawn text that wraps anywhere past its width */
const linesAnywhere = (drawn: string, columns = TEXT_COLUMNS): number =>
  Math.max(1, Math.ceil(textColumns(drawn) / columns));

/** The lines of a text field this wide: broken between its words when it has spaces, else anywhere */
function textLines(drawn: string, width: number): number {
  const columns = Math.floor((width - FIELD_SIDES) / FIELD_CHAR);
  return breaksAtSpaces(drawn)
    ? wrappedRows(drawn, columns, Infinity)
    : linesAnywhere(drawn, columns);
}

function bytesLines(value: BmParam | undefined, form: string | undefined): number {
  const hex = typeof value === 'object' && value && 'hex' in value ? value.hex : '';
  const bytes = Math.min(SHOWN_BYTES, hex.length / 2);
  return Math.max(1, Math.ceil(bytes / (form === 'text' ? TEXT_COLUMNS : BYTES_PER_LINE)));
}

/** A date pattern's field and its legend under it, which wraps in the field's width */
function datePattern(text: string): Control {
  const width = 280;
  /** The legend's line: the field without its border and its padding */
  const line = 270.4;
  const field = 44 + (linesAnywhere(text) - 1) * FIELD_LINE;
  const { fields, warnings } = legend(text);
  if (!fields.length && !warnings.length) return { width, height: field };
  let rows = 1;
  let at = 0;
  for (const { token, meaning } of fields) {
    const words = i18n.t(`tools.bitsmixer.datePattern.fields.${meaning}` as TranslationKey);
    const wide = textColumns(token) * 6.05 + textWidth(` ${words}`, 11) + 8;
    if (at > 0 && at + wide - 8 > line) {
      rows++;
      at = 0;
    }
    at += wide;
  }
  return { width, height: field + 3 + (rows + warnings.length) * 17 };
}

/** A parameter's control as a node draws it with this value */
function controlOf(op: string, p: OpParam, value: BmParam | undefined, form?: string): Control {
  const text = typeof value === 'string' ? value : typeof p.default === 'string' ? p.default : '';
  switch (p.control) {
    case 'choice':
      return { width: textWidth(valueTexts(op, p.id, text).full, 14) + 41, height: 36 };
    case 'segmented': {
      const values = p.values ?? [];
      const words = values.map(v => textWidth(valueTexts(op, p.id, v).short, 13));
      return { width: words.reduce((a, b) => a + b, 2 + 17 * values.length), height: ROW };
    }
    case 'channels':
      return { width: 93, height: ROW };
    case 'toggle':
      return { width: 16, height: ROW };
    case 'stepper':
      // "‹ 7 / 48 ›"
      if (op === DECODE_IMAGE || op === READ_QR) return { width: 130, height: ROW };
      return {
        width: textWidth(`${Number(p.min ?? 0)} .. ${Number(p.max ?? 64)}`, 12) + 106,
        height: ROW,
      };
    case 'encoding': {
      const name = p.values?.includes(text)
        ? valueTexts(op, p.id, text).full
        : encodingOrDefault(text).name;
      return { width: textColumns(name) * 6.9 + 25, height: 30 };
    }
    case 'bytes':
      return { width: 275, height: 44 + (bytesLines(value, form) - 1) * FIELD_LINE };
    case 'number':
      return { width: 168, height: 58 };
    case 'regex':
      return { width: 202, height: 34 };
    case 'fakeFields':
      return fakeFieldsSize(text);
    case 'datePattern':
      return datePattern(text);
    case 'text': {
      // Chips on the field's edge: Lines and the length, an alphabet's size, the action's button
      const chips = p.alphabet || p.lines !== false || p.action || p.offsetPresets;
      const drawn = shownText(text) + (Array.from(text).length > SHOWN_CHARS ? '…' : '');
      const heightIn = (width: number) =>
        (chips ? 44 : 32) + (textLines(drawn, width) - 1) * FIELD_LINE;
      return { width: 240, height: heightIn(240), heightIn };
    }
    default:
      return { width: textWidth(JSON.stringify(value) ?? '', 13), height: ROW };
  }
}

const TALL = new Set<OpParam['control']>(['bytes', 'number', 'text', 'datePattern', 'regex']);

function paramRow(
  op: string,
  p: OpParam,
  id: string,
  label: string,
  value: BmParam | undefined,
  form: string | undefined,
  wired: boolean
): Row {
  const { heightIn, ...control } = controlOf(op, p, value, form);
  if (wired && p.control === 'number') control.height = WIRED_NUMBER;
  const over = p.control === 'fakeFields';
  const beside = over ? FRAME : FRAME + ROW_SIDES + textWidth(label, 14) + ROW_GAP;
  return {
    id,
    height: control.height,
    width: beside + control.width,
    ...(heightIn ? { heightIn: node => heightIn(node - beside) } : {}),
    port: TALL.has(p.control) ? TALL_LABEL : control.height / 2,
  };
}

const inputRow = (id: string): Row => ({ id, width: 0, height: ROW, port: ROW / 2 });

/**
 * The node its rows make: the rows under the header, `fold` after the first `fold.after` of them. A
 * title never widens it: a long one is cut
 */
function nodeOf(
  rows: readonly Row[],
  strips: readonly { id: string; height: number }[],
  fold?: { after: number; width: number }
): NodeRows {
  const width = Math.ceil(
    Math.max(OP_NODE_MIN_WIDTH, fold?.width ?? 0, ...rows.map(row => row.width))
  );
  const ports = new Map<string, number>();
  let height = NODE_HEADER;
  if (rows.length || fold) height += BODY_TOP;
  rows.forEach((row, i) => {
    if (fold?.after === i) height += FOLD;
    ports.set(row.id, height + row.port);
    height += rowHeight(row, width);
  });
  if (fold && fold.after >= rows.length) height += FOLD;
  if (rows.length || fold) height += BODY_BOTTOM;
  for (const strip of strips) {
    ports.set(strip.id, height + strip.height / 2);
    height += strip.height;
  }
  return { width, height: Math.ceil(height), ports };
}

/**
 * An op's node with these parameters and wires into it, the advanced ones' rows shown when `open`
 */
export function opRows(
  spec: OpSpec,
  params: Readonly<Record<string, BmParam>>,
  forms: Readonly<Record<string, string>> = {},
  open = false,
  wired: Wired = NO_WIRES
): NodeRows {
  const values = { ...defaultParams(spec), ...params };
  const { basic: always, options, folded } = paramRows(spec, values, wired, open);
  const row = (p: OpParam): Row =>
    spec.id === QUERY_OP && p.id === 'expression'
      ? // Its own field: the label over it, its words under it
        { id: p.id, width: 0, height: 61, port: ROW / 2 }
      : paramRow(
          spec.id,
          p,
          p.id,
          opText(spec.id, `params.${p.id}.label`),
          values[p.id],
          forms[p.id],
          wired.has(p.id)
        );
  const basic = [...spec.inputs.map(p => inputRow(p.id)), ...always.map(row)];
  const changed = folded.filter(p => !isDefaultValue(p, values[p.id]));
  const outputs = outputsShownOf(spec, values, new Set<string>());
  // Query draws its own: how many it found in a row, then each value, then the matches
  const drawn =
    spec.id === QUERY_OP
      ? ['count', 'values', 'out'].flatMap(id => outputs.filter(p => p.id === id))
      : outputs;
  const strips = drawn.map(p => ({
    id: p.id,
    height: spec.id === QUERY_OP && p.id === 'count' ? ROW : STRIP,
  }));
  const summary = changed.map(p => opText(spec.id, `params.${p.id}.label`)).join(', ');
  return nodeOf(
    [...basic, ...options.map(row)],
    strips,
    options.length || folded.length
      ? { after: basic.length, width: textWidth(`More options ${summary}`, 12) + 60 }
      : undefined
  );
}

/** A chain's node with these values of the parameters shown on it */
export function chainRows(
  definition: ChainDoc,
  params: Readonly<Record<string, BmParam>>,
  forms: Readonly<Record<string, string>> = {},
  wired: Wired = NO_WIRES
): NodeRows {
  const { inputs, outputs } = chainPorts(definition);
  const promoted = promotedParams(definition);
  const values = Object.fromEntries(promoted.map(p => [p.id, params[p.id] ?? p.value]));
  const spec = { params: promoted.map(p => ({ ...p.param, id: p.id, default: p.value })) };
  const shown = new Set(rowsShown(spec as Pick<OpSpec, 'params'>, values, wired));
  const made = nodeOf(
    [
      ...inputs.map(p => inputRow(p.port)),
      ...promoted
        .filter(p => shown.has(p.id))
        .map(p =>
          paramRow(
            p.op,
            p.param,
            p.id,
            chainPortLabel(definition, { port: p.id, name: p.name, param: true }),
            values[p.id],
            forms[p.id],
            wired.has(p.id)
          )
        ),
    ],
    outputs.map(p => ({ id: p.port, height: STRIP }))
  );
  return inputs.length || outputs.length ? made : { ...made, height: made.height + EMPTY_CHAIN };
}

/** An op's rows by its id; null for one this build doesn't know */
export function opRowsOf(
  op: string,
  params: Readonly<Record<string, BmParam>>,
  forms?: Readonly<Record<string, string>>,
  open?: boolean,
  wired?: Wired
): NodeRows | null {
  const spec = specOf(op);
  return spec ? opRows(spec, params, forms, open, wired) : null;
}
