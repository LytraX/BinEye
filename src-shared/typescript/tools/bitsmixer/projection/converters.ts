/**
 * The converter on a wire (bitsmixer-nodes.md 1.2): a
 * wire whose two ends' types differ, where a conversion needs a choice, carries a converter, drawn
 * as a small chip on the wire (`wire-chip.tsx`):
 * - **`bytes` into a port that takes only `text`:** *Decode text*, UTF-8 and *Invalid bytes: Error*
 *   by default: binary data is the chip's error, naming the first byte that
 *   isn't UTF-8, never U+FFFD flowing on. Never *Detect* by default: nothing is guessed;
 * - **`text` into a `bytes` port:** *Encode text*, UTF-8 by default. At UTF-8 without a BOM it's a
 *   pass-through: a text is UTF-8 inside, so its own bytes go on, with no op run and no copy.
 *   Another encoding, or a BOM, runs Encode text.
 * - **`record` into a bytes or text port:** *Format JSON*, minified by default.
 * - **`image` into a `bytes` port:** *Pixels to bytes*, the rows as they lie, nothing copied.
 * - **`bytes` into an `image` port:** *Decode image*, the bytes as a picture file.
 *
 * It belongs to the wire: its parameters are on the edge (`BmEdge.converter`, left out while they
 * are the defaults), it can't be deleted, moved or bypassed alone, and removing the wire removes it.
 * When the types stop differing it goes (`tidyConverters`); when they differ again it comes back
 * with its defaults. Inside it's the op itself, a hidden node of the engine's graph
 * (`converterId`), cached and versioned, with its own status. *Turn into a node* makes it an
 * ordinary node (`insert-parse.ts`, `turnIntoNode`).
 *
 * A list of bytes into a text port is decoded per item, as the op runs on a list.
 */
import type { BmParam } from '../client/types';
import type { PortRef } from '../../../format/words';
import { itemOf } from '../list-types';
import { defaultParams } from './op-defaults';
import type { OpLookup } from './ports';
import type { BmEdge, ConverterOp } from './sheet';

export const DECODE_TEXT = 'text.encoding.decode';
export const ENCODE_TEXT = 'text.encoding.encode';
export const FORMAT_JSON = 'format.json.format';
export const PIXELS_TO_BYTES = 'image.raw.to-bytes';
export const MAKE_IMAGE = 'image.raw.make';
export const DECODE_IMAGE = 'image.file.decode';
/** The op that draws an SVG at any size, on any ground: Decode image's drawing turns into it */
export const DRAW_SVG = 'image.svg.draw';
/** The op that finds a picture's QR codes: its node says how many, and how the text was read */
export const READ_QR = 'image.qr.read';
/** The op that switches a picture's channels: its node says what the picture became */
export const CHANNELS_OP = 'image.channels.select';
/** What an output of it says when a sound file just doesn't have that: no fault of the node */
export const DECODE_LACKS: ReadonlySet<string> = new Set(
  ['noPalette', 'noDelay'].map(id => `${DECODE_IMAGE}.errors.${id}`)
);

/** The converter's own defaults over its op's: Decode text's invalid bytes are an error (1.2) */
const OWN_DEFAULTS: Record<ConverterOp, Record<string, BmParam>> = {
  [DECODE_TEXT]: { encoding: 'utf-8', invalid: 'error' },
  [ENCODE_TEXT]: { encoding: 'utf-8' },
  [FORMAT_JSON]: { style: 'minified' },
  [PIXELS_TO_BYTES]: {},
  [DECODE_IMAGE]: {},
};

/** A converter's fields this build reads and writes */
const CONVERTER_FIELDS = new Set(['op', 'opVersion', 'params']);

/**
 * The converter a wire needs between what it carries and the type its port takes, or null: Decode
 * text for bytes into a `text` port, Encode text for text into a `bytes` port (a list of either,
 * per item)
 */
