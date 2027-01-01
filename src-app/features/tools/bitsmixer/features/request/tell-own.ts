/**
 * Tells the host what of the document's Requests the user put in themselves, which it then sends
 * without a question: before each Send, and with each Save, so that it holds next week too.
 */
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import {
  ownOf,
  requestGoal,
  type OwnMarks,
  type PlacedSecret,
  type RequestGoal,
} from '@shared/tools/bitsmixer/projection/request-own';
import { requests, type OwnRequest, type RequestCall } from '@shared/tools/bitsmixer/requests';
import { replyOwner } from '@shared/tools/bitsmixer/projection/hidden-ids';
import type { BmEdge, BmUiNode, RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { areFor } from '@shared/tools/bitsmixer/reply-cookies';
import { cookiesName } from '@/bitsmixer/features/secrets/covers';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { ownMarks } from '@/bitsmixer/stores/own-requests';
import { factsOf } from '@/bitsmixer/stores/replies';
import { allSheets } from '@/bitsmixer/stores/sheets-store';
import { trialHost } from './trial-host';

type Sheet = Readonly<{ nodes: readonly BmUiNode[]; edges: readonly BmEdge[] }>;

/**
 * A reply's cookies go back to the servers a browser would send them to, without a question; to
 * another one only once the user says so
 */
function goesThere(sheet: Sheet, { id }: PlacedSecret, server: string): boolean {
  const owner = replyOwner(id);
  if (!owner) return true;
  const { hostname } = new URL(server);
  const { kept } = factsOf(owner);
  if (kept) return areFor(kept.cookies, hostname);
  const from = sheet.nodes.find(node => node.id === owner);
  const its = isRequestNode(from) ? requestGoal(sheet, from) : null;
  return !!its?.server && !its.isFromValue && new URL(its.server).hostname === hostname;
}

/** As the host knows it (`secrets` in its `send`) */
function nameOf(sheet: Sheet, { id, name }: PlacedSecret): string {
  const from = sheet.nodes.find(node => node.id === replyOwner(id));
  return from ? cookiesName(from) : name;
}

type AllowCall = Extract<RequestCall, { op: 'allow' }>;

/** What of the document's Requests goes by these marks; null for nothing */
export function ownCall(
  marksOf: (node: RequestNode, goal: RequestGoal) => OwnMarks
): AllowCall | null {
  const own: OwnRequest[] = [];
  let fromValues = false;
  for (const sheet of allSheets())
    for (const node of sheet.nodes) {
      if (!isRequestNode(node)) continue;
      const goal = requestGoal(sheet, node);
      const { isServerOwn, secrets } = ownOf(marksOf(node, goal), goal);
      if (!isServerOwn) continue;
      if (goal.isFromValue) fromValues = true;
      else
        own.push({
          method: goal.method,
          address: goal.address,
          secrets: secrets
            .filter(secret => goesThere(sheet, secret, goal.server))
            .map(secret => ({ secret: nameOf(sheet, secret), place: secret.place })),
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
