/**
 * Document format v2 (docs/en/architecture/formats/DOCUMENT_V2.md): the reading schema and the
 * domain types. The domain types are the schema's output: plain data with `bigint` integers.
 *
 * Reading normalizes:
 * - integers to `bigint`, masked to their resolution (negative values as two's complement);
 * - `numberDefinitions` to the rows of the sheet's resolution (`normalizeNumberDefinitions`);
 * - Integer Words `selections` (always present on Integer Words selectors, absent on others);
 * - Bit Range `ranges` (kept on Bit Range selectors when stored, absent on others);
 * - Integer Words composer `wordBits`/`wordCount` (kept on Integer Words composers when stored,
 *   absent on others);
 * - LED monitor `ledColor` (kept on LED monitors, also a colour this reader doesn't know);
 * - an operation's `flags` (kept as stored, also those this reader doesn't know);
 * - Number `converters` (kept on a Number and on a Number Link when stored);
 * - a Reroute's `angleIn`/`angleOut` (always present; the defaults when absent);
 * - `edges`: edges to missing nodes are dropped, and a receiver port of a known node keeps its first
 *   edge only; `fromTwin` and `toTwin` are kept when they are `true`, absent otherwise;
 * - a calculator sheet's `frames`: what isn't a frame is dropped, and an empty list is left out
 *   (`readFrames`);
 * - the fields this reader doesn't know, on the document, a sheet, a known node or an edge, go into
 *   that object's `extra`. A field it knows and leaves out above isn't one of them.
 *
 * Nodes of a type the reader doesn't know, or of a known type with a subtype it doesn't know (an
 * `operation` node's operation included), or with a newer `kindVersion`, are kept whole as opaque
 * objects (D7), as are `composer` and `converter` nodes without their subtype field (see
 * `NODE_SUBTYPES`).
 */
import {
  catch as zCatch,
  _default as zDefault,
  array,
  boolean,
  custom,
  discriminatedUnion,
  input as zInput,
  int,
  literal,
  looseObject,
  NEVER,
  nullable,
  number,
  object,
  optional,
  pipe,
  record,
  refine,
  string,
  transform,
  union,
  unknown,
  enum as zEnum,
  infer as zInfer,
  type ZodMiniObject,
  type ZodMiniPipe,
  type ZodMiniTransform,
} from 'zod/mini';
import type { $strip, $ZodShape, $ZodType } from 'zod/v4/core';
import { edgeSockets, type EdgeSockets } from '../common/edge-sockets';
import { extraOf, type ExtraFields } from '../common/extra-fields';
import { readFrames } from '../common/frames';
import { maskInt } from '../common/int-value';
import { IntSchema } from '../common/int-schema';
import { readJunctionDirections } from '../common/junction';
import { firstVersion } from '../common/kind-version';

export const DOCUMENT_V2_VERSION = 2;

type Plain<S extends $ZodShape> = ZodMiniObject<S, $strip>;
type Extended<S extends $ZodShape> = zInfer<Plain<S>> & { extra?: ExtraFields };

/**
 * An object of the document with the fields of `shape`; the others go into its `extra`. A field this
 * reader knows but drops on some of the objects has to be in `shape`, or it would come back as an
 * unknown one
 */
function extensible<S extends $ZodShape>(
  shape: S
): ZodMiniPipe<Plain<S>, ZodMiniTransform<Extended<S>, zInfer<Plain<S>>>> {
  const known = Object.keys(shape);
  const whole: $ZodType<Record<string, unknown>> = looseObject(shape);
  return pipe(
    whole,
    transform((value: Record<string, unknown>) => {
      const extra = extraOf(value, known);
      // A `__proto__` in the file is the prototype of `value`: what it has isn't a field of the object
      return {
        ...Object.fromEntries(
          known.filter(k => Object.prototype.hasOwnProperty.call(value, k)).map(k => [k, value[k]])
        ),
        ...(extra ? { extra } : {}),
      };
    })
  ) as never;
}

