/** The engine's id of a Tree monitor's pin: the hidden op that gives the pin's value */
export function pinNodeId(tree: string, pin: string): string {
  return `${tree}~pin~${pin}`;
}

/** The engine's id of a Tree monitor's path check */
export function checkNodeId(tree: string): string {
  return `${tree}~check`;
}

/** The engine's id of a Tree monitor's copy probe */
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

/** A Text view's item of a list: a hidden Item at on the list wired into it */
export function textItemId(monitor: string): string {
  return `${monitor}~item`;
}
