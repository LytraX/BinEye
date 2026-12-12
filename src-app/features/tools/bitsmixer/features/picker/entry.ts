/**
 * An entry of the picker, the group it's in, and the groups' order.
 */
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import { CATEGORY_ORDER, type OpCategory } from '@/bitsmixer/engine/ops';
import type { NewNode } from '@/bitsmixer/stores/sheet-store';
import type { SignaturePort } from '@/bitsmixer/features/nodes/port-hover';
import { pickerGroups, type PickerEntry } from './picker-search';

export interface Entry extends PickerEntry {
  /** A line under the title: how the entry is used (Tree view: after a parser) */
  note?: string;
  /** The note's longer words, in the entry's hover (the note's own when not given) */
  noteHint?: string;
  node: NewNode;
  /** Shown only while searching (an operation's own entry) */
  searchOnly?: boolean;
  group: Group;
  color: string;
  /** Its signature: the inputs' and outputs' glyphs, each with its hover */
  inputs: SignaturePort[];
  outputs: SignaturePort[];
  /** A chain's entry: the chain as listed (chain-list.ts) */
  chain?: ListedChain;
  /** Listed quietly under "In this document" in the *Chains* group */
  inDocument?: boolean;
}

export type Group = OpCategory | 'inputs' | 'wiring' | 'monitors' | 'chains' | 'pinned';

export const GROUP_ORDER: readonly Group[] = [
  'inputs',
  'wiring',
  'monitors',
  'chains',
  ...CATEGORY_ORDER,
];

/** The entries in the order the picker lists them with no search: its groups, each in its order */
export function pickerOrder(entries: readonly Entry[]): Entry[] {
  return pickerGroups<Entry, Group>(entries, '', GROUP_ORDER, []).flatMap(g => g.entries);
}
