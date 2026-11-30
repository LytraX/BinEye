/**
 * What an instance's mark and its menu do (bitsmixer-chains.md 2.3, 2.4, 5.2): the update and
 * *Revert* (through the update dialog), *Keep it here*, *Use a copy here*, and *Add to library* and
 * *Push to library* with their cases. The cases are the shared pure rules (chain-lineage.ts); the
 * document changes go through the one commit step (open-chain.ts, `commitDefinition`); the library
 * through its page API (`getLibrary()`).
 */
import { createElement } from 'react';
import i18n from 'i18next';
import { isBuiltInChainId, type ChainDoc } from '@shared/format/bitsmixer/schema';
import {
  copyChain,
  newChainId,
  versionKey,
  withoutKept,
  type ChainRef,
} from '@shared/tools/bitsmixer/chain-edit';
import {
  addCaseOf,
  presentationDiffers,
  type AddCase,
} from '@shared/tools/bitsmixer/chain-lineage';
import type { BmEdge, BmUiNode, ChainNode } from '@shared/tools/bitsmixer/projection/sheet';
import { compareVersions, instanceLosses, portsOf } from '@shared/tools/bitsmixer/chain-compare';
import { useChainsStore, versionOf } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import {
  documentTabs,
  editVersion,
  isOpen,
  ownBases,
  refuse,
  shownChain,
  tabInstancesOf,
  takeVersionFor,
  wireWords,
  type InstancePlace,
} from '@/bitsmixer/stores/open-chain';
import { builtInUses, nestedVersions, builtInVersions } from '@/bitsmixer/stores/builtin-versions';
import {
  librarySides,
  lineageOfVersion,
  readLibrary,
  useLibraryStore,
} from '@/bitsmixer/stores/library-store';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { getLibrary, type LibraryEntry, type ReadableEntry } from './index';
import { runChecks, failedWords } from './chain-checks';
import { ask } from './ask';
import { AddList, ChecksFailing, UpdateDiff, valueText, type AddRow } from './library-dialogs';

function say(text: string, kind: 'info' | 'error' = 'info'): void {
  useDocStore.getState().set({ message: { kind, text } });
}

/** A chain instance of the sheet shown */
export function instanceNode(nodeId: string): ChainNode | undefined {
  const n = useSheetStore.getState().nodes.find(x => x.id === nodeId);
  return n?.kind === 'chain' ? n : undefined;
}

/** The source's version of an instance, and the versions it holds, when it has a source */
export function sourceOf(
  version: ChainDoc
): { source: ChainDoc; uses: ChainDoc[]; origin: 'library' | 'builtIn' } | null {
  const lineage = lineageOfVersion(version);
  if (!lineage.source) return null;
  if (lineage.origin === 'builtIn')
    return { source: lineage.source, uses: builtInUses(lineage.source), origin: 'builtIn' };
  const side = librarySides(useLibraryStore.getState().entries)?.get(version.id);
  return { source: lineage.source, uses: [...(side?.uses ?? [])], origin: 'library' };
}

/**
 * A version of the document taken whole for the instances picked (an update, *Revert*, *Use that
 * one*): refused in words when the document can't take it
 */
export function takeFor(
  from: ChainRef,
  version: ChainDoc,
  uses: readonly ChainDoc[],
  picked: (place: InstancePlace, node: string) => boolean
): { moved: number; dropped: number } {
  const r = takeVersionFor(from, version, uses, picked);
  if (r.refusal) {
    say(i18n.t(r.refusal.key, r.refusal.values), 'error');
    if (isOpen()) refuse(r.refusal);
    return { moved: 0, dropped: 0 };
  }
  return { moved: r.moved, dropped: r.dropped.length };
}

/** *Keep it here*: the version keeps no "changed here" mark; a change to the document */
export function keepHere(nodeId: string): void {
  const node = instanceNode(nodeId);
  if (!node || isBuiltInChainId(node.definition.id)) return;
  const ref = { id: node.definition.id, hash: node.definition.hash };
  if (editVersion(ref, v => ({ ...v, keptHere: true }) as ChainDoc))
    say(i18n.t('tools.bitsmixer.library.kept', { name: chainTitle(node.definition) }));
}