export const ResolutionSchema = union([
  literal(8),
  literal(16),
  literal(32),
  literal(64),
  literal(128),
  literal(256),
  literal(512),
  literal(1024),
]);

export type Resolution = zInfer<typeof ResolutionSchema>;

const SignMapSchema = record(string(), boolean());

export const NumberDefinitionSchema = object({
  type: zEnum(['integer', 'float', 'color32']),
  bits: number(),
  visible: boolean(),
});

export type NumberDefinition = zInfer<typeof NumberDefinitionSchema>;

/**
 * The definition rows of a number sheet: one integer row per size from `resolution` down to 8,
 * then color32/32, each taking `visible` from a matching existing row (visible when there is
 * none). Other rows are dropped. Same as `NumberDefinitions.createDefinitions` in the app.
 */
export function normalizeNumberDefinitions(
  resolution: number,
  existing: readonly NumberDefinition[]
): NumberDefinition[] {
  const row = (type: NumberDefinition['type'], bits: number): NumberDefinition => ({
    type,
    bits,
    visible: existing.find(d => d.type === type && d.bits === bits)?.visible ?? true,
  });
  const rows: NumberDefinition[] = [];
  for (let bits = resolution; bits >= 8; bits /= 2) {
    rows.push(row('integer', bits));
  }
  rows.push(row('color32', 32));
  return rows;
}

export const NumberSheetV2Schema = pipe(
  extensible({
    id: string(),
    displayName: string(),
    type: literal('number'),
    int: IntSchema,
    intResolution: ResolutionSchema,
    signMap: zDefault(optional(SignMapSchema), () => ({})),
    numberDefinitions: array(NumberDefinitionSchema),
    converters: optional(array(string())),
  }),
  transform(({ converters, ...sheet }) => ({
    ...sheet,
    int: maskInt(sheet.int, sheet.intResolution),
    numberDefinitions: normalizeNumberDefinitions(sheet.intResolution, sheet.numberDefinitions),
    ...(converters ? { converters } : {}),
  }))
);

/**
 * Any node may have a name. One that isn't a text reads as none, and the rules of a name are the
 * page's: a document that breaks them still opens, and is written as it was read
 */
const NodeCommon = {
  id: string(),
  x: number(),
  y: number(),
  name: zCatch(optional(string()), undefined),
};

/** A known node of this reader's version of its kind (a newer one is opaque) */
function knownNode<S extends $ZodShape>(shape: S) {
  return extensible({ ...NodeCommon, ...shape }).check(
    refine(({ extra }) => firstVersion(extra ?? {}))
  );
}

/**
 * A Number (`refId: null`, with a value) or a Number Link (`refId`: a number sheet id; value fields
 * are dropped). Both keep their formats, `converters`, when stored
 */
const NumberNodeV2Schema = pipe(
  knownNode({
    type: literal('number'),
    refId: nullable(string()),
    int: optional(IntSchema),
    intResolution: optional(ResolutionSchema),
    signMap: optional(SignMapSchema),
    converters: optional(array(string())),
  }),
  transform(({ int, intResolution, signMap, converters, ...node }, ctx) => {
    const { id, type, x, y, name, extra } = node;
    const kept = {
      ...(name !== undefined ? { name } : {}),
      ...(converters ? { converters } : {}),
      ...(extra ? { extra } : {}),
    };
    if (node.refId !== null) {
      return { id, type, x, y, refId: node.refId, ...kept };
    }
    if (int === undefined || intResolution === undefined) {
      ctx.issues.push({
        code: 'custom',
        message: 'A Number node needs int and intResolution',
        input: node,
      });
      return NEVER;
    }
    return {
      id,
      type,
      x,
      y,
      refId: null,
      int: maskInt(int, intResolution),
      intResolution,
      signMap: signMap ?? {},
      ...kept,
    };
  })
);

/**
 * The node types that have subtypes: the field that holds the subtype, and the subtypes this
 * reader knows. A node with another subtype (a string) is kept opaque (D7). A node without its
 * subtype field is invalid, unless `missingIsOpaque`: `composer` and `converter` were declared
 * before they had a stored form, and files from that time hold them without a subtype.
 * `inKindName: false`: the subtype is the node's data, not part of its kind (one `operation` kind,
 * the operation as data); it only decides whether the node is known.
 */
