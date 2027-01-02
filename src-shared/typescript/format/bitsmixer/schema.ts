/**
 * BitsMixer's document: the manifest (`manifest.json` in a `*.bitsmixer.bineye` container), its
 * reading schema and its types. Spec: docs/en/architecture/bitsmixer/DOCUMENT.md.
 *
 * Versioning follows DOCUMENT_V2.md:
 * - `version` is an integer; above MANIFEST_VERSION the document is refused (`newerVersion`).
 * - A node of a kind this build doesn't know (its `type`, or a monitor's `monitorType`) is an
 *   opaque frame: only `id`, `type`, `x` and `y` are required, and it's written back unchanged
 *   (D7). An op node of an op the build doesn't know stays an op node (the app draws it as the
 *   library's unknown node, and the engine keeps it opaque).
 * - A node of a known kind with a newer `kindVersion` is an opaque frame too. The kinds that write
 *   no `kindVersion` are at version 1.
 * - A source of a kind this build doesn't know, of a newer `kindVersion`, or in a `mode` it doesn't
 *   know is an opaque source (bitsmixer-sources.md 1.4): only `id` and `kind` are required, and it
 *   stays as it was.
 * - Unknown fields are kept everywhere (unlike Words, which drops them): every object is read
 *   loose, and written back with its fields.
 * - A node or source of a known kind with invalid fields fails the document (`invalidValue`,
 *   naming it), as in Words. Unreadable chains and chain instances stay opaque.
 *
 * - Integers (an op's version, a size, a patch's offsets, a Check's index and count) are read by
 *   the documents' common reader (`SafeIntSchema`, format/common/: a safe JSON integer, or a
 *   decimal, 0x, 0b or 0o string, as Words reads its own) and written as JSON numbers, as always.
 *   `version` is read first, as Words reads its own; an Entropy view's `blockSize` is any number,
 *   which the app rounds and clamps.
 *
 * Plain TypeScript and zod/mini: no app imports, so the hosts and the tests share it.
 */
import { isPairedHex, listConstantFits, numberConstantFits } from './chain-constants';
import {
  array,
  boolean,
  enum as zEnum,
  type infer as zInfer,
  int,
  literal,
  looseObject,
  nullable,
  number,
  optional,
  record,
  refine,
  string,
  union,
  unknown as zUnknown,
} from 'zod/mini';
import { colourNameOf, type ColourName } from '../common/colour-names';
import { SafeIntSchema } from '../common/int-schema';
import { firstVersion } from '../common/kind-version';
import { NAME_MAX } from '../../utils/names';
import { SLOT_SYNTAXES } from '../../tools/bitsmixer/projection/text-slots';
import { CATEGORIES, CHAIN_PORT_TYPES, OP_ID } from '../../tools/bitsmixer/op-spec';
import {
  TREE_BYTES,
  TREE_KINDS,
  TREE_MISSING,
  TREE_NAME_MISSING,
  TREE_VERSION,
  treeRowsProblem,
} from '../../tools/bitsmixer/projection/tree-rows';

export const MANIFEST_VERSION = 1;
/** The container's `mimetype` entry: the first bytes of the file name the type */
export const BITSMIXER_MIMETYPE = 'application/x-bineye-bitsmixer';
export const BITSMIXER_EXTENSION = '.bitsmixer.bineye';
/** Typed or pasted bytes up to this size live in the manifest; larger ones in an entry (nodes 2.3) */
export const INLINE_MAX_BYTES = 4096;
/** The default size up to which an added file is embedded */
export const EMBED_DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
export const MASKING_ALGORITHM = 'splitmix64-xor-v1';

/** Ids of documents, sheets, nodes and sources: the engine takes them as they are */
export const ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

const Id = string().check(refine(v => ID_PATTERN.test(v), 'an id is 1..64 letters, digits, . _ -'));

const Xy = looseObject({ x: number(), y: number() });

export const ParamSchema = union([boolean(), number(), string(), looseObject({ hex: string() })]);
// A bytes parameter's form (hex, text), or a number parameter's base: hex 16, and since
// bin 2 and oct 8 (a prefix typed sets them)
const Form = zEnum(['hex', 'text', 'bin', 'oct']);

// ---- nodes ---------------------------------------------------------------------------------

export const OpNodeSchema = looseObject({
  id: Id,
  type: literal('op'),
  x: number(),
  y: number(),
  op: string(),
  opVersion: optional(SafeIntSchema),
  params: record(string(), ParamSchema),
  forms: optional(record(string(), Form)),
  advanced: optional(boolean()),
  // The Template node's size from its corner: its width and its editor's height
  width: optional(number()),
  height: optional(number()),
});

const USER_CHAIN_ID = /^ch-[0-9a-f]{32}$/;
export const CHAIN_DEF_VERSION = 1;
export const CHAIN_HISTORY_LIMIT = 64;
/** The most characters (code points) a chain's name has, counted trimmed as it's kept */
export const CHAIN_NAME_MAX = NAME_MAX;
export const ChainIdSchema = string().check(
  refine(id => USER_CHAIN_ID.test(id) || OP_ID.test(id), 'expected a chain id')
);
export const ChainHashSchema = string().check(
  refine(hash => /^sha256:[0-9a-f]{64}$/.test(hash), 'expected sha256: followed by 64 hex digits')
);

/** The id gives the built-in origin; library membership tells the two user origins apart. */
export function isBuiltInChainId(id: string): boolean {
  return OP_ID.test(id);
}

