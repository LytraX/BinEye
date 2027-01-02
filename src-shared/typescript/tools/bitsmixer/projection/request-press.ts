/**
 * What one press of Send sends, and in which order: by the wires alone, and by what the user chose to
 * send after another one. Nothing here knows of a network, or of the kind of a request.
 */
import { isRequestNode } from './request';
import type { BmEdge, BmUiNode, RequestNode } from './sheet';

interface Sheet {
  nodes: readonly BmUiNode[];
  edges: readonly BmEdge[];
}

/** `send`: with those that follow it; `only`: that one; `start`: what it's made from before it */
export type PressKind = 'send' | 'only' | 'start';

export interface PressStep {
  id: string;
  /** Those of the same press that it goes after */
  waitsFor: readonly string[];
}

/** Every edit makes new edges, and moving a node makes none */
const sources = new WeakMap<Sheet['edges'], ReadonlyMap<string, readonly string[]>>();

function sourcesOf(edges: Sheet['edges']): ReadonlyMap<string, readonly string[]> {
  const known = sources.get(edges);
  if (known) return known;
  const into = new Map<string, string[]>();
  for (const { from, to } of edges) {
    const found = into.get(to.node);
    if (found) found.push(from.node);
    else into.set(to.node, [from.node]);
  }
  sources.set(edges, into);
  return into;
}

const requestsOf = ({ nodes }: Sheet): Map<string, RequestNode> =>
  new Map(nodes.filter(isRequestNode).map(node => [node.id, node]));

/** The nearest Requests on each way back, in the sheet's order; none behind another one */
function inFront(sheet: Sheet, requests: ReadonlyMap<string, RequestNode>, id: string): string[] {
  const into = sourcesOf(sheet.edges);
  const found = new Set<string>();
  const seen = new Set([id]);
  const back = [...(into.get(id) ?? [])];
  for (const from of back) {
    if (seen.has(from)) continue;
    seen.add(from);
    if (requests.has(from)) found.add(from);
    else back.push(...(into.get(from) ?? []));
  }
  return found.size > 1 ? [...requests.keys()].filter(one => found.has(one)) : [...found];
}

export const requestsInFront = (sheet: Sheet, id: string): string[] =>
  inFront(sheet, requestsOf(sheet), id);

/** Whether it can be sent after another one: its node has a row for that */
export const isAfterRequest = (sheet: Sheet, node: { id: string; kind: string }): boolean =>
  node.kind === 'request.http' && requestsInFront(sheet, node.id).length > 0;

const follows = (node: RequestNode | undefined): boolean => node?.options.after === true;

/** Those it's made from, however far back, with itself */
function upTo(front: (id: string) => readonly string[], id: string): Set<string> {
  const found = new Set([id]);
  for (const one of found) for (const before of front(one)) found.add(before);
  return found;
}

/**
 * What a press sends, each after those it waits for. `isBusy`: it's still part of another press, so this
 * one doesn't send it, nor what would follow it alone
 */
export function pressOrder(
  sheet: Sheet,
  pressed: string,
  kind: PressKind,
  isBusy: (id: string) => boolean = () => false
): PressStep[] {
  const requests = requestsOf(sheet);
  if (!requests.has(pressed)) return [];
  const fronts = new Map<string, string[]>();
  const front = (id: string) => {
    const known = fronts.get(id) ?? inFront(sheet, requests, id);
    fronts.set(id, known);
    return known;
  };
  let all = new Set([pressed]);
  if (kind === 'start') all = upTo(front, pressed);
  if (kind === 'send') {
    const next = new Map<string, string[]>();
    for (const [id, node] of requests)
      if (follows(node) && !isBusy(id))
        for (const before of front(id)) next.set(before, [...(next.get(before) ?? []), id]);
    for (const id of all) for (const after of next.get(id) ?? []) all.add(after);
  }

  const steps = new Map<string, PressStep>();
  const left = [...requests.keys()].filter(id => all.has(id));
  while (left.length) {
    const ready = left.filter(id => front(id).every(one => !all.has(one) || steps.has(one)));
    // Wires make no loop; a damaged document's must not hold this up
    for (const id of ready.length ? ready : left.slice(0, 1)) {
      const waitsFor = id === pressed && kind === 'send' ? [] : front(id).filter(o => all.has(o));
      steps.set(id, { id, waitsFor });
      left.splice(left.indexOf(id), 1);
    }
  }
  return [...steps.values()];
}

/** The steps side by side in groups, each group after the one before it: to say them in words */
export function pressGroups(steps: readonly PressStep[]): string[][] {
  const groups: string[][] = [];
  const at = new Map<string, number>();
  for (const { id, waitsFor } of steps) {
    const group = Math.max(-1, ...waitsFor.map(one => at.get(one) ?? -1)) + 1;
    at.set(id, group);
    (groups[group] ??= []).push(id);
  }
  return groups;
}

/** `stopped`: it brought nothing that one after it can go on with, or wasn't sent */
export type StepState = 'waiting' | 'going' | 'good' | 'stopped';

export interface PressNow {
  pressed: string;
  kind: PressKind;
  /** By each Request of the press, as it was made */
  steps: ReadonlyMap<string, { state: StepState; waitsFor: readonly string[] }>;
}

/** `leave`: it's gone from the sheet, or no longer part of this; `after`: that one stopped it */
export type Turn = 'wait' | 'go' | 'leave' | { after: string };

const isOver = (state: StepState | undefined): boolean => state === 'good' || state === 'stopped';

/** Those that one still waits for, by the sheet as it is now */
export function waitsNow(sheet: Sheet, { steps }: PressNow, id: string): string[] {
  const front = requestsInFront(sheet, id).filter(one => steps.has(one));
  const waits = front.length ? front : (steps.get(id)?.waitsFor ?? []);
  return waits.filter(one => !isOver(steps.get(one)?.state));
}

/** Whether one that waits goes now, by the sheet as it is now */
export function turnOf(sheet: Sheet, now: PressNow, id: string): Turn {
  const { pressed, kind, steps } = now;
  const requests = requestsOf(sheet);
  const node = requests.get(id);
  const front = node ? inFront(sheet, requests, id).filter(one => steps.has(one)) : [];
  const isPart = () => {
    if (!node || id === pressed) return !!node;
    if (kind === 'send') return follows(node) && front.length > 0;
    return upTo(one => inFront(sheet, requests, one), pressed).has(id);
  };
  const stopped = front.find(one => steps.get(one)?.state === 'stopped');
  if (stopped === undefined && waitsNow(sheet, now, id).length) return 'wait';
  if (!isPart()) return 'leave';
  return stopped === undefined ? 'go' : { after: stopped };
}
