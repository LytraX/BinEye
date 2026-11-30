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
  chainRefOf,
  commitDefinition,
  copyChain,
  newChainId,
  versionKey,
  withoutDocumentFlags,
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
  shownReadOnly,
  useOpenChain,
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
import { getLibrary, type ReadableEntry } from './index';
import { runChecks, failedWords } from './chain-checks';
import { ask } from './ask';
import {
  AddList,
  ChecksFailing,
  UpdateDiff,
  shortHash,
  valueText,
  type AddRow,
} from './library-dialogs';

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
  takeFor(node.definition, copy, uses, pickInstance(nodeId));
}

// ---- Add to library and Push to library ---------------------------------------------------------

/** What the library's file of a chain holds: the chain with its card, and every chain it uses */
function libraryContent(
  version: ChainDoc,
  pool: readonly ChainDoc[]
): { chain: ChainDoc; uses: ChainDoc[] } {
  return {
    chain: withoutDocumentFlags(version),
    uses: nestedVersions(version, pool).map(withoutDocumentFlags),
  };
}

interface Planned {
  version: ChainDoc;
  case: AddCase;
  choice?: 'replace' | 'keepBoth';
  entry?: ReadableEntry;
}

type InstancePicker = (place: InstancePlace, node: string) => boolean;

function pickInstance(node: string): InstancePicker {
  const tab = useSheetsStore.getState().activeId;
  const levels = useOpenChain.getState().levels;
  return (place, id) =>
    id === node &&
    (levels.length
      ? 'shown' in place &&
        useSheetsStore.getState().activeId === tab &&
        useOpenChain.getState().levels === levels
      : 'tab' in place && place.tab === tab);
}

const ADD = 'tools.bitsmixer.library.add';

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function unreadable(version: ChainDoc): string {
  const entry = useLibraryStore.getState().entries?.find(e => e.id === version.id);
  return i18n.t(`${ADD}.unreadable`, {
    name: chainTitle(version),
    reason: entry && !entry.ok ? i18n.t(entry.reason.key, entry.reason.values) : '',
  });
}

function nestedChoices(root: ChainDoc, pool: readonly ChainDoc[]): ChainDoc[][] {
  const groups = new Map<string, ChainDoc[]>();
  for (const version of nestedVersions(root, pool)) {
    if (isBuiltInChainId(version.id)) continue;
    const group = groups.get(version.id) ?? [];
    group.push(version);
    groups.set(version.id, group);
  }
  return [...groups.values()].map(group => {
    const newest = group.filter(v => !group.some(other => other.history.includes(v.hash)));
    return newest.length ? newest : group;
  });
}

async function confirmChecks(
  writes: readonly Planned[],
  pool: readonly ChainDoc[],
  name: string
): Promise<boolean> {
  const results = await Promise.all(
    writes.map(async ({ version }) => {
      try {
        const result = await runChecks(version, pool);
        return result.failing.map(f => ({
          unavailable: f.notChecked,
          line: i18n.t(`${ADD}.checkLine`, { name: chainTitle(version), line: failedWords(f) }),
        }));
      } catch (error) {
        return [
          {
            unavailable: true,
            line: i18n.t(`${ADD}.checkLine`, { name: chainTitle(version), line: reasonOf(error) }),
          },
        ];
      }
    })
  );
  const problems = results.flat();
  if (!problems.length) return true;
  const failed = problems.filter(p => !p.unavailable).length;
  return !!(await ask({
    title: i18n.t(`${ADD}.checksTitle`, { name }),
    content: createElement(ChecksFailing, {
      question: problems.some(p => p.unavailable)
        ? i18n.t(`${ADD}.checksUnavailable`)
        : i18n.t(`${ADD}.checks`, { count: failed }),
      lines: problems.map(p => p.line),
    }),
    icon: 'warning',
    buttons: [{ label: i18n.t(`${ADD}.addAnyway`), value: true }],
    cancel: i18n.t(`${ADD}.cancel`),
  }));
}