export const ChainNodeSchema = looseObject({
  id: Id,
  type: literal('chain'),
  x: number(),
  y: number(),
  chain: ChainIdSchema,
  hash: ChainHashSchema,
  params: record(string(), ParamSchema),
  forms: optional(record(string(), Form)),
  bypass: optional(boolean()),
  repeat: optional(nullable(looseObject({}))),
  limits: optional(looseObject({})),
});

const InputPort = string().check(
  refine(port => /^i[1-9]\d*$/.test(port), 'expected an input port id')
);
const OutputPort = string().check(
  refine(port => /^o[1-9]\d*$/.test(port), 'expected an output port id')
);
const ValueType = zEnum(CHAIN_PORT_TYPES);
const PortNode = {
  id: Id,
  x: number(),
  y: number(),
  name: string(),
  order: int().check(refine(order => order >= 0, 'expected a nonnegative order')),
  valueType: ValueType,
};
const NumberInputBits = union([
  literal(8),
  literal(16),
  literal(32),
  literal(64),
  literal(128),
  literal(256),
  literal(512),
  literal(1024),
]);
const ListReadingFields = {
  mark: optional(zEnum(['dot', 'comma'])),
  group: optional(zEnum(['none', 'comma', 'dot', 'space', 'apostrophe', 'underscore'])),
  as: optional(zEnum(['automatic', 'integer', 'floating'])),
};
const ListReadingSchema = looseObject(ListReadingFields);
export type ListReading = zInfer<typeof ListReadingSchema>;

const PortConstant = looseObject({
  form: zEnum(['hex', 'text', 'number', 'bool', 'list', 'bin', 'oct']),
  value: zUnknown(),
  numberReading: optional(
    looseObject({ bits: NumberInputBits, signed: boolean(), widthChosen: optional(boolean()) })
  ),
  listReading: optional(ListReadingSchema),
});

/** Whether a constant fits a port's declared type (a Chain input's default and test value) */
export function constantFits(
  type: zInfer<typeof ValueType>,
  { form, value, numberReading, listReading }: zInfer<typeof PortConstant>
) {
  switch (type) {
    case 'bytes':
      return (
        typeof value === 'string' && (form === 'text' || (form === 'hex' && isPairedHex(value)))
      );
    case 'text':
      return form === 'text' && typeof value === 'string';
    case 'number':
      return (
        (form === 'number' ||
          form === 'text' ||
          form === 'hex' ||
          form === 'bin' ||
          form === 'oct') &&
        (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) &&
        (numberConstantFits(String(value), form) ||
          (!!numberReading &&
            form === 'number' &&
            ['NaN', 'Infinity', '-Infinity'].includes(String(value))))
      );
    case 'bool':
      return form === 'bool' && typeof value === 'boolean';
    case 'record':
    case 'image':
      return false;
    default:
      return (
        (form === 'list' || form === 'text') &&
        typeof value === 'string' &&
        listConstantFits(type, value, listReading)
      );
  }
}

export const ChainInputNodeSchema = looseObject({
  ...PortNode,
  type: literal('chainInput'),
  port: InputPort,
  default: optional(nullable(PortConstant)),
  test: optional(nullable(PortConstant)),
}).check(
  refine(n => !n.default || constantFits(n.valueType, n.default), {
    path: ['default'],
    message: 'the default must match the port type',
  }),
  refine(n => !n.test || constantFits(n.valueType, n.test), {
    path: ['test'],
    message: 'the test value must match the port type',
  })
);
export const ChainOutputNodeSchema = looseObject({
  ...PortNode,
  type: literal('chainOutput'),
  port: OutputPort,
}).check(
  refine(
    node => node.default === undefined && node.test === undefined,
    'an output has no default or test value'
  )
);

export type ChainNodeDoc = zInfer<typeof ChainNodeSchema>;
export type ChainInputNodeDoc = zInfer<typeof ChainInputNodeSchema>;
export type ChainOutputNodeDoc = zInfer<typeof ChainOutputNodeSchema>;

/** A File node: its bytes come from a `file` source (none yet: a File node with no file chosen) */
export const SourceNodeSchema = looseObject({
  id: Id,
  type: literal('source'),
  x: number(),
  y: number(),
  source: optional(nullable(Id)),
});

/**
 * An Input node: typed, pasted or loaded bytes, held by a `data` source. `width` and
 * `height`: the node's width and its field's greatest height, absent for the defaults; the exact
 * height for a node in the sheet's `exactHeights`
 */
export const InputNodeSchema = looseObject({
  id: Id,
  type: literal('input'),
  x: number(),
  y: number(),
  source: Id,
  width: optional(number()),
  height: optional(number()),
});

/**
 * The Number input: one number as typed (`text`: an integer, written in decimal and read in every
 * form a number constant takes, decimal, 0x, 0b, 0o, a sign; or a float), an integer's width in
 * bits (`bits`: 8 to 1024) and reading (`signed`). The value isn't saved: the
 * page makes it from these. An older build keeps the node as an opaque frame
 */
export const NumberInputNodeSchema = looseObject({
  id: Id,
  type: literal('numberInput'),
  x: number(),
  y: number(),
  text: string(),
  bits: NumberInputBits,
  signed: boolean(),
  widthChosen: optional(boolean()),
  /** Where the number comes from (WordsLinkSchema). Any other shape is kept as it is */
  link: optional(zUnknown()),
});

/**
 * The List input: its items, one a line, are a `data` source's text (inline, or an
 * entry when large, as an Input's), read as `itemType`; a number by the reader's `mark`, `group`
 * and `as` (absent: dot, none, automatic). `width` and `height` as an Input's
 */
