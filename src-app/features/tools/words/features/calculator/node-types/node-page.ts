/**
 * Where the documentation has a kind's page: its reference (features/docs/reference.ts) and a
 * node's menu ask here, so the menu opens the page the reference made.
 */
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { referenceAddress } from '@shared/docs/address';
import { isReferencedNumberNode } from '@shared/tools/words/node-types/number/model';
import { isKind, kindOf } from '@shared/tools/words/node-types/models';
import { paletteEntries, type PaletteEntry } from './palette';

/** The calculator's part of Words' reference */
export const CALCULATOR_PAGES = 'calculator';

/** A group's part of an address */
export const groupPage = (group: PaletteEntry['group']) => group.replace(/^operation-/, '');

/** An entry's: the last part of its key (`bit-range`, `shift-left`); a kind without parts is its own */
export const entryPage = (key: string) => key.slice(key.lastIndexOf('.') + 1);

/** The entry a node is made by */
function entryKey(node: CalculatorNode): string | null {
  if (isReferencedNumberNode(node)) return 'number.link';
  return isKind(node, 'operation') ? `operation.${node.operation}` : kindOf(node);
}

/** A node's page; null for a kind this version doesn't know */
export function nodePage(node: CalculatorNode): string | null {
  const key = entryKey(node);
  const entry = paletteEntries().find(e => e.key === key);
  if (!entry) return null;
  return referenceAddress(
    'en',
    'words',
    CALCULATOR_PAGES,
    groupPage(entry.group),
    entryPage(entry.key)
  );
}
