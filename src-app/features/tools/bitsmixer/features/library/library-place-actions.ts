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
import { createElement } from 'react';
import i18n from 'i18next';
import { canonicalJson, chainLineage } from '@shared/format/bitsmixer/chains';
import { isBuiltInChainId, type ChainDoc, type NodeDoc } from '@shared/format/bitsmixer/schema';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  chainReadOf,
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
import {
  bringVersions,
  documentTabs,
  goTo,
  openAlone,
  wireWords,
} from '@/bitsmixer/stores/open-chain';
import { compareVersions, portsOf } from '@shared/tools/bitsmixer/chain-compare';
import { getLibrary, type ReadableEntry } from './index';
import { ask } from './ask';
import {
  checksOutcome,
  confirmChecks,
  endWords,
  libraryContent,
  problemsOf,
  say,
  writeFailure,
} from './library-actions';
import { UpdateDiff, valueText } from './library-dialogs';

const K = 'tools.bitsmixer.library.place';

const isEffectOp = (op: string) => specOf(op)?.purity === 'effect';

/** The versions a library chain's checks and writes find its nested ones in */
function poolOf(entry: { uses: readonly ChainDoc[] }): ChainDoc[] {
  return [...entry.uses, ...builtInVersions().values()];
}

/** What a card's write came to: written, the other window's card taken, or the draft kept */
export type CardWrite = 'written' | 'theirs' | 'kept';

/**
 * The card changed in the library: the same version, its presentation written (8.2). `from` is the
 * entry as it was when the edit began, so a write by another window meanwhile is met here. The card
 * goes on the chain as the library holds it when written: a newer version keeps its hash and
 * content, and gets this card. Each time the card there differs from the one the write began from,
 * the user chooses whose card stays; Cancel, or a failure, keeps the draft
 */