export const ListInputNodeSchema = looseObject({
  id: Id,
  type: literal('listInput'),
  x: number(),
  y: number(),
  source: Id,
  itemType: zEnum(['text', 'number', 'bool', 'bytes']),
  ...ListReadingFields,
  width: optional(number()),
  height: optional(number()),
});

/** A secret's name: a variable's, so that a file of variables can name it too */
export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * The Secret: a value the document never holds. It has the name, the same for every node of one
 * secret, and how the value is read. An older build keeps the node as an opaque frame
 */
export const SecretNodeSchema = looseObject({
  id: Id,
  type: literal('secret'),
  x: number(),
  y: number(),
  name: string().check(
    refine(
      name => SECRET_NAME.test(name),
      "a secret's name is 1..64 letters, digits or _, not a digit first"
    )
  ),
  form: zEnum(['text', 'hex', 'base64']),
});

/**
 * A group of the document's variables (variables.ts), an output for each by the variable's id.
 * `environment`: always that one, whichever is picked. An older build keeps the node as an opaque
 * frame, and so does this one where a field isn't what it should be: a document opens without its
 * variables
 */
export const VariablesNodeSchema = looseObject({
  id: Id,
  type: literal('variables'),
  kindVersion: literal(1),
  x: number(),
  y: number(),
  group: string(),
  environment: optional(string()),
});

const RequestRowSchema = looseObject({
  name: string(),
  value: string(),
  /** Stays in the table and isn't sent */
  off: optional(literal(true)),
});

/**
 * An HTTP request as it is typed, `{{name}}` in a text being a port of the node. `source`: the reply
 * it got, a `data` source with the field `reply` (stored-reply.ts). An older build keeps the node as
 * an opaque frame
 */
export const RequestNodeSchema = looseObject({
  id: Id,
  type: literal('request.http'),
  kindVersion: literal(1),
  x: number(),
  y: number(),
  source: optional(string()),
  advanced: optional(boolean()),
  request: looseObject({
    method: string(),
    address: string(),
    /** The parameters switched off, each with its place among all of them */
    parked: array(looseObject({ at: SafeIntSchema, text: string() })),
    signIn: looseObject({
      kind: zEnum(['none', 'bearer', 'basic', 'key']),
      token: string(),
      user: string(),
      password: string(),
      header: string(),
      key: string(),
    }),
    headers: array(RequestRowSchema),
    body: looseObject({
      kind: zEnum(['none', 'text', 'form', 'bytes']),
      text: string(),
      textAs: zEnum(['json', 'xml', 'html', 'text']),
      form: array(RequestRowSchema),
    }),
    options: looseObject({
      follow: boolean(),
      /** In seconds */
      limit: number(),
      /** In MiB */
      largest: number(),
      /** Whether the document keeps the reply */
      save: boolean(),
      /** Sent after the requests in front of it, by the same press */
      after: optional(literal(true)),
    }),
  }),
});

export const HexMonitorNodeSchema = looseObject({
  id: Id,
  type: literal('monitor'),
  monitorType: literal('hex'),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
});

/**
 * The text monitor: `encoding` is how it decodes a `bytes` value (an id of the
 * encodings' table; absent, UTF-8). A `text` value is UTF-8 whatever it says
 */
export const TextMonitorNodeSchema = looseObject({
  id: Id,
  type: literal('monitor'),
  monitorType: literal('text'),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
  encoding: optional(string()),
});

/**
 * The Entropy view: its Block size (absent: 4,096) and mode (absent: entropy).
 * `kindVersion` 2 when a list of counts is wired into it, else 1
 */
export const EntropyMonitorNodeSchema = looseObject({
  id: Id,
  type: literal('monitor'),
  monitorType: literal('entropy'),
  kindVersion: union([literal(1), literal(2)]),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
  blockSize: optional(number()),
  mode: optional(zEnum(['entropy', 'frequency'])),
});

/**
 * The Diff monitor: its mode (absent: chosen from the inputs) and its Lines options (absent:
 * off). `kindVersion` 2 when a wire takes its patch, else 1
 */
export const DiffMonitorNodeSchema = looseObject({
  id: Id,
  type: literal('monitor'),
  monitorType: literal('diff'),
  kindVersion: union([literal(1), literal(2)]),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
  mode: optional(zEnum(['lines', 'bytes'])),
  ignoreWhitespace: optional(boolean()),
  ignoreCase: optional(boolean()),
  compareLineEndings: optional(boolean()),
});

/**
 * The Image view: its zoom (absent: fit; else an integer scale, 1 for 1:1), and the channels it draws
 * of an image (absent: all; else their letters, `rgb`, or `none`). `kindVersion` 1
 */
export const ImageMonitorNodeSchema = looseObject({
  id: Id,
  type: literal('monitor'),
  monitorType: literal('image'),
  kindVersion: literal(1),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
  zoom: optional(number()),
  channels: optional(string()),
});

export const ReportNodeSchema = looseObject({
  id: Id,
  type: literal('monitor'),
  monitorType: literal('report'),
  kindVersion: literal(1),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
  text: string(),
  syntax: zEnum(SLOT_SYNTAXES),
  mode: zEnum(['edit', 'split', 'preview']),
  slots: array(
    looseObject({
      name: string(),
    })
  ),
  images: array(
    looseObject({
      url: string(),
      source: Id,
      size: int().check(refine(n => n >= 0 && n <= 10 * 1024 ** 2)),
    })
  ),
});

export const SaveMonitorNodeSchema = looseObject({
  id: Id,
  type: literal('monitor'),
  monitorType: literal('save'),
  kindVersion: literal(1),
  x: number(),
  y: number(),
});

