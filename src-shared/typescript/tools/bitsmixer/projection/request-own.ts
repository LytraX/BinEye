/**
 * Where a Request goes and which secrets it takes along, and which of both the user put in
 * themselves (HOST.md, "Requests"). An edit of theirs makes what it changed theirs; what was there
 * before stays what it was, and so does what an open, a paste, an undo or an agent brings.
 *
 * A variable in the server's place counts twice: the address is theirs as it's written, with the
 * variables in it, and each of their texts has to be too. So another environment's texts go nowhere
 * without a question unless the user typed them.
 *
 * A secret that a variable names is theirs where all of it is: the variable's place in the request, the
 * secret's name in that environment, the server's texts in theirs, and, where the server is from another
 * environment than the secret, the choice of each. So none of it is changed by another pick of the
 * file's or an agent's.
 */
import { samePort } from '../../../domain/edges';
import type { PortRef } from '../../../format/words';
import type { RequestPiece, RequestPlace } from '../requests';
import { nodeSources } from './node-sources';
import { OTHER_COOKIES, replyPartId, requestTextId, variableTextId } from './hidden-ids';
import { isRequestNode, hasCookies } from './request';
import { addressParts, builtRequest } from './request-build';
import type { BmSheet, BmUiNode, RequestNode } from './sheet';
import { templatePortId } from './template';
import {
  environmentsOf,
  takenNames,
  variableAt,
  variableByName,
  variableInto,
  variableOf,
  withNames,
  type GivenVariable,
} from './variables';

export interface PlacedSecret {
  /** Its node, by the id the engine has it by */
  id: string;
  name: string;
  place: RequestPlace;
  /** The variable that names it, in its environment; none for a Secret node */
  named?: GivenVariable;
  /** The server's variables with this one, where their environments aren't the same */
  pair?: readonly GivenVariable[];
}

interface Marked {
  /** The secret in its place, or the node with a file, wherever the request goes */
  key: string;
  /** The same for the address as it's written, and a secret in a body for this method and path */
  mark: string;
  /** The same for the server that the address names now: another one than `mark` with variables */
  markNow: string;
}

/** A variable's place in the request, also while it has no value or its name has no variable yet */
interface VariablePlace extends Marked {
  /** The same by the name that the text has there */
  byName?: string;
}

/** A source that a request is made with: which of them are linked files the document knows */
export interface PlacedSource {
  source: string;
}

export interface RequestGoal {
  /** The server as it's typed, or what the value is from that gives it; empty while there is none */
  server: string;
  isFromValue: boolean;
  /** The server with its variables in the places of their texts; what `server` is without any */
  shape: string;
  /** The address has nothing but variables and a scheme where the server is */
  isOnlyVariables: boolean;
  /** The variables that say which server it is */
  variables: readonly GivenVariable[];
  method: string;
  address: RequestPiece[];
  uses: readonly (PlacedSecret & Marked)[];
  places: readonly VariablePlace[];
  sources: readonly (PlacedSource & Marked)[];
}

type Sheet = Pick<BmSheet, 'nodes' | 'edges' | 'variables'>;

/** The outputs that a port's value is made of, by the wires alone: the engine may not know yet */
function behind({ nodes, edges }: Sheet, to: PortRef): { node: BmUiNode; port: string }[] {
  const found: { node: BmUiNode; port: string }[] = [];
  const seen = new Set<string>();
  const follow = edges.filter(edge => samePort(edge.to, to)).map(({ from }) => from);
  for (const { node: id, port } of follow) {
    const node = nodes.find(n => n.id === id);
    if (node) found.push({ node, port });
    // A reply isn't made of what was sent
    if (!isRequestNode(node) && !seen.has(id))
      follow.push(...edges.filter(edge => edge.to.node === id).map(({ from }) => from));
    seen.add(id);
  }
  return found;
}

