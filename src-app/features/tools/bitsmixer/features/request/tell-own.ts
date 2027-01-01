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
import {
  isRequestRefused,
  requests,
  type OwnRequest,
  type RequestCall,
  type RequestTarget,
} from '@shared/tools/bitsmixer/requests';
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

function openDocument(): { doc: string; docPath: string } {
  const { docId: doc, path } = useDocStore.getState();
  return { doc, docPath: path ?? '' };
}

type AllowCall = Extract<RequestCall, { op: 'allow' }>;

const DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'https:': 443 };

/** The servers that may be sent to already, for a secret the user puts into a request to one */
type Allowed = readonly RequestTarget[];

function isAllowed(allowed: Allowed, { server, isFromValue }: RequestGoal): boolean {
  if (!server || isFromValue) return false;
  const { protocol, hostname, port } = new URL(server);
  const host = hostname.replace(/^\[|\]$/g, '');
  return allowed.some(
    target =>
      `${target.scheme}:` === protocol &&
      target.host === host &&
      target.port === (Number(port) || DEFAULT_PORTS[protocol])
  );
}

/** What of the document's Requests goes by these marks; null for nothing */
export function ownCall(
  marksOf: (node: RequestNode, goal: RequestGoal) => OwnMarks,
  allowed: Allowed = []
): AllowCall | null {
  const own: OwnRequest[] = [];
  let fromValues = false;
  for (const sheet of allSheets())
    for (const node of sheet.nodes) {
      if (!isRequestNode(node)) continue;
      const goal = requestGoal(sheet, node);
      const { isServerOwn, secrets } = ownOf(marksOf(node, goal), goal);
      if (!isServerOwn && !(secrets.length && isAllowed(allowed, goal))) continue;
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
  return { op: 'allow', ...openDocument(), own, ...(fromValues && { fromValues }) };
}

export async function tellOwn(): Promise<void> {
  const marksOf = ({ id }: RequestNode) => ownMarks(id);
  if (!allSheets().some(({ nodes }) => nodes.some(n => isRequestNode(n) && marksOf(n).size)))
    return;
  const host = trialHost();
  const list = await requests({ op: 'approvals', ...openDocument() }, host);
  const allowed = list && !isRequestRefused(list) ? list.approvals.map(({ target }) => target) : [];
  const call = ownCall(marksOf, allowed);
  if (call) await requests(call, host);
}