/** A Tree monitor's pin: a path into its record, given out on a port of its own */
export const TreePinSchema = looseObject({
  /** The pin's port id, never its path: editing the path keeps its wires */
  id: Id,
  name: string(),
  /** An RFC 9535 JSONPath query */
  path: string(),
  /** What the port gives: fixed when the pin is made, changed by its chip */
  type: union([
    literal('text'),
    literal('number'),
    literal('bool'),
    literal('record'),
    literal('bytes'),
    // An array's items as a list: only in a Tree monitor of kindVersion 2
    literal('list<text>'),
    literal('list<number>'),
    literal('list<bool>'),
    literal('list<bytes>'),
  ]),
  /** Several matches give the first (absent: they give no value) */
  first: optional(boolean()),
});

/**
 * The Tree monitor: its size and its pins, in their order. `kindVersion` 1; 2 when a pin
 * has a list type, so a build before lists keeps the node as an opaque frame, as any
 * build keeps a version it doesn't read, saying it's from a newer BinEye
 */
export const TreeMonitorNodeSchema = looseObject({
  id: Id,
  type: literal('monitor'),
  monitorType: literal('tree'),
  kindVersion: union([literal(1), literal(2)]),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
  pins: optional(array(TreePinSchema)),
});

const CheckItemType = union([
  literal('text'),
  literal('number'),
  literal('bool'),
  literal('bytes'),
]);

/** What a Check row checks of an input: the input's letter and a property of it */
export const CheckOperandSchema = looseObject({
  input: string(),
  prop: zEnum([
    'value',
    'size',
    'length',
    'count',
    'first',
    'last',
    'item',
    'items',
    'path',
    'matches',
  ]),
  index: optional(SafeIntSchema),
  path: optional(string()),
  itemType: optional(CheckItemType),
});

/**
 * A Check monitor's row (`checkVersion` 1): `[what] [is] [against]`, its quantifier and
 * its options; its name and whether it's disabled. Its result is never saved
 */
export const CheckRowSchema = looseObject({
  id: Id,
  name: optional(string()),
  disabled: optional(boolean()),
  what: CheckOperandSchema,
  test: zEnum([
    'eq',
    'ne',
    'lt',
    'le',
    'gt',
    'ge',
    'within',
    'contains',
    'starts',
    'ends',
    'matches',
    'isNumber',
    'empty',
    'exists',
    'missing',
    'ofType',
    'utf8',
  ]),
  against: optional(
    union([
      looseObject({
        kind: literal('typed'),
        text: string(),
        form: optional(union([literal('hex'), literal('text')])),
        bool: optional(boolean()),
      }),
      looseObject({ kind: literal('input'), operand: CheckOperandSchema }),
    ])
  ),
  quant: optional(zEnum(['all', 'any', 'none', 'exactly'])),
  n: optional(SafeIntSchema),
  ignoreCase: optional(boolean()),
  multiLine: optional(boolean()),
  dotAll: optional(boolean()),
  reader: optional(
    looseObject({
      mark: optional(zEnum(['dot', 'comma'])),
      group: optional(zEnum(['none', 'comma', 'dot', 'space', 'apostrophe', 'underscore'])),
      as: optional(zEnum(['automatic', 'integer', 'floating'])),
    })
  ),
  tolerance: optional(string()),
});

/**
 * The Check monitor: its size, the letters of its inputs (in the order they came) and
 * its rows, in their order. `kindVersion` 1; `checkVersion` 1 is the rows' shape: a later one (a
 * test this build doesn't know) keeps the node opaque, as a newer kind would be
 */
export const CheckMonitorNodeSchema = looseObject({
  id: Id,
  type: literal('monitor'),
  monitorType: literal('check'),
  kindVersion: literal(1),
  checkVersion: literal(1),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
  inputs: optional(array(string())),
  rows: optional(array(CheckRowSchema)),
});

const treeRowFields = {
  id: Id,
  parent: nullable(Id),
  name: optional(string()),
  wiredName: optional(boolean()),
  value: optional(union([string(), boolean()])),
  bytes: optional(zEnum(TREE_BYTES)),
  missing: optional(zEnum(TREE_MISSING)),
  nameMissing: optional(zEnum(TREE_NAME_MISSING)),
  perItem: optional(boolean()),
};

const treeNodeFields = {
  id: Id,
  type: literal('tree'),
  kindVersion: literal(1),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
};

const TreeRowSchema = looseObject({
  ...treeRowFields,
  kind: zEnum(TREE_KINDS),
  wiredValue: optional(boolean()),
  keyText: optional(string()),
  valueText: optional(string()),
  bytesPending: optional(looseObject({ role: zEnum(['name', 'value']), token: Id })),
});

const treeNodeHeader = {
  ...treeNodeFields,
  treeVersion: literal(TREE_VERSION),
};

const TreeNodeHeaderSchema = looseObject(treeNodeHeader);
export const TreeNodeSchema = looseObject({
  ...treeNodeHeader,
  outline: array(TreeRowSchema),
});

export function treeDocumentProblem(node: unknown) {
  if (!TreeNodeHeaderSchema.safeParse(node).success) return;
  if (!Object.prototype.hasOwnProperty.call(node, 'outline')) return;
  const tree = TreeNodeSchema.safeParse(node);
  return tree.success ? treeRowsProblem(tree.data.outline) : 'rowFormat';
}

export const OpaqueNodeSchema = looseObject({
  id: string(),
  type: string(),
  x: number(),
  y: number(),
});

