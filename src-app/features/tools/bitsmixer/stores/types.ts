/**
 * BitsMixer's sheet (task 112: a document's first sheet, saved in its manifest). The kinds of
 * node: an op (any op, drawn from its spec), a file (a `file` source: linked or embedded), an input
 * (a `data` source: typed, pasted or loaded bytes), the hex monitor, and an opaque frame (a node
 * of a kind this build doesn't know, kept whole). Positions are top-left corners in world
 * coordinates (the node canvas's rule). The sources themselves are in `source-store.ts`.
 */
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type { OpaqueNodeDoc } from '@shared/format/bitsmixer/schema';
import type { Edge } from '@features/node-canvas/graph/edges';
import type { PortSide } from '@features/node-canvas/geometry/ports';
import type { SizeForm } from './repeat';
import type { CheckRow } from './check';

/** How a bytes parameter is typed in its field: as hex digits or as UTF-8 text */
export type BytesForm = 'hex' | 'text';

/**
 * A parameter's form in the node's `forms`: a bytes parameter's (`BytesForm`), or a number
 * parameter's base: `hex` 16, `bin` 2, `oct` 8 (task 150: a prefix typed sets them), decimal when
 * absent. A form a build doesn't know reads as the default (decimal, hex for bytes)
 */
export type ParamForm = BytesForm | 'bin' | 'oct';

/** The bases a number parameter is shown in (2 and 8: task 150, a prefix typed) */
export type NumberParamBase = 2 | 8 | 10 | 16;

/** The node's form for a number parameter's base (none for decimal) */
export function formOfBase(base: number): ParamForm | null {
  return base === 16 ? 'hex' : base === 2 ? 'bin' : base === 8 ? 'oct' : null;
}

export interface OpNode {
  id: string;
  x: number;
  y: number;
  kind: 'op';
  /** The op's id (`cipher.aes.cbc-decrypt`) */
  op: string;
  /** Every parameter's value, defaults filled in */
  params: Record<string, BmParam>;
  /**
   * The form each bytes parameter is shown in (hex when absent), and each number parameter's base
   * ("hex": 16; decimal when absent)
   */
  forms?: Record<string, ParamForm>;
  /** The advanced parameters are shown */
  advanced?: boolean;
  /**
   * Bypassed (bitsmixer-nodes.md 2.10, task 122): it doesn't run, its main input passes to its
   * main output unchanged; its parameters are kept for when it's turned on. Absent: off
   */
  bypass?: boolean;
  /**
   * Repeat (task 123; bitsmixer-nodes.md 2.7): the op runs again on its own output, its pair's
   * output feeding its pair's input, until a pass fails, nothing changes, or N times. Saved in the
   * document; bypass wins. Absent: off
   */
  repeat?: RepeatMode;
  /** Fields this build doesn't know, written back as they were */
  extra?: Record<string, unknown>;
}

/** A node's repeat (stores/repeat.ts): every field filled in, as the manifest writes it */
export interface RepeatMode {
  until: 'fails' | 'same' | 'count';
  /** The pass limit (2.7: 64) */
  max: number;
  /** Also stop before a pass whose output isn't readable text */
  text: boolean;
  /** The pass the node gives: the last, or a number from 1 (stepping back without rewiring) */
  pass: 'last' | number;
  /**
   * The largest pass kept, in bytes (task 123 fix 1); absent: the engine's default, the larger of
   * 64 MiB and 4 times pass 1's input. *Run with 10×* at the size limit sets it
   */
  maxSize?: number;
  /**
   * How the size limit is shown in the Repeat popover (task 123 fix 3): as typed, digits, hex or a
   * unit; absent, its largest unit. The page's alone: the engine never gets it
   */
  sizeForm?: SizeForm;
}

export interface FileNode {
  id: string;
  x: number;
  y: number;
  kind: 'file';
  /** Its source's id (source-store.ts); null until a file is chosen */
  source: string | null;
  extra?: Record<string, unknown>;
}

/** An Input node (bitsmixer-nodes.md 2.3): its bytes are a `data` source */
export interface InputNode {
  id: string;
  x: number;
  y: number;
  kind: 'input';
  source: string;
  /**
   * The node's width and its field's greatest height, in CSS px (task 114: resizable). The field
   * grows with its value up to that height, then scrolls. Absent: the defaults
   */
  width?: number;
  height?: number;
  extra?: Record<string, unknown>;
}

/**
 * The Number input (task 133, UI.md "The Number input"): one number typed the calculator's way
 * (decimal, 0x, 0b, 0o, or a float), and an integer's width and reading. Its value is made from
 * these (number-input.ts), never saved
 */