/**
 * *Use a copy here* on an instance: it gets the chain under a new id, its name with " (copy)", its
 * lineage kept; the other instances keep the version they have
 */
export function copyInstance(nodeId: string): void {
  const node = instanceNode(nodeId);
  if (!node) return;
  const copy = copyChain(node.definition, newChainId());
  const uses = nestedVersions(node.definition, useChainsStore.getState().versions);
  const inside = isOpen();
  takeFor(node.definition, copy, uses, (place, id) =>
    inside ? 'shown' in place && id === nodeId : 'tab' in place && id === nodeId
  );
}

// ---- Add to library and Push to library ---------------------------------------------------------

/** What the library's file of a chain holds: the chain with its card, and every chain it uses */
function libraryContent(
  version: ChainDoc,
  pool: readonly ChainDoc[]
): { chain: ChainDoc; uses: ChainDoc[] } {
  return {
    chain: withoutKept(version),
    uses: nestedVersions(version, pool).map(withoutKept),
  };
}

interface Planned {
  version: ChainDoc;
  case: AddCase;
  /** For both changed: what the user chose */
  choice?: 'replace' | 'keepBoth';
  entry?: ReadableEntry;
}

/** The library's readable entry of a chain, as last read */
function entryOf(id: string): LibraryEntry | undefined {
  return useLibraryStore.getState().entries?.find(e => e.id === id);
}

/**
 * *Add to library* (and *Push to library*, the same from "changed here"): the chain, its card and
 * the user chains it holds go into the library, each by its case (2.4): added, replacing the
 * library's ancestor, nothing (the library's is newer, or the same), or asked (both changed:
 * *Replace the library's*, *Keep both*, *Cancel*). The checks run first. The same hash with another
 * presentation writes the library's presentation, with no new version (8.11)
 */