export function converterOpFor(
  carried: string,
  portType: string | undefined,
  accepts?: readonly string[]
): ConverterOp | null {
  const takesText = (type: string | undefined) => type === 'bytes' || type === 'text';
  if (
    carried === 'record' &&
    portType &&
    portType !== 'any' &&
    portType !== 'record' &&
    !accepts?.includes('record') &&
    (takesText(portType) || accepts?.includes('text'))
  )
    return FORMAT_JSON;
  if (carried === 'image')
    return portType === 'bytes' && !accepts?.includes('image') ? PIXELS_TO_BYTES : null;
  // A list of files would give a list of pictures, which doesn't exist
  if (portType === 'image') return carried === 'bytes' ? DECODE_IMAGE : null;
  const item = itemOf(carried) ?? carried;
  if (item === 'bytes' && portType === 'text') return DECODE_TEXT;
  if (item === 'text' && portType === 'bytes') return ENCODE_TEXT;
  return null;
}

/** The type a converted wire gives its port: the carried type, its item converted */
export function convertedType(carried: string, op: ConverterOp): string {
  const to =
    op === DECODE_IMAGE ? 'image' : op === ENCODE_TEXT || op === PIXELS_TO_BYTES ? 'bytes' : 'text';
  return itemOf(carried) !== null ? `list<${to}>` : to;
}

/** The output of a converter's op that goes on */
export function converterOutput(op: string): string {
  return op === DECODE_IMAGE ? 'image' : 'out';
}

/** A wire's converter in full: its op, and its parameters (the stored ones over the defaults) */
export interface ActiveConverter {
  op: ConverterOp;
  params: Record<string, BmParam>;
  /** Whether every parameter is its default (nothing is saved for it) */
  isDefault: boolean;
  /** Its op's version in the document, when it's newer than this build's */
  opVersion?: number;
  /** It has what only a newer build knows, its op's version or a parameter: saved, defaults or not */
  newer: boolean;
}

/**
 * Whether the converter gives the text's own bytes: Encode text to UTF-8 without a BOM (a text is
 * UTF-8 inside), so the engine wires the text straight in, with no op and no copy
 */
export function passesThrough(c: Pick<ActiveConverter, 'op' | 'params'>): boolean {
  return c.op === ENCODE_TEXT && c.params.encoding === 'utf-8' && c.params.bom !== true;
}

/**
 * The type a wire gives its port: the converter's, when one runs on it. A text that passes through
 * stays a text in the engine, so an output that follows its input's type gives texts too
 */
export function typeGiven(
  carried: string,
  conv: Pick<ActiveConverter, 'op' | 'params'> | null | undefined
): string {
  return conv && !passesThrough(conv) ? convertedType(carried, conv.op) : carried;
}

/** The engine's id of a wire's converter, by its receiver (a sheet's ids never have a `~`) */
export function converterId(to: PortRef): string {
  return `${to.node}~conv~${to.port}`;
}

/** A wire's converter in the engine's graph */
export function isConverterNode(id: string): boolean {
  return id.includes('~conv~');
}

/** The receiver a converter's engine id names */
export function converterReceiver(id: string): PortRef | null {
  const at = id.indexOf('~conv~');
  return at < 0 ? null : { node: id.slice(0, at), port: id.slice(at + 6) };
}

/**
 * The edges with each converter that no longer applies gone: its wire's types stopped differing,
 * or now need the other op. The same array when nothing goes. `needs` is the op each wire needs now;
 * `known` gives a wire that was kept as read for one of its ends (`unknownEnd`) this build's
 * converter, once both its ends are known; `kept` is the other way, for a wire whose start this
 * build can't tell any more, or null
 */
export function tidyConverters<E extends BmEdge>(
  edges: readonly E[],
  needs: (edge: E) => ConverterOp | null,
  known: (edge: E) => E = e => e,
  kept: (edge: E) => E | null = () => null
): E[] {
  let changed = false;
  const next = edges.map(e => {
    // A newer BinEye's converter stays as it was read
    if (e.converter?.raw) {
      const own = known(e);
      changed ||= own !== e;
      return own;
    }
    if (!e.converter) return e;
    if (needs(e) === e.converter.op) return e;
    changed = true;
    const asRead = kept(e);
    if (asRead) return asRead;
    const { converter: _gone, ...rest } = e;
    void _gone;
    return rest as E;
  });
  return changed ? next : (edges as E[]);
}

