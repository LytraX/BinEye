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
import { canonicalJson, chainLineage } from '@shared/format/bitsmixer/chains';
import { isBuiltInChainId, type ChainDoc } from '@shared/format/bitsmixer/schema';
import {
  chainRefOf,
  commitDefinition,
  commitRefusal,
  versionKey,
  withoutDocumentFlags,
} from '@shared/tools/bitsmixer/chain-edit';
import { specOf } from '@/bitsmixer/engine/ops';
import { builtInVersions, nestedVersions } from '@/bitsmixer/stores/builtin-versions';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { readLibrary, useLibraryStore } from '@/bitsmixer/stores/library-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { bringVersions, documentTabs, goTo, openAlone } from '@/bitsmixer/stores/open-chain';
import { createElement } from 'react';
import { compareVersions, instanceLosses, portsOf } from '@shared/tools/bitsmixer/chain-compare';
import { wireWords } from '@/bitsmixer/stores/open-chain';
import { getLibrary, type ReadableEntry } from './index';
import { ask } from './ask';
import { checkProblems, confirmChecks, endWords, say, writeOne } from './library-actions';
import { runChecks } from './chain-checks';
import { UpdateDiff, valueText } from './library-dialogs';

const K = 'tools.bitsmixer.library.place';

const isEffectOp = (op: string) => specOf(op)?.purity === 'effect';

/** The versions a library chain's checks and writes find its nested ones in */
function poolOf(entry: { uses: readonly ChainDoc[] }): ChainDoc[] {
  return [...entry.uses, ...builtInVersions().values()];
}

/**
 * The card changed in the library: the same version, its presentation written (8.2). The card goes
 * on the chain as the library holds it when written: a newer version from another window keeps its
 * hash and content, and gets this card. When that window changed the card too, the user chooses
 * whose card stays
 */
