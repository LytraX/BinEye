/**
 * What the engine covers (ENGINE.md, "The cover") as the page says it: which outputs are made with
 * which secrets, their names, and the views that the user chose to show.
 */
import type { ReplyStep } from '@shared/format/bitsmixer/request';
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import { useMemo } from 'react';
import { create } from 'zustand';
import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import type {
  BmEdge,
  BmSheet,
  BmUiNode,
  RequestNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import { replyOwner, replyPartId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { sheetSecrets, type SheetSecret } from '@shared/tools/bitsmixer/projection/secret';
import { withNames } from '@shared/tools/bitsmixer/projection/variables';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { wireSource } from '@/bitsmixer/engine/graph-glue';
import { NONE_COVERED, useEngineStore, type Covered } from '@/bitsmixer/stores/engine-store';
import { factsOf } from '@/bitsmixer/stores/replies';
import { pageStateKey, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { secretMark } from '@/bitsmixer/stores/secrets';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';

/** The secrets by the ids the engine has them by, sorted; none: nothing is covered */
export type SecretIds = readonly string[];

const NONE: SecretIds = [];

function union(lists: readonly SecretIds[]): SecretIds {
  const all = lists.filter(ids => ids.length);
  return all.length > 1 ? [...new Set(all.flat())].sort() : (all[0] ?? NONE);
}

/** The secrets that an output is made with (`port`: its own name, the first one's too) */
export function coversOf(covered: Covered, node: string | null, port: string): SecretIds {
  return (node !== null && covered[node]?.[port]) || NONE;
}

/** The secrets that any output of a node is made with */
export const coversOfNode = (node: string): SecretIds =>
  union(Object.values(useEngineStore.getState().covered[node] ?? {}));

/** A sheet with what the engine covers of it */
export interface CoveredSheet {
  sheet: BmSheet;
  covered: Covered;
}

const shownSheet = (): CoveredSheet => ({
  sheet: currentSheet(),
  covered: useEngineStore.getState().covered,
});

/**
 * The secrets that what's wired into a node is made with: all its inputs, or `input` alone. `of`: a
 * sheet that isn't the one shown
 */
export function coversInto(node: string, input?: BmEdge['to'], of = shownSheet()): SecretIds {
  const { covered } = of;
  if (covered === NONE_COVERED) return NONE;
  const sheet = withNames(of.sheet);
  const to = input ?? { node, port: null };
  const wires = sheet.edges.filter(
    e => e.to.node === to.node && (to.port === null || e.to.port === to.port)
  );
  return union(
    wires.map(edge => {
      const end = wireSource(sheet, edge);
      return end ? coversOf(covered, end.node, end.port) : NONE;
    })
  );
}

/** `coversInto` for a component: the same array while the secrets are the same */
export function useCoversInto(node: string, input?: BmEdge['to']): SecretIds {
  // Both stores: a wire and what the engine says of it change apart
  useSheetStore(() => coversInto(node, input).join());
  const key = useEngineStore(() => coversInto(node, input).join());
  return useMemo(() => (key ? key.split(',') : NONE), [key]);
}

/** Secrets and Requests are on the tab's own sheet, whatever level is open */
const onTab = () => useOpenChain.getState().above[0] ?? useSheetStore.getState();

function secretsFor(ids: SecretIds): SheetSecret[] {
  const secrets = sheetSecrets(onTab());
  return ids.flatMap(id => secrets.get(id) ?? []);
}

/** *Cookies of Login* */
export const cookiesName = (request: BmUiNode): string =>
  i18n.t('tools.bitsmixer.covered.cookiesOf', { name: nodeTitle(request) });

const requestOf = (id: string): RequestNode | undefined => {
  const owner = replyOwner(id) ?? id;
  return onTab().nodes.find((n): n is RequestNode => n.id === owner && isRequestNode(n));
};

/**
 * The names of what a part of a reply is covered for: its cookies, and the secrets that came back in
 * it. That one can be the cookies of a redirect on the way
 */
function replyNames(id: string): string[] {
  const request = requestOf(id);
  if (!request) return [];
  const { reply } = factsOf(request.id).kept ?? {};
  if (id.startsWith(replyPartId(request.id, 'redirects'))) {
    const steps = reply?.redirects ?? [];
    const names = steps.flatMap(({ covered = [] }) => covered);
    const isCookie = ({ covered, raw }: ReplyStep) => !!raw.covered || covered?.length === 0;
    return steps.some(isCookie) ? [...names, cookiesName(request)] : names;
  }
  const back = id === replyPartId(request.id, 'replyCookies') ? [] : (reply?.covered ?? []);
  const hasCookies = id === replyPartId(request.id, 'raw') && reply?.cookies?.length;
  return back.length && !hasCookies ? [...back] : [...back, cookiesName(request)];
}

/** The names of the secrets, each once: two nodes can be the same one */
export const secretNames = (ids: SecretIds): string[] =>
  [...new Set([...secretsFor(ids).map(({ name }) => name), ...ids.flatMap(replyNames)])].sort();

/** Which secrets they are: what takes the name of another one is that one from then */
export const secretMarks = (ids: SecretIds): string =>
  ids.length
    ? [
        ...secretsFor(ids).map(({ is }) => secretMark(is)),
        ...ids.filter(id => replyNames(id).length),
      ].join()
    : '';

/** "API_KEY", "API_KEY and SALT", "API_KEY, SALT and 3 more" */
export function namesText(names: readonly string[]): string {
  const [first = '', second = ''] = names;
  if (names.length < 2) return first;
  if (names.length === 2) return i18n.t('tools.bitsmixer.covered.two', { first, second });
  return i18n.t('tools.bitsmixer.covered.more', { first, second, more: names.length - 2 });
}

/** "Covered: made with API_KEY" */
export function coveredText(ids: SecretIds): string {
  const names = secretNames(ids);
  return names.length
    ? i18n.t('tools.bitsmixer.covered.madeWith', { names: namesText(names) })
    : i18n.t('tools.bitsmixer.covered.word');
}

/** A Save of a covered value goes on once the user says so; true at once for any other */
export async function mayBeSaved(ids: SecretIds): Promise<boolean> {
  if (!ids.length) return true;
  const names = secretNames(ids);
  let text: 'saveText' | 'saveTextMany' | 'saveTextCookies' = 'saveText';
  if (ids.some(requestOf)) text = 'saveTextCookies';
  else if (names.length > 1) text = 'saveTextMany';
  const answer = await ask({
    title: i18n.t('tools.bitsmixer.covered.saveTitle'),
    content: i18n.t(`tools.bitsmixer.covered.${text}`, { names: namesText(names) }),
    buttons: [{ label: i18n.t('tools.bitsmixer.covered.save'), value: true }],
    cancel: i18n.t('ui.cancel'),
    icon: 'prompt',
  });
  return answer === true;
}

/** What a view was wired to when the user pressed Show, and the secrets it showed (`secretMarks`) */
interface Shown {
  of: string;
  marks: readonly string[];
}

/**
 * The views that show a covered value: until *Cover again*, another wire, a further secret, or the
 * document's close. Never saved
 */
export const useShownViews = create<{ views: Readonly<Record<string, Shown>> }>(() => ({
  views: {},
}));

export function showView(key: string, of: string, ids: SecretIds): void {
  useShownViews.setState(({ views }) => ({
    views: { ...views, [key]: { of, marks: secretMarks(ids).split(',') } },
  }));
}

export function coverView(key: string): void {
  if (!(key in useShownViews.getState().views)) return;
  useShownViews.setState(({ views: { [key]: _shown, ...views } }) => ({ views }));
}

export function coverAllViews(): void {
  useShownViews.setState({ views: {} });
}

/** A view on its sheet: node ids repeat between sheets */
export const shownViewKey = (node: string): string =>
  `${useSheetsStore.getState().activeId}/${pageStateKey(node)}`;

/** Whether nothing of a view is covered now: it brings no covered value, or the user pressed Show */
export function isViewShown(node: string, input?: BmEdge['to']): boolean {
  const ids = coversInto(node, input);
  return !ids.length || shows(useShownViews.getState().views[shownViewKey(node)], node, ids);
}

/** Show holds for the wires and the secrets it was pressed for */
export const shows = (shown: Shown | undefined, node: string, ids: SecretIds): boolean =>
  shown !== undefined &&
  shown.of === wiredInto(node) &&
  secretMarks(ids)
    .split(',')
    .every(mark => shown.marks.includes(mark));

/** What a view's wires bring, by where they start */
export function wiredInto(node: string): string {
  const sheet = currentSheet();
  return sheet.edges
    .filter(e => e.to.node === node)
    .map(edge => {
      const end = wireSource(sheet, edge);
      return `${edge.to.port}:${end?.node}.${end?.port}`;
    })
    .sort()
    .join(' ');
}