export function converterRules(specOf: OpLookup) {
  /** The converter's parameters by default: its op's defaults, with its own over them */
  function converterDefaults(op: ConverterOp): Record<string, BmParam> {
    const spec = specOf(op);
    return { ...(spec ? defaultParams(spec) : {}), ...OWN_DEFAULTS[op] };
  }

  /** The converter on a wire that needs `op`: what it keeps, when it's for the same op */
  function activeConverter(edge: BmEdge, op: ConverterOp): ActiveConverter {
    const defaults = converterDefaults(op);
    const kept = edge.converter?.op === op ? edge.converter.params : {};
    const params = { ...defaults, ...kept };
    const isDefault = Object.keys(params).every(
      k => JSON.stringify(params[k]) === JSON.stringify(defaults[k])
    );
    const opVersion = edge.converter?.op === op ? edge.converter.opVersion : undefined;
    const newer = opVersion !== undefined || Object.keys(params).some(k => !(k in defaults));
    return { op, params, isDefault, newer, ...(opVersion !== undefined ? { opVersion } : {}) };
  }

  /**
   * A wire with the converter a document has on it, as this build runs it: the parameters that
   * aren't the defaults, its op's version when it's a newer one. Null when this build can't run it
   * (another op, or fields it doesn't know). A newer version alone isn't a reason: as an op node,
   * it runs the op this build has
   */
  function withReadConverter<E extends BmEdge>(
    edge: E,
    c: { op?: unknown; opVersion?: unknown; params?: unknown }
  ): E | null {
    const op = c.op as ConverterOp;
    const spec = op in OWN_DEFAULTS ? specOf(op) : undefined;
    if (!spec || !Object.keys(c).every(key => CONVERTER_FIELDS.has(key))) return null;
    const { converter: _raw, ...rest } = edge;
    void _raw;
    let out =
      typeof c.opVersion === 'number' && c.opVersion > spec.version
        ? { ...rest, converter: { op, params: {}, opVersion: c.opVersion } }
        : rest;
    for (const [k, v] of Object.entries(c.params ?? {}))
      out = withConverterParam(out as E, op, k, v as BmParam);
    return out as E;
  }

  /**
   * A wire with its converter as a document has it, whole: for one whose start this build can't
   * tell. Null without a converter of this build's
   */
  function withKeptConverter<E extends BmEdge>(edge: E): E | null {
    if (!edge.converter || edge.converter.raw) return null;
    const op = edge.converter.op as ConverterOp;
    const { params, opVersion = specOf(op)?.version ?? 1 } = activeConverter(edge, op);
    return { ...edge, converter: { op, params: {}, raw: { op, opVersion, params } } };
  }

  /**
   * The edge with its converter's parameter set: kept on the edge while any differs from the
   * defaults, left out once they're all the defaults again, unless a newer op version has to be
   * kept with it
   */
  function withConverterParam<E extends BmEdge>(
    edge: E,
    op: ConverterOp,
    param: string,
    value: BmParam
  ): E {
    const defaults = converterDefaults(op);
    const kept = { ...(edge.converter?.op === op ? edge.converter.params : {}), [param]: value };
    for (const k of Object.keys(kept)) {
      if (JSON.stringify(kept[k]) === JSON.stringify(defaults[k])) delete kept[k];
    }
    const { converter: old, ...rest } = edge;
    const opVersion = old?.op === op ? old.opVersion : undefined;
    if (!Object.keys(kept).length && opVersion === undefined) return rest as E;
    return {
      ...rest,
      converter: { op, params: kept, ...(opVersion !== undefined ? { opVersion } : {}) },
    } as E;
  }
  return {
    converterDefaults,
    activeConverter,
    withReadConverter,
    withKeptConverter,
    withConverterParam,
  };
}
