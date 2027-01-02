/**
 * BitsMixer's operation spec (`op.json`), as a zod schema.
 *
 * Every op folder under `src-shared/ops/<category>/<name>/` has an `op.json` that this schema checks.
 * The JSON Schema `src-shared/ops/op.schema.json` (for editors) is generated from it by
 * `scripts/bitsmixer/write-op-schema.mjs`, and `op-spec.test.ts` checks that the two still agree.
 *
 * Kept free of imports other than zod: the generator runs it under plain Node.
 */
import { z } from 'zod';
import { readInt } from '../../format/common/int-value';
import { firstSentence } from '../../utils/first-sentence';
import { lengthOk } from '../../utils/length-constraint';
import { exampleInputProblem, mixesForms } from './example-input';

/** The value types of a port (bitsmixer-nodes.md 1.1) */
export const VALUE_TYPES = ['bytes', 'text', 'number', 'bool', 'record', 'list', 'image'] as const;

/**
 * Whether a port of type `port` takes a value of type `value` as it is. A `bytes` port takes `text`
 * as its UTF-8 bytes: text is UTF-8 inside (bitsmixer-nodes.md 1.1), so nothing is converted, and
 * the wire shows a `UTF-8` chip. Not the other way: `bytes` into `text` needs Decode text. The
 * engine has the same rule (op_spec.h `portTakes`).
 */
export function portTakes(port: string, value: string): boolean {
  return value === port || (port === 'bytes' && value === 'text');
}

/** The picker's categories; an op's id starts with its category */
export const CATEGORIES = [
  'encode',
  'text',
  'bytes',
  'bits',
  'hash',
  'cipher',
  'kdf',
  'pq',
  'token',
  'pki',
  'web',
  'compress',
  'analyse',
  'extract',
  'parse',
  'record',
  'format',
  'date',
  'bridge',
  'generate',
  'list',
  'math',
  'image',
] as const;

/** The categories' order where people read them: the picker, the documentation */
export const CATEGORY_ORDER: readonly (typeof CATEGORIES)[number][] = [
  'encode',
  'text',
  'bytes',
  'bits',
  'hash',
  'cipher',
  'kdf',
  'pq',
  'token',
  'pki',
  'web',
  'compress',
  'analyse',
  'extract',
  'parse',
  'record',
  'format',
  'date',
  'bridge',
  'math',
  'list',
  'image',
  'generate',
];

/** The item types of a `list<T>` that can be written as text; images are PORT_ITEM_TYPES' own */
export const LIST_ITEM_TYPES = ['bytes', 'text', 'number', 'bool'] as const;

/** Every item type of a `list<T>` (bitsmixer-lists.md 1): no lists of lists or of records */
export const PORT_ITEM_TYPES = [...LIST_ITEM_TYPES, 'image'] as const;

/** The types a chain's port may carry (bitsmixer-chains.md 1.1): no `any` */
export const CHAIN_PORT_TYPES = [
  ...LIST_ITEM_TYPES,
  'record',
  'image',
  ...LIST_ITEM_TYPES.map(type => `list<${type}>` as const),
] as const;
export type ChainPortType = (typeof CHAIN_PORT_TYPES)[number];

/** The parameter types (bitsmixer-nodes.md 3.2) */
export const PARAM_TYPES = [
  'enum',
  'bool',
  'int',
  'bytes',
  'text',
  'number',
  'range',
  'regex',
  'encoding',
] as const;

/** The fixed set of controls (bitsmixer-nodes.md 4.2), each with the parameter types it can show */
export const CONTROL_TYPES = {
  choice: ['enum'],
  segmented: ['enum'],
  // Four switches, R, G, B and A: the enum has every combination by its letters, and `none`
  channels: ['enum'],
  toggle: ['bool'],
  stepper: ['int'],
  number: ['int', 'number'],
  bytes: ['bytes'],
  text: ['text'],
  datePattern: ['text'],
  // Fake data's fields, a row each (the JSON text fake-fields.ts reads and writes)
  fakeFields: ['text'],
  regex: ['regex'],
  encoding: ['encoding'],
  bits: ['int', 'number'],
  range: ['range'],
  bitRange: ['range'],
} as const satisfies Record<string, readonly (typeof PARAM_TYPES)[number][]>;

export const CONTROLS = Object.keys(CONTROL_TYPES) as (keyof typeof CONTROL_TYPES)[];

/** Which port types can carry a parameter's value when the parameter is wired */
export const PORT_TYPES_FOR_PARAM: Record<(typeof PARAM_TYPES)[number], readonly string[]> = {
  enum: [],
  bool: ['bool', 'number'],
  int: ['number'],
  bytes: ['bytes'],
  // A number typed as text (Range's From, To and Step): a wired number arrives as its text
  text: ['text', 'number'],
  number: ['number'],
  range: [],
  regex: ['text'],
  encoding: [],
};

const ID = /^[a-z][a-zA-Z0-9]*$/;
/**
 * An error's text key: its id, or its id with an i18next plural suffix (`fieldCountHeader_one`),
 * the form i18next picks by the error's `count` value
 */
