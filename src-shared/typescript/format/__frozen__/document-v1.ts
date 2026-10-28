/**
 * FROZEN. DO NOT CHANGE WHAT THIS ACCEPTS.
 *
 * Reading schema of document format v1 (docs/en/architecture/formats/DOCUMENT_V1.md), used only to
 * upgrade v1 documents to v2 (../document/upgrade-v1.ts). It covers all three v1 variants:
 * - 1.5.4: number sheets without `type`;
 * - the VS Code extension's template: `int` as a JSON number, rows missing;
 * - the unreleased feature/calculator variant (D10): sheet `type`, calculator sheets with
 *   `connections` on nodes.
 *
 * It is as lenient as the pre-2.0 reader, with two differences that 2.0 needs:
 * - `int` and node `int.value` are read as they are (string or JSON number). The v2 reader
 *   converts them and names the sheet/node when one can't be parsed;
 * - unknown node types are kept as opaque objects (D7), and monitors keep `converters`/`signed`
 *   on every monitor type.
 *
 * Plain zod/mini, self-contained: it must not import v2 or app code.
 */
import {
  array,
  boolean,
  custom,
  discriminatedUnion,
  extend,
  gt,
  int,
  literal,
  looseObject,
  nullable,
  number,
  object,
  optional,
  record,
  refine,
  string,
  union,
  enum as zEnum,
  infer as zInfer,
} from 'zod/mini';

export const DOCUMENT_V1_VERSION = 1;

const ResolutionSchema = union([
  literal(8),
  literal(16),
  literal(32),
  literal(64),
  literal(128),
  literal(256),
  literal(512),
  literal(1024),
]);

/** An integer as found in a v1 file: any string or JSON number (converted by the v2 reader) */
const IntSchema = union([string(), number()]);

const SignMapSchema = record(string(), boolean());

const NumberDefinitionSchema = object({
  type: zEnum(['integer', 'float', 'color32']),
  bits: number(),
  visible: boolean(),
});

/** Port id → "<nodeId>:<portId>" (receiver) or an array of them (transmitter), or null */
const ConnectionsSchema = record(string(), union([nullable(string()), array(string())]));

export const NumberSheetV1Schema = object({
  id: string(),
  displayName: string(),
  type: optional(literal('number')),
  int: IntSchema,
  intResolution: ResolutionSchema,
  signMap: optional(SignMapSchema),
  numberDefinitions: array(NumberDefinitionSchema),
  converters: optional(array(string())),
});

const NodeCommonSchema = object({
  id: string(),
  x: number(),
  y: number(),
  connections: ConnectionsSchema,
});

const NumberNodeV1Schema = extend(NodeCommonSchema, {
  type: literal('number'),
  refId: optional(nullable(string())),
  data: optional(
    nullable(
      object({
        int: object({ value: IntSchema, resolution: ResolutionSchema }),
        signMap: optional(SignMapSchema),
      })
    )
  ),
});

const OperationNodeV1Schema = extend(NodeCommonSchema, {
  type: literal('operation'),
  operation: zEnum([
    'bitwise-not',
    'bitwise-and',
    'bitwise-or',
    'bitwise-xor',
    'shift-left',
    'shift-right',
    'shift-right-unsigned',
  ]),
  inputCount: optional(number()),
});

const MapperNodeV1Schema = extend(NodeCommonSchema, {
  type: literal('mapper'),
  mapType: zEnum(['bits', 'color32']),
});

const SelectorNodeV1Schema = extend(NodeCommonSchema, {
  type: literal('selector'),
  selectorType: zEnum(['integer-words', 'color-rgba', 'bit-range']),
});

const MonitorNodeV1Schema = extend(NodeCommonSchema, {
  type: literal('monitor'),
  monitorType: zEnum(['number', 'color', 'bits']),
  converters: optional(array(string())),
  signed: optional(boolean()),
});

const KNOWN_NODE_TYPES_V1: readonly string[] = [
  'number',
  'operation',
  'mapper',
  'selector',
  'monitor',
];

const KnownNodeV1Schema = discriminatedUnion('type', [
  NumberNodeV1Schema,
  OperationNodeV1Schema,
  MapperNodeV1Schema,
  SelectorNodeV1Schema,
  MonitorNodeV1Schema,
]);

const OpaqueNodeV1Shape = looseObject({
  id: string(),
  type: string().check(refine(type => !KNOWN_NODE_TYPES_V1.includes(type))),
  x: number(),
  y: number(),
  connections: optional(ConnectionsSchema),
});

/** A node of a type this reader doesn't know: checked and kept whole, fields in their order */
const OpaqueNodeV1Schema = custom<zInfer<typeof OpaqueNodeV1Shape>>(
  value => OpaqueNodeV1Shape.safeParse(value).success
);

export const CalculatorSheetV1Schema = object({
  id: string(),
  displayName: string(),
  type: literal('calculator'),
  zoom: number(),
  pan: object({ x: number(), y: number() }),
  nodes: array(union([KnownNodeV1Schema, OpaqueNodeV1Schema])),
});

export const DocumentV1Schema = object({
  tool: literal('words'),
  version: int().check(gt(0)),
  sheets: array(union([NumberSheetV1Schema, CalculatorSheetV1Schema])),
});

export type NumberSheetV1 = zInfer<typeof NumberSheetV1Schema>;
export type CalculatorSheetV1 = zInfer<typeof CalculatorSheetV1Schema>;
export type NodeV1 = CalculatorSheetV1['nodes'][number];
export type DocumentV1 = zInfer<typeof DocumentV1Schema>;