/** A junction's outward angles */
export const RerouteNodeSchema = looseObject({
  id: Id,
  type: literal('reroute'),
  x: number(),
  y: number(),
  angleIn: optional(number()),
  angleOut: optional(number()),
});

export type OpNodeDoc = zInfer<typeof OpNodeSchema>;
export type SourceNodeDoc = zInfer<typeof SourceNodeSchema>;
export type InputNodeDoc = zInfer<typeof InputNodeSchema>;
export type NumberInputNodeDoc = zInfer<typeof NumberInputNodeSchema>;
export type ListInputNodeDoc = zInfer<typeof ListInputNodeSchema>;
export type SecretNodeDoc = zInfer<typeof SecretNodeSchema>;
export type RequestNodeDoc = zInfer<typeof RequestNodeSchema>;
export type VariablesNodeDoc = zInfer<typeof VariablesNodeSchema>;
export type HexMonitorNodeDoc = zInfer<typeof HexMonitorNodeSchema>;
export type TextMonitorNodeDoc = zInfer<typeof TextMonitorNodeSchema>;
export type TreeMonitorNodeDoc = zInfer<typeof TreeMonitorNodeSchema>;
export type TreePinDoc = zInfer<typeof TreePinSchema>;
export type CheckMonitorNodeDoc = zInfer<typeof CheckMonitorNodeSchema>;
export type CheckRowDoc = zInfer<typeof CheckRowSchema>;
export type EntropyMonitorNodeDoc = zInfer<typeof EntropyMonitorNodeSchema>;
export type DiffMonitorNodeDoc = zInfer<typeof DiffMonitorNodeSchema>;
export type ReportNodeDoc = zInfer<typeof ReportNodeSchema>;
export type ImageMonitorNodeDoc = zInfer<typeof ImageMonitorNodeSchema>;
export type OpaqueNodeDoc = zInfer<typeof OpaqueNodeSchema> & { opaque?: never };
export type RerouteNodeDoc = zInfer<typeof RerouteNodeSchema>;
export type KnownNodeDoc =
  | OpNodeDoc
  | ChainNodeDoc
  | SourceNodeDoc
  | InputNodeDoc
  | NumberInputNodeDoc
  | ListInputNodeDoc
  | SecretNodeDoc
  | RequestNodeDoc
  | VariablesNodeDoc
  | HexMonitorNodeDoc
  | TextMonitorNodeDoc
  | TreeMonitorNodeDoc
  | zInfer<typeof TreeNodeSchema>
  | CheckMonitorNodeDoc
  | EntropyMonitorNodeDoc
  | DiffMonitorNodeDoc
  | ReportNodeDoc
  | ImageMonitorNodeDoc
  | zInfer<typeof SaveMonitorNodeSchema>
  | RerouteNodeDoc;
export type NodeDoc = KnownNodeDoc | OpaqueNodeDoc;

/**
 * The node kinds this build reads: a type, for monitors their monitorType, and a `kindVersion` it
 * knows. Null for any other: the node is opaque, kept as it is
 */
export function nodeSchemaOf(node: Record<string, unknown>) {
  const unversioned = !['monitor', 'tree', 'request.http'].includes(String(node.type));
  if (unversioned && !firstVersion(node)) return null;
  switch (node.type) {
    case 'op':
      return OpNodeSchema;
    case 'chain':
      return ChainNodeSchema;
    case 'source':
      return SourceNodeSchema;
    case 'input':
      return InputNodeSchema;
    case 'numberInput':
      return NumberInputNodeSchema;
    case 'listInput':
      return ListInputNodeSchema;
    case 'secret':
      return SecretNodeSchema;
    case 'request.http':
      return node.kindVersion === 1 ? RequestNodeSchema : null;
    case 'variables':
      return VariablesNodeSchema.safeParse(node).success ? VariablesNodeSchema : null;
    case 'reroute':
      return RerouteNodeSchema;
    case 'tree':
      return node.kindVersion === 1 &&
        node.treeVersion === TREE_VERSION &&
        Object.prototype.hasOwnProperty.call(node, 'outline') &&
        !treeDocumentProblem(node)
        ? TreeNodeSchema
        : null;
    case 'monitor':
      if (node.monitorType === 'hex') return firstVersion(node) ? HexMonitorNodeSchema : null;
      if (node.monitorType === 'text') return firstVersion(node) ? TextMonitorNodeSchema : null;
      // A Tree monitor of another kindVersion is a newer BinEye's: opaque, kept as it is
      if (node.monitorType === 'tree')
        return node.kindVersion === 1 || node.kindVersion === 2 ? TreeMonitorNodeSchema : null;
      // The Check monitor: a newer kindVersion or checkVersion is opaque, kept as it is
      if (node.monitorType === 'check')
        return node.kindVersion === 1 && node.checkVersion === 1 ? CheckMonitorNodeSchema : null;
      // The Entropy view, 2 when it draws a list of counts: a newer kindVersion is opaque, kept as it is
      if (node.monitorType === 'entropy')
        return node.kindVersion === 1 || node.kindVersion === 2 ? EntropyMonitorNodeSchema : null;
      // The Diff monitor, 2 when a wire takes its patch: a newer kindVersion is opaque, kept as it is
      if (node.monitorType === 'diff')
        return node.kindVersion === 1 || node.kindVersion === 2 ? DiffMonitorNodeSchema : null;
      if (node.monitorType === 'report') return node.kindVersion === 1 ? ReportNodeSchema : null;
      // The Image view: a newer kindVersion is opaque, kept as it is
      if (node.monitorType === 'image')
        return node.kindVersion === 1 ? ImageMonitorNodeSchema : null;
      if (node.monitorType === 'save') return node.kindVersion === 1 ? SaveMonitorNodeSchema : null;
      return null;
    default:
      return null;
  }
}