export async function addToLibrary(nodeId: string): Promise<void> {
  const node = instanceNode(nodeId);
  if (!node || isBuiltInChainId(node.definition.id)) return;
  const library = getLibrary();
  await readLibrary(library);
  const doc = useChainsStore.getState().versions;
  const version = versionOf(node.definition) ?? node.definition;
  const name = chainTitle(version);
  const pool = [...doc, ...builtInVersions().values()];
  const sides = librarySides(useLibraryStore.getState().entries) ?? new Map();

  // The chain and the user chains it holds, the chain first
  const users = [version, ...nestedVersions(version, doc).filter(v => !isBuiltInChainId(v.id))];
  const plan: Planned[] = users.map(v => {
    const e = entryOf(v.id);
    return {
      version: v,
      case: addCaseOf(v, sides.get(v.id)),
      ...(e?.ok ? { entry: e } : {}),
    };
  });
  const root = plan[0];

  // Nothing to add for the chain itself
  if (root.case === 'newerInLibrary')
    return say(i18n.t('tools.bitsmixer.library.add.newer', { name }));
  if (root.case === 'unreadable') {
    const e = entryOf(version.id);
    return say(
      i18n.t('tools.bitsmixer.library.add.unreadable', {
        name,
        reason: e && !e.ok ? i18n.t(e.reason.key, e.reason.values) : '',
      }),
      'error'
    );
  }
  const writes = plan.filter(
    p => p.case === 'add' || p.case === 'replace' || p.case === 'bothChanged'
  );
  if (root.case === 'same' && !writes.length) {
    // Push to library with only the presentation changed: the library's takes this one's
    if (root.entry && presentationDiffers(version, root.entry.chain)) {
      const r = await writeOne(version, pool, root.entry.revision, name);
      if (r) say(i18n.t('tools.bitsmixer.library.add.presentation', { name }));
      return;
    }
    return say(i18n.t('tools.bitsmixer.library.add.same', { name }));
  }

  // The checks run first; failing ones ask once
  try {
    const checks = await runChecks(version, doc);
    if (checks.failing.length) {
      const go = await ask({
        title: i18n.t('tools.bitsmixer.library.add.checksTitle', { name }),
        content: createElement(ChecksFailing, {
          question: i18n.t('tools.bitsmixer.library.add.checks', { count: checks.failing.length }),
          lines: checks.failing.map(failedWords),
        }),
        icon: 'warning',
        buttons: [{ label: i18n.t('tools.bitsmixer.library.add.addAnyway'), value: true }],
        cancel: i18n.t('tools.bitsmixer.library.add.cancel'),
      });
      if (!go) return;
    }
  } catch (error) {
    console.warn('BitsMixer: the checks could not run', error);
  }

  // Asked once: the list when it holds more than the chain, or the both-changed question
  const both = writes.filter(p => p.case === 'bothChanged');
  if (plan.length > 1 && writes.some(p => p !== root)) {
    const rows: AddRow[] = plan.map(p => ({
      key: versionKey(p.version),
      name: chainTitle(p.version),
      case: p.case,
      choice: p.case === 'bothChanged' ? 'replace' : undefined,
    }));
    const choices = new Map<string, 'replace' | 'keepBoth'>();
    for (const r of rows) if (r.choice) choices.set(r.key, r.choice);
    const go = await ask({
      title: i18n.t('tools.bitsmixer.library.add.title', { name }),
      content: createElement(AddList, {
        rows,
        onChoice: (key: string, choice: 'replace' | 'keepBoth') => choices.set(key, choice),
      }),
      buttons: [{ label: i18n.t('tools.bitsmixer.library.add.confirm'), value: true }],
      cancel: i18n.t('tools.bitsmixer.library.add.cancel'),
    });
    if (!go) return;
    for (const p of both) p.choice = choices.get(versionKey(p.version)) ?? 'replace';
  } else if (root.case === 'bothChanged') {
    const copy = i18n.t('tools.bitsmixer.library.add.copyName', { name });
    const choice = await ask<'replace' | 'keepBoth'>({
      title: i18n.t('tools.bitsmixer.library.add.bothTitle', { name }),
      content: i18n.t('tools.bitsmixer.library.add.both', { copy }),
      icon: 'prompt',
      buttons: [
        { label: i18n.t('tools.bitsmixer.library.add.replace'), value: 'replace' },
        { label: i18n.t('tools.bitsmixer.library.add.keepBoth'), value: 'keepBoth' },
      ],
      cancel: i18n.t('tools.bitsmixer.library.add.cancel'),
    });
    if (!choice) return;
    root.choice = choice;
  }

  // The chains it holds first, then the chain: a file stands alone either way (`uses`)
  let written = 0;
  // The chain's name in the library: its copy's, when it went in as one (Keep both)
  let shownName = name;
  for (const p of [...writes].reverse()) {
    const title = chainTitle(p.version);
    if (p.choice === 'keepBoth') {
      const copy = await keepBoth(p.version, pool, p === root ? nodeId : null);
      if (copy) written++;
      if (copy && p === root) shownName = chainTitle(copy);
      continue;
    }
    const ok = await writeOne(
      p.version,
      pool,
      p.case === 'add' ? null : (p.entry?.revision ?? null),
      title,
      p === root ? nodeId : null
    );
    if (ok) written++;
  }
  if (!written) return;
  // The versions written are the library's now: each is its own base again
  ownBases(writes.filter(p => p.choice !== 'keepBoth').map(p => p.version));
  await readLibrary(library);
  const more = written - (writes.includes(root) ? 1 : 0);
  say(
    more > 0
      ? i18n.t('tools.bitsmixer.library.add.addedMore', { name: shownName, count: more })
      : i18n.t('tools.bitsmixer.library.add.added', { name: shownName })
  );
}

/** *Push to library*: *Add to library* from "changed here" */
export const pushToLibrary = addToLibrary;

/**
 * One chain written, at the revision read (null: a chain the library doesn't have). Another
 * window's change in between asks (scenario 9): *Use that one*, *Keep both*, *Replace it with this
 * one*; a file that can't be read is said, and nothing is written. True when the library has it
 */
