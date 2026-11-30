/**
 * What the library's place does with a chain (bitsmixer-chains.md 5.5, 2.4, 2.5 scenario 4):
 * - **the card** written as a library change for the same hash: no new version, no document marked;
 * - **Remove**, asked first, to *Removed* for 30 days, and **Restore** from there;
 * - **Edit**: the library's version into the open document, opened on its own;
 * - **where it's used**: this document's instances by sheet, and the library's other chains;
 * - **an older inner chain** (scenario 4): "Uses an older version of ‹inner›", and *Update it to
 *   the library's*, a new version of the outer chain through `commitDefinition`, written with its
 *   revision after the inner chain's checks.
 * The writes go through the add's own write (`writeOne`) and its questions.
 */
import i18n from 'i18next';
import { chainLineage } from '@shared/format/bitsmixer/chains';
import { isBuiltInChainId, type ChainDoc } from '@shared/format/bitsmixer/schema';
import {
  chainRefOf,
  commitDefinition,
  commitRefusal,
  versionKey,
} from '@shared/tools/bitsmixer/chain-edit';
import { specOf } from '@/bitsmixer/engine/ops';
import { builtInVersions, nestedVersions } from '@/bitsmixer/stores/builtin-versions';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { readLibrary, useLibraryStore } from '@/bitsmixer/stores/library-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { bringVersions, documentTabs, goTo, openAlone } from '@/bitsmixer/stores/open-chain';
import { getLibrary, type ReadableEntry } from './index';
import { ask } from './ask';
import { checkProblems, confirmChecks, say, writeOne } from './library-actions';

const K = 'tools.bitsmixer.library.place';

const isEffectOp = (op: string) => specOf(op)?.purity === 'effect';

/** The versions a library chain's checks and writes find its nested ones in */
function poolOf(entry: { uses: readonly ChainDoc[] }): ChainDoc[] {
  return [...entry.uses, ...builtInVersions().values()];
}

/** The card changed in the library: the same version, its presentation written (8.2) */
export async function writeCard(entry: ReadableEntry, card: ChainDoc['card']): Promise<boolean> {
  const version: ChainDoc = { ...entry.chain, card };
  const result = await writeOne(version, poolOf(entry), entry.revision);
  await readLibrary(getLibrary());
  if ('written' in result) {
    say(i18n.t(`${K}.cardWritten`, { name: chainTitle(version) }));
    return true;
  }
  say(result.reason, result.chosen ? 'info' : 'error');
  return false;
}

/** *Remove*: asked, then to *Removed* (30 days); documents that use it keep their copies */
export async function removeChain(
  id: string,
  name: string,
  revision: string | null
): Promise<void> {
  const yes = await ask({
    title: i18n.t(`${K}.removeTitle`, { name }),
    content: i18n.t(`${K}.removeQuestion`),
    icon: 'warning',
    buttons: [{ label: i18n.t(`${K}.remove`), value: true, color: 'danger' }],
    cancel: i18n.t(`${K}.cancel`),
  });
  if (!yes) return;
  const library = getLibrary();
  const r = await library.remove(id, revision);
  await readLibrary(library);
  if (r.ok) return say(i18n.t(`${K}.removed`, { name }));
  say(
    r.code === 'changed'
      ? i18n.t(`${K}.removeChanged`, { name })
      : i18n.t(`${K}.removeFailed`, { name, reason: r.reason }),
    'error'
  );
}

/** *Restore*: a removed chain back, while the library has no chain of its id */
export async function restoreChain(file: string, name: string): Promise<void> {
  const library = getLibrary();
  const r = await library.restore(file);
  await readLibrary(library);
  if (r.ok) return say(i18n.t(`${K}.restored`, { name }));
  say(
    r.code === 'exists'
      ? i18n.t(`${K}.restoreExists`, { name })
      : r.code === 'missing'
        ? i18n.t(`${K}.restoreMissing`, { name })
        : i18n.t(`${K}.restoreFailed`, { name, reason: r.reason }),
    'error'
  );
}

/**
 * *Edit* (8.5): the library's version into the open document and opened on its own; one the
 * document already has is opened as it is. False when it can't be (a definition open that it holds)
 */
export function editChain(entry: ReadableEntry): boolean {
  goTo(0);
  if (!bringVersions(entry.chain, nestedVersions(entry.chain, poolOf(entry)))) return false;
  return openAlone({ id: entry.chain.id, hash: entry.chain.hash });
}