export function isKnownNodeDoc(node: NodeDoc): node is KnownNodeDoc {
  return nodeSchemaOf(node as Record<string, unknown>) !== null;
}

/** A chain instance, or a chain's port, of a newer version than this build reads */
export function isNewerChainPart(node: Record<string, unknown>): boolean {
  return (
    (node.type === 'chain' || node.type === 'chainInput' || node.type === 'chainOutput') &&
    !firstVersion(node)
  );
}

export const EdgeSchema = looseObject({
  from: looseObject({ node: string(), port: string() }),
  to: looseObject({ node: string(), port: string() }),
});
export type EdgeDoc = zInfer<typeof EdgeSchema>;

/**
 * A wire with a converter on it ( bitsmixer-nodes.md 1.2): Decode text or Encode text,
 * its op's version and every parameter. Kept apart from `edges`, so a BinEye from before
 * never reads it as a plain wire (text written as UTF-8 where it was another encoding, bytes into
 * a text port): it keeps the field and writes it back, and shows the port unwired
 */
export const ConvertedEdgeSchema = looseObject({
  from: looseObject({ node: string(), port: string() }),
  to: looseObject({ node: string(), port: string() }),
  converter: looseObject({
    op: string(),
    opVersion: SafeIntSchema,
    params: optional(looseObject({})),
  }),
});
export type ConvertedEdgeDoc = zInfer<typeof ConvertedEdgeSchema>;

/**
 * The twin sockets a wire uses (UI.md "Twin sockets"): one entry for each wire with an end on its
 * port's twin, naming the wire by its two ports (as `edges` and `convertedEdges` hold it). Kept
 * apart from the wires, because a BinEye from before writes a wire back with only its ports, while
 * it keeps an unknown field of the sheet and writes it back: there the wires are drawn on the side
 * sockets, and nothing is lost on save
 */
export const TwinSocketsSchema = looseObject({
  from: looseObject({ node: string(), port: string() }),
  to: looseObject({ node: string(), port: string() }),
  fromTwin: optional(boolean()),
  toTwin: optional(boolean()),
});
export type TwinSocketsDoc = zInfer<typeof TwinSocketsSchema>;

/**
 * The Input nodes, by id, whose `height` is their field's exact height; for any other it is the
 * greatest. Kept apart from the nodes: a node's field counts in a chain's hash, so an earlier
 * BinEye would take the chain for one changed outside it
 */
const ExactHeightsSchema = array(string());

/** The sheet's frames, whatever they hold: `readFrames` leaves out what isn't one */
const FramesField = optional(zUnknown());

export const SheetSchema = looseObject({
  id: Id,
  displayName: string(),
  zoom: number(),
  pan: Xy,
  nodes: array(looseObject({})),
  edges: array(EdgeSchema),
  convertedEdges: optional(array(ConvertedEdgeSchema)),
  twinSockets: optional(array(TwinSocketsSchema)),
  exactHeights: optional(ExactHeightsSchema),
  frames: FramesField,
  hideSpeedNotes: optional(boolean()),
});

export const ChainSheetSchema = looseObject({
  nodes: array(looseObject({})),
  edges: array(EdgeSchema),
  convertedEdges: optional(array(ConvertedEdgeSchema)),
  twinSockets: optional(array(TwinSocketsSchema)),
  exactHeights: optional(ExactHeightsSchema),
  frames: FramesField,
});
/** Unknown fields, kept and written back */
type Loose = Record<string, unknown>;

export type SheetDoc = {
  id: string;
  displayName: string;
  zoom: number;
  pan: { x: number; y: number } & Loose;
  nodes: NodeDoc[];
  edges: EdgeDoc[];
  /** Wires with a converter */
  convertedEdges?: ConvertedEdgeDoc[];
  /** The wires that use a twin socket, and which of their ends do */
  twinSockets?: TwinSocketsDoc[];
  /** The Input nodes whose `height` is exact */
  exactHeights?: string[];
  /** The sheet's frames, as `readFrames` reads them */
  frames?: unknown;
  hideSpeedNotes?: boolean;
} & Loose;

// ---- sources (bitsmixer-sources.md 2.2.5) ------------------------------------------------

export const FingerprintSchema = looseObject({
  size: SafeIntSchema,
  mtime: optional(nullable(string())),
  /** BLAKE3 of the size and the first, middle and last 64 KiB: "blake3:<hex>" */
  quick: optional(nullable(string())),
  /** BLAKE3 of all the bytes, or null until known */
  content: optional(nullable(string())),
});
export type Fingerprint = zInfer<typeof FingerprintSchema>;

export const LinkPathSchema = looseObject({
  /** From the sheet's folder, with '/' separators */
  relative: optional(nullable(string())),
  absolute: optional(nullable(string())),
  /** How to read `absolute`: "windows" or "posix" */
  platform: optional(nullable(string())),
});
export type LinkPath = zInfer<typeof LinkPathSchema>;

/**
 * A Number's link to a value of a Words document: the file, found as a linked file's is, and the
 * value's place in it (no `node`: a number sheet's own number; no `port`: what a monitor shows).
 * `label` and `value` are what they were at the last save: a node whose `text` isn't `value` had
 * another number typed by a BinEye that doesn't know links, and that number stands
 */
