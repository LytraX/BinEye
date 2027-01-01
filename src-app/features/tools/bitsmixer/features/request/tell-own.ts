/**
 * Tells the host what of the document's Requests the user put in themselves, which it then sends
 * without a question: before each Send, and with each Save, so that it holds next week too.
 */
import {
  ownOf,
  requestGoal,
  type OwnMarks,
  type RequestGoal,
} from '@shared/tools/bitsmixer/projection/request-own';
import { requests, type OwnRequest, type RequestCall } from '@shared/tools/bitsmixer/requests';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { ownMarks } from '@/bitsmixer/stores/own-requests';
import { allSheets } from '@/bitsmixer/stores/sheets-store';
import { trialHost } from './trial-host';

type AllowCall = Extract<RequestCall, { op: 'allow' }>;

/** What of the document's Requests goes by these marks; null for nothing */
export function ownCall(
  marksOf: (node: RequestNode, goal: RequestGoal) => OwnMarks
): AllowCall | null {
  const own: OwnRequest[] = [];
  let fromValues = false;
  for (const sheet of allSheets())
    for (const node of sheet.nodes) {
      if (node.kind !== 'request') continue;
      const goal = requestGoal(sheet, node);
      const { isServerOwn, secrets } = ownOf(marksOf(node, goal), goal);
      if (!isServerOwn) continue;
      if (goal.isFromValue) fromValues = true;
      else
        own.push({
          method: goal.method,
          address: goal.address,
          secrets: secrets.map(({ name, place }) => ({ secret: name, place })),
          files: [],
        });
    }
  if (!own.length && !fromValues) return null;
  const { docId: doc, path } = useDocStore.getState();
  return { op: 'allow', doc, docPath: path ?? '', own, ...(fromValues && { fromValues }) };
}

export async function tellOwn(): Promise<void> {
  const call = ownCall(({ id }) => ownMarks(id));
  if (call) await requests(call, trialHost());
}
