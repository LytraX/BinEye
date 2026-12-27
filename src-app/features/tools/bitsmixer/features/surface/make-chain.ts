/**
 * Nodes made into a chain, or copied into one. A long value isn't in the page until something needs
 * it: it's read from the document first, and the sheet can change meanwhile
 */
import i18n from 'i18next';
import { canonicalJson } from '@shared/format/bitsmixer/chains';
import { isEmbedded, type SourceDoc } from '@shared/format/bitsmixer/schema';
import { collapseAllIds } from '@shared/tools/bitsmixer/edit/collapse';
import { sourceInChain, type ChainValues } from '@shared/tools/bitsmixer/edit/chain-values';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { showSnack } from '@shared/ui/snack';
import { documents } from '@/bitsmixer/features/document/document';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { readValue } from '@/bitsmixer/features/document/read-value';
import { placeNow } from '@/bitsmixer/features/sheets/bitsmixer-sheet/taken-nodes';
import {
  chainAnswer,
  chainRefused,
  collapse,
  collapseAll,
  collapsePlan,
  sayRefused,
  unreadableWords,
  type ChainPlan,
} from '@/bitsmixer/stores/chain-actions';
import { isDamaged } from '@/bitsmixer/stores/damaged-values';
import {
  flushHistory,
  isHistoryHeld,
  onHistoryRestore,
  rewrittenRef,
} from '@/bitsmixer/stores/history';
import { commitPendingTyping } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  isUnread,
  sourceForChain,
  useSourceStore,
  type SourceRuntime,
} from '@/bitsmixer/stores/source-store';

/** The plan as the document is now, with the values it takes and the sheet it's of */
interface Planned {
  plan: ChainPlan;
  place: string;
  sources: ReadonlyMap<string, SourceRuntime>;
}

export type PlanNow = () => { plan: ChainPlan; sheet?: string } | null;

function planned(planNow: PlanNow): Planned | null {
  flushInputs();
  commitPendingTyping();
  const now = planNow();
  if (!now) return null;
  const { plan, sheet } = now;
  const { sources } = useSourceStore.getState();
  const ids = plan.sheet.nodes.filter(n => plan.ids.includes(n.id)).flatMap(nodeSources);
  // A File node stays outside the chain
  const taken = ids.filter(id => sources[id]?.ref.kind === 'data');
  return {
    plan,
    place: JSON.stringify({ ...placeNow(), ...(sheet !== undefined && { sheet }) }),
    sources: new Map(taken.map(id => [id, sources[id]])),
  };
}

/** Whether both hold one value, which the document may have written into an entry between them */
const isSameValue = (before: SourceRuntime, now: SourceRuntime | undefined): boolean =>
  !!now && rewrittenRef(before.ref) === rewrittenRef(now.ref);

/** The value as the chain keeps it, or null */
async function inChain(source: SourceRuntime): Promise<SourceDoc | null> {
  const { ref } = source;
  await documents.checks.known([ref]);
  if (isDamaged(source)) return null;
  if (!isUnread(source) || !isEmbedded(ref)) {
    const kept = sourceForChain(source);
    return isEmbedded(kept) ? null : kept;
  }
  const bytes = await readValue(source, ref.size);
  if (bytes) return sourceInChain(ref, bytes);
  // A save meanwhile has put the value in another place
  const now = useSourceStore.getState().sources[ref.id];
  return now !== source && isSameValue(source, now) ? inChain(now) : null;
}

function isSame(before: Planned, now: Planned | null, values: ChainValues): now is Planned {
  if (!now || now.place !== before.place) return false;
  if (canonicalJson([...now.plan.ids]) !== canonicalJson([...before.plan.ids])) return false;
  for (const [id, source] of before.sources)
    if (!isSameValue(source, now.sources.get(id))) return false;
  return (
    canonicalJson(chainAnswer(now.plan, values)) === canonicalJson(chainAnswer(before.plan, values))
  );
}

/** What is being read for, so that a second press doesn't do it twice */
const reading = new Set<string>();

/** Calls `make` with the values it can't have otherwise: at once, or as soon as they're read */
export function withValues(planNow: PlanNow, make: (values?: ChainValues) => void): void {
  const before = planned(planNow);
  if (!before) return;
  const { plan, place, sources } = before;
  const isKnown = (source: SourceRuntime) =>
    !isUnread(source) && !documents.checks.isWaiting(source.ref);
  if ([...sources.values()].every(isKnown)) return make();
  const refused = chainRefused(plan);
  if (refused !== null) return sayRefused(refused);

  const key = canonicalJson([place, !!plan.options.copy, [...plan.ids]]);
  if (reading.has(key)) return;
  reading.add(key);
  let isUndone = false;
  const stop = onHistoryRestore(() => (isUndone = true));
  void Promise.all([...sources].map(async ([id, source]) => ({ id, ref: await inChain(source) })))
    .then(read => {
      const values = new Map(read.flatMap(({ id, ref }) => (ref ? [[id, ref]] : [])));
      const now = planned(planNow);
      if (isUndone || isHistoryHeld() || !isSame(before, now, values))
        return void showSnack(i18n.t('tools.bitsmixer.collapse.changed'), { variant: 'warning' });
      const gone = read.find(({ ref }) => !ref);
      const node = plan.sheet.nodes.find(n => gone && nodeSources(n).includes(gone.id));
      if (node) return sayRefused(unreadableWords(node));
      // What was typed meanwhile elsewhere is a step of its own
      flushHistory();
      make(values);
    })
    .finally(() => {
      stop();
      reading.delete(key);
    });
}

/** *Collapse into a chain*, of these nodes of the shown sheet */
export function collapseNodes(ids: readonly string[]): void {
  withValues(
    () => ({ plan: collapsePlan(ids) }),
    values => collapse(ids, values)
  );
}

/** *Collapse all into a chain*, of the shown sheet */
export function collapseSheet(): void {
  withValues(() => ({ plan: collapsePlan(collapseAllIds(useSheetStore.getState())) }), collapseAll);
}
