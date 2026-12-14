import type {
  BitRange,
  COMPOSER_WORD_BITS,
  COMPOSER_WORD_COUNTS,
  Resolution,
  Selection,
  StoredFloatFormat,
  StoredFloatRounding,
} from '@shared/format/words';
import type { ExtraFields } from '@shared/format/common/extra-fields';
import type { JunctionDirections } from '@shared/format/common/junction';
import { BitIntResolution, BitOperation } from '@shared/domain/blocks';

export type CalculatorNodeId = string;
export const CalculatorNodeTypes = {
  Number: 'number',
  Operation: 'operation',
  Selector: 'selector',
  Composer: 'composer',
  Mapper: 'mapper',
  Converter: 'converter',
  Monitor: 'monitor',
  Switch: 'switch',
  Reroute: 'reroute',
} as const;
export type CalculatorNodeType = (typeof CalculatorNodeTypes)[keyof typeof CalculatorNodeTypes];

export const CalculatorNodeMapperTypes = {
  Bits: 'bits',
  Color32: 'color32',
} as const;
export type CalculatorNodeMapperType =
  (typeof CalculatorNodeMapperTypes)[keyof typeof CalculatorNodeMapperTypes];

export const CalculatorNodeSelectorTypes = {
  IntegerWords: 'integer-words',
  ColorRGBA: 'color-rgba',
  BitRange: 'bit-range',
} as const;
export type CalculatorNodeSelectorType =
  (typeof CalculatorNodeSelectorTypes)[keyof typeof CalculatorNodeSelectorTypes];

export const CalculatorNodeComposerTypes = {
  IntegerWords: 'integer-words',
  ColorRGBA: 'color-rgba',
} as const;
export type CalculatorNodeComposerType =
  (typeof CalculatorNodeComposerTypes)[keyof typeof CalculatorNodeComposerTypes];

export const CalculatorNodeConverterTypes = {
  Endianness: 'endianness',
} as const;
export type CalculatorNodeConverterType =
  (typeof CalculatorNodeConverterTypes)[keyof typeof CalculatorNodeConverterTypes];

export const CalculatorNodeMonitorTypes = {
  Number: 'number',
  Color: 'color',
  Bits: 'bits',
  Led: 'led',
} as const;
export type CalculatorNodeMonitorType =
  (typeof CalculatorNodeMonitorTypes)[keyof typeof CalculatorNodeMonitorTypes];

export type ComposerWordBits = (typeof COMPOSER_WORD_BITS)[number];
export type ComposerWordCount = (typeof COMPOSER_WORD_COUNTS)[number];

export type CalculatorConnectionId = string;
export const CalculatorConnectionPointTypes = {
  Transmitter: 'transmitter',
  Receiver: 'receiver',
} as const;
export type CalculatorConnectionPointType =
  (typeof CalculatorConnectionPointTypes)[keyof typeof CalculatorConnectionPointTypes];

export const CalculatorConnectionPointSubtypes = {
  Mapper: 'mapper',
} as const;
export type CalculatorConnectionPointSubtype =
  (typeof CalculatorConnectionPointSubtypes)[keyof typeof CalculatorConnectionPointSubtypes];

export interface CalculatorConnection {
  id: string;
  pointType: CalculatorConnectionPointType;
}

/**
 * A calculator node of a kind this version knows: document v2 data (`KnownNodeV2`, see
 * docs/en/architecture/formats/DOCUMENT_V2.md), as the document store holds it, written as a
 * union discriminated by type and subtype. A Number's value is plain data (`int: bigint`,
 * `intResolution`, `signMap` record). A node of an unknown kind is an `OpaqueNodeV2` (D7).
 * Connections are not on the nodes: the sheet keeps them as one edge list (`Edge[]`, see
 * src-app/.../calculator/graph/).
 */