export const NODE_SUBTYPES = {
  operation: {
    field: 'operation',
    known: [
      'bitwise-not',
      'bitwise-and',
      'bitwise-or',
      'bitwise-xor',
      'shift-left',
      'shift-right',
      'shift-right-unsigned',
      // arithmetic (4.1, OPERATION.md "Arithmetic")
      'add',
      'sub',
      'mul',
      'div',
      'mod',
      'negate',
      'absolute',
      'min',
      'max',
      // bits (4.1, OPERATION.md "Bits")
      'rotate-left',
      'rotate-right',
      'popcount',
      'leading-zeros',
      'trailing-zeros',
      'highest-bit',
      'parity',
      'bit-test',
      // compare (4.1, OPERATION.md "Compare")
      'equals',
      'not-equals',
      'less-than',
      'less-or-equal',
      // width and sign (4.1, OPERATION.md "Width and sign")
      'sign-extend',
      'zero-extend',
      'truncate',
      'resize',
      'as-signed',
      'as-unsigned',
      // gates (4.1, GATES.md "The new gates")
      'bitwise-nand',
      'bitwise-nor',
      'bitwise-xnor',
      // composites (4.1, GATES.md "Built-in composites")
      'half-adder',
      'full-adder',
      'mux',
      // float arithmetic (4.2, FLOAT_OPERATION.md "Arithmetic")
      'float-add',
      'float-sub',
      'float-mul',
      'float-div',
      'float-sqrt',
      'float-fma',
      'float-negate',
      'float-absolute',
      'float-min',
      'float-max',
      // float compares and conversions (4.2, FLOAT_OPERATION.md "Compare", "Conversions")
      'float-equals',
      'float-less-than',
      'float-less-or-equal',
      'float-unordered',
      'int-to-float',
      'float-to-int',
      'float-convert',
    ],
    inKindName: false,
  },
  mapper: { field: 'mapType', known: ['bits', 'color32'] },
  selector: { field: 'selectorType', known: ['integer-words', 'color-rgba', 'bit-range'] },
  composer: {
    field: 'composerType',
    known: ['integer-words', 'color-rgba'],
    missingIsOpaque: true,
  },
  converter: { field: 'converterType', known: ['endianness'], missingIsOpaque: true },
  monitor: { field: 'monitorType', known: ['number', 'color', 'bits', 'led'] },
} as const;

/**
 * The extra result ports an `operation` node can expose (OPERATION.md, "Flags"; the float flags
 * from FLOAT_OPERATION.md, "Flags"). An unknown entry in a stored `flags` array (a later build's) is
 * kept and raises nothing, so the read list is of strings, not of these.
 */
export const OPERATION_FLAGS = [
  'carry',
  'borrow',
  'overflow',
  'invalid',
  'divide-by-zero',
  'underflow',
  'inexact',
] as const;

export type OperationFlag = (typeof OPERATION_FLAGS)[number];

export function isOperationFlag(value: string): value is OperationFlag {
  return (OPERATION_FLAGS as readonly string[]).includes(value);
}

/**
 * The operations the width switch applies to (OPERATION.md, "Width"). `mod`, `min` and `max` never
 * exceed the widest operand, and logic and shifts never change width, so a reader drops `wrap` on
 * every other operation.
 */
const WRAPPING_OPERATIONS: readonly string[] = ['add', 'sub', 'mul', 'div', 'negate', 'absolute'];

/**
 * The float formats a float operation stores in `format` and `targetFormat` (FLOAT_OPERATION.md,
 * "Format and width"): the core's names (`src-shared/typescript/utils/float/formats.ts`)
 */
export const FLOAT_FORMAT_NAMES = [
  'e4m3',
  'e5m2',
  'binary16',
  'bfloat16',
  'binary32',
  'binary64',
  'binary128',
  'binary256',
] as const;