async function writeOne(
  version: ChainDoc,
  pool: readonly ChainDoc[],
  revision: string | null,
  name: string,
  nodeId: string | null = null
): Promise<boolean> {
  const library = getLibrary();
  let expect = revision;
  for (;;) {
    let r;
    try {
      r = await library.write(version.id, libraryContent(version, pool), expect);
    } catch (error) {
      say(
        i18n.t('tools.bitsmixer.library.add.failed', {
          error: error instanceof Error ? error.message : String(error),
        }),
        'error'
      );
      return false;
    }
    if (r.ok) return true;
    if (r.code === 'invalid') {
      const reason =
        typeof r.reason === 'string' ? r.reason : i18n.t(r.reason.key, r.reason.values);
      say(i18n.t('tools.bitsmixer.library.add.invalid', { name, reason }), 'error');
      return false;
    }
    if (r.code === 'unreadable') {
      const reason = r.current.ok ? '' : i18n.t(r.current.reason.key, r.current.reason.values);
      say(i18n.t('tools.bitsmixer.library.add.unreadable', { name, reason }), 'error');
      return false;
    }
    // Changed in another window since this one read it
    const current = r.current;
    if (!current) {
      const again = await ask({
        title: i18n.t('tools.bitsmixer.library.add.conflictTitle', { name }),
        content: i18n.t('tools.bitsmixer.library.add.conflictGone'),
        icon: 'prompt',
        buttons: [{ label: i18n.t('tools.bitsmixer.library.add.addAgain'), value: true }],
        cancel: i18n.t('tools.bitsmixer.library.add.cancel'),
      });
      if (!again) return false;
      expect = null;
      continue;
    }
    const choice = await ask<'use' | 'keepBoth' | 'replace'>({
      title: i18n.t('tools.bitsmixer.library.add.conflictTitle', { name }),
      content: i18n.t('tools.bitsmixer.library.add.conflict'),
      icon: 'prompt',
      buttons: [
        { label: i18n.t('tools.bitsmixer.library.add.replaceIt'), value: 'replace' },
        { label: i18n.t('tools.bitsmixer.library.add.keepBoth'), value: 'keepBoth' },
        { label: i18n.t('tools.bitsmixer.library.add.useThat'), value: 'use' },
      ],
      cancel: i18n.t('tools.bitsmixer.library.add.cancel'),
    });
    if (!choice) return false;
    if (choice === 'replace') {
      expect = current.revision ?? null;
      continue;
    }
    if (choice === 'keepBoth') return (await keepBoth(version, pool, nodeId)) !== null;
    // Use that one: the library's version, taken by every use of this one on the tabs
    if (!current.ok) return false;
    takeFor(version, current.chain, current.uses, place => 'tab' in place);
    return false;
  }
}

/**
 * *Keep both*: this version goes into the library under a new id, its name with "(2)", its lineage
 * kept for its history only; the chain's uses on the tabs take that copy, so they match the
 * library. The copy, or null when it wasn't written
 */
async function keepBoth(
  version: ChainDoc,
  pool: readonly ChainDoc[],
  nodeId: string | null
): Promise<ChainDoc | null> {
  const name = i18n.t('tools.bitsmixer.library.add.copyName', { name: version.card.name });
  const copy: ChainDoc = {
    ...withoutKept(version),
    id: newChainId(),
    card: { ...version.card, name: [...name].slice(0, 64).join('') },
  };
  const ok = await writeOne(copy, pool, null, chainTitle(copy));
  if (!ok) return null;
  if (nodeId !== null)
    takeFor(version, copy, nestedVersions(version, pool), place => 'tab' in place);
  return copy;
}

// ---- the update dialog's actions ----------------------------------------------------------------

/** The update or *Revert*: the instance (or every use on the tabs) takes the source's version */
export function applyUpdate(
  nodeId: string,
  from: ChainRef,
  source: ChainDoc,
  uses: readonly ChainDoc[],
  all: boolean
): void {
  const inside = isOpen();
  const r = takeFor(from, source, uses, (place, id) =>
    all
      ? 'tab' in place
      : inside
        ? 'shown' in place && id === nodeId
        : 'tab' in place && id === nodeId
  );
  // The wires that went are named in the message already (open-chain.ts)
  if (r.moved && !r.dropped)
    say(
      i18n.t('tools.bitsmixer.library.update.done', { name: chainTitle(source), count: r.moved })
    );
}

/**
 * The update dialog (5.2), or *Revert* (the same, with the source's version): this document's
 * version against the source's, then *Update this node*, *Update all N uses* (every tab), *Cancel*.
 * With wires to drop, a button says how many it drops
 */