export interface NumberInputNode {
  id: string;
  x: number;
  y: number;
  kind: 'input.number';
  text: string;
  bits: 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024;
  signed: boolean;
  extra?: Record<string, unknown>;
}

export type ListItemType = 'text' | 'number' | 'bool' | 'bytes';
export type ListMark = 'dot' | 'comma';
export type ListGroup = 'none' | 'comma' | 'dot' | 'space' | 'apostrophe' | 'underscore';
export type ListAs = 'automatic' | 'integer' | 'floating';

/**
 * The List input (task 133, UI.md "The List input"): items typed or pasted, one a line, held as an
 * Input's are (a `data` source's text); the engine reads them as the item type says (the internal
 * op `list.make.lines`, which is this node in the engine's graph)
 */
export interface ListInputNode {
  id: string;
  x: number;
  y: number;
  kind: 'input.list';
  source: string;
  itemType: ListItemType;
  mark: ListMark;
  group: ListGroup;
  as: ListAs;
  width?: number;
  height?: number;
  extra?: Record<string, unknown>;
}

export interface HexMonitorNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.hex';
  /** The node's size in CSS px; resizable */
  width: number;
  height: number;
  extra?: Record<string, unknown>;
}

/** The text monitor (task 118): the value as text, decoded in the page from the engine's windows */
export interface TextMonitorNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.text';
  width: number;
  height: number;
  /**
   * How a `bytes` value is decoded: an encoding's id, or `auto` (`TEXT_AUTO`, task 144: the
   * engine's Detect encoding names it); a `text` value is UTF-8
   */
  encoding: string;
  extra?: Record<string, unknown>;
}

/**
 * A Text view's Auto (task 144; UI.md, "The Text view's Auto"): a new view's encoding, detected by
 * the engine's Detect encoding on the value's first 64 KiB. A document keeps it as `"encoding":
 * "auto"` (DOCUMENT.md); a view saved with an encoding keeps that encoding
 */
export const TEXT_AUTO = 'auto';

/**
 * What a pin's port gives (task 120): fixed when it's made, changed by its chip. A list type (task
 * 131) on an array: its items, each of the item type (the engine's `parse.path.list`)
 */
export type PinType =
  | 'text'
  | 'number'
  | 'bool'
  | 'record'
  | 'bytes'
  | 'list<text>'
  | 'list<number>'
  | 'list<bool>'
  | 'list<bytes>';

/**
 * A Tree monitor's pin (task 120; UI.md, "Pins"): a JSONPath into the record, given out on a port
 * whose id is the pin's own, never its path, so a path can be edited without breaking a wire
 */
export interface TreePin {
  id: string;
  /** Shown on its row; the last name or index of the path it was made with, editable */
  name: string;
  /** An RFC 9535 JSONPath query: the last one the engine's parser took */
  path: string;
  type: PinType;
  /** When the path finds several values, give the first ("use the first") */
  first?: boolean;
}

/**
 * The Tree monitor (task 120): a record, folded, read a page at a time, and its pins: the rows of
 * its Pins section, each an output port
 */
export interface TreeMonitorNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.tree';
  width: number;
  height: number;
  pins: TreePin[];
  extra?: Record<string, unknown>;
}

/**
 * The Check monitor (task 134; UI.md, "The Check monitor"): checks on the values wired into it,
 * each row green or red, and two outputs, *passed* and *failures*. Its inputs are letters (`a`,
 * `b`, ...), one more empty port at the end; a letter stays while a row uses it, wired or not. The
 * rows are `stores/check.ts`'s; their results are never saved
 */
export interface CheckMonitorNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.check';
  width: number;
  height: number;
  /** The letters it keeps, in the order they came */
  inputs: string[];
  rows: CheckRow[];
  extra?: Record<string, unknown>;
}

/** The Entropy view's two modes (task 140): entropy per block, or the bytes' frequency */
export type EntropyMode = 'entropy' | 'frequency';

/**
 * The Entropy view (task 140; UI.md, "The Entropy view"): a graph of entropy per block over the
 * value wired into it, or of its byte frequency. Its numbers are the engine's own ops, hidden
 * (`<id>~entropy`, `<id>~freq`); a click on a block marks its range in the sheet's highlight
 */
export interface EntropyMonitorNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.entropy';
  width: number;
  height: number;
  /** Entropy's Block size, in bytes (16 to 16 MiB) */
  blockSize: number;
  mode: EntropyMode;
  extra?: Record<string, unknown>;
}