function secretsBehind(sheet: Sheet, to: PortRef): Omit<PlacedSecret, 'place'>[] {
  const found = new Map<string, Omit<PlacedSecret, 'place' | 'id'>>();
  for (const { node, port } of behind(sheet, to)) {
    const named = variableAt(sheet, { node: node.id, port });
    if (node.kind === 'secret') found.set(node.id, { name: node.name });
    else if (named?.secret !== undefined)
      found.set(variableTextId(node.id, port), { name: named.secret, named });
    else if (isRequestNode(node) && hasCookies(port))
      found.set(replyPartId(node.id, port), { name: node.name ?? '' });
  }
  return [...found].map(([id, secret]) => ({ id, ...secret }));
}

const variableWord = (key: string): string => `{=${key}}`;
const nameWord = (name: string): string => `{?${name}}`;

/** The variables that a port's value is made of, and the names in its texts that nothing gives yet */
function variablesBehind(sheet: Sheet, to: PortRef): { word: string; byName?: string }[] {
  const from = behind(sheet, to);
  const isWired = (port: PortRef) => sheet.edges.some(edge => samePort(edge.to, port));
  const without = [
    ...sheet.nodes.filter(({ id }) => id === to.node).flatMap(node => slotsOf(node)),
    ...from.flatMap(({ node }) => (isRequestNode(node) ? [] : slotsOf(node))),
  ].filter(({ at }) => !isWired(at) && (at.node !== to.node || samePort(at, to)));
  return [
    ...from.flatMap(({ node, port }) => {
      const variable = variableOf(sheet, { node: node.id, port });
      if (!variable) return [];
      const { key, name } = variable;
      return { word: variableWord(key), ...(name && { byName: nameWord(name) }) };
    }),
    ...without.map(({ name }) => {
      const variable = sheet.variables && variableByName(sheet.variables, name);
      const byName = nameWord(name);
      return { word: variable ? variableWord(variable.key) : byName, byName };
    }),
  ];
}

/** Whether a request takes the variable somewhere, with a value now or without */
export const takesVariable = ({ places }: RequestGoal, key: string): boolean =>
  places.some(place => place.key.startsWith(`${variableWord(key)} `));

const slotsOf = (node: BmUiNode): { name: string; at: PortRef }[] =>
  takenNames(node).map(name => ({ name, at: { node: node.id, port: templatePortId(name) } }));

/**
 * The server's variables and the secret's, where it takes a choice for each to bring them together:
 * each has other environments, and it isn't the same one of one group
 */