export const WordsLinkSchema = looseObject({
  kind: literal('words'),
  name: string(),
  path: optional(LinkPathSchema),
  sheet: string(),
  node: optional(string()),
  port: optional(string()),
  label: string(),
  value: string(),
});
export type WordsLink = zInfer<typeof WordsLinkSchema>;

export const MaskingRefSchema = nullable(looseObject({ seed: string() }));

/**
 * Where a source's bytes were loaded from ( sources 2.1): an embedded file's link
 * kept for "Link again" (`name`, `path`, `fingerprint`, `follow`), or the file an Input node's
 * *Load file…* or a File node's embed copied in: its `name`, its `path` when the host gave one (the
 * desktop, VS Code; the web gives none), its `size` and when it was loaded (`loadedAt`, ISO). Every
 * field is optional.
 */
export const OriginSchema = looseObject({});

export const LinkedFileSchema = looseObject({
  id: Id,
  kind: literal('file'),
  kindVersion: literal(1),
  mode: literal('linked'),
  name: string(),
  path: optional(LinkPathSchema),
  fingerprint: FingerprintSchema,
  /** "snapshot" (the default) or "auto-reload"; another value reads as snapshot and is kept */
  follow: optional(string()),
  lastSeen: optional(nullable(string())),
});

export const EmbeddedFileSchema = looseObject({
  id: Id,
  kind: literal('file'),
  kindVersion: literal(1),
  mode: literal('embedded'),
  name: string(),
  size: SafeIntSchema,
  /** The container's entry: sources/<id>/<n>.bin */
  entry: string(),
  masking: MaskingRefSchema,
  content: optional(nullable(string())),
  /** The link it was embedded from, kept for "Link again" (sources 2.1), or the file it was
   * loaded from */
  origin: optional(OriginSchema),
});

/**
 * An Input node's bytes in the manifest (up to INLINE_MAX_BYTES). `form` says how `value` is
 * written: hex digits, or the text. The text is in `encoding` (UTF-8 when absent); text in another
 * encoding is `kindVersion` 2, so a BinEye that reads text as UTF-8 only (1) shows the source as
 * needing a newer one rather than reading other bytes. `view: "text"`: the editor is in
 * Text mode while the bytes, not valid text in the encoding, are kept as hex.
 */
export const InlineDataSchema = looseObject({
  id: Id,
  kind: literal('data'),
  kindVersion: union([literal(1), literal(2)]),
  mode: literal('inline'),
  form: Form,
  /** Hex digits (form hex) or the text (form text) */
  value: string(),
  /** The text's encoding and the editor's (an id of the encodings' table: utf-8, utf-16le, ...) */
  encoding: optional(string()),
  /** The line end Enter types in the editor's Text mode (lf, crlf or cr), when one was chosen */
  enter: optional(string()),
  /** The editor's mode when it isn't `form` */
  view: optional(Form),
  /** The file it was loaded from, when it was (no link is kept) */
  name: optional(nullable(string())),
  /** That file's place, size and time */
  origin: optional(OriginSchema),
});

/**
 * A patch over an entry ( DOCUMENT.md, "The patch"): pieces `{ at, delete, hex }` in the
 * base's offsets. Only its shape is read here; the rules (sorted, not overlapping, in range) are
 * checked against the entry by the engine, and by the page's `patched-bytes.ts`.
 */
export const PatchPieceSchema = looseObject({
  at: SafeIntSchema,
  delete: SafeIntSchema,
  hex: string(),
});
export type PatchPieceDoc = zInfer<typeof PatchPieceSchema>;

/**
 * An Input node's bytes in an entry; `form` and `encoding` are its editor's mode and encoding.
 * `patch`: the edits made since the entry was written, applied as it's read; such a
 * source is `kindVersion` 2, so a BinEye without patches (1) shows it as needing a newer one
 * rather than reading the entry without its edits. `size` is the patched value's. A saved file
 * never has one: Save writes the patched value into a new entry (the fold).
 */
export const EmbeddedDataSchema = looseObject({
  id: Id,
  kind: literal('data'),
  kindVersion: union([literal(1), literal(2)]),
  mode: literal('embedded'),
  form: optional(Form),
  encoding: optional(string()),
  /** The line end Enter types in the editor's Text mode, when one was chosen */
  enter: optional(string()),
  size: SafeIntSchema,
  entry: string(),
  masking: MaskingRefSchema,
  content: optional(nullable(string())),
  name: optional(nullable(string())),
  /** The file it was loaded from: its place, size and time */
  origin: optional(OriginSchema),
  /** The edits over the entry (version 2 only) */
  patch: optional(array(PatchPieceSchema)),
  /** What a Request that names this source got: the entry is the reply's bytes (stored-reply.ts) */
  reply: optional(zUnknown()),
}).check(
  refine(
    v => (v.patch === undefined || v.patch.length === 0 ? true : v.kindVersion === 2),
    'a patch is kindVersion 2'
  )
);

/** The `kindVersion` an embedded data source is written with: 2 with a patch, else 1 */
export function embeddedDataVersion(patch: readonly unknown[] | undefined): 1 | 2 {
  return patch && patch.length > 0 ? 2 : 1;
}

export const OpaqueSourceSchema = looseObject({ id: string(), kind: string() });