export async function writeCard(from: ReadableEntry, card: ChainDoc['card']): Promise<CardWrite> {
  const library = getLibrary();
  const name = chainTitle({ ...from.chain, card });
  const cardOf = (c: ChainDoc) => canonicalJson(c.card);
  let target: ReadableEntry = from;
  for (;;) {
    const version: ChainDoc = withoutDocumentFlags({ ...target.chain, card });
    let r;
    try {
      r = await library.write(from.id, { chain: version, uses: target.uses }, target.revision);
    } catch (error) {
      say(i18n.t(`${K}.cardFailed`, { name, reason: String(error) }), 'error');
      return 'kept';
    }
    if (r.ok) break;
    if (r.code === 'changed' && r.current?.ok) {
      const current = r.current;
      // The card there isn't the one this write began from (nor this one): whose card stays is
      // the user's choice, asked at each such change
      if (
        cardOf(current.chain) !== cardOf(target.chain) &&
        cardOf(current.chain) !== canonicalJson(card)
      ) {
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
          if (choice !== 'use') return 'kept';
          say(i18n.t(`${K}.cardKept`, { name: chainTitle(current.chain) }));
          return 'theirs';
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
    return 'kept';
  }
  await readLibrary(library);
  say(i18n.t(`${K}.cardWritten`, { name }));
  return 'written';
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

/** An update of an inner chain worked out on an outer chain as it is: what it writes and drops */
export interface UpdatePlan {
  /** The outer chain's new version, and the versions it holds now */
  outer: ChainDoc;
  versions: ChainDoc[];
  /** The wires that go with the inner version's removed ports, in words, from the commit itself */
  wires: string[];
  /** The values of removed parameters the commit took off the instances, in words */
  values: string[];
}

/**
 * The update worked out on `base`: the library's inner version in place of `used`, through the
 * edit step with its propagation, so every holder on the path gets a new version. What goes is
 * read from that same commit (its dropped wires, plain and converted; the values it took off),
 * each holder found by its version, never by its title. A string: why it can't be done
 */
export function planUpdate(
  base: ReadableEntry,
  used: ChainDoc,
  inner: ReadableEntry
): UpdatePlan | string {
  const name = chainTitle(base.chain);
  const byKey = new Map<string, ChainDoc>();
  for (const v of [base.chain, ...base.uses, ...inner.uses, inner.chain])
    byKey.set(versionKey(v), v);
  const versions = [...byKey.values()];
  let commit;
  try {
    commit = commitDefinition({ versions, bases: {}, remembered: new Map() }, used, inner.chain);
  } catch (error) {
    return i18n.t(`${K}.updateFailed`, { name, reason: String(error) });
  }
  const refusal = commitRefusal(commit, [], { isEffectOp });
  if (refusal)
    return i18n.t(`${K}.updateFailed`, { name, reason: i18n.t(refusal.key, refusal.values) });
  const outer = commit.moves.find(m => versionKey(m.from) === versionKey(base.chain))?.to;
  if (!outer) return i18n.t(`${K}.updateNothing`, { name, inner: chainTitle(inner.chain) });
  // Each holder as it was, by the key of the version that replaced it
  const before = new Map<string, ChainDoc>();
  for (const m of commit.moves) {
    const was = byKey.get(versionKey(m.from));
    if (was) before.set(versionKey(m.to), was);
  }
  const replaced = new Set(commit.moves.map(m => versionKey(m.from)));
  // The version a holder's node is an instance of, when the commit replaced that version
  const instanceOf = (holder: ChainDoc, node: string) => {
    const r = chainRefOf(holder.sheet.nodes.find(n => n.id === node));
    return r && replaced.has(versionKey(r)) ? byKey.get(versionKey(r)) : undefined;
  };
  const portNames = (version: ChainDoc) => {
    const names = new Map(
      [...portsOf(version).values()].map(p => [p.port, p.name] as [string, string])
    );
    for (const p of version.params) names.set(p.id, p.name);
    return names;
  };
  // A holder's nodes as its definition's sheet names them: its ports by their names, the rest by
  // their titles
  const read = chainReadOf(versions);
  const named = (holder: ChainDoc) =>
    holder.sheet.nodes.map(n =>
      n.type === 'chainInput' || n.type === 'chainOutput'
        ? ({ id: n.id, x: n.x, y: n.y, kind: n.type, raw: n } as BmUiNode)
        : nodeFromDoc(n as NodeDoc, read)
    );
  const wires = commit.dropped.flatMap(d => {
    const holder = before.get(versionKey(d.definition));
    if (!holder) return [];
    const ends = [d.from.node, d.to.node].filter(n => instanceOf(holder, n));
    const version = ends.length ? instanceOf(holder, ends[0]) : undefined;
    return [
      wireWords(
        named(holder),
        d,
        chainTitle(holder),
        version ? portNames(version) : new Map(),
        new Set(ends)
      ),
    ];
  });
  const values: string[] = [];
  for (const m of commit.moves) {
    const holder = byKey.get(versionKey(m.from));
    if (!holder) continue;
    for (const n of holder.sheet.nodes) {
      const was = (n as { params?: Record<string, unknown> }).params;
      const version = was && instanceOf(holder, n.id);
      if (!was || !version) continue;
      const after = m.to.sheet.nodes.find(x => x.id === n.id) as
        | { params?: Record<string, unknown> }
        | undefined;
      const now = after?.params ?? {};
      const names = portNames(version);
      for (const [param, value] of Object.entries(was))
        if (!(param in now))
          values.push(
            i18n.t('tools.bitsmixer.library.update.valueGoes', {
              value: `${names.get(param) ?? param} = ${valueText(value)}`,
              node: n.id,
              place: chainTitle(holder),
            })
          );
    }
  }
  return { outer, versions: [...commit.state.versions], wires, values };
}

/**
 * *Update it to the library's* (scenario 4): the inner chain's checks, run once, first; then the
 * update worked out (`planUpdate`), its comparison shown when it drops wires or values, and the
 * outer chain's new version written with its revision. When another window wrote the outer chain
 * meanwhile, the update is worked out again on it as it is now, with the library's inner chain as
 * it is now too. If the current outer chain uses an older inner version, the update asks about
 * that version. The library's entries for the chains between retain their versions
 */
export async function updateInner(entry: ReadableEntry, older: OlderInner): Promise<void> {
  let { inner } = older;
  let innerName = chainTitle(inner.chain);
  const name = chainTitle(entry.chain);
  let outcome = await checksOutcome(inner.chain, poolOf(inner));
  if (!(await confirmChecks(problemsOf(inner.chain, outcome), innerName))) return;
  const library = getLibrary();
  // The drops the user has agreed to: a plan worked out again asks only for new ones
  const agreed = new Set<string>();
  let base = entry;
  let used = older.used;
  for (;;) {
    const plan = planUpdate(base, used, inner);
    if (typeof plan === 'string') return say(plan, 'error');
    const lines = [...plan.wires, ...plan.values];
    if (lines.some(l => !agreed.has(l))) {
      const versions = plan.versions;
      const go = await ask<true>({
        title: i18n.t(`${K}.updateTitle`, { name, inner: innerName }),
        content: createElement(UpdateDiff, {
          here: used,
          // The version the outer chain holds, in the library
          hereTitle: i18n.t(`${K}.updateHere`, { name }),
          source: inner.chain,
          origin: 'library',
          diff: compareVersions(used, inner.chain),
          wires: plan.wires,
          values: plan.values,
          bothChanged: false,
          nameOf: ref =>
            chainTitle(versions.find(v => versionKey(v) === versionKey(ref)) ?? inner.chain),
          endOf: (version, at, kind) => endWords(version, versions, at, kind),
          // The checks that already ran, not a second run
          checks: () =>
            'error' in outcome
              ? Promise.reject(
                  outcome.error instanceof Error ? outcome.error : new Error(String(outcome.error))
                )
              : Promise.resolve(outcome.result),
        }),
        buttons: [
          {
            label: plan.wires.length
              ? i18n.t(`${K}.updateDrop`, { count: plan.wires.length })
              : i18n.t(`${K}.updateApply`),
            value: true,
            color: 'danger',
          },
        ],
        cancel: i18n.t(`${K}.cancel`),
      });
      if (!go) return;
      for (const l of lines) agreed.add(l);
    }
    const pool = [...plan.versions, ...builtInVersions().values()];
    let r;
    try {
      r = await library.write(entry.id, libraryContent(plan.outer, pool), base.revision);
    } catch (error) {
      return say(i18n.t(`${K}.updateFailed`, { name, reason: String(error) }), 'error');
    }
    if (r.ok) {
      await readLibrary(library);
      return say(i18n.t(`${K}.updated`, { name, inner: innerName }));
    }
    if (r.code !== 'changed') return say(writeFailure(r, name), 'error');
    await readLibrary(library);
    const current = r.current;
    if (!current) return say(i18n.t(`${K}.updateGone`, { name }), 'error');
    if (!current.ok)
      return say(writeFailure({ ok: false, code: 'unreadable', current }, name), 'error');
    // The inner chain as the library holds it now: another window may have written a newer
    // version meanwhile, which the update takes (its checks run first), so the version this began
    // from isn't written back over it
    const fresh = readableEntries().find(e => e.id === inner.id);
    if (fresh && fresh.chain.hash !== inner.chain.hash) {
      inner = fresh;
      innerName = chainTitle(inner.chain);
      outcome = await checksOutcome(inner.chain, poolOf(inner));
      if (!(await confirmChecks(problemsOf(inner.chain, outcome), innerName))) return;
    }
    // The outer chain as another window left it, still on the same inner version: worked out again
    if (nestedVersions(current.chain, current.uses).some(v => versionKey(v) === versionKey(used))) {
      base = current;
      continue;
    }
    const now = olderInners(current, [inner]).find(o => o.inner.id === inner.id);
    if (!now) return say(i18n.t(`${K}.updateDone`, { name, inner: innerName }));
    const again = await ask<true>({
      title: i18n.t(`${K}.updateChangedTitle`, { name }),
      content: i18n.t(`${K}.updateChangedQuestion`, { name, inner: innerName }),
      icon: 'prompt',
      buttons: [{ label: i18n.t(`${K}.updateApply`), value: true }],
      cancel: i18n.t(`${K}.cancel`),
    });
    if (!again) return;
    base = current;
    used = now.used;
  }
}

/** The document's chains of an id, for the library's place to say the document holds it */
export function documentHolds(id: string): boolean {
  return useChainsStore.getState().versions.some(v => v.id === id);
}

/** The library's readable entries now */
export function readableEntries(): ReadableEntry[] {
  return (useLibraryStore.getState().entries ?? []).flatMap(e => (e.ok ? [e] : []));
}