export async function openUpdateDialog(nodeId: string, mode: 'update' | 'revert'): Promise<void> {
  const node = instanceNode(nodeId);
  if (!node) return;
  const here = versionOf(node.definition) ?? node.definition;
  const found = sourceOf(here);
  if (!found) return;
  const { source, uses, origin } = found;
  const diff = compareVersions(here, source);
  const inside = isOpen();
  const tabs = documentTabs();
  const activeId = useSheetsStore.getState().activeId;
  const key = versionKey(here);
  const facts = (nodes: readonly BmUiNode[], edges: readonly BmEdge[], place: string) => ({
    place,
    nodes: nodes.map(n => ({ id: n.id, ...(n.kind === 'chain' ? { params: n.params } : {}) })),
    edges,
  });
  const isUse = (nodes: readonly BmUiNode[], id: string) =>
    nodes.some(n => n.id === id && n.kind === 'chain' && versionKey(n.definition) === key);
  const shown = useSheetStore.getState();
  const level = shownChain();
  const shownPlace = level ? chainTitle(versionOf(level) ?? here) : '';
  const oneSheets = inside
    ? [facts(shown.nodes, shown.edges, shownPlace)]
    : tabs.map(t => facts(t.nodes, t.edges, t.place));
  const one = instanceLosses(
    oneSheets,
    (k, id) => id === nodeId && (inside || tabs[k].id === activeId),
    diff.removedPorts
  );
  const allTabs = tabs.map(t => facts(t.nodes, t.edges, t.place));
  const all = instanceLosses(allTabs, (k, id) => isUse(tabs[k].nodes, id), diff.removedPorts);
  const usesOnTabs = tabInstancesOf(here).length;
  const several = !inside && usesOnTabs > 1;
  const shownLosses = several ? all : one;

  // The words, as the toolbar's message says them after
  const ports = new Map([...portsOf(here).values()].map(p => [p.port, p.name] as [string, string]));
  for (const p of here.params) ports.set(p.id, p.name);
  const sheetNodes = (place: string) =>
    inside && place === shownPlace ? shown.nodes : (tabs.find(t => t.place === place)?.nodes ?? []);
  const wires = shownLosses.wires.map(w =>
    wireWords(sheetNodes(w.place), w.wire, w.place, ports, new Set([w.instance]))
  );
  const values = shownLosses.values.map(v =>
    i18n.t('tools.bitsmixer.library.update.valueGoes', {
      value: `${ports.get(v.param) ?? v.param} = ${valueText(v.value)}`,
      node: nodeTitle(sheetNodes(v.place).find(n => n.id === v.instance)),
      place: v.place,
    })
  );
  const names = new Map(
    [...useChainsStore.getState().versions, ...uses].map(v => [versionKey(v), chainTitle(v)])
  );
  const K = 'tools.bitsmixer.library.update';
  const revert = mode === 'revert';
  const oneLabel = one.wires.length
    ? i18n.t(revert ? `${K}.revertOneDrop` : `${K}.oneDrop`, { count: one.wires.length })
    : i18n.t(revert ? `${K}.revertOne` : `${K}.one`);
  const allLabel = all.wires.length
    ? i18n.t(revert ? `${K}.revertAllDrop` : `${K}.allDrop`, {
        count: all.wires.length,
        uses: usesOnTabs,
      })
    : i18n.t(revert ? `${K}.revertAll` : `${K}.all`, { uses: usesOnTabs });
  const versions = [...useChainsStore.getState().versions, ...uses];
  const name = chainTitle(here);
  const answer = await ask<'one' | 'all'>({
    title: revert ? i18n.t(`${K}.titleRevert.${origin}`, { name }) : i18n.t(`${K}.title`, { name }),
    content: createElement(UpdateDiff, {
      here,
      source,
      origin,
      diff,
      wires,
      values,
      bothChanged: lineageOfVersion(here).case === 'bothChanged',
      nameOf: ref => names.get(versionKey(ref)) ?? ref.id,
      checks: () => runChecks(source, versions),
    }),
    buttons: [
      { label: oneLabel, value: 'one', ...(one.wires.length ? { color: 'danger' as const } : {}) },
      ...(several
        ? [
            {
              label: allLabel,
              value: 'all' as const,
              ...(all.wires.length ? { color: 'danger' as const } : {}),
            },
          ]
        : []),
    ],
    cancel: i18n.t(`${K}.cancel`),
  });
  if (!answer) return;
  applyUpdate(nodeId, here, source, uses, answer === 'all');
}
