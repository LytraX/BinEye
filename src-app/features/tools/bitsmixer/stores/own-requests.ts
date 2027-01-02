/**
 * What of each Request the user put in themselves, by its node's id: the page tells the host of it,
 * which then asks nothing for it (features/request/tell-own.ts). Nothing of it is saved, and it
 * goes with the document.
 */
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import type { BmEdge, BmUiNode, RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  ownAfter,
  requestGoal,
  withoutServer,
  type OwnMarks,
} from '@shared/tools/bitsmixer/projection/request-own';

type Sheet = Readonly<{ nodes: readonly BmUiNode[]; edges: readonly BmEdge[] }>;

const NONE: OwnMarks = new Set();
const marks = new Map<string, OwnMarks>();

export const ownMarks = (request: string): OwnMarks => marks.get(request) ?? NONE;

const requestIn = ({ nodes }: Sheet, id: string): RequestNode | undefined =>
  nodes.find((n): n is RequestNode => n.id === id && isRequestNode(n));

/** An edit the user makes on a sheet: what it changes in the Requests is theirs from then on */
export function byUser<R>(sheetNow: () => Sheet, edit: () => R): R {
  const before = sheetNow();
  const result = edit();
  const after = sheetNow();
  if (after.nodes === before.nodes && after.edges === before.edges) return result;
  for (const node of after.nodes) {
    if (!isRequestNode(node)) continue;
    // One that wasn't there came with all it has
    const was = requestIn(before, node.id);
    if (!was) continue;
    const now = ownAfter(ownMarks(node.id), requestGoal(before, was), requestGoal(after, node));
    marks.set(node.id, now);
  }
  return result;
}

/** What goes to a server the user took back: theirs again once they put it in again */
export function disown(server: string | null): void {
  for (const [request, own] of marks) marks.set(request, withoutServer(own, server));
}

export const clearOwn = (): void => marks.clear();
