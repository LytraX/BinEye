/**
 * BitsMixer's sheet model, read from the document manifest. The kinds of
 * node: an op (any op, drawn from its spec), a file (a `file` source: linked or embedded), an input
 * (a `data` source: typed, pasted or loaded bytes), the hex monitor, and an opaque frame (a node
 * of a kind this build doesn't know, kept whole). Positions are top-left corners in world
 * coordinates (the node canvas's rule). The sources themselves are in `source-store.ts`.
 */
import type { BmParam } from '../client/types';
import { listOf } from '../list-types';
import type {
  ChainDoc,
  ChainNodeDoc,
  ChainInputNodeDoc,
  ChainOutputNodeDoc,
  OpaqueNodeDoc,
  WordsLink,
} from '../../../format/bitsmixer/schema';
import type { BmChain } from '../client/types';
import type { ChainNotice } from '../../../format/bitsmixer/chains';
import type { VariableGroup, VariablesRead } from '../../../format/bitsmixer/variables';
import type { Edge } from '../../../format/words';
import type { JunctionDirections } from '../../../format/common/junction';
import type { ChannelSet } from '../../../domain/channels';
import type { SizeForm } from './repeat-form';
import type { CheckRow } from './check';
import type { TreeRow } from './tree-rows';
import type { RequestFields } from './request';

/** How a bytes parameter is typed in its field: as hex digits or as UTF-8 text */
export type BytesForm = 'hex' | 'text';

/**
 * A parameter's form in the node's `forms`: a bytes parameter's (`BytesForm`), or a number
 * parameter's base: `hex` 16, `bin` 2, `oct` 8 (a prefix typed sets them), decimal when
 * absent. A form a build doesn't know reads as the default (decimal, hex for bytes)
 */
export type ParamForm = BytesForm | 'bin' | 'oct';

/** The bases a number parameter is shown in (2 and 8: a prefix typed) */
export type NumberParamBase = 2 | 8 | 10 | 16;

/** The node's form for a number parameter's base (none for decimal) */
export function formOfBase(base: number): ParamForm | null {
  return base === 16 ? 'hex' : base === 2 ? 'bin' : base === 8 ? 'oct' : null;
}

export interface NamedNode {
  /**
   * The name someone gave the node, as the document has it: never one the app made up, and none
   * when it's absent. The app gives names to the kinds `node-names.ts` lists; the others keep theirs
   */
  name?: string;
}

export interface OpNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'op';
  /** The op's id (`cipher.aes.decrypt`) */
  op: string;
  /**
   * The op's version the document has, kept through a save by a build whose op is older (or that
   * hasn't the op): the op runs here all the same, and a newer build still knows how the node was
   * made. Absent on a node made here
   */
  opVersion?: number;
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
   * Bypassed (bitsmixer-nodes.md 2.10): it doesn't run, its main input passes to its
   * main output unchanged; its parameters are kept for when it's turned on. Absent: off
   */
  bypass?: boolean;
  /**
   * Repeat ( bitsmixer-nodes.md 2.7): the op runs again on its own output, its pair's
   * output feeding its pair's input, until a pass fails, nothing changes, or N times. Saved in the
   * document; bypass wins. Absent: off
   */
  repeat?: RepeatMode;
  /**
   * The Template node's size, from its corner: its width and its editor's height. Absent: the
   * default; other ops are laid out by their content and have none
   */
  width?: number;
  height?: number;
  /** Fields this build doesn't know, written back as they were */
  extra?: Record<string, unknown>;
}

/** A node's repeat (edit/repeat.ts): every field filled in, as the manifest writes it */
export interface RepeatMode {
  until: 'fails' | 'same' | 'count';
  /** The pass limit (2.7: 64) */
  max: number;
  /** Also stop before a pass whose output isn't readable text */
  text: boolean;
  /** The pass the node gives: the last, or a number from 1 (stepping back without rewiring) */
  pass: 'last' | number;
  /**
   * The largest pass kept, in bytes; absent: the engine's default, the larger of
   * 64 MiB and 4 times pass 1's input. *Run with 10×* at the size limit sets it
   */
  maxSize?: number;
  /**
   * How the size limit is shown in the Repeat popover: as typed, digits, hex or a
   * unit; absent, its largest unit. The page's alone: the engine never gets it
   */
  sizeForm?: SizeForm;
  /** Fields this build doesn't know, written back as they were */
  extra?: Record<string, unknown>;
}

