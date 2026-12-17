/**
 * What an instance's mark and its menu do (bitsmixer-chains.md 2.3, 2.4, 5.2): the update and
 * *Revert* (through the update dialog), *Keep it here*, *Use a copy here*, and *Add to library* and
 * *Push to library* with their cases. The cases are the shared pure rules (chain-lineage.ts); the
 * document changes go through the one commit step (open-chain.ts, `commitDefinition`); the library
 * through its page API (`getLibrary()`).
 */
import { createElement } from 'react';
import i18n from 'i18next';
import {
  CHAIN_NAME_MAX,
  isBuiltInChainId,
  type ChainDoc,
  type NodeDoc,
} from '@shared/format/bitsmixer/schema';
import { canonicalJson } from '@shared/format/bitsmixer/chains';
import {
  chainReadOf,
  chainRefOf,
  commitDefinition,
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
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import { opText, specOf } from '@shared/tools/bitsmixer/ops';
import {
  documentTabs,
  editVersion,
  isOpen,
  ownBases,
  pickedAt,
  refuse,
  shownChain,
  shownReadOnly,
  useOpenChain,
  tabInstancesOf,
  takeVersionFor,
  wireWords,
  type InstancePicker,
  type InstancePlace,
} from '@/bitsmixer/stores/open-chain';
import { builtInUses, nestedVersions, builtInVersions } from '@/bitsmixer/stores/builtin-versions';
import {
  librarySides,
  lineageOfVersion,
  readLibrary,
  useLibraryStore,
} from '@/bitsmixer/stores/library-store';
import { newChainCopy } from '@/bitsmixer/stores/chain-copy';
import { chainTitle } from '@shared/tools/bitsmixer/chain-texts';
import { getLibrary, type ReadableEntry, type WriteResult as LibraryWrite } from './index';
import { runChecks, failedWords, type ChecksResult } from './chain-checks';
import { ask } from '@shared/ui/dialog-system/ask';
import {
  AddList,
  ChecksFailing,
  ChecksRunning,
  UpdateDiff,
  shortHash,
  valueText,
  type AddRow,
} from './library-dialogs';

export function say(text: string, kind: 'info' | 'error' = 'info'): void {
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

/** The mark's actions that change an instance where it is (the update, *Revert*, a copy) */
const CHANGES_INSTANCE = new Set(['review', 'revert', 'copy']);

/**
 * The mark's actions a definition shown allows, for its node menu and its status popover alike: a
 * read-only one (a built-in chain's) offers none that changes an instance inside it
 */
export function allowedActions<T extends { key: string }>(
  actions: readonly T[],
  readOnly: boolean
): T[] {
  return readOnly ? actions.filter(a => !CHANGES_INSTANCE.has(a.key)) : [...actions];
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
  const copy = newChainCopy(node.definition);
  const uses = nestedVersions(node.definition, useChainsStore.getState().versions);
  takeFor(node.definition, copy, uses, pickInstance(nodeId));
}

// ---- Add to library and Push to library ---------------------------------------------------------

/** What the library's file of a chain holds: the chain with its card, and every chain it uses */
export function libraryContent(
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

/** The open definitions by place: each level's instance and chain id, never its hash */
function scopeOf(levels: readonly { instance: string | null; chain: ChainRef }[]): string {
  return JSON.stringify(levels.map(l => [l.instance, l.chain.id]));
}

/**
 * The instance an action names, on the tab and inside the definitions open when it was asked for.
 * An edit commits a new version of every open definition that holds it, so the scope is the levels'
 * path and chain ids: the picker still names the instance after the action's own commits
 */
function pickInstance(node: string): InstancePicker {
  const tab = useSheetsStore.getState().activeId;
  const levels = useOpenChain.getState().levels;
  const scope = scopeOf(levels);
  return (place, id) =>
    id === node &&
    (levels.length
      ? 'shown' in place &&
        useSheetsStore.getState().activeId === tab &&
        scopeOf(useOpenChain.getState().levels) === scope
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

/**
 * The user chains the roots hold, by id (an id's versions that changed separately are choices),
 * the newest of each id: built-in chains and the ids in `skip` (the roots') aren't listed
 */
function nestedChoices(
  roots: readonly ChainDoc[],
  pool: readonly ChainDoc[],
  skip: ReadonlySet<string> = new Set()
): ChainDoc[][] {
  const groups = new Map<string, ChainDoc[]>();
  for (const root of roots)
    for (const version of nestedVersions(root, pool)) {
      if (isBuiltInChainId(version.id) || skip.has(version.id)) continue;
      const group = groups.get(version.id) ?? [];
      if (!group.some(v => versionKey(v) === versionKey(version))) group.push(version);
      groups.set(version.id, group);
    }
  return [...groups.values()].map(group => {
    const newest = group.filter(v => !group.some(other => other.history.includes(v.hash)));
    return newest.length ? newest : group;
  });
}

export interface CheckProblem {
  /** The check couldn't run (the engine didn't load it, a row it can't check) */
  unavailable: boolean;
  line: string;
}

/** A version's checks as they came out: their result, or why they couldn't run */
export type ChecksOutcome = { result: ChecksResult } | { error: unknown };

/** A version's checks, run once: what they gave, never thrown */
export async function checksOutcome(
  version: ChainDoc,
  pool: readonly ChainDoc[],
  signal?: AbortSignal
): Promise<ChecksOutcome> {
  try {
    return { result: await runChecks(version, pool, signal) };
  } catch (error) {
    return { error };
  }
}

/** What fails or can't run in a version's checks, in words */
export function problemsOf(version: ChainDoc, outcome: ChecksOutcome): CheckProblem[] {
  const name = chainTitle(version);
  if ('error' in outcome)
    return [
      {
        unavailable: true,
        line: i18n.t(`${ADD}.checkLine`, { name, line: reasonOf(outcome.error) }),
      },
    ];
  return outcome.result.failing.map(f => ({
    unavailable: f.notChecked,
    line: i18n.t(`${ADD}.checkLine`, { name, line: failedWords(f) }),
  }));
}

/** The checks of each version to write, run together: what fails or can't run, in words */
export async function checkProblems(
  versions: readonly ChainDoc[],
  pool: readonly ChainDoc[],
  signal?: AbortSignal
): Promise<CheckProblem[]> {
  const results = await Promise.all(
    versions.map(async version => problemsOf(version, await checksOutcome(version, pool, signal)))
  );
  return results.flat();
}

/** The checks' question when some fail or couldn't run: true to add anyway */
export async function confirmChecks(
  problems: readonly CheckProblem[],
  name: string
): Promise<boolean> {
  if (!problems.length) return true;
  const failed = problems.filter(p => !p.unavailable).length;
  const unchecked = problems.length - failed;
  const question =
    failed && unchecked
      ? i18n.t(`${ADD}.checksMixed`, {
          failed: i18n.t(`${ADD}.failedCount`, { count: failed }),
          unchecked: i18n.t(`${ADD}.uncheckedCount`, { count: unchecked }),
        })
      : unchecked
        ? i18n.t(`${ADD}.checksUnavailable`)
        : i18n.t(`${ADD}.checks`, { count: failed });
  return !!(await ask({
    title: i18n.t(`${ADD}.checksTitle`, { name }),
    content: createElement(ChecksFailing, { question, lines: problems.map(p => p.line) }),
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
  const { bases, remembered } = useChainsStore.getState();
  const edited = commitDefinition(
    { versions: pool, bases, remembered },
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

/**
 * A write's outcome: the version written, or why it wasn't, `chosen` when that was the user's
 * answer (*Use that one*), not a failure
 */
export type WriteResult = { written: ChainDoc } | { reason: string; chosen?: boolean };

function copyName(
  version: ChainDoc,
  pool: readonly ChainDoc[],
  taken: ReadonlySet<string> = new Set()
): string {
  const names = new Set([
    ...taken,
    ...pool.map(v => v.card.name),
    ...(useLibraryStore.getState().entries ?? []).map(e => (e.ok ? e.chain.card.name : e.id)),
  ]);
  for (let n = 2; ; n++) {
    const suffix = i18n.t(`${ADD}.copySuffix`, { number: n });
    const name =
      [...version.card.name].slice(0, CHAIN_NAME_MAX - [...suffix].length).join('') + suffix;
    if (!names.has(name)) return name;
  }
}

/** *Keep both*'s copy of a version: a new id, the first free numbered name, no document flags */
function copyOf(version: ChainDoc, id: string, name: string): ChainDoc {
  return { ...withoutDocumentFlags(version), id, card: { ...version.card, name } };
}

/** The versions in `plan` that hold `version` directly, by name */
function holdersOf(version: ChainDoc, plan: readonly Planned[]): string {
  const key = versionKey(version);
  const names = plan
    .filter(p =>
      p.version.sheet.nodes.some(n => {
        const ref = chainRefOf(n);
        return !!ref && versionKey(ref) === key;
      })
    )
    .map(p => chainTitle(p.version));
  return [...new Set(names)].join(i18n.t('tools.bitsmixer.library.update.listSeparator'));
}

export async function addToLibrary(nodeId: string): Promise<void> {
  const node = instanceNode(nodeId);
  if (!node || isBuiltInChainId(node.definition.id)) return;
  const version = versionOf(node.definition) ?? node.definition;
  await addVersions([version], { document: { picked: pickInstance(nodeId) } });
}

/** *Add to library* from the picker's entry: the document's version, no instance picked */
export async function addChainToLibrary(ref: ChainRef): Promise<void> {
  if (isBuiltInChainId(ref.id)) return;
  const version = versionOf(ref);
  if (version) await addVersions([version], { document: {} });
}

/** Where an add's versions come from */
export type AddFrom =
  /**
   * The document's: a holder rewritten for a copy is committed in it, the instance picked (if any)
   * takes a copy, and a change of what's written meanwhile stops the add
   */
  | { document: { picked?: InstancePicker } }
  | { sheet: { versions: readonly ChainDoc[] } }
  /**
   * A file's (an import): every chain listed, the user ticking what goes; the document isn't
   * touched. `versions`: every version the file holds; `name`: the file's
   */
  | {
      file: {
        versions: readonly ChainDoc[];
        name: string;
        /** A line under the list: the file's chains this BinEye can't read */
        footer?: string;
      };
    };

/**
 * The add (2.4): each chain's case against the library, the list when it writes more than one or
 * one changed separately (always for a file), the both-changed choice, the checks of what's
 * written, then the writes, dependencies first. The library's answers are asked about as they come
 * (`writeOne`), and the toolbar says what was written
 */
export async function addVersions(roots: readonly ChainDoc[], from: AddFrom): Promise<void> {
  if (!roots.length) return;
  const inDocument = 'document' in from;
  const importing = 'file' in from;
  const picked = 'document' in from ? from.document.picked : undefined;
  const library = getLibrary();
  await readLibrary(library);
  const { entries, failed } = useLibraryStore.getState();
  if (failed !== null) return say(i18n.t(`${ADD}.libraryUnreadable`, { reason: failed }), 'error');
  const own = importing
    ? from.file.versions
    : 'sheet' in from
      ? from.sheet.versions
      : useChainsStore.getState().versions;
  const version = roots[0];
  const name = importing ? from.file.name : chainTitle(version);
  const pool = [...own, ...builtInVersions().values()];
  const sides = librarySides(entries);
  const planFor = (v: ChainDoc): Planned => {
    const entry = entries?.find(e => e.id === v.id);
    return {
      version: v,
      case: addCaseOf(v, sides?.get(v.id)),
      entry: entry?.ok ? entry : undefined,
    };
  };
  const rootGroups = groupById(roots).map(group => group.map(planFor));
  const root = rootGroups[0][0];
  if (inDocument && root.case === 'newerInLibrary') return say(i18n.t(`${ADD}.newer`, { name }));
  if (inDocument && root.case === 'unreadable') return say(unreadable(version), 'error');

  const rootIds = new Set(roots.map(v => v.id));
  const groups = [
    ...rootGroups,
    ...nestedChoices(roots, pool, rootIds).map(choices => choices.map(planFor)),
  ];
  // A file's rows the user ticked (by the row's key); the rows those hold go with them
  const ticked = new Set<string>();
  const rowOf = (p: Planned) =>
    versionKey(groups.find(g => g.includes(p))?.[0].version ?? p.version);
  const writes = (p: Planned) =>
    p.case === 'add' ||
    p.case === 'replace' ||
    p.case === 'bothChanged' ||
    (inDocument &&
      p === root &&
      p.case === 'same' &&
      !!p.entry &&
      presentationDiffers(version, p.entry.chain));
  const holdsOf = (v: ChainDoc) => new Set(nestedVersions(v, pool).map(n => n.id));
  const wanted = (p: Planned, plan: readonly Planned[]) => {
    if (!importing || ticked.has(rowOf(p))) return true;
    // Held by a ticked one: it goes with its holder, as a document's nested chain does
    return plan.some(h => h !== p && ticked.has(rowOf(h)) && holdsOf(h.version).has(p.version.id));
  };
  const willWriteIn = (plan: readonly Planned[]) => (p: Planned) => wanted(p, plan) && writes(p);
  const selections = new Map<string, string>();
  const choices = new Map<string, 'replace' | 'keepBoth'>();
  const needsList =
    importing || groups.slice(1).some(group => group.length > 1 || group.some(writes));
  const planOf = () =>
    groups.map(group => {
      const selected = selections.get(versionKey(group[0].version));
      return group.find(p => versionKey(p.version) === selected) ?? group[0];
    });
  const dependencies = (v: ChainDoc) => nestedVersions(v, pool).length;
  // A holder is written after its dependencies, with whatever copies were written for them; the
  // sort is stable, and a document's root holds more than any chain inside it, so it comes last
  const writeOrder = (plan: readonly Planned[]) =>
    [...plan].sort((a, b) => dependencies(a.version) - dependencies(b.version));
  // Each *Keep both*'s copy, its id and name fixed before the checks: they run on what's written
  const planned = new Map<string, ChainDoc>();
  const planCopies = (plan: readonly Planned[]) => {
    planned.clear();
    const names = new Set<string>();
    const scratch = [...pool];
    for (const p of writeOrder(plan)) {
      if (p.choice !== 'keepBoth' || !wanted(p, plan)) continue;
      const body = withCopiedUses(p.version, scratch, planned);
      const copy = copyOf(body, newChainId(), copyName(p.version, pool, names));
      names.add(copy.card.name);
      planned.set(versionKey(p.version), copy);
    }
  };
  /** The checks of every version to write, each as it will be written */
  const runAll = (plan: readonly Planned[], signal?: AbortSignal) => {
    const written = plan.filter(willWriteIn(plan));
    const scratch = [...pool];
    // Holders can change when a dependency takes a copy, so check those versions too
    const checked = plan
      .filter(
        p =>
          written.includes(p) ||
          (p.case === 'same' &&
            wanted(p, plan) &&
            nestedVersions(p.version, pool).some(v =>
              written.some(w => versionKey(w.version) === versionKey(v))
            ))
      )
      .map(p => {
        const body = withCopiedUses(p.version, scratch, planned);
        const copy = planned.get(versionKey(p.version));
        return copy ? copyOf(body, copy.id, copy.card.name) : body;
      });
    return checkProblems(checked, [...scratch, ...planned.values()], signal);
  };
  const choose = (plan: readonly Planned[]) => {
    for (const p of plan)
      if (p.case === 'bothChanged') p.choice = choices.get(versionKey(p.version));
  };

  let problems: CheckProblem[] = [];
  let plan: Planned[];
  // A failure of the checks' own run (not a check's): the add stops and says why. The work a
  // dialog runs reports its own failure this way and never rejects
  let runFailed: string | null = null;
  const checking = async (now: Planned[], signal: AbortSignal) => {
    try {
      planCopies(now);
      problems = await runAll(now, signal);
    } catch (error) {
      runFailed = reasonOf(error);
    }
  };
  if (needsList) {
    const all = groups.flat();
    const keys = new Map(groups.map(g => [g[0].version.id, versionKey(g[0].version)]));
    const rows: AddRow[] = groups.map(group => {
      const first = group[0];
      const key = versionKey(first.version);
      return {
        key,
        name: chainTitle(first.version),
        card: first.version.card,
        case: first.case,
        holder:
          first === root && !importing ? undefined : holdersOf(first.version, all) || undefined,
        ...(!importing
          ? {}
          : {
              tick: {
                // A chain that writes nothing (the library's is the same or newer) isn't ticked
                can: group.some(writes),
                holds: [...holdsOf(first.version)].flatMap(id => keys.get(id) ?? []),
              },
            }),
        ...(group.length > 1
          ? {
              versions: group.map(p => ({
                key: versionKey(p.version),
                label: i18n.t(`${ADD}.versionLabel`, {
                  name: chainTitle(p.version),
                  hash: shortHash(p.version.hash),
                }),
                case: p.case,
                holder: holdersOf(p.version, all),
              })),
            }
          : {}),
      };
    });
    if (importing) for (const r of rows) if (r.tick?.can) ticked.add(r.key);
    const listed = await ask({
      title: !importing
        ? i18n.t(`${ADD}.title`, { name })
        : i18n.t('tools.bitsmixer.library.importing.title', { name }),
      content: createElement(AddList, {
        rows,
        ...('file' in from
          ? { intro: i18n.t('tools.bitsmixer.library.importing.intro'), footer: from.file.footer }
          : {}),
        onVersion: (row: string, selected: string) => selections.set(row, selected),
        onChoice: (key: string, choice: 'replace' | 'keepBoth') => choices.set(key, choice),
        onTick: (key: string, on: boolean) => void (on ? ticked.add(key) : ticked.delete(key)),
      }),
      buttons: [
        {
          label: !importing
            ? i18n.t(`${ADD}.confirm`)
            : i18n.t('tools.bitsmixer.library.importing.confirm'),
          value: true,
        },
      ],
      cancel: i18n.t(`${ADD}.cancel`),
      // The list stays open while the checks run, its Cancel stopping them
      running: async signal => {
        const now = planOf();
        choose(now);
        if (now.some(willWriteIn(now))) await checking(now, signal);
      },
    });
    if (!listed) return;
    plan = planOf();
    choose(plan);
  } else {
    plan = planOf();
    if (!plan.some(willWriteIn(plan))) return say(i18n.t(`${ADD}.same`, { name }));
    // Both changed: the choice first, as the list asks it, then the checks on what's written
    if (root.case === 'bothChanged') {
      planCopies([{ ...root, choice: 'keepBoth' }]);
      const choice = await ask<'replace' | 'keepBoth'>({
        title: i18n.t(`${ADD}.bothTitle`, { name }),
        content: i18n.t(`${ADD}.both`, {
          copy: planned.get(versionKey(version))?.card.name ?? copyName(version, pool),
        }),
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
    // The checks run in a dialog of their own, its Cancel stopping them
    const checked = await ask({
      title: i18n.t(`${ADD}.title`, { name }),
      content: createElement(ChecksRunning),
      buttons: [{ label: i18n.t(`${ADD}.confirm`), value: true }],
      cancel: i18n.t(`${ADD}.cancel`),
      running: signal => checking(plan, signal),
      runAtOnce: true,
    });
    if (!checked) return;
  }
  if (runFailed) return say(i18n.t(`${ADD}.checksFailed`, { reason: runFailed }), 'error');
  const toWrite = plan.filter(willWriteIn(plan));
  if (!toWrite.length) return say(i18n.t(inDocument ? `${ADD}.same` : `${ADD}.nothing`, { name }));
  if (!(await confirmChecks(problems, name))) return;

  // What was checked is what's written: a change of a version the add writes, or of one that holds
  // it, stops the add, and so does the instance picked leaving the version it was picked at. Any
  // other change of the document doesn't, nor does a document flag of a version (not written). A
  // file's versions are the file's: nothing changes them
  const unchanged = (p: Planned) => {
    const now = versionOf(p.version);
    return (
      !!now &&
      canonicalJson(withoutDocumentFlags(now)) === canonicalJson(withoutDocumentFlags(p.version))
    );
  };
  if (inDocument && (!plan.every(unchanged) || (picked && !pickedAt(plan[0].version, picked))))
    return say(i18n.t(`${ADD}.changedMeanwhile`), 'error');

  const results: WriteResult[] = [];
  const copies = new Map<string, ChainDoc>();
  for (const p of writeOrder(plan)) {
    if (!wanted(p, plan)) continue;
    const documentRoot = inDocument && p === plan[0];
    // The dependencies' writes wait on the library: the instance picked may have moved meanwhile,
    // and the root's take would then name an instance that isn't at the version written
    if (documentRoot && picked && !pickedAt(p.version, picked)) {
      results.push({ reason: i18n.t(`${ADD}.changedMeanwhile`) });
      continue;
    }
    let body = withCopiedUses(p.version, pool, copies);
    if (documentRoot && body !== p.version) {
      const uses = nestedVersions(body, pool);
      if (!editVersion(p.version, () => body, uses)) {
        results.push({ reason: i18n.t(`${ADD}.holderRefused`, { name }) });
        continue;
      }
      body = versionOf(body) ?? body;
    }
    if (!toWrite.includes(p) && !(body !== p.version && p.case === 'same')) {
      if (p.case === 'unreadable') results.push({ reason: unreadable(p.version) });
      continue;
    }
    const instance = documentRoot ? picked : undefined;
    const copy = planned.get(versionKey(p.version));
    const result =
      p.choice === 'keepBoth'
        ? await keepBoth(body, pool, instance, copy && { id: copy.id, name: copy.card.name })
        : await writeOne(body, pool, p.entry?.revision ?? null, instance);
    results.push(result);
    if ('written' in result) {
      if (result.written.id !== body.id) copies.set(versionKey(p.version), result.written);
      pool.push(result.written);
    }
  }
  if (inDocument) ownBases(results.flatMap(r => ('written' in r ? [r.written] : [])));
  await readLibrary(library);
  const lines = results.map(r =>
    'written' in r ? i18n.t(`${ADD}.added`, { name: chainTitle(r.written) }) : r.reason
  );
  // *Use that one* is the user's choice, not a failure
  const hasFailure = results.some(r => 'reason' in r && !r.chosen);
  const presentationOnly =
    inDocument &&
    !results.some(r => 'reason' in r) &&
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

/** Versions grouped by chain id, in the order their ids first come: an id's versions are choices */
function groupById(versions: readonly ChainDoc[]): ChainDoc[][] {
  const groups = new Map<string, ChainDoc[]>();
  for (const v of versions) {
    const group = groups.get(v.id) ?? [];
    if (!group.some(x => versionKey(x) === versionKey(v))) group.push(v);
    groups.set(v.id, group);
  }
  return [...groups.values()];
}

export const pushToLibrary = addToLibrary;

/** Why the library refused a write (its content, or an entry it can't read there), in words */
export function writeFailure(
  r: Extract<LibraryWrite, { code: 'invalid' | 'unreadable' }>,
  name: string
): string {
  if (r.code === 'invalid') {
    const reason = typeof r.reason === 'string' ? r.reason : i18n.t(r.reason.key, r.reason.values);
    return i18n.t(`${ADD}.invalid`, { name, reason });
  }
  const reason = r.current.ok ? '' : i18n.t(r.current.reason.key, r.current.reason.values);
  return i18n.t(`${ADD}.unreadable`, { name, reason });
}

export async function writeOne(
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
    if (r.code !== 'changed') return { reason: writeFailure(r, name) };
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
      if (taken.moved) return { reason: i18n.t(`${ADD}.usedSource`, { name }), chosen: true };
    }
    return { reason: i18n.t(`${ADD}.keptSource`, { name }), chosen: true };
  }
}

/**
 * *Keep both*: the version written as a copy, the instance picked taking it. `planned`: the copy's
 * id and name as the add worked them out (and named them in its question). The library is read
 * again first: a name another window took meanwhile gives the next free one
 */
async function keepBoth(
  version: ChainDoc,
  pool: readonly ChainDoc[],
  picked?: InstancePicker,
  planned?: { id: string; name: string }
): Promise<WriteResult> {
  await readLibrary(getLibrary());
  const taken = new Set(
    (useLibraryStore.getState().entries ?? []).flatMap(e => (e.ok ? [e.chain.card.name] : []))
  );
  const name = planned && !taken.has(planned.name) ? planned.name : copyName(version, pool);
  const copy = copyOf(version, planned?.id ?? newChainId(), name);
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
 * A node of a version and its port or parameter, as the dialog words it: the node's title (as the
 * wires that drop name it), with the parameter's label, or the port's where the node has several
 */
export function endWords(
  version: ChainDoc,
  pool: readonly ChainDoc[],
  end: { node: string; port: string },
  kind: 'port' | 'param'
): string {
  const doc = version.sheet.nodes.find(n => n.id === end.node);
  if (!doc) return end.node;
  const node = nodeFromDoc(doc as NodeDoc, chainReadOf(pool));
  const title = nodeTitle(node) || end.node;
  let label: string | undefined;
  if (node.kind === 'chain') {
    const ports = [...portsOf(node.definition).values()].filter(p => p.side === 'out');
    label =
      kind === 'param'
        ? node.definition.params.find(p => p.id === end.port)?.name
        : ports.length > 1
          ? ports.find(p => p.port === end.port)?.name
          : undefined;
  } else if (node.kind === 'op') {
    const spec = specOf(node.op);
    if (spec && kind === 'param') label = opText(spec.id, `params.${end.port}.label`);
    else if (spec && spec.outputs.length > 1) label = opText(spec.id, `ports.${end.port}.label`);
  }
  return label ? i18n.t('tools.bitsmixer.library.update.end', { node: title, port: label }) : title;
}

/**
 * The update dialog (5.2), or *Revert* (the same, with the source's version): this document's
 * version against the source's, then *Update this node*, *Update all N uses* (every tab), *Cancel*.
 * With wires to drop, a button says how many it drops. From the picker's entry (`target` a
 * version), there's no node of its own: only *Update all N uses*
 */
export async function openUpdateDialog(
  target: string | ChainRef,
  mode: 'update' | 'revert'
): Promise<void> {
  const byVersion = typeof target !== 'string';
  const nodeId = byVersion ? '' : target;
  const node = byVersion ? undefined : instanceNode(target);
  const start = byVersion ? versionOf(target) : node?.definition;
  if (!start) return;
  const picked: InstancePicker = byVersion ? () => false : pickInstance(nodeId);
  if (!byVersion && shownReadOnly()) return refuse();
  const here = versionOf(start) ?? start;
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
    (k, id) => !byVersion && id === nodeId && (inside || tabs[k].id === activeId),
    diff.removedPorts
  );
  const allTabs = tabs.map(t => facts(t.nodes, t.edges, t.place));
  const all = instanceLosses(allTabs, (k, id) => isUse(tabs[k].nodes, id), diff.removedPorts);
  const usesOnTabs = tabInstancesOf(here).length;
  const several = byVersion ? usesOnTabs > 0 : !inside && usesOnTabs > 1;
  if (byVersion && !several) return;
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
      endOf: (version, end, kind) => endWords(version, versions, end, kind),
      checks: signal => runChecks(source, versions, signal),
    }),
    buttons: [
      ...(byVersion
        ? []
        : [
            {
              label: oneLabel,
              value: 'one' as const,
              ...(one.wires.length ? { color: 'danger' as const } : {}),
            },
          ]),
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
