/**
 * Tells the host what of the document's Requests the user put in themselves, which it then sends
 * without a question: before each Send, and with each Save, so that it holds next week too.
 */
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import {
  ownOf,
  requestGoal,
  type PlacedSecret,
  type PlacedSource,
  type RequestGoal,
} from '@shared/tools/bitsmixer/projection/request-own';
import {
  isRequestRefused,
  requests,
  type OfDocument,
  type OwnRequest,
  type RequestApproval,
  type RequestCall,
  type RequestTarget,
} from '@shared/tools/bitsmixer/requests';
import { replyOwner } from '@shared/tools/bitsmixer/projection/hidden-ids';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { areFor } from '@shared/tools/bitsmixer/reply-cookies';
import { isLinked } from '@/bitsmixer/features/document/links';
import { cookiesName } from '@/bitsmixer/features/secrets/covers';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { disown, ownMarks } from '@/bitsmixer/stores/own-requests';
import { factsOf } from '@/bitsmixer/stores/replies';
import { allSheets } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';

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
  if (kept?.values.cookies) return areFor(kept.cookies, hostname);
  const from = sheet.nodes.find(node => node.id === owner);
  const its = isRequestNode(from) ? requestGoal(sheet, from) : null;
  return !!its?.server && !its.isFromValue && new URL(its.server).hostname === hostname;
}

/** As the host knows it (`secrets` in its `send`) */
function nameOf(sheet: Sheet, { id, name }: PlacedSecret): string {
  const from = sheet.nodes.find(node => node.id === replyOwner(id));
  return from ? cookiesName(from) : name;
}

/** The linked files among them, by the ids the host gave them; the others are the document's own */
export function linkedFiles(placed: readonly PlacedSource[]): string[] {
  const { sources } = useSourceStore.getState();
  const files = placed.flatMap(({ source }) => {
    const { file, ref } = sources[source] ?? {};
    return file && ref && isLinked(ref) ? file : [];
  });
  return [...new Set(files)];
}

export function openDocument(): OfDocument {
  const { docId: doc, path } = useDocStore.getState();
  return { doc, docPath: path ?? '' };
}

export interface Allowed {
  approvals: RequestApproval[];
  fromValues?: true;
}

type AllowCall = Extract<RequestCall, { op: 'allow' }>;

/** As an address has it: no port where it's the scheme's own */
export const serverOf = ({ scheme, host, port }: RequestTarget): string =>
  new URL(`${scheme}://${host.includes(':') ? `[${host}]` : host}:${port}`).origin;

/**
 * What of the document's Requests the user put in themselves; null for nothing. `allowed`: the servers
 * that may be sent to already, for what the user puts into a request to one
 */
function ownCall(allowed: readonly RequestTarget[]): AllowCall | null {
  const servers = new Set(allowed.map(serverOf));
  const isAllowed = ({ server, isFromValue }: RequestGoal) => !isFromValue && servers.has(server);
  const own: OwnRequest[] = [];
  let fromValues = false;
  for (const sheet of allSheets())
    for (const node of sheet.nodes) {
      if (!isRequestNode(node)) continue;
      const goal = requestGoal(sheet, node);
      const { isServerOwn, secrets, sources } = ownOf(ownMarks(node.id), goal);
      const files = linkedFiles(sources);
      if (!isServerOwn && !((secrets.length || files.length) && isAllowed(goal))) continue;
      if (goal.isFromValue) fromValues = true;
      else
        own.push({
          method: goal.method,
          address: goal.address,
          secrets: secrets
            .filter(secret => goesThere(sheet, secret, goal.server))
            .map(secret => ({ secret: nameOf(sheet, secret), place: secret.place })),
          files,
        });
    }
  if (!own.length && !fromValues) return null;
  return { op: 'allow', ...openDocument(), own, ...(fromValues && { fromValues }) };
}

export async function tellOwn(): Promise<void> {
  if (!allSheets().some(({ nodes }) => nodes.some(n => isRequestNode(n) && ownMarks(n.id).size)))
    return;
  const call = ownCall((await allowedNow()).approvals.map(({ target }) => target));
  if (call) await requests(call);
}

/** What the document may send without a question */
export async function allowedNow(): Promise<Allowed> {
  const list = await requests({ op: 'approvals', ...openDocument() });
  return list && !isRequestRefused(list) ? list : { approvals: [] };
}

/** Taken back: a server, or those that values name */
export async function forgetAllowed(target: RequestTarget | 'fromValues'): Promise<Allowed> {
  disown(target === 'fromValues' ? null : serverOf(target));
  await requests({ op: 'forget', target, ...openDocument() });
  return allowedNow();
}