export type CalculatorNode = {
  id: CalculatorNodeId;
  x: number;
  y: number;
  /** The name a person gave it; absent means none (`node-names.ts`) */
  name?: string;
  /** The document's fields for it that this build doesn't know, kept for the next save */
  extra?: ExtraFields;
} & (
  | {
      /** A Number: its own value */
      type: typeof CalculatorNodeTypes.Number;
      refId: null;
      int: bigint;
      intResolution: BitIntResolution;
      signMap: Record<string, boolean>;
      /** Formats, each shown as a row under the value; absent means none */
      converters?: string[];
    }
  | {
      /** A Number Link: reads the number sheet `refId` */
      type: typeof CalculatorNodeTypes.Number;
      refId: string;
      /** The node's own formats (not the sheet's `converters`); absent means none */
      converters?: string[];
    }
  | {
      type: typeof CalculatorNodeTypes.Operation;
      operation: BitOperation;
      inputCount?: number; // Dynamic input count for operations like AND, OR (min: 2, max: 6)
      /**
       * The flag ports the node exposes; absent or empty means none (OPERATION.md, "Flags"). A
       * later build's flag may be among them: `flagsFor` gives those this one shows
       */
      flags?: string[];
      /** Wrap the arithmetic result to the widest operand's width; absent or false means Grow */
      wrap?: boolean;
      /**
       * A shift, rotate or bit-test amount; a node without it takes the amount from its
       * `input-b` port, and a reader never supplies a default (OPERATION.md, "Amounts")
       */
      amount?: number;
      /**
       * The width a width-changing operation (and `float-to-int`) writes to, 8 to 1024; a node
       * without it has no value, and a reader never supplies a default (OPERATION.md, "Width and
       * sign"; FLOAT_OPERATION.md, "Conversions")
       */
      targetBits?: Resolution;
      /**
       * The float format a float operation reads its operands in; absent is Auto, the format of
       * the value at `input-a` (FLOAT_OPERATION.md, "Format and width")
       */
      format?: StoredFloatFormat;
      /** The format `float-convert` writes; a node without it has no value ("Conversions") */
      targetFormat?: StoredFloatFormat;
      /** A rounding float operation's mode; absent means `nearest-even` ("Rounding") */
      rounding?: StoredFloatRounding;
      /** `float-to-int`'s integer is unsigned; absent or false means signed ("Conversions") */
      unsigned?: boolean;
    }
  | {
      type: typeof CalculatorNodeTypes.Mapper;
      mapType: CalculatorNodeMapperType;
    }
  | {
      type: typeof CalculatorNodeTypes.Selector;
      selectorType: typeof CalculatorNodeSelectorTypes.IntegerWords;
      /** The selected words, in the order they were selected */
      selections: Selection[];
    }
  | {
      type: typeof CalculatorNodeTypes.Selector;
      selectorType: typeof CalculatorNodeSelectorTypes.ColorRGBA;
    }
  | {
      type: typeof CalculatorNodeTypes.Selector;
      selectorType: typeof CalculatorNodeSelectorTypes.BitRange;
      /** The ranges, in output order; absent on a stored node that was never edited */
      ranges?: BitRange[];
    }
  | {
      type: typeof CalculatorNodeTypes.Composer;
      composerType: typeof CalculatorNodeComposerTypes.IntegerWords;
      /** Word size (8-512); 32 when absent */
      wordBits?: ComposerWordBits;
      /** Word count (2, 4 or 8); 2 when absent */
      wordCount?: ComposerWordCount;
    }
  | {
      type: typeof CalculatorNodeTypes.Composer;
      composerType: typeof CalculatorNodeComposerTypes.ColorRGBA;
    }
  | {
      type: typeof CalculatorNodeTypes.Converter;
      converterType: typeof CalculatorNodeConverterTypes.Endianness;
    }
  | MonitorNode<typeof CalculatorNodeMonitorTypes.Number>
  | MonitorNode<typeof CalculatorNodeMonitorTypes.Color>
  | MonitorNode<typeof CalculatorNodeMonitorTypes.Bits>
  | (MonitorNode<typeof CalculatorNodeMonitorTypes.Led> & {
      /** The light's colour; green when absent, or a later build's (`ledColorOf`) */
      ledColor?: string;
    })
  | {
      /** A Switch: a Boolean input, one unsigned bit (OPERATION.md, "The Switch node") */
      type: typeof CalculatorNodeTypes.Switch;
      on: boolean;
    }
  | ({
      /** A Reroute: a dot a wire passes through, its sockets facing `angleIn` and `angleOut` */
      type: typeof CalculatorNodeTypes.Reroute;
    } & JunctionDirections)
);

/** Every monitor type may carry `converters`/`signed` (the menu writes them on all) */
interface MonitorNode<T extends CalculatorNodeMonitorType> {
  type: typeof CalculatorNodeTypes.Monitor;
  monitorType: T;
  /** Formats; a Number monitor without them shows the defaults */
  converters?: string[];
  /** Number monitor; `true` when absent */
  signed?: boolean;
}