export type StoredFloatFormat = (typeof FLOAT_FORMAT_NAMES)[number];

/** The rounding modes a float operation stores in `rounding`; absent means `nearest-even` */
export const FLOAT_ROUNDINGS = ['nearest-even', 'toward-zero', 'up', 'down'] as const;

export type StoredFloatRounding = (typeof FLOAT_ROUNDINGS)[number];

/**
 * The float operations (FLOAT_OPERATION.md, "Format"): `format` is read on these and dropped on
 * every other operation, and their `format`, `targetFormat` and `rounding` decide whether the
 * node is known (`hasUnknownKind`)
 */
const FLOAT_OPERATIONS: readonly string[] = NODE_SUBTYPES.operation.known.filter(
  (operation: string) => operation.startsWith('float-') || operation === 'int-to-float'
);

/** The float operations that round, so `rounding` is read on them only ("Rounding") */
const ROUNDING_OPERATIONS: readonly string[] = [
  'float-add',
  'float-sub',
  'float-mul',
  'float-div',
  'float-sqrt',
  'float-fma',
  'int-to-float',
  'float-convert',
];

/** The operations `targetFormat` and `unsigned` are read on (FLOAT_OPERATION.md, "Conversions") */
const TARGET_FORMAT_OPERATIONS: readonly string[] = ['float-convert'];
const UNSIGNED_OPERATIONS: readonly string[] = ['float-to-int'];

/** Whether `value`, when it is a string, names something this reader doesn't know */
function isUnknownString(value: unknown, known: readonly string[]): boolean {
  return typeof value === 'string' && !known.includes(value);
}

/**
 * A known float operation whose `format`, `targetFormat` or `rounding` is a string this reader
 * doesn't know (a later build's format or mode): the node is opaque (D7), because dropping the
 * field would change the number it computes. A value that isn't a string refuses the document.
 */
function hasUnknownFloatValue(node: Record<string, unknown>): boolean {
  if (typeof node.operation !== 'string' || !FLOAT_OPERATIONS.includes(node.operation)) {
    return false;
  }
  return (
    isUnknownString(node.format, FLOAT_FORMAT_NAMES) ||
    isUnknownString(node.targetFormat, FLOAT_FORMAT_NAMES) ||
    isUnknownString(node.rounding, FLOAT_ROUNDINGS)
  );
}

/**
 * `wrap` absent or false means Grow; it is dropped on operations that cannot wrap. The float
 * fields are each dropped on the operations they don't apply to (FLOAT_OPERATION.md, "Format")
 */
const OperationNodeV2Schema = pipe(
  knownNode({
    type: literal('operation'),
    operation: zEnum(NODE_SUBTYPES.operation.known),
    inputCount: optional(number()),
    // The flag ports the node exposes; absent means no flags (OPERATION.md, "Format")
    flags: optional(array(string())),
    wrap: optional(boolean()),
    // A shift, rotate or bit-test amount; absent means the amount port decides ("Amounts")
    amount: optional(int()),
    // The width a width-changing operation writes to: a stored width, 8 to 1024, never 1; absent
    // means no value, and a reader never defaults it ("Width and sign")
    targetBits: optional(ResolutionSchema),
    // The float operations' fields (FLOAT_OPERATION.md, "Format"): a string this reader doesn't
    // know makes the node opaque (the check below), anything but a string refuses the document
    format: optional(string()),
    targetFormat: optional(string()),
    rounding: optional(string()),
    unsigned: optional(boolean()),
  }).check(refine(node => !hasUnknownFloatValue(node))),
  transform(({ format, targetFormat, rounding, unsigned, ...rest }) => {
    const node =
      rest.wrap === undefined || WRAPPING_OPERATIONS.includes(rest.operation)
        ? rest
        : { ...rest, wrap: undefined };
    const float = FLOAT_OPERATIONS.includes(node.operation);
    return {
      ...node,
      // The refine above leaves only known names on the float operations
      ...(float && format !== undefined ? { format: format as StoredFloatFormat } : {}),
      ...(TARGET_FORMAT_OPERATIONS.includes(node.operation) && targetFormat !== undefined
        ? { targetFormat: targetFormat as StoredFloatFormat }
        : {}),
      ...(ROUNDING_OPERATIONS.includes(node.operation) && rounding !== undefined
        ? { rounding: rounding as StoredFloatRounding }
        : {}),
      ...(UNSIGNED_OPERATIONS.includes(node.operation) && unsigned !== undefined
        ? { unsigned }
        : {}),
    };
  })
);

