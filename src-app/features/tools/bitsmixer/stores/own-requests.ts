/**
 * What of each Request the user put in themselves, by its node's id, and the texts they typed and the
 * secrets they named for the document's variables: the page tells the host of it, which then asks nothing for it
 * (features/request/tell-own.ts). Nothing of it is saved, and it goes with the document.
 */
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import type { BmSheet, BmUiNode, RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { GivenVariable } from '@shared/tools/bitsmixer/projection/variables';
import {
  ownAfter,
  ownAfterVariables,
  requestGoal,
  withoutServer,
  type OwnMarks,
  type OwnVariables,
  type RequestGoal,
} from '@shared/tools/bitsmixer/projection/request-own';

type Sheet = Pick<BmSheet, 'nodes' | 'edges' | 'variables'>;

const NONE: OwnMarks = new Set();
const marks = new Map<string, OwnMarks>();
const typedTexts = new Set<string>();
/** The environment that the user chose last, by the group's or the fixed node's id */
const chosen = new Map<string, string>();
/** The servers the user took back, each with the requests they then led there again */
const takenBack = new Map<string, Set<string>>();

export const ownMarks = (request: string): OwnMarks => marks.get(request) ?? NONE;

const placeMark = ({ key, environment, text, secret }: GivenVariable): string =>
  JSON.stringify([key, environment, text === undefined ? { secret } : text]);
const textMark = (variable: GivenVariable): string =>
  variable.text === undefined ? placeMark(variable) : `${variable.key} ${variable.text}`;
/** A secret is theirs in the environment they named it in: an agent can move a name to another one */
export const isOwnText = (variable: GivenVariable): boolean => typedTexts.has(textMark(variable));
/** A text too: beside an environment's secret, a server typed for another one isn't theirs */
const isOwnHere = (variable: GivenVariable): boolean => typedTexts.has(placeMark(variable));

/** Whether anything is theirs, so that the host has something to hear */
export const hasOwn = (request: string): boolean =>
  ownMarks(request).size > 0 || typedTexts.size > 0;

export const isTakenBack = (request: string, server: string): boolean =>
  takenBack.get(server)?.has(request) === false;

const requestIn = (nodes: readonly BmUiNode[], id: string): RequestNode | undefined =>
  nodes.find((n): n is RequestNode => n.id === id && isRequestNode(n));

export const environmentChosen = (by: string, environment: string): void =>
  void chosen.set(by, environment);

/** The same as it is now: a file, an undo or an agent can have chosen another since */
export const ownVariables: OwnVariables = {
  isOwnText,
  isOwnHere,
  isChosen: ({ chosenBy, environment }) => chosen.get(chosenBy) === environment,
};

/** What is theirs in an environment is theirs in a copy that they make of it */
export function environmentCopied(variables: readonly GivenVariable[], to: string): void {
  for (const one of variables)
    if (isOwnHere(one)) typedTexts.add(placeMark({ ...one, environment: to }));
}

function ledTo(request: string, before: RequestGoal, { server }: RequestGoal): void {
  if (server !== before.server) takenBack.get(server)?.add(request);
}

/** An edit the user makes on a sheet: what it changes in the Requests is theirs from then on */
export function byUser<R>(sheetNow: () => Sheet, edit: () => R): R {
  const before = sheetNow();
  const result = edit();
  const after = sheetNow();
  if (after.nodes === before.nodes && after.edges === before.edges) return result;
  for (const node of after.nodes) {
    if (!isRequestNode(node)) continue;
    // One that wasn't there came with all it has
    const was = requestIn(before.nodes, node.id);
    if (!was) continue;
    const [from, to] = [requestGoal(before, was), requestGoal(after, node)];
    marks.set(node.id, ownAfter(ownMarks(node.id), from, to));
    ledTo(node.id, from, to);
  }
  return result;
}

/**
 * An edit the user makes of the document's variables. `typed`: the text they put in one of them, or the
 * secret they named there, which is theirs. Any other, a pick among them, makes no text theirs that the file brought
 */
export function variablesByUser(
  edit: () => void,
  sheetsNow: () => readonly Sheet[],
  typed?: GivenVariable
): void {
  const goals = () =>
    new Map(
      sheetsNow().flatMap(sheet =>
        sheet.nodes.filter(isRequestNode).map(node => [node.id, requestGoal(sheet, node)] as const)
      )
    );
  const before = goals();
  if (typed) typedTexts.add(textMark(typed)).add(placeMark(typed));
  edit();
  for (const [id, to] of goals()) {
    const from = before.get(id);
    if (!from) continue;
    marks.set(id, ownAfterVariables(ownMarks(id), from, to, ownVariables));
    if (typed) ledTo(id, from, to);
  }
}

/** What goes to a server the user took back: theirs again once they put it in again */
export function disown(server: string | null): void {
  for (const [request, own] of marks) marks.set(request, withoutServer(own, server));
  if (server !== null) takenBack.set(server, new Set());
}

export function clearOwn(): void {
  marks.clear();
  typedTexts.clear();
  chosen.clear();
  takenBack.clear();
}