/** An instance of a chain in this document: its sheet, its node */
export interface UseOnSheet {
  tab: string;
  place: string;
  node: string;
  hash: string;
}

/** Where a chain is used: this document's instances by sheet, the library's chains that hold it */
export function whereUsed(
  id: string,
  entries: readonly ReadableEntry[]
): { sheets: UseOnSheet[]; library: ReadableEntry[] } {
  const sheets = documentTabs().flatMap(tab =>
    tab.nodes.flatMap(n =>
      n.kind === 'chain' && n.definition.id === id
        ? [{ tab: tab.id, place: tab.place, node: n.id, hash: n.definition.hash }]
        : []
    )
  );
  const library = entries.filter(
    e => e.id !== id && nestedVersions(e.chain, poolOf(e)).some(v => v.id === id)
  );
  return { sheets, library };
}

/**
 * Shows an instance: its sheet shown (any definition left), the node selected and centred by the
 * caller's canvas
 */
export function showInstance(use: UseOnSheet): void {
  goTo(0);
  if (useSheetsStore.getState().activeId !== use.tab) useSheetsStore.getState().select(use.tab);
  useSheetStore.getState().select(use.node, false);
}

/** An inner chain the library holds at a newer version than the one a library chain names */
export interface OlderInner {
  /** The version the outer chain names */
  used: ChainDoc;
  /** The library's newer one */
  inner: ReadableEntry;
}

/** The inner chains a library chain uses at an older version than the library's (scenario 4) */
export function olderInners(entry: ReadableEntry, entries: readonly ReadableEntry[]): OlderInner[] {
  const out: OlderInner[] = [];
  for (const used of nestedVersions(entry.chain, entry.uses)) {
    if (isBuiltInChainId(used.id)) continue;
    const inner = entries.find(e => e.id === used.id);
    if (!inner || inner.chain.hash === used.hash) continue;
    if (chainLineage(used, inner.chain) === 'newerAtSource') out.push({ used, inner });
  }
  return out;
}

/**
 * *Update it to the library's* (scenario 4): the inner chain's checks first, then a new version of
 * the outer chain naming the library's inner version, made by the edit step, written with the
 * outer chain's revision
 */
export async function updateInner(entry: ReadableEntry, older: OlderInner): Promise<void> {
  const { inner, used } = older;
  const innerName = chainTitle(inner.chain);
  const name = chainTitle(entry.chain);
  const problems = await checkProblems([inner.chain], poolOf(inner));
  if (!(await confirmChecks(problems, innerName))) return;
  const byKey = new Map<string, ChainDoc>();
  for (const v of [entry.chain, ...entry.uses, inner.chain, ...inner.uses])
    byKey.set(versionKey(v), v);
  const state = { versions: [...byKey.values()], bases: {}, remembered: new Map() };
  const body: ChainDoc = {
    ...entry.chain,
    sheet: {
      ...entry.chain.sheet,
      nodes: entry.chain.sheet.nodes.map(n => {
        const ref = chainRefOf(n);
        return ref && versionKey(ref) === versionKey(used)
          ? { ...n, chain: inner.chain.id, hash: inner.chain.hash }
          : n;
      }),
    },
  };
  let commit;
  try {
    commit = commitDefinition(state, entry.chain, body, { propagate: false });
  } catch (error) {
    return say(i18n.t(`${K}.updateFailed`, { name, reason: String(error) }), 'error');
  }
  const refusal = commitRefusal(commit, [], { isEffectOp });
  if (refusal)
    return say(
      i18n.t(`${K}.updateFailed`, { name, reason: i18n.t(refusal.key, refusal.values) }),
      'error'
    );
  const pool = [...commit.state.versions, ...builtInVersions().values()];
  const result = await writeOne(commit.version, pool, entry.revision);
  await readLibrary(getLibrary());
  if ('written' in result) say(i18n.t(`${K}.updated`, { name, inner: innerName }));
  else say(result.reason, result.chosen ? 'info' : 'error');
}

/** The document's chains of an id, for the library's place to say the document holds it */
export function documentHolds(id: string): boolean {
  return useChainsStore.getState().versions.some(v => v.id === id);
}

/** The library's readable entries now */
export function readableEntries(): ReadableEntry[] {
  return (useLibraryStore.getState().entries ?? []).flatMap(e => (e.ok ? [e] : []));
}