const MapperNodeV2Schema = knownNode({
  type: literal('mapper'),
  mapType: zEnum(NODE_SUBTYPES.mapper.known),
});

export const SelectionSchema = object({ bits: int(), index: int() });

export type Selection = zInfer<typeof SelectionSchema>;

/** A Bit Range selector's range ends at most here: the widest Number (1024 bits) */
export const BIT_RANGE_MAX_END = 1024;

/**
 * A Bit Range selector's range: `length` bits from bit `start` (0 is the least significant). Its
 * `id` is its output port's id, so it can't be the input's (`input`)
 */
export const BitRangeSchema = object({ id: string(), start: int(), length: int() }).check(
  refine(
    ({ id, start, length }) =>
      id !== 'input' && start >= 0 && length >= 1 && start + length <= BIT_RANGE_MAX_END
  )
);

export type BitRange = zInfer<typeof BitRangeSchema>;

const BitRangesSchema = array(BitRangeSchema).check(
  refine(ranges => new Set(ranges.map(range => range.id)).size === ranges.length)
);

const SelectorNodeV2Schema = pipe(
  knownNode({
    type: literal('selector'),
    selectorType: zEnum(NODE_SUBTYPES.selector.known),
    selections: optional(array(SelectionSchema)),
    ranges: optional(BitRangesSchema),
  }),
  // `selections` only on Integer Words (always), `ranges` only on Bit Range (when stored)
  transform(({ selections, ranges, ...node }) =>
    node.selectorType === 'integer-words'
      ? { ...node, selections: selections ?? [] }
      : node.selectorType === 'bit-range' && ranges
        ? { ...node, ranges }
        : node
  )
);

/** An Integer Words composer's word sizes */
export const COMPOSER_WORD_BITS = [8, 16, 32, 64, 128, 256, 512] as const;

/** An Integer Words composer's word counts */
export const COMPOSER_WORD_COUNTS = [2, 4, 8] as const;

/** An Integer Words composer's output is at most this wide: the widest Number (1024 bits) */
export const COMPOSER_MAX_BITS = 1024;

/** An Integer Words composer's word size and count when the field is absent */
export const COMPOSER_DEFAULT_WORD_BITS = 32;
export const COMPOSER_DEFAULT_WORD_COUNT = 2;

const ComposerNodeV2Schema = pipe(
  knownNode({
    type: literal('composer'),
    composerType: zEnum(NODE_SUBTYPES.composer.known),
    wordBits: optional(literal(COMPOSER_WORD_BITS)),
    wordCount: optional(literal(COMPOSER_WORD_COUNTS)),
  }).check(
    refine(
      ({ wordBits = COMPOSER_DEFAULT_WORD_BITS, wordCount = COMPOSER_DEFAULT_WORD_COUNT }) =>
        wordBits * wordCount <= COMPOSER_MAX_BITS
    )
  ),
  // `wordBits`/`wordCount` only on Integer Words (when stored)
  transform(({ wordBits, wordCount, ...node }) =>
    node.composerType === 'integer-words'
      ? {
          ...node,
          ...(wordBits !== undefined ? { wordBits } : {}),
          ...(wordCount !== undefined ? { wordCount } : {}),
        }
      : node
  )
);

const ConverterNodeV2Schema = knownNode({
  type: literal('converter'),
  converterType: zEnum(NODE_SUBTYPES.converter.known),
});

/**
 * An LED monitor's light colours (MONITOR.md, "LED Monitor"); absent means green. One this reader
 * doesn't know (a later build's) is kept as stored and shown as green.
 */
export const LED_COLORS = ['green', 'red', 'amber', 'blue'] as const;