export interface FileNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'file';
  /** Its source's id (source-store.ts); null until a file is chosen */
  source: string | null;
  extra?: Record<string, unknown>;
}

/** An Input node (bitsmixer-nodes.md 2.3): its bytes are a `data` source */
export interface InputNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'input';
  source: string;
  /**
   * The node's width and its field's greatest height, in CSS px (resizable). Unless the height is
   * exact, the field grows with its value up to it, then scrolls. Absent: the defaults
   */
  width?: number;
  height?: number;
  /** The field is exactly `height`, whatever its value. In a document: the sheet's `exactHeights` */
  exactHeight?: true;
  extra?: Record<string, unknown>;
}

/**
 * The Number input (UI.md "The Number input"): one number typed the calculator's way
 * (decimal, 0x, 0b, 0o, or a float), and an integer's width and reading. Its value is made from
 * these (number-input.ts), never saved
 */
export interface NumberInputNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'input.number';
  text: string;
  bits: 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024;
  signed: boolean;
  widthChosen?: boolean;
  /** The value of a Words document it shows; the fields above are then the last one read */
  link?: WordsLink;
  extra?: Record<string, unknown>;
}

export type ListItemType = 'text' | 'number' | 'bool' | 'bytes';
export type ListMark = 'dot' | 'comma';
export type ListGroup = 'none' | 'comma' | 'dot' | 'space' | 'apostrophe' | 'underscore';
export type ListAs = 'automatic' | 'integer' | 'floating';

/**
 * The List input (UI.md "The List input"): items typed or pasted, one a line, held as an
 * Input's are (a `data` source's text); the engine reads them as the item type says (the internal
 * op `list.make.lines`, which is this node in the engine's graph)
 */
export interface ListInputNode extends NamedNode {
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

/**
 * A Secret (UI.md "The Secret node"): a value typed in this session, which the document and its
 * steps never have. Every node of one name in a document has the same value
 */
export interface SecretNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'secret';
  name: string;
  /** How the value is read: as text, or as bytes written in hex or Base64 */
  form: 'text' | 'hex' | 'base64';
  extra?: Record<string, unknown>;
}

/**
 * A group of the document's variables, with an output for each by the variable's id. The group is
 * the document's: every node that shows it gets it again when it changes (variables.ts, `withGroups`)
 */
export interface VariablesNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'variables';
  group: string;
  /** Always this environment of the group, whichever is picked */
  environment?: string;
  /** Absent where the document has no such group, or none that this build can read */
  definition?: VariableGroup;
  extra?: Record<string, unknown>;
}

/**
 * A Request (UI.md "The Request node"): what it would send. What came back is the source it names,
 * which the page's sheets leave out: a reply is no step of undo (stores/replies.ts)
 */
export interface RequestNode extends NamedNode, RequestFields {
  id: string;
  x: number;
  y: number;
  kind: 'request.http';
  source?: string;
  /** The rows of the inputs that nothing is wired into are shown */
  advanced?: boolean;
  extra?: Record<string, unknown>;
}

export interface HexMonitorNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.hex';
  /** The node's size in CSS px; resizable */
  width: number;
  height: number;
  extra?: Record<string, unknown>;
}

/** The text monitor: the value as text, decoded in the page from the engine's windows */
export interface TextMonitorNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.text';
  width: number;
  height: number;
  /**
   * How a `bytes` value is decoded: an encoding's id, or `auto` (`TEXT_AUTO`, the
   * engine's Detect encoding names it); a `text` value is UTF-8
   */
  encoding: string;
  extra?: Record<string, unknown>;
}

/**
 * A Text view's Auto ( UI.md, "The Text view's Auto"): a new view's encoding, detected by
 * the engine's Detect encoding on the value's first 64 KiB. A document keeps it as `"encoding":
 * "auto"` (DOCUMENT.md); a view saved with an encoding keeps that encoding
 */
export const TEXT_AUTO = 'auto';

/**
 * What a pin's port gives: fixed when it's made, changed by its chip. A list type on an array:
 * its items, each of the item type (the engine's `record.path.list`)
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
 * A Tree monitor's pin ( UI.md, "Pins"): a JSONPath into the record, given out on a port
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
  /** Fields this build doesn't know, written back as they were */
  extra?: Record<string, unknown>;
}

