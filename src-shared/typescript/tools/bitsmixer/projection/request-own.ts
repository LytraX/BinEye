/**
 * Where a Request goes and which secrets it takes along, and which of both the user put in
 * themselves (HOST.md, "Requests"). An edit of theirs makes what it changed theirs; what was there
 * before stays what it was, and so does what an open, a paste, an undo or an agent brings.
 */
import { samePort } from '../../../domain/edges';
import type { PortRef } from '../../../format/words';
import type { RequestPiece, RequestPlace } from '../requests';
import { OTHER_COOKIES, replyPartId, requestTextId } from './hidden-ids';
import { isRequestNode, hasCookies } from './request';
import { builtRequest } from './request-build';
import type { BmEdge, BmUiNode, RequestNode } from './sheet';

export interface PlacedSecret {
  /** Its node, by the id the engine has it by */
  id: string;
  name: string;
  place: RequestPlace;
}

interface PlacedUse extends PlacedSecret {
  /** The secret in its place, wherever the request goes */
  key: string;
  /** The same for this server, and in a body for this method and path */
  mark: string;
}

export interface RequestGoal {
  /** The server as it's typed, or what the value is from that gives it; empty while there is none */
  server: string;
  isFromValue: boolean;
  method: string;
  address: RequestPiece[];
  uses: readonly PlacedUse[];
}

type Sheet = Readonly<{ nodes: readonly BmUiNode[]; edges: readonly BmEdge[] }>;

/** The secrets that a port's value is made with, by the wires alone: the engine may not know yet */
function secretsBehind({ nodes, edges }: Sheet, to: PortRef): { id: string; name: string }[] {
  const found = new Map<string, string>();
  const seen = new Set<string>();
  const follow = edges.filter(edge => samePort(edge.to, to)).map(({ from }) => from);
  for (const { node: id, port } of follow) {
    const node = nodes.find(n => n.id === id);
    if (node?.kind === 'secret') found.set(id, node.name);
    // A reply isn't made of what was sent
    else if (isRequestNode(node)) {
      if (hasCookies(port)) found.set(replyPartId(id, port), node.name ?? '');
    } else if (!seen.has(id))
      follow.push(...edges.filter(edge => edge.to.node === id).map(({ from }) => from));
    seen.add(id);
  }
  return [...found].map(([id, name]) => ({ id, name }));
}

/** The server an address names before any value in it; null when a value says which it is */
function typedServer([first, ...more]: readonly RequestPiece[]): string | null {
  if (first && !('text' in first)) return null;
  const text = first?.text ?? '';
  if (more.length && !/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*[/?#]/i.test(text)) return null;
  const host = URL.canParse(text) && new URL(text);
  return host ? `${host.protocol}//${host.host}` : '';
}

const withoutQuery = (address: readonly RequestPiece[]): string =>
  address
    .map(piece => ('text' in piece ? piece.text : '{{}}'))
    .join('')
    .split(/[?#]/, 1)[0];

interface Placed {
  port: string;
  place: RequestPlace;
}

/** The request's ports whose values are in some pieces */
function portsIn(
  pieces: readonly RequestPiece[],
  place: RequestPlace,
  ports: ReadonlyMap<string, string>
): Placed[] {
  return pieces.flatMap(piece => {
    if ('as' in piece) return portsIn(piece.of, place, ports);
    if (!('node' in piece)) return [];
    return [{ port: ports.get(piece.node) ?? 'body', place }];
  });
}

const placeText = (place: RequestPlace): string =>
  place.in === 'header' ? `header ${place.name.toLowerCase()}` : place.in;

export function requestGoal(sheet: Sheet, node: RequestNode): RequestGoal {
  const into = sheet.edges.filter(({ to }) => to.node === node.id);
  const isWired = (port: string) => into.some(({ to }) => to.port === port);
  const ports = new Map(into.map(({ to: { port } }) => [requestTextId(node.id, port), port]));
  if (isWired('cookies')) ports.set(requestTextId(node.id, OTHER_COOKIES), 'cookies');
  const body = into.find(({ to }) => to.port === 'body')?.from ?? null;
  const built = builtRequest(node, { has: isWired, isWired, body, rows: {} });
  const { method, address, headers } = built;

  const typed = typedServer(address);
  const [givenBy] = portsIn(address, { in: 'address' }, ports);
  const wire = typed === null && into.find(({ to }) => to.port === givenBy?.port)?.from;
  const server =
    typed ?? `${givenBy?.port} ${wire ? `${wire.node}.${wire.port}` : ''} ${withoutQuery(address)}`;

  const placed = [
    ...portsIn(address, { in: 'address' }, ports),
    ...headers.flatMap(({ name, value }) => portsIn(value, { in: 'header', name }, ports)),
    ...portsIn(built.body ?? [], { in: 'body' }, ports),
  ];
  const uses = new Map<string, PlacedUse>();
  for (const { port, place } of placed)
    for (const secret of secretsBehind(sheet, { node: node.id, port })) {
      const key = `${secret.id} ${secret.name} ${placeText(place)}`;
      const to = place.in === 'body' ? `${server} ${method} ${withoutQuery(address)}` : server;
      uses.set(key, { ...secret, place, key, mark: `${key} ${to}` });
    }
  return { server, isFromValue: typed === null, method, address, uses: [...uses.values()] };
}

/** What in a Request is the user's own, for as long as it's there */
export type OwnMarks = ReadonlySet<string>;

const markOfServer = ({ server }: RequestGoal): string => `to ${server}`;

/** `marks` after an edit of the user's that made `after` of `before` */
export function ownAfter(marks: OwnMarks, before: RequestGoal, after: RequestGoal): OwnMarks {
  const own = new Set(marks);
  if (after.server && after.server !== before.server) own.add(markOfServer(after));
  for (const { key, mark } of after.uses) {
    const was = before.uses.find(use => use.key === key);
    if (!was || marks.has(was.mark)) own.add(mark);
  }
  return own;
}

/** The marks of all that a Request has */
export const allOf = (goal: RequestGoal): OwnMarks =>
  new Set([markOfServer(goal), ...goal.uses.map(({ mark }) => mark)]);

/** Whether the server is the user's own, and those secrets whose place there is */
export function ownOf(
  marks: OwnMarks,
  goal: RequestGoal
): { isServerOwn: boolean; secrets: readonly PlacedSecret[] } {
  return {
    isServerOwn: !!goal.server && marks.has(markOfServer(goal)),
    secrets: goal.uses.filter(({ mark }) => marks.has(mark)),
  };
}