function pairWith(
  sheet: Sheet,
  server: Iterable<GivenVariable>,
  secret: GivenVariable
): GivenVariable[] | undefined {
  const { group, environment } = secret;
  const isOnly = (id: string) => environmentsOf(sheet.variables, id) < 2;
  const others = [...server].filter(
    one => !isOnly(one.group) && !(one.group === group && one.environment === environment)
  );
  return others.length && !isOnly(group) ? [...others, secret] : undefined;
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

const VARIABLE = '\\{=[^}]*\\}';
const ONLY_VARIABLES = new RegExp(
  `^(?:https?://|${VARIABLE}://)?${VARIABLE}(?::${VARIABLE})?$`,
  'i'
);

/** The address as it's written, without its parameters: `{=…}` for each variable in the server's place */
function shapeOf(node: RequestNode, isWired: (port: string) => boolean, at: Map<string, string>) {
  const textOf = (port: string) => at.get(port);
  const { parts } = addressParts(node, { isWired, textOf });
  const all = parts.map(part => ('text' in part ? part.text : '{{}}')).join('');
  const path = all.split(/[?#]/, 1)[0];
  const [server] = /^(?:[^/]*:\/\/)?[^/\\]*/.exec(path) ?? [''];
  return { path, server };
}

export function requestGoal(given: Sheet, node: RequestNode): RequestGoal {
  const sheet = withNames(given);
  const into = sheet.edges.filter(({ to }) => to.node === node.id);
  const isWired = (port: string) => into.some(({ to }) => to.port === port);
  const named = takenNames(node).map(templatePortId);
  const ports = new Map(
    [...named, ...into.map(({ to: { port } }) => port)].map(
      port => [requestTextId(node.id, port), port] as const
    )
  );
  if (isWired('cookies')) ports.set(requestTextId(node.id, OTHER_COOKIES), 'cookies');
  const body = into.find(({ to }) => to.port === 'body')?.from ?? null;
  const variableIn = (port: string) => variableInto(sheet, { node: node.id, port });
  const textOf = (port: string) => variableIn(port)?.text;
  const built = builtRequest(node, { has: isWired, isWired, textOf, body, rows: {} });
  const { method, address, headers } = built;

  const typed = typedServer(address);
  const [givenBy] = portsIn(address, { in: 'address' }, ports);
  const wire = typed === null && into.find(({ to }) => to.port === givenBy?.port)?.from;
  const server =
    typed ?? `${givenBy?.port} ${wire ? `${wire.node}.${wire.port}` : ''} ${withoutQuery(address)}`;

  const isFromValue = typed === null;
  const written = new Map<string, string>();
  const variables = new Map<string, GivenVariable>();
  for (const port of addressParts(node, { isWired, textOf }).given) {
    const variable = variableIn(port);
    if (!variable) continue;
    written.set(port, variableWord(variable.key));
    variables.set(variable.key, variable);
  }
  if (isFromValue)
    for (const { port } of portsIn(address, { in: 'address' }, ports))
      for (const from of behind(sheet, { node: node.id, port })) {
        const variable = variableAt(sheet, { node: from.node.id, port: from.port });
        if (variable) variables.set(variable.key, variable);
      }
  const as = written.size ? shapeOf(node, isWired, written) : null;
  // No server of its own is written so: what goes to one is told apart by it
  const shape = as ? `= ${as.server}` : server;

  const placed = [
    ...portsIn(address, { in: 'address' }, ports),
    ...headers.flatMap(({ name, value }) => portsIn(value, { in: 'header', name }, ports)),
    ...portsIn(built.body ?? [], { in: 'body' }, ports),
  ];
  const marked = (what: string, place: RequestPlace): Marked => {
    const key = `${what} ${placeText(place)}`;
    const inBody = (path: string) => (place.in === 'body' ? ` ${method} ${path}` : '');
    const markNow = `${server} ${key}${inBody(withoutQuery(address))}`;
    return { key, mark: as ? `${shape} ${key}${inBody(as.path)}` : markNow, markNow };
  };
  const uses = new Map<string, RequestGoal['uses'][number]>();
  const places = new Map<string, VariablePlace>();
  for (const { port, place } of placed) {
    const to = { node: node.id, port };
    for (const secret of secretsBehind(sheet, to)) {
      const { id, name, named: by } = secret;
      const pair = by && pairWith(sheet, variables.values(), by);
      uses.set(`${id} ${name} ${placeText(place)}`, {
        ...{ ...secret, place, ...(pair && { pair }) },
        ...marked(by ? variableWord(by.key) : `${id} ${name}`, place),
      });
    }
    for (const { word, byName } of variablesBehind(sheet, to)) {
      const one = marked(word, place);
      const known = byName ?? places.get(one.key)?.byName;
      places.set(one.key, { ...one, ...(known && { byName: `${known} ${placeText(place)}` }) });
    }
  }
  const sources = new Map<string, RequestGoal['sources'][number]>();
  // Another Request's reply is no file of the user's
  for (const { to } of into)
    for (const { node: from } of behind(sheet, to))
      for (const source of from.kind === 'request.http' ? [] : nodeSources(from)) {
        const key = `file ${from.id}`;
        const mark = `${shape} ${key} ${source}`;
        sources.set(mark, { source, key, mark, markNow: `${server} ${key} ${source}` });
      }
  return {
    ...{ server, isFromValue, shape, method, address },
    isOnlyVariables: !!as && ONLY_VARIABLES.test(as.server),
    variables: [...variables.values()],
    uses: [...uses.values()],
    places: [...places.values()],
    sources: [...sources.values()],
  };
}

/** What in a Request is the user's own, for as long as it's there */
export type OwnMarks = ReadonlySet<string>;

const markOfServer = ({ shape }: RequestGoal): string => `${shape} to`;

/** Without all that goes to a server, or to those that values name (null) */
export function withoutServer(marks: OwnMarks, server: string | null): OwnMarks {
  const isTyped = (mark: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(mark);
  const goes = (mark: string) => (server ? mark.startsWith(`${server} `) : !isTyped(mark));
  return new Set([...marks].filter(mark => !goes(mark)));
}

/** A secret that a variable names is known by the variable's place */
const allOf = ({ uses, places, sources }: RequestGoal): VariablePlace[] => [
  ...uses.filter(({ named }) => !named),
  ...places,
  ...sources,
];

/** What was in the same place before: a name stays its text's, whatever gives it a value */
const placesAs = ({ key, byName }: VariablePlace, before: RequestGoal): VariablePlace[] =>
  allOf(before).filter(
    was => was.key === key || was.key === byName || was.byName === (byName ?? key)
  );

/** `marks` after an edit of the user's that made `after` of `before` */
export function ownAfter(marks: OwnMarks, before: RequestGoal, after: RequestGoal): OwnMarks {
  const own = new Set(marks);
  if (after.shape && after.shape !== before.shape) own.add(markOfServer(after));
  for (const place of allOf(after)) {
    const was = placesAs(place, before);
    if (!was.length || was.some(one => marks.has(one.mark))) own.add(place.mark);
    if (!was.length || was.some(one => marks.has(one.markNow))) own.add(place.markNow);
  }
  return own;
}

/** What of the document's variables is the user's */
export interface OwnVariables {
  /** Its text, typed here by them, or the secret named in this environment */
  isOwnText: (variable: GivenVariable) => boolean;
  /** Its text too in this very environment */
  isOwnHere: (variable: GivenVariable) => boolean;
  /** The environment that it's from was chosen by them, for the node that is fixed to it or its group */
  isChosen: (variable: GivenVariable) => boolean;
}

/**
 * `marks` after an edit of the user's that changed the variables and no request: what was theirs is
 * theirs with the variables that are there now, and goes to another server only where its texts are
 */
export function ownAfterVariables(
  marks: OwnMarks,
  before: RequestGoal,
  after: RequestGoal,
  { isOwnText }: Pick<OwnVariables, 'isOwnText'>
): OwnMarks {
  const own = new Set(marks);
  if (marks.has(markOfServer(before))) own.add(markOfServer(after));
  const isTheirs = after.variables.every(isOwnText);
  for (const place of allOf(after)) {
    const was = placesAs(place, before);
    if (was.some(one => marks.has(one.mark))) own.add(place.mark);
    if (isTheirs && was.some(one => marks.has(one.markNow))) own.add(place.markNow);
  }
  return own;
}

/** Whether the server is the user's own, and those secrets and sources whose place there is */
export function ownOf(
  marks: OwnMarks,
  goal: RequestGoal,
  { isOwnText, isOwnHere, isChosen }: OwnVariables
): {
  isServerOwn: boolean;
  secrets: readonly PlacedSecret[];
  sources: readonly PlacedSource[];
} {
  const isTheirs = goal.variables.every(isOwnText);
  const has = ({ mark, markNow }: Marked) => marks.has(markNow) || (isTheirs && marks.has(mark));
  const isHere = goal.variables.every(isOwnHere);
  const isNamedOwn = (named: GivenVariable) => isHere && isOwnText(named);
  const isWritten = goal.isOnlyVariables || marks.has(markOfServer(goal));
  return {
    isServerOwn: !!goal.server && isTheirs && isWritten,
    secrets: goal.uses.filter(
      use =>
        has(use) && (!use.named || isNamedOwn(use.named)) && (!use.pair || use.pair.every(isChosen))
    ),
    sources: goal.sources.filter(has),
  };
}
