/**
 * BitsMixer's sheet, in memory (task 111: no document yet). Three kinds of node: an op (any op,
 * drawn from its spec), a file the user picked, and the hex monitor. Positions are top-left
 * corners in world coordinates (the node canvas's rule).
 */
import type { BmParam } from '@shared/bitsmixer/client/types';
import type { Edge } from '@features/node-canvas/graph/edges';

/** How a bytes parameter is typed in its field: as hex digits or as UTF-8 text */
export type BytesForm = 'hex' | 'text';

export interface OpNode {
  id: string;
  x: number;
  y: number;
  kind: 'op';
  /** The op's id (`cipher.aes.cbc-decrypt`) */
  op: string;
  /** Every parameter's value, defaults filled in */
  params: Record<string, BmParam>;
  /** The form each bytes parameter is shown in (hex when absent) */
  forms?: Record<string, BytesForm>;
  /** The advanced parameters are shown */
  advanced?: boolean;
}

/** A file the engine has open (its id in the engine's graph), its name and size */
export interface PickedFile {
  ref: string;
  name: string;
  size: number;
}

export interface FileNode {
  id: string;
  x: number;
  y: number;
  kind: 'file';
  file: PickedFile | null;
}

export interface HexMonitorNode {
  id: string;
  x: number;
  y: number;
  kind: 'monitor.hex';
  /** The node's size in CSS px; resizable */
  width: number;
  height: number;
}

export type BmUiNode = OpNode | FileNode | HexMonitorNode;
export type BmNodeKind = BmUiNode['kind'];

export interface BmSheet {
  nodes: BmUiNode[];
  edges: Edge[];
}

/** The port every op, file and source gives its value on, and a monitor takes it on */
export const FILE_OUT = 'out';
export const MONITOR_IN = 'in';

export const HEX_MONITOR_DEFAULT_SIZE = { width: 560, height: 320 };
export const HEX_MONITOR_MIN_SIZE = { width: 420, height: 160 };