/** Each file stands alone. A copied dependency must be named by every holder on its path. */
function withCopiedUses(
  version: ChainDoc,
  pool: ChainDoc[],
  copies: ReadonlyMap<string, ChainDoc>,
  rewritten = new Map<string, ChainDoc>()
): ChainDoc {
  if (!copies.size || isBuiltInChainId(version.id)) return version;
  const key = versionKey(version);
  const previous = rewritten.get(key);
  if (previous) return previous;
  const nodes = version.sheet.nodes.map(node => {
    const ref = chainRefOf(node);
    if (!ref) return node;
    const child = pool.find(v => versionKey(v) === versionKey(ref));
    if (!child) return node;
    const next = copies.get(versionKey(ref)) ?? withCopiedUses(child, pool, copies, rewritten);
    return child === next ? node : { ...node, chain: next.id, hash: next.hash };
  });
  if (nodes.every((node, i) => node === version.sheet.nodes[i])) {
    rewritten.set(key, version);
    return version;
  }
  const edited = commitDefinition(
    { versions: pool, bases: useChainsStore.getState().bases },
    version,
    {
      ...version,
      sheet: { ...version.sheet, nodes },
    },
    { propagate: false }
  ).version;
  if (!pool.some(v => versionKey(v) === versionKey(edited))) pool.push(edited);
  rewritten.set(key, edited);
  return edited;
}

type WriteResult = { written: ChainDoc } | { reason: string };

function copyName(version: ChainDoc, pool: readonly ChainDoc[]): string {
  const names = new Set([
    ...pool.map(v => v.card.name),
    ...(useLibraryStore.getState().entries ?? []).map(e => (e.ok ? e.chain.card.name : e.id)),
  ]);
  for (let n = 2; ; n++) {
    const suffix = i18n.t(`${ADD}.copySuffix`, { number: n });
    const name = [...version.card.name].slice(0, 64 - [...suffix].length).join('') + suffix;
    if (!names.has(name)) return name;
  }
}