/**
 * The Tree monitor: a record, folded, read a page at a time, and its pins: the rows of
 * its Pins section, each an output port
 */
export interface TreeMonitorNode extends NamedNode {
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
 * The Check monitor ( UI.md, "The Check monitor"): checks on the values wired into it,
 * each row green or red, and two outputs, *passed* and *failures*. Its inputs are letters (`a`,
 * `b`, ...), one more empty port at the end; a letter stays while a row uses it, wired or not. The
 * rows are `check.ts`'s; their results are never saved
 */
export interface CheckMonitorNode extends NamedNode {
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

export interface TreeNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'tree';
  width: number;
  height: number;
  rows: TreeRow[];
  extra?: Record<string, unknown>;
}

/** The Entropy view's two modes: entropy per block, or the bytes' frequency */
export type EntropyMode = 'entropy' | 'frequency';
/** What an Entropy view draws as it is, without an op behind it: a histogram's 256 counts */
export const COUNTS_TYPE = listOf('number');

/**
 * The Entropy view ( UI.md, "The Entropy view"): a graph of entropy per block over the
 * value wired into it, or of its byte frequency. Its numbers are the engine's own ops, hidden
 * (`<id>~entropy`, `<id>~freq`); a click on a block marks its range in the sheet's highlight
 */
export interface EntropyMonitorNode extends NamedNode {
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

/** The Diff monitor's two modes: a line diff, or bytes compared at the same offset */
export type DiffMode = 'lines' | 'bytes';

/** The Diff monitor's ports: its two inputs, and its outputs */
export const DIFF_A = 'a';
export const DIFF_B = 'b';
export const DIFF_SAME = 'same';
export const DIFF_CHANGES = 'changes';
export const DIFF_PATCH = 'patch';

/**
 * The Diff monitor (UI.md, "The Diff monitor"): two values compared, by lines or by bytes, with
 * three outputs, *same*, *changes* and *patch*. Its numbers are the engine's line diff or byte diff, hidden
 * (`<id>~diff`, projection/hidden-ids.ts). `mode` absent: chosen from the inputs (Lines when both
 * decode as text). The Lines options are its line diff's; line endings are ignored unless
 * `compareLineEndings` is set
 */
export interface DiffMonitorNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.diff';
  width: number;
  height: number;
  mode?: DiffMode;
  ignoreWhitespace: boolean;
  ignoreCase: boolean;
  compareLineEndings: boolean;
  extra?: Record<string, unknown>;
}

/**
 * The Image view's zoom: `fit` (the whole image in the view: a larger image shrunk to the
 * fraction that fits, smoothed; a smaller one enlarged by the largest whole number that fits, at
 * least 1, so its pixels stay equal squares), or an integer scale, 1 (1:1) to `PIXEL_ZOOM_MAX`,
 * pixels drawn as squares. A file's picture is drawn at `FILE_ZOOM_MAX` at most, whatever is saved
 */
export type ImageZoom = 'fit' | number;
export const FILE_ZOOM_MAX = 16;
/** An `image` value's, whose pixels are looked at one by one */
export const PIXEL_ZOOM_MAX = 64;
/** The scales that Zoom in and Zoom out go through: by one, then by about a fifth */
export const FILE_ZOOMS: readonly number[] = Array.from({ length: FILE_ZOOM_MAX }, (_, i) => i + 1);
export const PIXEL_ZOOMS: readonly number[] = [
  ...FILE_ZOOMS,
  20,
  24,
  28,
  32,
  40,
  48,
  56,
  PIXEL_ZOOM_MAX,
];

export type ReportMode = 'edit' | 'split' | 'preview';
export interface ReportImage {
  url: string;
  source: string;
  size: number;
}

export interface ReportNode extends NamedNode {
  kind: 'monitor.report';
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  syntax: import('./text-slots').SlotSyntax;
  slots: { name: string }[];
  mode: ReportMode;
  images: ReportImage[];
  extra?: Record<string, unknown>;
}

/**
 * The Image view (UI.md, "The Image view"): the value wired into it shown as an image (PNG, JPEG,
 * GIF, WebP, BMP, ICO or SVG), decoded by the page, never by the engine
 */
export interface ImageMonitorNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.image';
  width: number;
  height: number;
  zoom: ImageZoom;
  /** The channels drawn of an image value, which stays as it is (absent: all) */
  channels?: ChannelSet;
  extra?: Record<string, unknown>;
}