const ERROR_KEY = /^[a-z][a-zA-Z0-9]*(_(zero|one|two|few|many|other))?$/;
export const OP_ID = /^[a-z][a-z0-9]*\.[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

const intLen = z.number().int().min(0);

/** The most random bytes Generate stores where the spec gives the count */
const MOST_GENERATED = 64;

/** A port constraint (bitsmixer-nodes.md 1.4) */
export const constraintSchema = z.strictObject({
  len: z
    .union([
      intLen,
      z.array(intLen).min(1),
      z.strictObject({ min: intLen.optional(), max: intLen.optional() }),
    ])
    .optional(),
  width: z
    .union([
      z.number().int().min(1).max(1024),
      z.strictObject({
        min: z.number().int().min(1).max(1024).optional(),
        max: z.number().int().min(1).max(1024).optional(),
      }),
    ])
    .optional(),
  multipleOf: z.number().int().min(1).optional(),
});

/**
 * Shown only while another parameter has a value (`equals`), or one of several (`in`: XML to
 * JSON's Always arrays for, shown for two conventions of three)
 */
const visibleWhenSchema = z.union([
  z.strictObject({
    param: z.string().regex(ID),
    equals: z.union([z.boolean(), z.number(), z.string()]),
  }),
  z.strictObject({
    param: z.string().regex(ID),
    in: z.array(z.union([z.boolean(), z.number(), z.string()])).min(1),
  }),
]);

/** An enum parameter's values that turn a rule on (seekableWhen, holdOutput) */
const whenInSchema = z.strictObject({
  param: z.string().regex(ID),
  in: z.array(z.string().regex(ID)).min(1),
});

/** The summaries an output's row can show in its preview's place (`previewSummary`) */
export const PREVIEW_SUMMARIES = ['textArt'] as const;
export type PreviewSummary = (typeof PREVIEW_SUMMARIES)[number];

export const portSchema = z.strictObject({
  id: z.string().regex(ID),
  type: z.enum(VALUE_TYPES),
  optional: z.boolean().optional(),
  /**
   * Other types an input takes as they are, besides the rule every port has (a `bytes` port
   * takes `text` as its UTF-8 bytes, `portTakes`); the port is drawn as its own `type`
   */
  accepts: z.array(z.enum(VALUE_TYPES)).min(1).optional(),
  variadic: z
    .strictObject({ min: z.number().int().min(0), max: z.number().int().min(1) })
    .optional(),
  constraint: constraintSchema.optional(),
  /** A port of type `list`: the item types it takes; absent, any but images, which it has to name */
  items: z.array(z.enum(PORT_ITEM_TYPES)).min(1).optional(),
  /**
   * An output whose type follows an input's: for an output of type `list`, a list of
   * that input's (item) type (Split: a list of texts from a text); otherwise that input's item type
   * when it's a list (Item at, Join), or its own type
   */
  typeOf: z.string().regex(ID).optional(),
  /**
   * An output of type `list` whose item type is an enum parameter's value (`text`, `number`,
   * `bool`, `bytes`: Query's Values)
   */
  itemParam: z.string().regex(ID).optional(),
  /**
   * An output the op node doesn't draw: only the page's own nodes read it (Equal's first
   * differing offset, for the Check monitor's words). It's an output like any other in the engine
   */
  internal: z.boolean().optional(),
  /**
   * An output made by a run of its own, only when something asks for it (Decode image's All
   * frames): the others don't wait for it. `without`: the parameters it doesn't follow, so another
   * value of one leaves it as it is. A whole op's, in the engine `OpContext::wants`
   */
  apart: z.strictObject({ without: z.array(z.string().regex(ID)).min(1).optional() }).optional(),
  /**
   * An optional input whose source fails arrives absent, as an unwired one does, instead of
   * failing the op (the Check monitor's summary counts a row that failed as not passed,
   * and the other rows still count). Only on an optional input
   */
  absentWhenFailed: z.boolean().optional(),
  /**
   * An output drawn only while a parameter has a value (AES encrypt's Tag, for GCM);
   * a wired one is always drawn. The engine gives it in every case (empty where it has none)
   */
  visibleWhen: visibleWhenSchema.optional(),
  /**
   * An output whose value's start says nothing in a row (a picture drawn in characters): its row
   * shows words in its preview's place, the value's size chip as before. `textArt`: "Text art ·
   * <characters> × <lines>", from the value. A text output's
   */
  previewSummary: z.enum(PREVIEW_SUMMARIES).optional(),
  /**
   * A record output over bytes of its own, not its input's (JWT Decode's header and claims, read
   * from base64url): its offsets aren't its input's, so the op isn't a parser for the Tree view's
   * highlighting (`isParserSpec`). A record output's
   */
  ownBytes: z.boolean().optional(),
});

/** A literal bytes value: hex, UTF-8 text or base64 */
export const bytesLiteralSchema = z.union([
  z.strictObject({ hex: z.string().regex(/^([0-9a-fA-F]{2})*$/) }),
  z.strictObject({ text: z.string() }),
  z.strictObject({ base64: z.string() }),
]);

export const paramSchema = z.strictObject({
  id: z.string().regex(ID),
  type: z.enum(PARAM_TYPES),
  // An int's default, min and max past 2^53 are strings, as Words' documents write integers
  // (`"0xFFFFFFFFFFFFFFFF"`, read by Words' readInt, format/common/int-value.ts): a JSON
  // number there isn't exact in every reader
  default: z.union([z.boolean(), z.number(), z.string(), bytesLiteralSchema]),
  control: z.enum(CONTROLS as [keyof typeof CONTROL_TYPES, ...(keyof typeof CONTROL_TYPES)[]]),
  /** A page action that fills this parameter with a value, saved like an edit */
  action: z.enum(['now', 'generate']).optional(),
  /**
   * Number of random bytes to store, one the constraint allows (a bytes field that holds another
   * allowed length keeps it: `generatedLength`), and any additional parameters filled from the page
   * clock
   */
  actionBytes: z.number().int().min(1).max(MOST_GENERATED).optional(),
  actionFills: z.record(z.string().regex(ID), z.literal('now')).optional(),
  /** A node that is placed has a generated value from the start, where the default gives no result */
  fresh: z.literal(true).optional(),
  /**
   * A bytes parameter whose exact length follows an enum parameter's value (SLH-DSA's seed, by its
   * set): a length for each of the enum's values. The page's length and Generate's byte count are
   * then the chosen value's (`sizedParam`), in place of `constraint` and `actionBytes`. Only the
   * page reads it: the op checks the length itself, so its error names the value. A `constraint`
   * beside it lists every value's length, for the engine and the wires (DES's key)
   */
  lenBy: z
    .strictObject({
      param: z.string().regex(ID),
      len: z.record(z.string().regex(ID), z.number().int().min(1).max(1024)),
    })
    .optional(),
  /** Named fixed-offset presets offered beside an editable offset */
  offsetPresets: z
    .array(z.enum(['none', 'given', 'UTC']))
    .min(1)
    .optional(),
  /** An enum's values; an encoding's choices besides the table's ids (auto, detect) */
  values: z.array(z.string().regex(ID)).min(1).optional(),
  min: z.union([z.number(), z.string()]).optional(),
  max: z.union([z.number(), z.string()]).optional(),
  step: z.number().optional(),
  advanced: z.boolean().optional(),
  /**
   * What an `int` parameter counts: `bytes`, a size, so its field also reads `1 GiB`,
   * `1.5 MiB`, `20 kB` and shows the value in the largest IEC unit that divides it. Only the page
   * reads it: the value, its range and the engine are the same with or without it, so it never
   * changes an op's version
   */
  unit: z.enum(['bytes']).optional(),
  /** Shown only while another parameter has a value (`visibleWhenSchema`) */
  visibleWhen: visibleWhenSchema.optional(),
  constraint: constraintSchema.optional(),
  /**
   * A text parameter that is an alphabet: `size` printable ASCII characters, none
   * twice, none of `exclude` (alphabet.ts); the control and the op both check it
   */
  alphabet: z
    .strictObject({ size: z.number().int().min(2).max(94), exclude: z.string().optional() })
    .optional(),
  /**
   * A text parameter that holds JSON: the engine reads it as its canonical text (no white space,
   * each object's members by name), so two texts of one value are one cache key (the Tree node's
   * template). Text that isn't JSON is kept as it is, for the op to refuse
   */
  canonical: z.enum(['json']).optional(),
  /**
   * A text parameter that holds one line (a name, a number, a path): its field has no Lines chip
   * and no length chip, and refuses a line break. Only the page reads it, so it never changes an
   * op's version. Absent: the text may hold line breaks
   */
  lines: z.literal(false).optional(),
  /**
   * A parameter the node writes from its own controls (Template's slots' rules): never drawn as a
   * row, never shown on a chain. The engine reads it as any other
   */
  internal: z.boolean().optional(),
  /**
   * The parameter can be wired: when it is, the wire wins (bitsmixer-nodes.md 3.2). `accepts`
   * as an input's: `list` takes a list whole instead of running the op per item
   */
  port: z
    .strictObject({
      type: z.enum(VALUE_TYPES),
      constraint: constraintSchema.optional(),
      accepts: z.array(z.enum(VALUE_TYPES)).min(1).optional(),
    })
    .optional(),
  /**
   * An enum whose values are operations the picker lists one by one (the Math ops): each
   * value's names, as the picker finds it ("add", "plus", "+"); picking one adds the op set to it
   */
  picks: z.record(z.string().regex(ID), z.array(z.string().min(1)).min(1)).optional(),
});

const exact = { exact: z.boolean() };
/** The output's size, when it's known up front (14.5.2): same, a ratio, fixed, or unknown */
export const outputSizeSchema = z.union([
  z.strictObject({ same: z.literal(true), ...exact }),
  z.strictObject({
    ratio: z.tuple([z.number().int().min(1), z.number().int().min(1)]),
    ...exact,
  }),
  z.strictObject({ fixed: z.number().int().min(0), ...exact }),
  z.strictObject({ unknown: z.literal(true) }),
]);

export const limitsSchema = z.strictObject({
  /** An op that needs one contiguous buffer declares its maximum input (17.4); null: any size */
  maxInput: z.number().int().min(1).nullable().optional(),
  /** The output's budget, absolute and/or as a ratio to the input */
  outputBudget: z
    .strictObject({
      ratio: z.number().positive().optional(),
      absolute: z.number().int().min(0).optional(),
    })
    .optional(),
  /** An estimate for progress, in ms per MB */
  timePerMB: z.number().positive().optional(),
});

export const noteSchema = z.strictObject({
  engine: z.enum(['native', 'wasm', 'js']),
  kind: z.enum(['slower', 'unavailable', 'limited']),
  factor: z.number().positive().optional(),
});

function readFormatSchema<Id extends z.ZodType<string>>(id: Id) {
  return z.union([
    id,
    z.strictObject({
      id,
      params: z.record(
        z.string().regex(ID),
        z.union([
          z.boolean(),
          z.number(),
          z.string(),
          z.strictObject({ hex: z.string().regex(/^([0-9a-fA-F]{2})*$/) }),
        ])
      ),
    }),
  ]);
}

const readFormat = readFormatSchema(z.string().regex(/^[a-z0-9][a-z0-9+-]*$/));
type ReadFormat = z.infer<typeof readFormat>;

export function readFormatId(read: ReadFormat): string {
  return typeof read === 'string' ? read : read.id;
}

/** A vcpkg port an op's output depends on, at the version of the manifest's baseline */
const libraryRefSchema = z.strictObject({
  vcpkg: z.string().min(1),
  version: z.string().min(1),
  license: z.string(),
});

export const opSpecSchema = z.strictObject({
  $schema: z.string().optional(),
  /** `<category>.<family>.<name>`: never reused, never renamed */
  id: z.string().regex(OP_ID),
  /** The behaviour's version, in releases: one more in a release whose outputs changed (check-version-bump.mjs) */
  version: z.number().int().min(1),
  /** The stored parameters' version: a bump needs a migration */
  paramsVersion: z.number().int().min(1),
  category: z.enum(CATEGORIES),
  /**
   * Used by the page itself, not offered in the picker (the text monitor's line index):
   * the engine runs it as any other op
   */
  internal: z.boolean().optional(),
  aliases: z.array(z.string().min(1)).optional(),
  reads: z.array(readFormat).min(1).optional(),
  /**
   * The format descriptions the op runs (src-shared/formats/<id>.bmf): their versions are part of
   * its cache key, so a description's change is never served from a stale result
   */
  formats: z
    .array(z.string().regex(/^[a-z0-9+-]+$/))
    .min(1)
    .optional(),
  /** The first BinEye with the op */
  since: z.string().regex(/^\d+\.\d+\.\d+$/),
  inputs: z.array(portSchema),
  outputs: z.array(portSchema).min(1),
  params: z.array(paramSchema),
  shape: z.enum(['streaming', 'windowed', 'whole', 'iterative', 'effect']),
  seekable: z.boolean(),
  /**
   * A seekable op seeks only while an enum parameter has one of these values (AES's
   * ECB, CTR and CBC decrypt); without it, always
   */
  seekableWhen: whenInSchema.optional(),
  /**
   * A streaming op's outputs are held until its run ends (an AEAD's decrypt, its
   * plaintext seen only once the tag is checked): always, or while an enum parameter has one of
   * `in`'s values
   */
  holdOutput: z.union([z.strictObject({}), whenInSchema]).optional(),
  outputSize: outputSizeSchema,
  limits: limitsSchema.optional(),
  engines: z.strictObject({
    native: z.boolean(),
    wasm: z.boolean(),
    js: z.boolean().optional(),
  }),
  purity: z.enum(['pure', 'seeded', 'effect']),
  notes: z.array(noteSchema).optional(),
  /**
   * Some inputs give an error: a decoder, a parser, an unpad. Repeat offers
   * *until it fails* only on these; an op that accepts any input (an encoder, XOR, Reverse) never
   * stops that way
   */
  failsOnInput: z.boolean(),
  /** The parameter that decides how often it fails (Base64 decode's Strict), for the hint */
  failsWith: z.string().regex(ID).optional(),
  /**
   * Run per item: an item whose run gives one of the op's own errors is left out of the
   * list, counted, while this parameter has this value (Text to number's *Items that don't fit:
   * Skip*). Otherwise an item's error stops the node, naming the item
   */
  skipItems: z
    .strictObject({ param: z.string().regex(ID), equals: z.union([z.string(), z.boolean()]) })
    .optional(),
  /** Bypass (bitsmixer-nodes.md 2.10): the input passed to the output unchanged */
  passThrough: z.strictObject({ from: z.string().regex(ID), to: z.string().regex(ID) }).optional(),
  /**
   * The external library the op uses, or the libraries when its output depends on several (Generate
   * QR's symbol and its PNG's compression): a change of any one's version is the op's
   */
  library: z.union([libraryRefSchema, z.array(libraryRefSchema).min(1)]).optional(),
});

/**
 * A parameter several ops share, by its name in `src-shared/ops/shared-params.json` (every
 * decompressor's and Extract file's Most output): the op's param is that definition under
 * its own id. Only the id is the op's, so a change to the definition is made once
 */
export const sharedParamRefSchema = z.strictObject({
  id: z.string().regex(ID),
  shared: z.string().regex(ID),
});

/** `src-shared/ops/shared-params.json`: the shared parameters, by name, each a param without its id */
export const sharedParamsSchema = z.strictObject({
  $comment: z.string().optional(),
  params: z.record(z.string().regex(ID), paramSchema.omit({ id: true })),
});

export type SharedParams = z.infer<typeof sharedParamsSchema>;

/** op.json as it's written: a param may be a shared one's reference (`resolveSharedParams`) */
export const opFileSchema = opSpecSchema.extend({
  params: z.array(z.union([paramSchema, sharedParamRefSchema])),
});

/**
 * op.json's spec with its shared parameters' references replaced by their definitions; throws on a
 * name the file doesn't define, and on a reference with more than its id. scripts/bitsmixer/lib/ops.mjs
 * does the same for the generators
 * (plain Node: it can't import this file)
 */
export function resolveSharedParams(raw: unknown, shared: SharedParams): unknown {
  const spec = raw as { id?: unknown; params?: unknown };
  if (!Array.isArray(spec.params)) return raw;
  return {
    ...spec,
    params: spec.params.map((p: Record<string, unknown>) => {
      if (typeof p?.shared !== 'string') return p;
      const def = shared.params[p.shared];
      if (!def) throw new Error(`${String(spec.id)}: no shared parameter "${p.shared}"`);
      const extra = Object.keys(p).filter(k => k !== 'id' && k !== 'shared');
      if (extra.length) {
        throw new Error(
          `${String(spec.id)}: a shared parameter has only its id (${extra.join(', ')} given)`
        );
      }
      return { id: p.id, ...def };
    }),
  };
}

export type OpSpec = z.infer<typeof opSpecSchema>;
export type OpParam = z.infer<typeof paramSchema>;
export type OpPort = z.infer<typeof portSchema>;

/** Bypass's pair of ports (bitsmixer-nodes.md 2.10): the input passed on, the output it goes to */
export interface BypassPair {
  from: string;
  to: string;
  /** The spec names it (`passThrough`); otherwise it's inferred */
  declared: boolean;
}

/**
 * Why an op can't be bypassed: an input and an output of different types (Parse JSON: bytes in,
 * record out), no input to pass on (a generator), or several ports and no `passThrough`
 */
export type NoBypass =
  | { kind: 'types'; from: string; to: string }
  | { kind: 'noInput' }
  | { kind: 'ports' };

/**
 * Bypass's pair, the engine's rule (`OpSpec::bypassPair`, params.cpp): the spec's `passThrough`
 * when its two ports have one type, or, without one, the only input and the only output when they
 * have the same type. An `internal` output, which the node doesn't show, isn't counted. `text` into
 * `bytes` (portTakes) doesn't count: a pair needs one type.
 */
export function bypassPair(spec: OpSpec): BypassPair | NoBypass {
  if (spec.passThrough) {
    const from = spec.inputs.find(p => p.id === spec.passThrough?.from);
    const to = spec.outputs.find(p => p.id === spec.passThrough?.to);
    if (from && to && from.type === to.type) return { from: from.id, to: to.id, declared: true };
    return { kind: 'types', from: from?.type ?? '', to: to?.type ?? '' };
  }
  if (spec.inputs.length === 0) return { kind: 'noInput' };
  const shown = spec.outputs.filter(o => !o.internal);
  if (spec.inputs.length === 1 && shown.length === 1) {
    const [from] = spec.inputs;
    const [to] = shown;
    if (from.type === to.type) return { from: from.id, to: to.id, declared: false };
    return { kind: 'types', from: from.type, to: to.type };
  }
  return { kind: 'ports' };
}

export function isBypassPair(p: BypassPair | NoRepeat): p is BypassPair {
  return !('kind' in p);
}

/** Why an op can't repeat: bypass's reasons, or an op that isn't pure */
export type NoRepeat = NoBypass | { kind: 'impure' };

/**
 * Repeat's pair (the engine's `OpSpec::repeatPair`): bypass's pair on a pure op; the
 * pair's output feeds the pair's input on the next pass. Otherwise why not: bypass's reason, or an
 * op that isn't pure (`effect`: none of them pairs today, a seeded op's output changes per run).
 */
export function repeatPair(spec: OpSpec): BypassPair | NoRepeat {
  const p = bypassPair(spec);
  if (isBypassPair(p) && spec.purity !== 'pure') return { kind: 'impure' };
  return p;
}

/** The values of `visibleWhen`'s parameter that show a parameter: `equals`, or each of `in` */
export function visibleValues(
  when: NonNullable<OpSpec['params'][number]['visibleWhen']>
): readonly (boolean | number | string)[] {
  return 'in' in when ? when.in : [when.equals];
}

/**
 * Whether a parameter (or an output with `visibleWhen`) is shown for these values (the engine's
 * `ParamSpec::visibleIn`, which drops a hidden one from the cache key): always without
 * `visibleWhen`; else while its parameter has one of the values, that parameter's default when it
 * isn't set
 */
export function paramShown(
  spec: Pick<OpSpec, 'params'>,
  p: Pick<OpSpec['params'][number], 'visibleWhen'>,
  values: Readonly<Record<string, unknown>>
): boolean {
  const when = p.visibleWhen;
  if (!when) return true;
  const on = spec.params.find(q => q.id === when.param);
  if (on && !paramShown(spec, on, values)) return false;
  const value = values[when.param] ?? on?.default;
  return visibleValues(when).some(v => v === value);
}

/**
 * A parameter as its node's other values make it: with `lenBy`, its length and Generate's byte
 * count are those of the enum's value now. Any other parameter is returned as it is
 */
export function sizedParam(
  spec: Pick<OpSpec, 'params'>,
  p: OpParam,
  values: Readonly<Record<string, unknown>>
): OpParam {
  if (!p.lenBy) return p;
  const { param, len } = p.lenBy;
  const value = values[param] ?? spec.params.find(q => q.id === param)?.default;
  const size = typeof value === 'string' ? len[value] : undefined;
  if (size === undefined) return p;
  return {
    ...p,
    constraint: { len: size },
    ...(p.action === 'generate' ? { actionBytes: size } : {}),
  };
}

/**
 * How many random bytes Generate stores: as many as the field holds (`held`), when that's a length
 * the parameter takes, so a 16-byte key gives way to another of 16; else `actionBytes`
 */
export function generatedLength(p: OpParam, held: number): number | undefined {
  const keeps = held > 0 && held <= MOST_GENERATED && lengthOk(held, p.constraint?.len);
  return keeps ? held : p.actionBytes;
}

/**
 * The rules a JSON Schema can't say: unique ids, the control fits the type, the default fits the
 * parameter, an enum has values, the id starts with the category, a wired parameter's port type
 * can hold it, an effect op has the effect shape. Returns the problems found (empty when valid).
 */
export function checkOpSpecRules(spec: OpSpec): string[] {
  const problems: string[] = [];
  const say = (s: string) => problems.push(`${spec.id}: ${s}`);

  if (spec.id.split('.')[0] !== spec.category) {
    say(`the id must start with the category "${spec.category}"`);
  }
  const portIds = [...spec.inputs, ...spec.outputs].map(p => p.id);
  const paramIds = spec.params.map(p => p.id);
  const all = [...portIds, ...paramIds];
  for (const id of new Set(all)) {
    if (all.filter(x => x === id).length > 1) say(`the id "${id}" is used twice`);
  }
  const readIds = new Set<string>();
  for (const read of spec.reads ?? []) {
    const id = readFormatId(read);
    if (readIds.has(id)) say(`reads: "${id}" is declared twice`);
    readIds.add(id);
    if (typeof read === 'string') continue;
    for (const [key, value] of Object.entries(read.params)) {
      const param = spec.params.find(p => p.id === key);
      let valid = false;
      switch (param?.type) {
        case 'enum':
          valid = typeof value === 'string' && !!param.values?.includes(value);
          break;
        case 'int': {
          const integer =
            typeof value === 'number' || typeof value === 'string' ? readInt(value) : null;
          const min = param.min === undefined ? null : readInt(param.min);
          const max = param.max === undefined ? null : readInt(param.max);
          valid =
            integer !== null &&
            (min === null || integer >= min) &&
            (max === null || integer <= max);
          break;
        }
        case 'bool':
          valid = typeof value === 'boolean';
          break;
        case 'number':
        case 'range':
          valid =
            typeof value === 'number' &&
            Number.isFinite(value) &&
            (typeof param.min !== 'number' || value >= param.min) &&
            (typeof param.max !== 'number' || value <= param.max);
          break;
        case 'text':
        case 'regex':
        case 'encoding':
          valid = typeof value === 'string';
          break;
        case 'bytes':
          valid = typeof value === 'object';
          break;
      }
      if (!valid) say(`reads "${id}": invalid preset for param "${key}"`);
    }
  }
  for (const p of spec.params) {
    const allowed: readonly string[] = CONTROL_TYPES[p.control];
    if (!allowed.includes(p.type)) {
      say(`param "${p.id}": the control "${p.control}" can't show a ${p.type}`);
    }
    if (p.type === 'enum') {
      if (!p.values) say(`param "${p.id}": an enum needs values`);
      else if (typeof p.default !== 'string' || !p.values.includes(p.default)) {
        say(`param "${p.id}": the default must be one of the values`);
      }
    } else if (p.type === 'encoding') {
      // An encoding's values are choices besides the table's ids (Auto, Detect); the
      // engine checks a default against both
    } else if (p.values) {
      say(`param "${p.id}": only an enum or an encoding has values`);
    }
    if (p.type === 'bool' && typeof p.default !== 'boolean') {
      say(`param "${p.id}": the default must be a boolean`);
    }
    if (p.type === 'int') {
      // Exact: a safe JSON integer, or an integer string (decimal, 0x, 0b, 0o), the
      // range inside 64 bits (int64, or 0 to 2^64 - 1)
      const of = (v: unknown, what: string): bigint | null => {
        if (typeof v === 'number' && !Number.isSafeInteger(v)) {
          say(`param "${p.id}": the ${what} isn't exact as a JSON number: write it as a string`);
          return null;
        }
        const n = readInt(v);
        if (n === null) say(`param "${p.id}": the ${what} must be an integer`);
        return n;
      };
      const d = of(p.default, 'default');
      const lo = p.min === undefined ? null : of(p.min, 'min');
      const hi = p.max === undefined ? null : of(p.max, 'max');
      if (d !== null && lo !== null && d < lo) say(`param "${p.id}": the default < min`);
      if (d !== null && hi !== null && d > hi) say(`param "${p.id}": the default > max`);
      if ((lo ?? 0n) < -(2n ** 63n) || (hi ?? 0n) > 2n ** 64n - 1n) {
        say(`param "${p.id}": the range must be inside 64 bits`);
      }
      if (hi !== null && hi > 2n ** 63n - 1n && (lo ?? -1n) < 0n) {
        say(`param "${p.id}": a range past 2^63 - 1 starts at 0 or more`);
      }
    } else if (p.type === 'number') {
      if (typeof p.default !== 'number') say(`param "${p.id}": the default must be a number`);
      else if (typeof p.min === 'string' || typeof p.max === 'string') {
        say(`param "${p.id}": a number's min and max are numbers`);
      } else {
        if (p.min !== undefined && p.default < p.min) say(`param "${p.id}": the default < min`);
        if (p.max !== undefined && p.default > p.max) say(`param "${p.id}": the default > max`);
      }
    } else if (p.min !== undefined || p.max !== undefined || p.step !== undefined) {
      say(`param "${p.id}": min, max and step are for numbers`);
    }
    if (p.type === 'bytes' && (typeof p.default !== 'object' || p.default === null)) {
      say(`param "${p.id}": a bytes default is { hex }, { text } or { base64 }`);
    }
    if (p.type !== 'bytes' && typeof p.default === 'object') {
      say(`param "${p.id}": only a bytes param has a bytes default`);
    }
    if (p.constraint && p.type !== 'bytes' && p.type !== 'int' && p.type !== 'number') {
      say(`param "${p.id}": a constraint is for bytes and numbers`);
    }
    if (p.alphabet && p.type !== 'text') say(`param "${p.id}": an alphabet is a text param`);
    if (p.canonical && p.type !== 'text') say(`param "${p.id}": canonical JSON is a text param`);
    if (p.lines === false && p.type !== 'text') say(`param "${p.id}": lines is a text param's`);
    if (p.action === 'now' && p.control !== 'text')
      say(`param "${p.id}": the now action needs a text control`);
    if (p.action === 'generate') {
      if (p.actionBytes === undefined && !p.lenBy)
        say(`param "${p.id}": Generate needs a byte count`);
      if (p.control !== 'text' && p.control !== 'bytes' && p.control !== 'number')
        say(`param "${p.id}": Generate needs a text, bytes or number control`);
      if (p.control === 'number' && (p.type !== 'int' || (p.actionBytes ?? 0) > 8))
        say(`param "${p.id}": Generate on a number needs an integer and at most eight bytes`);
      if (
        p.control === 'bytes' &&
        p.actionBytes !== undefined &&
        !lengthOk(p.actionBytes, p.constraint?.len)
      )
        say(`param "${p.id}": Generate needs a byte count its constraint allows`);
    } else if (p.actionBytes !== undefined || p.actionFills !== undefined) {
      say(`param "${p.id}": actionBytes and actionFills are for Generate`);
    }
    if (p.fresh && (p.action !== 'generate' || p.type !== 'text'))
      say(`param "${p.id}": fresh is for a text that Generate fills`);
    if (p.action && (p.offsetPresets || p.internal))
      say(`param "${p.id}": a page action needs its own visible control`);
    for (const id of Object.keys(p.actionFills ?? {})) {
      if (id === p.id || spec.params.find(q => q.id === id)?.control !== 'text')
        say(`param "${p.id}": actionFills needs another text parameter named "${id}"`);
    }
    if (p.offsetPresets && (p.control !== 'text' || p.lines !== false))
      say(`param "${p.id}": offset presets need a single-line text control`);
    if (p.internal && p.port) say(`param "${p.id}": an internal parameter has no port`);
    if (p.lenBy) {
      const by = spec.params.find(q => q.id === p.lenBy?.param);
      const lengths = Object.keys(p.lenBy.len);
      if (p.type !== 'bytes') say(`param "${p.id}": lenBy is a bytes param's`);
      if (p.actionBytes !== undefined) say(`param "${p.id}": lenBy takes the place of actionBytes`);
      const allowed = [p.constraint?.len, p.port?.constraint?.len];
      if (Object.values(p.lenBy.len).some(len => !allowed.every(c => lengthOk(len, c))))
        say(`param "${p.id}": lenBy has a length the constraint refuses`);
      if (by?.type !== 'enum') say(`param "${p.id}": lenBy needs an enum parameter`);
      else if (
        lengths.length !== by.values?.length ||
        !by.values.every(value => lengths.includes(value))
      )
        say(`param "${p.id}": lenBy needs one length for each value of "${by.id}"`);
    }
    if (p.unit && p.type !== 'int') say(`param "${p.id}": a unit is an int param's`);
    if (p.port && !PORT_TYPES_FOR_PARAM[p.type].includes(p.port.type)) {
      say(`param "${p.id}": a ${p.port.type} port can't carry a ${p.type}`);
    }
    if (p.visibleWhen && !paramIds.includes(p.visibleWhen.param)) {
      say(`param "${p.id}": visibleWhen names an unknown param`);
    }
    if (p.picks) {
      if (p.type !== 'enum') say(`param "${p.id}": picks are an enum's`);
      for (const v of Object.keys(p.picks)) {
        if (!p.values?.includes(v)) say(`param "${p.id}": picks name an unknown value "${v}"`);
      }
    }
  }
  for (const port of [...spec.inputs, ...spec.outputs]) {
    if (port.variadic && port.variadic.min > port.variadic.max) {
      say(`port "${port.id}": variadic min > max`);
    }
    if (port.items && port.type !== 'list') say(`port "${port.id}": items are for a list port`);
  }
  for (const port of spec.inputs) {
    if (port.typeOf || port.itemParam) say(`port "${port.id}": typeOf and itemParam are outputs'`);
    if (port.previewSummary) say(`port "${port.id}": previewSummary is an output's`);
    if (port.internal) say(`port "${port.id}": internal is an output's`);
    if (port.apart) say(`port "${port.id}": apart is an output's`);
    if (port.ownBytes) say(`port "${port.id}": ownBytes is an output's`);
    if (port.absentWhenFailed && !port.optional && !port.variadic) {
      say(`port "${port.id}": absentWhenFailed is an optional input's`);
    }
  }
  for (const port of spec.outputs) {
    if (port.previewSummary && port.type !== 'text')
      say(`port "${port.id}": previewSummary is a text output's`);
    if (port.ownBytes && port.type !== 'record')
      say(`port "${port.id}": ownBytes is a record output's`);
    if (port.absentWhenFailed) say(`port "${port.id}": absentWhenFailed is an input's`);
    if (port.variadic) say(`port "${port.id}": variadic is an input's`);
    if (port.apart && (spec.shape !== 'whole' || spec.passThrough || spec.outputs[0] === port))
      say(`port "${port.id}": apart is for a whole op's output, not its first or its bypass's`);
    for (const id of port.apart?.without ?? []) {
      if (!spec.params.some(p => p.id === id)) say(`port "${port.id}": apart names no parameter`);
    }
  }
  for (const port of spec.outputs) {
    if (port.typeOf && !spec.inputs.some(p => p.id === port.typeOf)) {
      say(`port "${port.id}": typeOf names an unknown input`);
    }
    if (port.itemParam) {
      const p = spec.params.find(q => q.id === port.itemParam);
      if (port.type !== 'list') say(`port "${port.id}": itemParam is for a list output`);
      if (!p || p.type !== 'enum') say(`port "${port.id}": itemParam names an enum parameter`);
      else if (p.values?.some(v => !(LIST_ITEM_TYPES as readonly string[]).includes(v))) {
        say(`port "${port.id}": itemParam's values must be item types`);
      }
    }
  }
  for (const [name, rule] of [
    ['seekableWhen', spec.seekableWhen],
    ['holdOutput', spec.holdOutput && 'param' in spec.holdOutput ? spec.holdOutput : undefined],
  ] as const) {
    if (!rule) continue;
    const p = spec.params.find(q => q.id === rule.param);
    if (!p || p.type !== 'enum') say(`${name} names no enum param`);
    else if (rule.in.some(v => !p.values?.includes(v)))
      say(`${name} names a value its param lacks`);
  }
  if (spec.seekableWhen && !spec.seekable) say('seekableWhen on an op that is not seekable');
  if (spec.holdOutput && spec.shape !== 'streaming') say('holdOutput is for a streaming op');
  for (const port of spec.outputs) {
    const when = port.visibleWhen;
    if (when && !spec.params.some(q => q.id === when.param)) {
      say(`output "${port.id}": visibleWhen names an unknown param`);
    }
  }
  if (spec.skipItems) {
    const p = spec.params.find(q => q.id === spec.skipItems?.param);
    if (!p) say('skipItems names an unknown param');
    else if (p.type === 'enum' && !p.values?.includes(String(spec.skipItems.equals))) {
      say('skipItems equals no value of its param');
    }
  }
  if (spec.purity === 'effect' && spec.shape !== 'effect') {
    say('an effect op has the effect shape');
  }
  if (spec.shape === 'effect' && spec.purity !== 'effect') {
    say('the effect shape is for effect ops');
  }
  if (spec.passThrough) {
    const from = spec.inputs.find(p => p.id === spec.passThrough?.from);
    const to = spec.outputs.find(p => p.id === spec.passThrough?.to);
    if (!from || !to) say('passThrough names an unknown port');
    else if (from.type !== to.type) say('passThrough needs ports of the same type');
  }
  return problems;
}

/**
 * The most characters of an output's name on its strip, on a node with two or more outputs: what
 * leaves the value its room on a node at its narrowest
 */
export const OUTPUT_NAME_MAX = 12;

export const TOOLTIP_MAX = 160;

const tooltipText = z.string().min(1).max(TOOLTIP_MAX);
const descriptionText = z
  .string()
  .min(TOOLTIP_MAX + 1)
  .optional();

/** The texts of one op (`texts.en.json`) */
export const opTextsSchema = z
  .strictObject({
    title: z.string().min(1),
    description: z.string().min(1),
    summary: tooltipText.optional(),
    ports: z.record(
      z.string(),
      z.strictObject({
        label: z.string().min(1),
        tooltip: tooltipText,
        description: descriptionText,
        /** An output's name on its strip, where the label is longer than `OUTPUT_NAME_MAX` */
        short: z.string().min(1).max(OUTPUT_NAME_MAX).optional(),
      })
    ),
    params: z.record(
      z.string(),
      z.strictObject({
        label: z.string().min(1),
        tooltip: tooltipText,
        description: descriptionText,
        values: z.record(z.string(), z.string().min(1)).optional(),
        /** What its field says while it's empty ("Wire Random bytes here") */
        empty: z.string().min(1).optional(),
        /**
         * What a wire carrying a record, refused on its port, is told to do instead (Extract file's
         * Entry, "pin the entry's name"); the drop hint adds it to its words
         */
        fromRecord: z.string().min(1).optional(),
      })
    ),
    errors: z.record(z.string().regex(ERROR_KEY), z.string().min(1)),
    /** Each example's caption (`examples.json`), by the example's id: one sentence, what it shows */
    examples: z.record(z.string(), z.string().min(1)).optional(),
    /** A table on the op's page, after its parameters: what a list in the description would bury */
    table: z
      .strictObject({
        title: z.string().min(1),
        head: z.array(z.string().min(1)).min(2),
        rows: z.array(z.array(z.string().min(1))).min(1),
      })
      .refine(({ head, rows }) => rows.every(row => row.length === head.length), {
        message: 'each row has a cell for each column',
      })
      .optional(),
  })
  .superRefine(({ description, summary }, ctx) => {
    const needsSummary = firstSentence(description).length > TOOLTIP_MAX;
    if (needsSummary === (summary !== undefined)) return;
    ctx.addIssue({
      code: 'custom',
      path: ['summary'],
      message: needsSummary
        ? 'required when the first sentence exceeds the tooltip limit'
        : 'only used when the first sentence exceeds the tooltip limit',
    });
  });

export type OpTexts = z.infer<typeof opTextsSchema>;

/**
 * Texts are complete (bitsmixer-nodes.md 3.6): every port, param and enum value has its text, and
 * nothing in the texts names something the spec doesn't have. The errors the code throws are
 * checked against `errors` by the engine's test runner.
 */
export function checkOpTexts(spec: OpSpec, texts: OpTexts): string[] {
  const problems: string[] = [];
  const say = (s: string) => problems.push(`${spec.id} texts: ${s}`);
  const ports = [...spec.inputs, ...spec.outputs].map(p => p.id);
  for (const id of ports) if (!texts.ports[id]) say(`port "${id}" has no text`);
  for (const id of Object.keys(texts.ports)) {
    if (!ports.includes(id)) say(`port "${id}" isn't in the spec`);
  }
  for (const p of spec.params) {
    const t = texts.params[p.id];
    if (!t) {
      say(`param "${p.id}" has no text`);
      continue;
    }
    for (const v of p.values ?? []) if (!t.values?.[v]) say(`param "${p.id}": "${v}" has no text`);
    for (const v of Object.keys(t.values ?? {})) {
      if (!p.values?.includes(v)) say(`param "${p.id}": the value "${v}" isn't in the spec`);
    }
  }
  for (const id of Object.keys(texts.params)) {
    if (!spec.params.some(p => p.id === id)) say(`param "${id}" isn't in the spec`);
  }
  for (const key of Object.keys(texts.errors)) {
    const base = key.replace(/_[a-z]+$/, '');
    if (base !== key && !texts.errors[base]) say(`error "${key}" has no "${base}" beside it`);
  }
  return problems;
}

/** An example's id: kebab-case, unique within its op (`set-member`, `create-missing`) */
export const EXAMPLE_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** The most examples an op has */
export const MAX_EXAMPLES = 4;

/** The most bytes an example's input holds: an example is read by a person */
export const MAX_EXAMPLE_INPUT = 1024;

const HEX = /^([0-9a-fA-F]{2})*$/;
const exampleItemSchema = z.union([
  z.strictObject({ text: z.string() }),
  z.strictObject({ hex: z.string().regex(HEX) }),
]);
const exampleListSchema = z.strictObject({
  type: z.enum(LIST_ITEM_TYPES),
  items: z.array(exampleItemSchema),
});
const valueTypeSchema = z.enum(['bytes', 'text', 'number', 'bool']);
const NODE_ID = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PORT_REF = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * An example's graph: the graph scenarios' form (src-shared/ops/graphs, graph_json.h), its input
 * and op nodes only. An input is literal text, or hex where the point is binary, or a list of them
 */
export const exampleGraphSchema = z.strictObject({
  nodes: z.record(
    z.string().regex(NODE_ID),
    z.union([
      z.strictObject({
        type: z.literal('input'),
        value: z.union([
          z.strictObject({ text: z.string(), valueType: valueTypeSchema.optional() }),
          z.strictObject({ hex: z.string().regex(HEX), valueType: valueTypeSchema.optional() }),
          z.strictObject({ list: exampleListSchema }),
        ]),
      }),
      z.strictObject({
        type: z.literal('op'),
        op: z.string().regex(OP_ID),
        opVersion: z.number().int().min(1),
        params: z
          .record(
            z.string().regex(ID),
            z.union([
              z.boolean(),
              z.number(),
              z.string(),
              // A bytes parameter's value, as a document has it
              z.strictObject({ hex: z.string().regex(HEX) }),
            ])
          )
          .optional(),
      }),
    ])
  ),
  wires: z.array(
    z.strictObject({ from: z.string().regex(PORT_REF), to: z.string().regex(PORT_REF) })
  ),
});

/** A request of an example and its expected result (the graph scenarios' step, a request only) */
export const exampleStepSchema = z.strictObject({
  name: z.string().min(1),
  request: z.strictObject({
    node: z.string().regex(NODE_ID),
    port: z.string().regex(ID).optional(),
  }),
  expect: z.union([
    z.strictObject({ outcome: z.literal('value'), out: exampleItemSchema }),
    z.strictObject({ outcome: z.literal('value'), list: exampleListSchema }),
    z.strictObject({
      outcome: z.literal('error'),
      error: z.string().min(1),
      errorValues: z.record(z.string(), z.string()).optional(),
    }),
  ]),
});

export const opExampleSchema = z.strictObject({
  id: z.string().regex(EXAMPLE_ID),
  /** Where the expected outputs come from: written by hand, or the oracle that made them */
  source: z.string().min(1),
  graph: exampleGraphSchema,
  steps: z.array(exampleStepSchema).min(1),
});

/** `examples.json`, beside an op's op.json: one to four small graphs, each run as a test */
export const opExamplesSchema = z.strictObject({
  $schema: z.string().optional(),
  examples: z.array(opExampleSchema).min(1).max(MAX_EXAMPLES),
});

export type OpExample = z.infer<typeof opExampleSchema>;
export type OpExamples = z.infer<typeof opExamplesSchema>;

/**
 * The rules of an op's examples a JSON Schema can't say: each id once, a caption in the texts for
 * each and an example for each caption, the op itself in every graph, wires and requests that name
 * the graph's nodes, each step name once in its example, inputs of at most MAX_EXAMPLE_INPUT bytes
 * that an input node can give, and no list of texts and hex mixed.
 * With `opVersions` (every op's version by id), an op a graph runs must exist at that version or an
 * earlier one. Returns the problems found (empty when valid)
 */
export function checkOpExamples(
  spec: Pick<OpSpec, 'id'>,
  texts: Pick<OpTexts, 'examples'>,
  file: OpExamples,
  opVersions?: ReadonlyMap<string, number>
): string[] {
  const problems: string[] = [];
  const say = (s: string) => problems.push(`${spec.id} examples: ${s}`);
  const utf8 = new TextEncoder();
  const ids = new Set<string>();
  for (const ex of file.examples) {
    if (ids.has(ex.id)) say(`the id "${ex.id}" is used twice`);
    ids.add(ex.id);
    if (!texts.examples?.[ex.id])
      say(`"${ex.id}" has no caption (texts.en.json examples.${ex.id})`);
    const nodes = ex.graph.nodes;
    if (!Object.values(nodes).some(n => n.type === 'op' && n.op === spec.id)) {
      say(`"${ex.id}": the graph doesn't use ${spec.id}`);
    }
    for (const [id, n] of Object.entries(nodes)) {
      if (n.type === 'input') {
        const v = n.value;
        const size = (it: { text: string } | { hex: string }) =>
          'text' in it ? utf8.encode(it.text).length : it.hex.length / 2;
        const bytes = 'list' in v ? v.list.items.reduce((sum, it) => sum + size(it), 0) : size(v);
        if (bytes > MAX_EXAMPLE_INPUT) {
          say(`"${ex.id}": the input ${id} holds ${bytes} bytes, more than ${MAX_EXAMPLE_INPUT}`);
        }
        const problem = exampleInputProblem(v);
        if (problem) say(`"${ex.id}": the input ${id}: ${problem}`);
      } else if (opVersions) {
        const version = opVersions.get(n.op);
        if (version === undefined) say(`"${ex.id}": ${id} runs ${n.op}, which isn't an op`);
        else if (n.opVersion > version) {
          say(`"${ex.id}": ${id} runs ${n.op} at version ${n.opVersion}; it is at ${version}`);
        }
      }
    }
    for (const w of ex.graph.wires) {
      for (const end of [w.from, w.to]) {
        const node = end.split('.')[0];
        if (!nodes[node]) say(`"${ex.id}": the wire ${w.from} -> ${w.to} names no node ${node}`);
      }
    }
    const names = new Set<string>();
    for (const st of ex.steps) {
      if (names.has(st.name)) say(`"${ex.id}": the step name "${st.name}" is used twice`);
      names.add(st.name);
      if (!nodes[st.request.node]) {
        say(`"${ex.id}": the step "${st.name}" requests no node of the graph`);
      }
      if ('list' in st.expect && mixesForms(st.expect.list)) {
        say(`"${ex.id}": the step "${st.name}" expects a list with items as text and as hex`);
      }
    }
  }
  for (const id of Object.keys(texts.examples ?? {})) {
    if (!ids.has(id)) say(`the caption examples.${id} has no example`);
  }
  return problems;
}

/**
 * examples.schema.json, made from the zod schema: what scripts/bitsmixer/write-op-schema.mjs writes
 * and op-spec.test.ts compares with the committed file
 */
export function examplesSchemaJson(): Record<string, unknown> {
  const schema = z.toJSONSchema(opExamplesSchema, { target: 'draft-2020-12' });
  return {
    $schema: schema.$schema,
    $id: 'https://bineye.lytrax.io/schemas/bitsmixer/examples.schema.json',
    title: "A BitsMixer op's examples (examples.json)",
    description:
      'Generated from src-shared/typescript/tools/bitsmixer/op-spec.ts by scripts/bitsmixer/write-op-schema.mjs. Edit the zod schema, not this file.',
    ...Object.fromEntries(Object.entries(schema).filter(([k]) => k !== '$schema')),
  };
}

/**
 * op.schema.json, made from the zod schema: what scripts/bitsmixer/write-op-schema.mjs writes and
 * op-spec.test.ts compares with the committed file.
 */
export function opSchemaJson(formatIds?: readonly string[]): Record<string, unknown> {
  const schema = z.toJSONSchema(opFileSchema, { target: 'draft-2020-12' });
  if (formatIds) {
    const reads = schema.properties?.reads;
    if (!reads || typeof reads !== 'object')
      throw new Error('The op schema must describe its format IDs');
    const { $schema: _dialect, ...items } = z.toJSONSchema(readFormatSchema(z.enum(formatIds)));
    Object.assign(reads, { items, uniqueItems: true });
  }
  return {
    $schema: schema.$schema,
    $id: 'https://bineye.lytrax.io/schemas/bitsmixer/op.schema.json',
    title: "A BitsMixer op's spec (op.json)",
    description:
      'Generated from src-shared/typescript/tools/bitsmixer/op-spec.ts by scripts/bitsmixer/write-op-schema.mjs. Edit the zod schema, not this file.',
    ...Object.fromEntries(Object.entries(schema).filter(([k]) => k !== '$schema')),
  };
}