export type LedColor = (typeof LED_COLORS)[number];

/** `ledColor` only on LED monitors */
const MonitorNodeV2Schema = pipe(
  knownNode({
    type: literal('monitor'),
    monitorType: zEnum(NODE_SUBTYPES.monitor.known),
    converters: optional(array(string())),
    signed: optional(boolean()),
    ledColor: optional(string()),
  }),
  transform(({ ledColor, ...node }) =>
    node.monitorType === 'led' && ledColor !== undefined ? { ...node, ledColor } : node
  )
);

/**
 * A Switch (OPERATION.md, "The Switch node"): a Boolean input. `on` is required and never
 * defaulted: a node without it fails the document, as a Number without `int` does.
 */
const SwitchNodeV2Schema = knownNode({
  type: literal('switch'),
  on: boolean(),
});

/**
 * A Reroute: a dot a wire passes through. Its sockets' directions are read as BitsMixer reads
 * them (`readJunctionDirections`)
 */
const RerouteNodeV2Schema = pipe(
  knownNode({
    type: literal('reroute'),
    angleIn: optional(number()),
    angleOut: optional(number()),
  }),
  transform(({ angleIn, angleOut, ...node }) => ({
    ...node,
    ...readJunctionDirections({ angleIn, angleOut }),
  }))
);

export const KNOWN_NODE_TYPES: readonly string[] = [
  'number',
  'operation',
  'mapper',
  'selector',
  'composer',
  'converter',
  'monitor',
  'switch',
  'reroute',
];

const KnownNodeV2Schema = discriminatedUnion('type', [
  NumberNodeV2Schema,
  OperationNodeV2Schema,
  MapperNodeV2Schema,
  SelectorNodeV2Schema,
  ComposerNodeV2Schema,
  ConverterNodeV2Schema,
  MonitorNodeV2Schema,
  SwitchNodeV2Schema,
  RerouteNodeV2Schema,
]);

/**
 * Whether a node (as read, or as the app holds it) is of a kind this reader doesn't know: a newer
 * `kindVersion`, an unknown `type`, a known type whose subtype field holds an unknown string (an unknown
 * `operation` included), a `composer` or `converter` without its subtype field, or a known float
 * operation whose `format`, `targetFormat` or `rounding` is a string this reader doesn't know (D7)
 */
export function hasUnknownKind(node: { type: string }): boolean {
  if (!KNOWN_NODE_TYPES.includes(node.type) || !firstVersion(node)) {
    return true;
  }
  const subtypes:
    | { field: string; known: readonly string[]; missingIsOpaque?: boolean }
    | undefined = NODE_SUBTYPES[node.type as keyof typeof NODE_SUBTYPES];
  if (!subtypes) {
    return false;
  }
  const subtype = (node as Record<string, unknown>)[subtypes.field];
  if (subtype === undefined) {
    return subtypes.missingIsOpaque === true;
  }
  if (typeof subtype === 'string' && !subtypes.known.includes(subtype)) {
    return true;
  }
  // A known float operation with a later build's format or rounding (FLOAT_OPERATION.md, "Format")
  return node.type === 'operation' && hasUnknownFloatValue(node as Record<string, unknown>);
}

const OpaqueNodeShape = looseObject({ ...NodeCommon, type: string() }).check(
  refine(hasUnknownKind)
);

/**
 * A node of a kind this reader doesn't know (D7): kept whole, written back unchanged. Only
 * checked, not rebuilt, so its fields keep their order; the result is a copy.
 */
const OpaqueNodeV2Schema = pipe(
  custom<zInfer<typeof OpaqueNodeShape>>(value => OpaqueNodeShape.safeParse(value).success),
  transform(node => JSON.parse(JSON.stringify(node)) as typeof node)
);

const PortRefSchema = object({ node: string(), port: string() });

export type PortRef = zInfer<typeof PortRefSchema>;

/**
 * An edge, and which socket each end uses: `true` for the port's twin socket, absent for its side
 * one. Any other value reads as absent: the socket is only where the line is drawn, so it never
 * makes a document unreadable.
 */