/** A node of a kind this build doesn't know (DOCUMENT_V2's D7): moved and deleted, never changed */
export interface OpaqueNode {
  id: string;
  x: number;
  y: number;
  kind: 'opaque';
  raw: OpaqueNodeDoc;
  chainOutputs?: Record<string, string>;
  chainNotice?: ChainNotice;
}

/** The sheet stores the junction position and its outward socket angles. */
export interface RerouteNode extends NamedNode, JunctionDirections {
  kind: 'reroute';
  id: string;
  x: number;
  y: number;
  extra?: Record<string, unknown>;
}

export interface ChainNode {
  kind: 'chain';
  id: string;
  x: number;
  y: number;
  raw: ChainNodeDoc;
  definition: ChainDoc;
  repeat?: RepeatMode;
  params: Record<string, BmParam>;
  forms?: Record<string, ParamForm>;
  chainNotice?: ChainNotice;
}

export type ChainBoundaryNode = { id: string; x: number; y: number } & (
  | { kind: 'chainInput'; raw: ChainInputNodeDoc }
  | { kind: 'chainOutput'; raw: ChainOutputNodeDoc }
);

export interface SheetChains {
  graph: Record<string, BmChain>;
  names: Record<string, string>;
}

export type BmUiNode =
  | OpNode
  | ChainNode
  | ChainBoundaryNode
  | FileNode
  | InputNode
  | NumberInputNode
  | ListInputNode
  | SecretNode
  | VariablesNode
  | RequestNode
  | RerouteNode
  | HexMonitorNode
  | TextMonitorNode
  | TreeMonitorNode
  | TreeNode
  | CheckMonitorNode
  | EntropyMonitorNode
  | DiffMonitorNode
  | ReportNode
  | ImageMonitorNode
  | SaveMonitorNode
  | OpaqueNode;
export interface SaveMonitorNode extends NamedNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.save';
  extra?: Record<string, unknown>;
}

export type BmNodeKind = BmUiNode['kind'];

/** A wire's converter (`converters.ts`): Decode text or Encode text */
export type ConverterOp =
  | 'text.encoding.decode'
  | 'text.encoding.encode'
  | 'format.json.format'
  | 'image.raw.to-bytes'
  | 'image.file.decode';

/** A wire's converter as the sheet keeps it: its op and the parameters set on it */
export interface WireConverter {
  /** Decode text or Encode text; another op is a newer BinEye's (`raw`) */
  op: ConverterOp | string;
  /** The parameters that aren't the defaults */
  params: Record<string, BmParam>;
  /** Its op's version in the document, when it's newer than this build's: kept, as a node's is */
  opVersion?: number;
  /**
   * A converter this build can't run (another op, fields it doesn't know, or an end whose type it
   * can't tell): its saved form, written back as it was. Its wire isn't the engine's
   */
  raw?: Record<string, unknown>;
}

/**
 * A sheet's wire: the canvas's edge, the twin sockets it uses (`fromTwin`, `toTwin`; absent, the
 * side sockets), its converter's parameters when they aren't the defaults, and the fields this
 * build doesn't know (`extra`), written back as they were
 */
export type BmEdge = Edge & {
  fromTwin?: true;
  toTwin?: true;
  converter?: WireConverter;
  extra?: Record<string, unknown>;
};

export interface BmSheet {
  chains?: SheetChains;
  /** The document's, for its sheets alone: a chain's definition has none, as it goes elsewhere */
  variables?: VariablesRead;
  nodes: BmUiNode[];
  edges: BmEdge[];
}

/** The port every op, file and source gives its value on, and a monitor takes it on */
export const FILE_OUT = 'out';
export const MONITOR_IN = 'in';

/** The Entropy view's Block size: Entropy's own default and range */
export const ENTROPY_BLOCK_DEFAULT = 4096;
export const ENTROPY_BLOCK_MIN = 16;
export const ENTROPY_BLOCK_MAX = 16777216;