/** A node of a kind this build doesn't know (DOCUMENT_V2's D7): moved and deleted, never changed */
export interface OpaqueNode {
  id: string;
  x: number;
  y: number;
  kind: 'opaque';
  raw: OpaqueNodeDoc;
}

/**
 * The Reroute (task 160): a dot on the sheet a wire passes through — its input on one side, its
 * output on any side, any number of wires out. It belongs to the sheet alone: the engine's graph
 * resolves it away (`graph-glue.ts`), and deleting the dot dissolves it (the wires carry through).
 * The canvas draws it (`node-canvas/nodes/junction-node.tsx`); these two sides are all the sheet
 * keeps of it. Sides are written to the document only when they aren't the default in-left/out-right.
 */
export interface RerouteNode {
  id: string;
  x: number;
  y: number;
  kind: 'reroute';
  /** The side its input sits on and faces; default `left` */
  sideIn: PortSide;
  /** The side its output sits on and faces; default `right` */
  sideOut: PortSide;
  extra?: Record<string, unknown>;
}

export type BmUiNode =
  | OpNode
  | FileNode
  | InputNode
  | NumberInputNode
  | ListInputNode
  | RerouteNode
  | HexMonitorNode
  | TextMonitorNode
  | TreeMonitorNode
  | CheckMonitorNode
  | EntropyMonitorNode
  | OpaqueNode;
export type BmNodeKind = BmUiNode['kind'];

/** A wire's converter (task 136, `converters.ts`): Decode text or Encode text */
export type ConverterOp = 'text.encoding.decode' | 'text.encoding.encode';

/** A wire's converter as the sheet keeps it: its op and the parameters set on it */
export interface WireConverter {
  /** Decode text or Encode text; another op is a newer BinEye's (`raw`) */
  op: ConverterOp | string;
  /** The parameters that aren't the defaults */
  params: Record<string, BmParam>;
  /**
   * A converter this build can't run (another op, or a newer version of its op): its saved form,
   * written back as it was. Its wire isn't the engine's, and shows no chip
   */
  raw?: Record<string, unknown>;
}

/**
 * A sheet's wire: the canvas's edge, and its converter's parameters when they aren't the defaults
 * (task 136)
 */
export type BmEdge = Edge & { converter?: WireConverter };

export interface BmSheet {
  nodes: BmUiNode[];
  edges: BmEdge[];
}

/** The port every op, file and source gives its value on, and a monitor takes it on */
export const FILE_OUT = 'out';
export const MONITOR_IN = 'in';

/**
 * The Hex view's sizes (task 156 fix 1), from its rows' layout (`hexLayout`, `hexWidth`) at the
 * widest character of its font (`HEX_CHAR_WIDTH`, 7.23 px), offsets of up to 10 digits (1 TiB),
 * plus the scrollbar (10) and the frame (2); `hex-fit.test.ts` holds them to it:
 * - the least: 8 bytes a row and their text, 345.4 + 12, so 358;
 * - the default: 16 bytes a row and their text, 583.9 + 12, so 600 (560 before: 16 didn't fit)
 */
export const HEX_MONITOR_DEFAULT_SIZE = { width: 600, height: 320 };
export const HEX_MONITOR_MIN_SIZE = { width: 358, height: 160 };
export const TEXT_MONITOR_DEFAULT_SIZE = { width: 560, height: 320 };
export const TEXT_MONITOR_MIN_SIZE = { width: 320, height: 160 };
export const TREE_MONITOR_DEFAULT_SIZE = { width: 460, height: 360 };
export const TREE_MONITOR_MIN_SIZE = { width: 340, height: 200 };
export const ENTROPY_MONITOR_DEFAULT_SIZE = { width: 560, height: 260 };
export const ENTROPY_MONITOR_MIN_SIZE = { width: 360, height: 180 };
/** The Entropy view's Block size: Entropy's own default and range */
export const ENTROPY_BLOCK_DEFAULT = 4096;
export const ENTROPY_BLOCK_MIN = 16;
export const ENTROPY_BLOCK_MAX = 16777216;
export const CHECK_MONITOR_DEFAULT_SIZE = { width: 560, height: 380 };
// 200: the outputs are a strip since task 134 fix 1 (68 px); one input, the bar and a row still show
export const CHECK_MONITOR_MIN_SIZE = { width: 400, height: 200 };
/**
 * The Input node: its width, and its field's greatest height (task 114). 600 px holds a row of
 * 16 bytes; under it a row holds 8. The field's height is a maximum: a short value takes less
 */
export const INPUT_DEFAULT_SIZE = { width: 600, height: 240 };
export const INPUT_MIN_SIZE = { width: 360, height: 60 };
