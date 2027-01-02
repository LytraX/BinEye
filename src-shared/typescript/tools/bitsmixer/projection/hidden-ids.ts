/** The engine's id of a Tree monitor's pin: the hidden op that gives the pin's value */
export function pinNodeId(tree: string, pin: string): string {
  return `${tree}~pin~${pin}`;
}

/** The engine's id of a Tree monitor's path check */
export function checkNodeId(tree: string): string {
  return `${tree}~check`;
}

/** The engine's id of a Tree monitor's copy probe, and of the patch a Diff monitor's view copies */
export function copyNodeId(tree: string): string {
  return `${tree}~copy`;
}

/**
 * The engine's id of a query a Tree monitor's row menu offers: a hidden Query op each,
 * while the menu is open, for the count each entry shows
 */
export function queryProbeId(tree: string, k: number): string {
  return `${tree}~query~${k}`;
}

/**
 * The engine's id of a Query field's completion: a hidden Query op of the
 * prefix being completed, wired from the same record, whose first matches give the names
 */
export function completeNodeId(query: string): string {
  return `${query}~complete`;
}

export interface CopyProbe {
  path: string;
  first: boolean;
  seq: number;
  /**
   * A Query with the path in place of the item's bytes: on a built record its matches keep their
   * items, so the copy writes JSON from them
   */
  query?: boolean;
}

export interface PinDraft {
  pin: string;
  text: string;
  /**
   * The path's language: an XML tree's are XPath, an HTML tree's Query a CSS selector
   * or an XPath; JSONPath when absent
   */
  language?: 'jsonpath' | 'xpath' | 'css';
}

/**
 * A view's item of a list: a hidden Item at on the list wired into it, for a view whose ops are on
 * the item (a Text view's, an Entropy view's, and every view's of a list of images)
 */
export function viewItemId(monitor: string): string {
  return `${monitor}~item`;
}

/** The engine's id of a List input's text (a sheet's ids never have a `~`) */
export function listTextId(node: string): string {
  return `${node}~text`;
}

/** The Entropy view's hidden Entropy op */
export function entropyId(monitor: string): string {
  return `${monitor}~entropy`;
}

/** The Entropy view's hidden Byte frequency op */
export function frequencyId(monitor: string): string {
  return `${monitor}~freq`;
}

/** List archive's and Extract file's hidden Archive format, on Detect */
export function archiveDetectId(node: string): string {
  return `${node}~archive`;
}

/** A Text view's Auto: its hidden Detect encoding */
export function textDetectId(monitor: string): string {
  return `${monitor}~autoDetect`;
}

export function treeDetectId(tree: string, port: string): string {
  return tree + '~cellDetect~' + port.replace(/\./g, '~');
}

/** A Template slot's hidden Detect encoding, while its bytes rule waits for the first value */
export function templateDetectId(template: string, slot: string): string {
  return `${template}~slotDetect~${slot}`;
}

/** Decode text on Detect reads the encoding and exposes its candidates as JSON. */
export function detectId(decode: string): string {
  return `${decode}~detect`;
}

export function detectJsonId(decode: string): string {
  return `${decode}~detectJson`;
}

/**
 * A record's JSON: the hidden Format JSON on the record a node's port gives (its
 * engine end: an op's port, or a pin's hidden op)
 */
export function recordJsonId(node: string, port: string): string {
  return `${node}~json~${port}`;
}

/** The hidden ops on an image a port gives (`projection/graph.ts`): each its own node */
export const IMAGE_OPS = {
  /** The picture an Image view draws whole: at most 2,048 pixels a side */
  fit: 'image.view.fit',
  /** The picture's own pixels in tiles, for 1:1 and closer */
  tiles: 'image.view.tiles',
  /** The PNG that Save, Copy, a Report and an agent get */
  png: 'image.file.encode',
  /** The rows a Hex view shows */
  pixels: 'image.raw.to-bytes',
} as const;
export type ImageOp = keyof typeof IMAGE_OPS;

/** The engine's id of a hidden op on the image a node's port gives (its engine end) */
export function imageOpId(op: ImageOp, node: string, port: string): string {
  return `${node}~${op}~${port}`;
}

/** An image's rows, as a Hex view shows them */
export function isImagePixelsNode(id: string): boolean {
  return id.includes('~pixels~');
}

/** The engine's id of a Variables node's output: an input with its text */
export function variableTextId(node: string, port: string): string {
  return `${node}~var~${port.replace(/\./g, '~')}`;
}

/** The input a variable's text is, which a view wired to it waits for */
export function isVariableTextNode(id: string): boolean {
  return id.includes('~var~');
}

/** A part of a Request's reply beside its body: its status, its headers, all it says, or its bytes */
export function replyPartId(request: string, part: string): string {
  return `${request}~reply~${part}`;
}

/** The Request whose reply a hidden node is a part of */
export function replyOwner(id: string): string | null {
  const at = id.indexOf('~reply~');
  return at < 0 ? null : id.slice(0, at);
}

/** What is wired into a Request's port, as the text that goes in its place */
export function requestTextId(request: string, port: string): string {
  return `${request}~sent~${port.replace(':', '~')}`;
}

/** In the place of a port: the cookies wired in without those of the names that are typed */
export const OTHER_COOKIES = 'cookies:others';

/** A reply's part, with a strip of its own on its node */
export function isReplyPartNode(id: string): boolean {
  return id.includes('~reply~') && !id.endsWith('~text');
}

/** A record's hidden JSON */
export function isRecordJsonNode(id: string): boolean {
  return id.includes('~json~');
}

/** The engine's id of a text monitor's line index (a sheet's ids never have a `~`) */
export function lineIndexId(monitor: string): string {
  return `${monitor}~lines`;
}

/** A Tree monitor's pin's hidden op */
export function isPinNode(id: string): boolean {
  return id.includes('~pin~');
}

/**
 * The prefix of a probe's node ids: a graph computed beside the sheet's (`runtime.setProbe`). A
 * sheet's ids, and the hidden ones its projection adds, never start with a `~`
 */
export function probePrefix(name: string): string {
  return `~${name}~`;
}

/** A probe's node, by its id (`probePrefix`) */
export function isProbeNode(id: string): boolean {
  return id.startsWith('~');
}

/** A node the page added to the engine's graph, not one of the sheet's */
export function isHiddenNode(id: string): boolean {
  return id.includes('~');
}

/** The sheet's node a hidden node works for; '' for a probe's, and for a node of the sheet's */
export function hiddenOwner(id: string): string {
  return id.slice(0, Math.max(0, id.indexOf('~')));
}

/** The op that produces an unwired chain input's list default. */
export function listDefaultId(portNode: string): string {
  return `${portNode}~listDefault`;
}