export async function writeCard(entry: ReadableEntry, card: ChainDoc['card']): Promise<boolean> {
  const library = getLibrary();
  const name = chainTitle({ ...entry.chain, card });
  const cardOf = (c: ChainDoc) => canonicalJson(c.card);
  let target: ReadableEntry = entry;
  let asked = false;
  for (;;) {
    const version: ChainDoc = withoutDocumentFlags({ ...target.chain, card });
    let r;
    try {
      r = await library.write(entry.id, { chain: version, uses: target.uses }, target.revision);
    } catch (error) {
      say(i18n.t(`${K}.cardFailed`, { name, reason: String(error) }), 'error');
      return false;
    }
    if (r.ok) break;
    if (r.code === 'changed' && r.current?.ok) {
      const current = r.current;
      // The card itself changed there too: whose card stays is the user's choice, asked once
      if (
        !asked &&
        cardOf(current.chain) !== cardOf(entry.chain) &&
        cardOf(current.chain) !== canonicalJson(card)
      ) {
        asked = true;
        const choice = await ask<'use' | 'replace'>({
          title: i18n.t(`${K}.cardChangedTitle`, { name: chainTitle(current.chain) }),
          content: i18n.t(`${K}.cardChangedQuestion`),
          icon: 'prompt',
          buttons: [
            { label: i18n.t('tools.bitsmixer.library.add.useThat'), value: 'use' },
            { label: i18n.t('tools.bitsmixer.library.add.replaceIt'), value: 'replace' },
          ],
          cancel: i18n.t(`${K}.cancel`),
        });
        if (choice !== 'replace') {
          await readLibrary(library);
          if (choice === 'use') say(i18n.t(`${K}.cardKept`, { name: chainTitle(current.chain) }));
          return false;
        }
      }
      target = current;
      continue;
    }
    await readLibrary(library);
    say(
      r.code === 'changed'
        ? i18n.t(`${K}.cardGone`, { name })
        : i18n.t(`${K}.cardFailed`, {
            name,
            reason:
              r.code === 'invalid'
                ? typeof r.reason === 'string'
                  ? r.reason
                  : i18n.t(r.reason.key, r.reason.values)
                : r.current.ok
                  ? ''
                  : i18n.t(r.current.reason.key, r.current.reason.values),
          }),
      'error'
    );
    return false;
  }
  await readLibrary(library);
  say(i18n.t(`${K}.cardWritten`, { name }));
  return true;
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
 * *Update it to the library's* (scenario 4): the inner chain's checks first; then the library's
 * inner version taken in place of the one named, through the edit step with its propagation, so
 * every holder on the path (a chain between them, then the outer chain) gets a new version, as an
 * edit inside a nested definition does. A port or parameter the inner version removed drops the
 * wires and values that used it, as the update dialog's take does; with any to drop, that dialog's
 * comparison is shown first. The outer chain's new version is written with its revision and the
 * versions it now holds; the library's own entries of the chains between are left as they are
 */
export async function updateInner(entry: ReadableEntry, older: OlderInner): Promise<void> {
  const { inner, used } = older;
  const innerName = chainTitle(inner.chain);
  const name = chainTitle(entry.chain);
  const problems = await checkProblems([inner.chain], poolOf(inner));
  if (!(await confirmChecks(problems, innerName))) return;
  const byKey = new Map<string, ChainDoc>();
  for (const v of [entry.chain, ...entry.uses, ...inner.uses, inner.chain])
    byKey.set(versionKey(v), v);
  const versions = [...byKey.values()];
  const diff = compareVersions(used, inner.chain);
  // What would go: the wires and values on the removed ports of each instance of the version named
  const holders = versions.filter(v =>
    v.sheet.nodes.some(n => {
      const r = chainRefOf(n);
      return !!r && versionKey(r) === versionKey(used);
    })
  );
  const facts = holders.map(h => ({
    place: chainTitle(h),
    nodes: h.sheet.nodes.map(n => ({
      id: n.id,
      ...((n as { params?: Record<string, unknown> }).params
        ? { params: (n as { params: Record<string, unknown> }).params }
        : {}),
    })),
    edges: h.sheet.edges,
  }));
  const isUse = (k: number, id: string) =>
    holders[k].sheet.nodes.some(n => {
      const r = n.id === id && chainRefOf(n);
      return !!r && versionKey(r) === versionKey(used);
    });
  const losses = instanceLosses(facts, isUse, diff.removedPorts);
  if (losses.wires.length || losses.values.length) {
    const ports = new Map(
      [...portsOf(used).values()].map(p => [p.port, p.name] as [string, string])
    );
    for (const p of used.params) ports.set(p.id, p.name);
    const nodesOf = (place: string) =>
      holders[facts.findIndex(f => f.place === place)]?.sheet.nodes ?? [];
    const names = new Map(versions.map(v => [versionKey(v), chainTitle(v)]));
    const U = 'tools.bitsmixer.library.update';
    const go = await ask<true>({
      title: i18n.t(`${K}.updateTitle`, { name, inner: innerName }),
      content: createElement(UpdateDiff, {
        here: used,
        source: inner.chain,
        origin: 'library',
        diff,
        wires: losses.wires.map(w =>
          wireWords(nodesOf(w.place), w.wire, w.place, ports, new Set([w.instance]))
        ),
        values: losses.values.map(v =>
          i18n.t(`${U}.valueGoes`, {
            value: `${ports.get(v.param) ?? v.param} = ${valueText(v.value)}`,
            node: v.instance,
            place: v.place,
          })
        ),
        bothChanged: false,
        nameOf: ref => names.get(versionKey(ref)) ?? ref.id,
        endOf: (version, at, kind) => endWords(version, versions, at, kind),
        checks: signal => runChecks(inner.chain, poolOf(inner), signal),
      }),
      buttons: [
        {
          label: losses.wires.length
            ? i18n.t(`${K}.updateDrop`, { count: losses.wires.length })
            : i18n.t(`${K}.updateApply`),
          value: true,
          color: 'danger',
        },
      ],
      cancel: i18n.t(`${K}.cancel`),
    });
    if (!go) return;
  }
  let commit;
  try {
    commit = commitDefinition({ versions, bases: {}, remembered: new Map() }, used, inner.chain);
  } catch (error) {
    return say(i18n.t(`${K}.updateFailed`, { name, reason: String(error) }), 'error');
  }
  const refusal = commitRefusal(commit, [], { isEffectOp });
  if (refusal)
    return say(
      i18n.t(`${K}.updateFailed`, { name, reason: i18n.t(refusal.key, refusal.values) }),
      'error'
    );
  const outer = commit.moves.find(m => versionKey(m.from) === versionKey(entry.chain))?.to;
  if (!outer) return say(i18n.t(`${K}.updateNothing`, { name, inner: innerName }), 'error');
  const pool = [...commit.state.versions, ...builtInVersions().values()];
  const result = await writeOne(outer, pool, entry.revision);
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