export async function addToLibrary(nodeId: string): Promise<void> {
  const node = instanceNode(nodeId);
  if (!node || isBuiltInChainId(node.definition.id)) return;
  const picked = pickInstance(nodeId);
  const library = getLibrary();
  await readLibrary(library);
  const { entries, failed } = useLibraryStore.getState();
  if (failed !== null) return;
  const doc = useChainsStore.getState().versions;
  const version = versionOf(node.definition) ?? node.definition;
  const name = chainTitle(version);
  const pool = [...doc, ...builtInVersions().values()];
  const sides = librarySides(entries);
  const planFor = (v: ChainDoc): Planned => {
    const entry = entries?.find(e => e.id === v.id);
    return {
      version: v,
      case: addCaseOf(v, sides?.get(v.id)),
      entry: entry?.ok ? entry : undefined,
    };
  };
  const root = planFor(version);
  if (root.case === 'newerInLibrary') return say(i18n.t(`${ADD}.newer`, { name }));
  if (root.case === 'unreadable') return say(unreadable(version), 'error');

  const groups = [[root], ...nestedChoices(version, pool).map(choices => choices.map(planFor))];
  const willWrite = (p: Planned) =>
    p.case === 'add' ||
    p.case === 'replace' ||
    p.case === 'bothChanged' ||
    (p === root && p.case === 'same' && !!p.entry && presentationDiffers(version, p.entry.chain));
  const selections = new Map<string, string>();
  const choices = new Map<string, 'replace' | 'keepBoth'>();
  const needsList = groups.slice(1).some(group => group.length > 1 || group.some(willWrite));
  if (needsList) {
    const rows: AddRow[] = groups.map(group => {
      const first = group[0];
      const key = versionKey(first.version);
      return {
        key,
        name: chainTitle(first.version),
        case: first.case,
        holder: first === root ? undefined : name,
        ...(group.length > 1
          ? {
              versions: group.map(p => ({
                key: versionKey(p.version),
                hash: shortHash(p.version.hash),
                case: p.case,
              })),
            }
          : {}),
      };
    });
    if (
      !(await ask({
        title: i18n.t(`${ADD}.title`, { name }),
        content: createElement(AddList, {
          rows,
          onVersion: (row: string, selected: string) => selections.set(row, selected),
          onChoice: (key: string, choice: 'replace' | 'keepBoth') => choices.set(key, choice),
        }),
        buttons: [{ label: i18n.t(`${ADD}.confirm`), value: true }],
        cancel: i18n.t(`${ADD}.cancel`),
      }))
    )
      return;
  }
  const plan = groups.map(group => {
    const selected = selections.get(versionKey(group[0].version));
    return group.find(p => versionKey(p.version) === selected) ?? group[0];
  });
  const writes = plan.filter(willWrite);
  if (!writes.length) return say(i18n.t(`${ADD}.same`, { name }));

  // Holders can change when a dependency takes a copy, so check those versions too.
  const checking = plan.filter(
    p =>
      writes.includes(p) ||
      (p.case === 'same' &&
        nestedVersions(p.version, pool).some(v =>
          writes.some(w => versionKey(w.version) === versionKey(v))
        ))
  );
  if (!(await confirmChecks(checking, pool, name))) return;

  if (needsList) {
    for (const p of plan)
      if (p.case === 'bothChanged') p.choice = choices.get(versionKey(p.version));
  } else if (root.case === 'bothChanged') {
    const choice = await ask<'replace' | 'keepBoth'>({
      title: i18n.t(`${ADD}.bothTitle`, { name }),
      content: i18n.t(`${ADD}.both`, { copy: copyName(version, pool) }),
      icon: 'prompt',
      buttons: [
        { label: i18n.t(`${ADD}.replace`), value: 'replace' },
        { label: i18n.t(`${ADD}.keepBoth`), value: 'keepBoth' },
      ],
      cancel: i18n.t(`${ADD}.cancel`),
    });
    if (!choice) return;
    root.choice = choice;
  }

  const results: WriteResult[] = [];
  const copies = new Map<string, ChainDoc>();
  const dependencies = (v: ChainDoc) => nestedVersions(v, pool).length;
  // A holder is written after its dependencies, with whatever copies were written for them.
  const ordered = [...plan.slice(1)].sort(
    (a, b) => dependencies(a.version) - dependencies(b.version)
  );
  for (const p of [...ordered, root]) {
    let body = withCopiedUses(p.version, pool, copies);
    if (p === root && body !== p.version) {
      const uses = nestedVersions(body, pool);
      if (!editVersion(p.version, () => body, uses)) {
        results.push({ reason: i18n.t(`${ADD}.holderRefused`, { name }) });
        continue;
      }
      body = versionOf(body) ?? body;
    }
    if (!writes.includes(p) && !(body !== p.version && p.case === 'same')) {
      if (p.case === 'unreadable') results.push({ reason: unreadable(p.version) });
      continue;
    }
    const instance = p === root ? picked : undefined;
    const result =
      p.choice === 'keepBoth'
        ? await keepBoth(body, pool, instance)
        : await writeOne(body, pool, p.entry?.revision ?? null, instance);
    results.push(result);
    if ('written' in result) {
      if (result.written.id !== body.id) copies.set(versionKey(p.version), result.written);
      pool.push(result.written);
    }
  }
  ownBases(results.flatMap(r => ('written' in r ? [r.written] : [])));
  await readLibrary(library);
  const lines = results.map(r =>
    'written' in r ? i18n.t(`${ADD}.added`, { name: chainTitle(r.written) }) : r.reason
  );
  const hasFailure = results.some(r => 'reason' in r);
  const presentationOnly =
    !hasFailure &&
    results.length === 1 &&
    root.case === 'same' &&
    !copies.size &&
    'written' in results[0] &&
    results[0].written.hash === version.hash;
  say(
    presentationOnly ? i18n.t(`${ADD}.presentation`, { name }) : lines.join(' '),
    hasFailure ? 'error' : 'info'
  );
}