export type LinkedFileDoc = zInfer<typeof LinkedFileSchema>;
export type EmbeddedFileDoc = zInfer<typeof EmbeddedFileSchema>;
export type InlineDataDoc = zInfer<typeof InlineDataSchema>;
export type EmbeddedDataDoc = zInfer<typeof EmbeddedDataSchema>;
export type OpaqueSourceDoc = zInfer<typeof OpaqueSourceSchema>;
export type KnownSourceDoc = LinkedFileDoc | EmbeddedFileDoc | InlineDataDoc | EmbeddedDataDoc;
export type SourceDoc = KnownSourceDoc | OpaqueSourceDoc;
export type EmbeddedSourceDoc = EmbeddedFileDoc | EmbeddedDataDoc;

/** The source kinds and modes this build knows (an unknown one is opaque) */
export function sourceSchemaOf(src: Record<string, unknown>) {
  // Data has a version 2: inline, text in another encoding than UTF-8; embedded, a
  // patch over its entry. Files only 1.
  if (src.kind === 'data' && src.kindVersion === 2) {
    if (src.mode === 'inline') return InlineDataSchema;
    if (src.mode === 'embedded') return EmbeddedDataSchema;
    return null;
  }
  if (src.kindVersion !== 1) return null;
  if (src.kind === 'file') {
    if (src.mode === 'linked') return LinkedFileSchema;
    if (src.mode === 'embedded') return EmbeddedFileSchema;
  }
  if (src.kind === 'data') {
    if (src.mode === 'inline') return InlineDataSchema;
    if (src.mode === 'embedded') return EmbeddedDataSchema;
  }
  return null;
}

export function isKnownSourceDoc(src: SourceDoc): src is KnownSourceDoc {
  return sourceSchemaOf(src as Record<string, unknown>) !== null;
}

export function isEmbedded(src: SourceDoc): src is EmbeddedSourceDoc {
  return isKnownSourceDoc(src) && src.mode === 'embedded';
}

export const ChainSchema = looseObject({
  id: ChainIdSchema,
  defVersion: literal(CHAIN_DEF_VERSION),
  hash: ChainHashSchema,
  history: array(ChainHashSchema),
  card: looseObject({
    name: string().check(
      refine(
        name => name.length > 0 && [...name].length <= CHAIN_NAME_MAX,
        `expected a name of 1 to ${CHAIN_NAME_MAX} characters`
      )
    ),
    description: optional(string()),
    detail: optional(string()),
    aliases: optional(array(string())),
    // A category or a colour this build doesn't know reads as none (`cardCategory`, `cardColour`)
    // and is kept: the card is only how a chain looks, never a reason to refuse it
    category: optional(zUnknown()),
    colour: optional(zUnknown()),
  }),
  inputs: array(looseObject({ port: InputPort, node: Id })),
  outputs: array(looseObject({ port: OutputPort, node: Id })),
  params: array(
    looseObject({
      id: string().check(refine(id => /^p[1-9]\d*$/.test(id), 'expected a promoted parameter id')),
      name: string(),
      order: optional(int()),
      targets: array(looseObject({ node: Id, param: string() })).check(
        refine(targets => targets.length > 0, 'expected a parameter target')
      ),
    })
  ),
  pair: nullable(looseObject({ from: InputPort, to: OutputPort })),
  sheet: ChainSheetSchema,
  sources: array(looseObject({})),
  view: looseObject({ zoom: number(), pan: Xy }),
  /**
   * *Keep it here*: the document keeps this version, changed from its source's, without the
   * "changed here" mark. Outside the hash, as the card is; a new version never carries it
   */
  keptHere: optional(boolean()),
  editedOutside: optional(boolean()),
});

interface Card {
  category?: unknown;
  colour?: unknown;
}

/** A chain card's category, when this build knows it */
export function cardCategory(card: Card): (typeof CATEGORIES)[number] | undefined {
  return CATEGORIES.find(category => category === card.category);
}

/** A chain card's colour, when this build knows it */
export function cardColour(card: Card): ColourName | undefined {
  return colourNameOf(card.colour);
}

export type ChainDoc = Pick<
  zInfer<typeof ChainSchema>,
  | 'id'
  | 'defVersion'
  | 'hash'
  | 'history'
  | 'card'
  | 'inputs'
  | 'outputs'
  | 'params'
  | 'pair'
  | 'view'
  | 'keptHere'
  | 'editedOutside'
> &
  Loose & {
    sheet: Pick<
      zInfer<typeof ChainSheetSchema>,
      'edges' | 'convertedEdges' | 'twinSockets' | 'exactHeights' | 'frames'
    > &
      Loose & {
        nodes: (NodeDoc | ChainNodeDoc | ChainInputNodeDoc | ChainOutputNodeDoc)[];
      };
    sources: InlineDataDoc[];
  };

// ---- the document ----------------------------------------------------------------------------

export const MaskingSchema = looseObject({
  algorithm: string(),
  /** Embedded entries are masked (the default); false stores them readable by other tools */
  embedded: optional(boolean()),
});

export const ManifestSchema = looseObject({
  tool: literal('bitsmixer'),
  version: int(),
  id: Id,
  sheets: array(SheetSchema),
  sources: array(looseObject({})),
  chains: optional(array(zUnknown())),
  masking: optional(MaskingSchema),
});

export type ManifestDoc = {
  tool: 'bitsmixer';
  version: number;
  id: string;
  sheets: SheetDoc[];
  /**
   * The sheet shown when the document opens: a sheet's id. Optional, not checked: a
   * reader that doesn't know it keeps it as an unknown field and shows the first sheet; one that
   * names no sheet shows the first sheet too
   */
  activeSheet?: unknown;
  sources: SourceDoc[];
  /** An unreadable definition stays in its original JSON shape. */
  chains?: unknown[];
  masking?: { algorithm: string; embedded?: boolean } & Loose;
} & Loose;
