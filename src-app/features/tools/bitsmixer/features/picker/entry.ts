/**
 * An entry of the picker, the group it's in, and the groups' order.
 */
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import { CATEGORY_ORDER } from '@shared/tools/bitsmixer/op-spec';
import type { OpCategory } from '@shared/tools/bitsmixer/ops';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import type { SignaturePort } from '@/bitsmixer/features/nodes/port-hover';
import { sidebarGroups } from '@shared/utils/sidebar-search';
import type { SidebarEntry } from '@features/node-canvas/picker/ops-sidebar-parts';

export interface Entry extends SidebarEntry {
  node: NewNode;
  group: Group;
  /** Its signature: the inputs' and outputs' glyphs, each with its hover */
  inputs: SignaturePort[];
  outputs: SignaturePort[];
  /** A chain's entry: the chain as listed (chain-list.ts) */
  chain?: ListedChain;
  /** A group of the document's variables: its id */
  variables?: string;
  /** Listed quietly under "In this document" in the *Chains* group */
  inDocument?: boolean;
}

export type Group =
  | OpCategory
  | 'inputs'
  | 'requests'
  | 'wiring'
  | 'monitors'
  | 'chains'
  | 'variables';

export const GROUP_ORDER: readonly Group[] = [
  'inputs',
  'requests',
  'wiring',
  'monitors',
  'variables',
  'chains',
  ...CATEGORY_ORDER,
];

/** The entries in the order the picker lists them with no search: its groups, each in its order */
export function pickerOrder(entries: readonly Entry[]): Entry[] {
  return sidebarGroups<Entry, Group>(entries, '', GROUP_ORDER, []).flatMap(g => g.entries);
}