export const pushToLibrary = addToLibrary;

async function writeOne(
  version: ChainDoc,
  pool: readonly ChainDoc[],
  revision: string | null,
  picked?: InstancePicker
): Promise<WriteResult> {
  const library = getLibrary();
  const name = chainTitle(version);
  const cancelled = { reason: i18n.t(`${ADD}.writeCancelled`, { name }) };
  let expect = revision;
  for (;;) {
    let r;
    try {
      r = await library.write(version.id, libraryContent(version, pool), expect);
    } catch (error) {
      return { reason: i18n.t(`${ADD}.invalid`, { name, reason: reasonOf(error) }) };
    }
    if (r.ok) return { written: version };
    if (r.code === 'invalid') {
      const reason =
        typeof r.reason === 'string' ? r.reason : i18n.t(r.reason.key, r.reason.values);
      return { reason: i18n.t(`${ADD}.invalid`, { name, reason }) };
    }
    if (r.code === 'unreadable') {
      const reason = r.current.ok ? '' : i18n.t(r.current.reason.key, r.current.reason.values);
      return { reason: i18n.t(`${ADD}.unreadable`, { name, reason }) };
    }
    const current = r.current;
    if (!current) {
      const again = await ask({
        title: i18n.t(`${ADD}.conflictTitle`, { name }),
        content: i18n.t(`${ADD}.conflictGone`),
        icon: 'prompt',
        buttons: [{ label: i18n.t(`${ADD}.addAgain`), value: true }],
        cancel: i18n.t(`${ADD}.cancel`),
      });
      if (!again) return cancelled;
      expect = null;
      continue;
    }
    const choice = await ask<'use' | 'keepBoth' | 'replace'>({
      title: i18n.t(`${ADD}.conflictTitle`, { name }),
      content: i18n.t(`${ADD}.conflict`),
      icon: 'prompt',
      buttons: [
        { label: i18n.t(`${ADD}.replaceIt`), value: 'replace' },
        { label: i18n.t(`${ADD}.keepBoth`), value: 'keepBoth' },
        { label: i18n.t(`${ADD}.useThat`), value: 'use' },
      ],
      cancel: i18n.t(`${ADD}.cancel`),
    });
    if (!choice) return cancelled;
    if (choice === 'replace') {
      expect = current.revision ?? null;
      continue;
    }
    if (choice === 'keepBoth') return keepBoth(version, pool, picked);
    if (picked && current.ok) {
      const taken = takeFor(version, current.chain, current.uses, picked);
      if (taken.moved) return { reason: i18n.t(`${ADD}.usedSource`, { name }) };
    }
    return { reason: i18n.t(`${ADD}.keptSource`, { name }) };
  }
}

async function keepBoth(
  version: ChainDoc,
  pool: readonly ChainDoc[],
  picked?: InstancePicker
): Promise<WriteResult> {
  await readLibrary(getLibrary());
  const copy: ChainDoc = {
    ...withoutDocumentFlags(version),
    id: newChainId(),
    card: { ...version.card, name: copyName(version, pool) },
  };
  const result = await writeOne(copy, pool, null);
  if ('written' in result && picked)
    takeFor(version, result.written, nestedVersions(version, pool), picked);
  return result;
}

// ---- the update dialog's actions ----------------------------------------------------------------

/** The update or *Revert*: the instance (or every use on the tabs) takes the source's version */
export function applyUpdate(
  nodeId: string,
  from: ChainRef,
  source: ChainDoc,
  uses: readonly ChainDoc[],
  all: boolean,
  picked = pickInstance(nodeId)
): void {
  const r = takeFor(from, source, uses, all ? place => 'tab' in place : picked);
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
  const picked = pickInstance(nodeId);
  if (shownReadOnly()) return refuse();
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
      checks: signal => runChecks(source, versions, signal),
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
  applyUpdate(nodeId, here, source, uses, answer === 'all', picked);
}