export const EdgeSchema = pipe(
  extensible({
    from: PortRefSchema,
    to: PortRefSchema,
    fromTwin: optional(unknown()),
    toTwin: optional(unknown()),
  }),
  transform(
    ({ from, to, extra, ...sockets }): Edge => ({
      from,
      to,
      ...edgeSockets(sockets),
      ...(extra ? { extra } : {}),
    })
  )
);

export interface Edge extends EdgeSockets {
  from: PortRef;
  to: PortRef;
  /** The fields this build doesn't know */
  extra?: ExtraFields;
}

/**
 * Drop edges to missing nodes, and keep only the first edge of each receiver port. A node of an
 * unknown kind keeps them all: how many its ports take is for the build that knows it
 */
function normalizeEdges(
  nodes: readonly { id: string; type: string }[],
  edges: readonly Edge[]
): Edge[] {
  const known = new Map(nodes.map(n => [n.id, !hasUnknownKind(n)]));
  const receivers = new Set<string>();
  return edges.filter(edge => {
    const knownReceiver = known.get(edge.to.node);
    if (!known.has(edge.from.node) || knownReceiver === undefined) return false;
    if (!knownReceiver) return true;
    const receiver = JSON.stringify([edge.to.node, edge.to.port]);
    if (receivers.has(receiver)) return false;
    receivers.add(receiver);
    return true;
  });
}

export const CalculatorSheetV2Schema = pipe(
  extensible({
    id: string(),
    displayName: string(),
    type: literal('calculator'),
    zoom: number(),
    pan: object({ x: number(), y: number() }),
    nodes: array(union([KnownNodeV2Schema, OpaqueNodeV2Schema])),
    edges: array(EdgeSchema),
    frames: optional(unknown()),
  }),
  transform(({ frames: read, ...sheet }) => {
    const frames = readFrames(read);
    return {
      ...sheet,
      edges: normalizeEdges(sheet.nodes, sheet.edges),
      ...(frames.length ? { frames } : {}),
    };
  })
);

export const DocumentV2Schema = extensible({
  tool: literal('words'),
  version: literal(DOCUMENT_V2_VERSION),
  sheets: array(discriminatedUnion('type', [NumberSheetV2Schema, CalculatorSheetV2Schema])),
});

export type DocumentV2 = zInfer<typeof DocumentV2Schema>;
export type SheetV2 = DocumentV2['sheets'][number];
export type NumberSheetV2 = zInfer<typeof NumberSheetV2Schema>;
export type CalculatorSheetV2 = zInfer<typeof CalculatorSheetV2Schema>;
export type NodeV2 = CalculatorSheetV2['nodes'][number];
export type KnownNodeV2 = zInfer<typeof KnownNodeV2Schema>;
export type OpaqueNodeV2 = zInfer<typeof OpaqueNodeV2Schema>;
export type NumberNodeV2 = zInfer<typeof NumberNodeV2Schema>;
export type SelectorNodeV2 = zInfer<typeof SelectorNodeV2Schema>;
export type ComposerNodeV2 = zInfer<typeof ComposerNodeV2Schema>;
export type ConverterNodeV2 = zInfer<typeof ConverterNodeV2Schema>;
export type MonitorNodeV2 = zInfer<typeof MonitorNodeV2Schema>;
export type SwitchNodeV2 = zInfer<typeof SwitchNodeV2Schema>;

/** A v2 document as JSON (what v2 reading accepts; `serializeDocument` writes a subset of it) */
export type DocumentV2Json = zInput<typeof DocumentV2Schema>;
export type SheetV2Json = DocumentV2Json['sheets'][number];
export type NodeV2Json = zInput<typeof KnownNodeV2Schema> | zInput<typeof OpaqueNodeShape>;

export function isOpaqueNode(node: NodeV2): node is OpaqueNodeV2 {
  return hasUnknownKind(node);
}

export function isKnownNode(node: NodeV2): node is KnownNodeV2 {
  return !hasUnknownKind(node);
}
