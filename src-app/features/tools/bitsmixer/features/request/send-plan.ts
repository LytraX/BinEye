/** What a press of Send would send besides its own Request, by the names of their nodes */
import { useMemo } from 'react';
import {
  pressGroups,
  pressOrder,
  requestsInFront,
} from '@shared/tools/bitsmixer/projection/request-press';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

export interface SendPlan {
  /** Those that it's made from, the nearest alone */
  front: readonly string[];
  /** Those that follow it, side by side in each group */
  follow: readonly (readonly string[])[];
  followCount: number;
  /** What *Send from the start* sends, itself the last; empty when nothing is in front */
  start: readonly (readonly string[])[];
}

function planOf(sheet: Pick<BmSheet, 'nodes' | 'edges'>, id: string): SendPlan {
  const names = (ids: readonly string[]) =>
    ids.flatMap(one => {
      const node = sheet.nodes.find(({ id: at }) => at === one);
      return node ? [nodeTitle(node)] : [];
    });
  const front = requestsInFront(sheet, id);
  const all = pressOrder(sheet, id, 'send');
  return {
    front: names(front),
    follow: pressGroups(all).slice(1).map(names),
    followCount: all.length - 1,
    start: front.length ? pressGroups(pressOrder(sheet, id, 'start')).map(names) : [],
  };
}

/** Drawn again only when a word of it changes, not as nodes move */
export function useSendPlan(id: string): SendPlan {
  const said = useSheetStore(sheet => JSON.stringify(planOf(sheet, id)));
  return useMemo(() => {
    const plan: SendPlan = JSON.parse(said);
    return plan;
  }, [said]);
}
