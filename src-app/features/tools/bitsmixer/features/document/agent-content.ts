/**
 * An agent's content put in the place of the document's (features/agents/open-edits.ts). What the
 * content has as the document has it stays the same object: its values aren't worked out again, a
 * field in it keeps its text, and the sheet, the pan and the definition shown stay where they are
 */
import i18n from 'i18next';
import { parseManifest } from '@shared/format/bitsmixer';
import { canonicalJson } from '@shared/format/bitsmixer/chains';
import { isEmbedded, type ManifestDoc, type SourceDoc } from '@shared/format/bitsmixer/schema';
import { versionKey } from '@shared/tools/bitsmixer/chain-edit';
import { fromManifest, nodeToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { nextNodeId } from '@shared/tools/bitsmixer/edit/new-node';
import type { ReadSheet } from '@shared/tools/bitsmixer/projection/read-manifest';
import type { BmUiNode, SheetChains } from '@shared/tools/bitsmixer/projection/sheet';
import { agentStepName } from '@features/agents/step-name';
import { catalogueOf, useChainsStore } from '@/bitsmixer/stores/chains';
import { recordAgentStep, rewrittenRef } from '@/bitsmixer/stores/history';
import {
  isScopedSource,
  restoreHistoryLevels,
  updateRoot,
  useOpenChain,
} from '@/bitsmixer/stores/open-chain';
import { EMPTY_DRAFTS, useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { flushShownSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  heldActive,
  showHeld,
  useSheetsStore,
  type HeldSheet,
  type SheetTab,
} from '@/bitsmixer/stores/sheets-store';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';

/** How many references of a source are kept as they were given out */
const GIVEN_MOST = 4;

/** The references the last copies had: a write can give a source another for the same bytes */
const given = new Map<string, SourceDoc[]>();

export function noteGivenSources(): void {
  const { sources } = useSourceStore.getState();
  for (const id of given.keys()) if (!sources[id]) given.delete(id);
  for (const [id, { ref }] of Object.entries(sources)) {
    const had = given.get(id) ?? [];
    if (!had.includes(ref)) given.set(id, [...had, ref].slice(-GIVEN_MOST));
  }
}

const sameDoc = (a: unknown, b: unknown): boolean =>
  a === b || canonicalJson(a) === canonicalJson(b);

/**
 * The document's sources as the content has them. Null for one that names bytes or a file the
 * document hasn't: an agent's edit types values, it brings none from elsewhere
 */
function sourcesIn(
  refs: readonly SourceDoc[],
  runtimeOf: (ref: SourceDoc) => SourceRuntime
): Record<string, SourceRuntime> | null {
  const now = useSourceStore.getState().sources;
  const sources: Record<string, SourceRuntime> = {};
  for (const ref of refs) {
    const current = now[ref.id];
    const isCurrent =
      current &&
      (sameDoc(current.ref, ref) ||
        given.get(ref.id)?.some(one => rewrittenRef(one) === current.ref && sameDoc(one, ref)));
    if (isCurrent) sources[ref.id] = current;
    else if (
      current &&
      isEmbedded(current.ref) &&
      isEmbedded(ref) &&
      ref.entry === current.ref.entry &&
      ref.size === current.ref.size
    )
      sources[ref.id] = { ...current, ref };
    else if (ref.kind === 'data' && 'mode' in ref && ref.mode === 'inline')
      sources[ref.id] = runtimeOf(ref);
    else return null;
  }
  // A definition's own constants, while it is open
  for (const [id, source] of Object.entries(now)) if (isScopedSource(id)) sources[id] = source;
  return sources;
}

/** A sheet of the content, held as the one there now is, where there is one */
function sheetIn(
  sheet: ReadSheet,
  now: HeldSheet | undefined,
  chains: SheetChains | undefined
): HeldSheet {
  const before = new Map((now?.nodes ?? []).map(node => [node.id, node]));
  const nodes = sheet.nodes.map(node => {
    const same = before.get(node.id);
    return same && sameDoc(nodeToDoc(same), nodeToDoc(node)) ? same : node;
  });
  const wires = new Map((now?.edges ?? []).map(edge => [canonicalJson(edge), edge]));
  const edges = sheet.edges.map(edge => wires.get(canonicalJson(edge)) ?? edge);
  const whole = <T>(was: T[] | undefined, next: T[]): T[] =>
    was?.length === next.length && was.every((one, i) => one === next[i]) ? was : next;
  const there = new Set(nodes.map(node => node.id));
  const order = now?.zStack.filter(id => there.has(id)) ?? [];
  const ordered = new Set(order);
  // A draft is a text of its field: gone with the value it was typed over
  const stays = (id: string) => nodes.includes(before.get(id) as BmUiNode);
  const drafts = now?.drafts ?? EMPTY_DRAFTS;
  const keptDrafts = <T>(of: Record<string, T>) =>
    Object.fromEntries(Object.entries(of).filter(([id]) => stays(id)));
  return {
    chains,
    nodes: whole(now?.nodes, nodes),
    edges: whole(now?.edges, edges),
    viewport: now?.viewport ?? sheet.viewport,
    hideSpeedNotes: sheet.hideSpeedNotes,
    zStack: [...order, ...nodes.map(node => node.id).filter(id => !ordered.has(id))],
    nextId: Math.max(now?.nextId ?? 1, nextNodeId(nodes)),
    drafts: { drafts: keptDrafts(drafts.drafts), texts: keptDrafts(drafts.texts) },
  };
}

/** The versions of chains the content has and the document lacks, added as the app's edits do */
function bringChains(manifest: ReturnType<typeof fromManifest>['chains']): void {
  const { versions, bases } = useChainsStore.getState();
  const have = new Set(versions.map(versionKey));
  const brought = manifest.entries.flatMap(entry =>
    'definition' in entry && !have.has(versionKey(entry.definition)) ? [entry.definition] : []
  );
  if (brought.length)
    useChainsStore.getState().setVersions({ versions: [...versions, ...brought], bases });
}

function putIn(
  read: ReturnType<typeof fromManifest>,
  sources: Record<string, SourceRuntime>,
  forget: (source: string) => void
): void {
  flushShownSheet();
  bringChains(read.chains);
  const before = useSourceStore.getState().sources;
  for (const id of Object.keys(before))
    if (sources[id]?.ref !== before[id].ref && !isEmbedded(sources[id]?.ref ?? {})) forget(id);
  useSourceStore.setState({ sources });

  const { tabs, activeId, held } = useSheetsStore.getState();
  const root = heldActive();
  const catalogue = catalogueOf(useChainsStore.getState().versions);
  const all: Record<string, HeldSheet> = {};
  for (const sheet of read.sheets)
    all[sheet.id] = sheetIn(sheet, sheet.id === activeId ? root : held[sheet.id], catalogue);
  const nextTabs = read.sheets.map(({ id, displayName }): SheetTab => {
    const tab = tabs.find(one => one.id === id);
    return tab?.displayName === displayName ? tab : { id, displayName };
  });
  const at = tabs.findIndex(tab => tab.id === activeId);
  // The sheet shown was taken away: the one before it, as when its tab is closed
  const shownId = all[activeId]
    ? activeId
    : ([...tabs.slice(0, at).reverse(), ...tabs.slice(at)].find(tab => all[tab.id])?.id ??
      nextTabs[0].id);
  const shown = all[shownId];
  delete all[shownId];

  const put = () => useSheetsStore.setState({ tabs: nextTabs, activeId: shownId, held: all });
  const [level] = useOpenChain.getState().levels;
  const isThere =
    !level ||
    level.instance === null ||
    shown.nodes.find(node => node.id === level.instance) ===
      root.nodes.find(node => node.id === level.instance);
  if (level && shownId === activeId && isThere) {
    put();
    updateRoot(() => shown);
    return;
  }
  if (level || shownId !== activeId) {
    restoreHistoryLevels([], () => {
      put();
      showHeld(shown);
    });
    return;
  }
  put();
  useParamDrafts.getState().restore(shown.drafts);
  const { drafts: _drafts, ...sheet } = shown;
  void _drafts;
  const { selected } = useSheetStore.getState();
  const there = new Set(shown.nodes.map(node => node.id));
  useSheetStore.setState({
    ...sheet,
    ...(selected.every(id => there.has(id))
      ? {}
      : { selected: selected.filter(id => there.has(id)) }),
    hoveredPortKey: null,
    hoveredTwin: false,
  });
}

/** One step with the agent's name; its number, null when nothing differed, or why it can't be */
export function putAgentContent(
  text: string,
  agent: string,
  document: {
    runtimeOf: (ref: SourceDoc) => SourceRuntime;
    forget: (source: string) => void;
  }
): number | string | null {
  const parsed = parseManifest(text);
  const wrong = () => i18n.t('tools.bitsmixer.document.errors.invalidStructure');
  if (!parsed.success) return wrong();
  const read = fromManifest(parsed.manifest satisfies ManifestDoc);
  const sources = sourcesIn(read.sources, document.runtimeOf);
  if (!sources) return wrong();
  return recordAgentStep(
    () => putIn(read, sources, document.forget),
    (before, after) => agentStepName(agent, before.sheets, after.sheets)
  );
}
