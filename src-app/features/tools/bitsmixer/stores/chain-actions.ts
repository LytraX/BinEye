import { nameHistoryEdit } from './history-hint';
/**
 * The page's chain actions that aren't a sheet's own edit (bitsmixer-chains.md 1.2, 1.5, 1.6):
 * Collapse and Expand (computed by `collapse.ts`, applied here), promoted parameters, and the
 * chain's card, order and pair. Every change of a definition goes through the one edit step
 * (`commitDefinition`, by open-chain.ts), and every refusal is said in words with nothing changed.
 */
import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import { canonicalJson } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, InlineDataDoc, SourceDoc } from '@shared/format/bitsmixer/schema';
import { CHAIN_NAME_MAX, isBuiltInChainId, isEmbedded } from '@shared/format/bitsmixer/schema';
import { REPORT_IMAGE_MAX, sourceReferences } from '@shared/format/bitsmixer/source-references';
import {
  chainReadOf,
  chainRefusal,
  commitDefinition,
  newChainId,
  nextParamId,
  type ChainRef,
} from '@shared/tools/bitsmixer/chain-edit';
import type { BmUiNode, OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { isEffectOp, specOf } from '@shared/tools/bitsmixer/ops';
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { typeWords } from '@shared/tools/bitsmixer/type-words';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';
import {
  heldSource,
  isUnread,
  sourceForChain,
  useSourceStore,
  type SourceRuntime,
} from './source-store';
import {
  collapseEnv,
  newDefinition as sharedDefinition,
  measuredSources,
  type HeldSource,
} from '@shared/tools/bitsmixer/edit/collapse-env';
import { nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { inlineRuntime } from './inline-source';
import { useChainsStore, versionOf } from './chains';
import { definitionSheet } from '@shared/tools/bitsmixer/edit/chain-sheet';
import { useDocStore, type DocState } from './doc-store';
import {
  applyQuietly,
  commitPendingTyping,
  commitShownNow,
  documentTabs,
  editShown,
  editShownWith,
  editVersion,
  bringVersions,
  goTo,
  isOpen,
  openAlone,
  openInstance,
  refuse,
  settle,
  shownChain,
  shownLocalIds,
  shownReadOnly,
  useOpenChain,
} from './open-chain';
import {
  collapseAllIds,
  collapseSelection,
  expandInstance,
  type Collapsed,
  type CollapseSheet,
} from '@shared/tools/bitsmixer/edit/collapse';
import { newChainCopy } from './chain-copy';
import { expandEnvOf } from './expand-env';

let said: DocState['message'] = null;

/** A refusal said in the toolbar's message, and on the bar's line inside a definition */
export function sayRefused(words: string): void {
  said = { kind: 'error', text: words };
  useDocStore.getState().set({ message: said });
  if (isOpen()) refuse();
}

/** A chain was made: a refusal said before it holds no more */
function takeBackRefusal(): void {
  const store = useDocStore.getState();
  if (said && store.message === said) store.set({ message: null });
  said = null;
}

function wordsOf(r: { key: string; values: Record<string, string | number> }): string {
  return i18n.t(r.key as TranslationKey, r.values);
}

/** The next "Chain N" no chain of the document is named */
function newChainName(): string {
  const names = new Set(useChainsStore.getState().versions.map(v => v.card.name));
  let n = 1;
  while (names.has(i18n.t('tools.bitsmixer.collapse.name', { n }))) n++;
  return i18n.t('tools.bitsmixer.collapse.name', { n });
}

/** The nodes of the shown definition a promoted parameter targets, with the parameter's name */
function promotedTargets(): Map<string, string> {
  const shown = shownChain();
  const version = shown && versionOf(shown);
  const map = new Map<string, string>();
  for (const p of version?.params ?? []) for (const t of p.targets) map.set(t.node, p.name);
  return map;
}

/** A new chain's first version from its sheet (collapse-env.ts), its sources the store's */
export function newDefinition(
  inner: CollapseSheet,
  name: string,
  sources: Readonly<
    Record<string, (Pick<SourceRuntime, 'ref'> & Partial<Pick<SourceRuntime, 'value'>>) | undefined>
  > = useSourceStore.getState().sources,
  localIds: ReadonlyMap<string, string> = new Map(),
  id: string = newChainId()
): ChainDoc {
  return sharedDefinition(
    inner,
    name,
    source => {
      const held = sources[source];
      return held && sourceForChain(held);
    },
    localIds,
    id
  );
}

interface CollapseOptions {
  /** The nodes are of the definition shown, whose sources have ids of its own */
  inDefinition: boolean;
  /** They stay on their sheet, so what the definition shows of them can stay too */
  copy?: boolean;
  name: string;
  useMeasuredBounds?: boolean;
  wholeSheet?: boolean;
}

/** Nodes to become a chain, or to be copied into one */
export interface ChainPlan {
  sheet: CollapseSheet;
  ids: readonly string[];
  options: CollapseOptions;
}

/** The sources as the chain keeps them, by the sheet's ids: those that had to be read for it */
export type ChainValues = ReadonlyMap<string, SourceDoc>;

type Measures = ReturnType<typeof measuredSources>;
/** The values, or only their sizes */
type Values = ChainValues | Measures;

/** How the plan's nodes see the document's sources */
function sourcesFor({ sheet, ids }: ChainPlan, values: Values) {
  const { sources } = useSourceStore.getState();
  const nodes = sheet.nodes.filter(n => ids.includes(n.id));
  const pictures = new Set<string>();
  const others = new Set<string>();
  // Whether a list can be an instance's own value depends on its lines
  const lists = new Set<string>();
  for (const node of nodes) {
    for (const { kind, source } of sourceReferences(node))
      (kind === 'monitor.report' ? pictures : others).add(source);
    if (node.kind === 'input.list' && node.source !== null) lists.add(node.source);
  }
  return (id: string): HeldSource | undefined => {
    const source = sources[id];
    if (!source) return undefined;
    if (!('measured' in values)) {
      const read = values.get(id);
      return read ? { ref: read } : heldSource(source);
    }
    const held = heldSource(source);
    if (lists.has(id) && !isUnread(source)) return held;
    const max = pictures.has(id) && !others.has(id) ? REPORT_IMAGE_MAX : undefined;
    return values.measured(held, source.size, max);
  };
}

/** The nodes as a new chain, or why they can't be one, in words */
function tryCollapse(
  plan: ChainPlan,
  values: Values = new Map()
): { refused: string } | (Collapsed & { nextId: number }) {
  const { sheet, ids, options } = plan;
  const { inDefinition, copy = false, name, useMeasuredBounds = false, wholeSheet } = options;
  const localIds = inDefinition ? shownLocalIds() : new Map<string, string>();
  const taken = new Set(sheet.nodes.map(n => n.id));
  let nextId = useSheetStore.getState().nextId;
  while (taken.has(`n${nextId}`)) nextId++;
  const result = collapseSelection(
    sheet,
    ids,
    collapseEnv({
      instanceId: `n${nextId}`,
      name,
      sourceOf: sourcesFor(plan, values),
      localIds,
      promoted: inDefinition && !copy ? promotedTargets() : undefined,
      typeWords: type => typeWords(asTr(i18n.t.bind(i18n)), type),
      nodeTitle,
      wholeSheet,
      measured: node => {
        const element =
          useMeasuredBounds && typeof document !== 'undefined'
            ? document.getElementById(`calc-node-${node.id}`)
            : null;
        return element?.offsetWidth && element.offsetHeight
          ? { width: element.offsetWidth, height: element.offsetHeight }
          : null;
      },
    })
  );
  if ('refusal' in result) return { refused: wordsOf(result.refusal) };
  const { sources } = useSourceStore.getState();
  for (const node of sheet.nodes)
    if (result.moved.includes(node.id) && nodeSources(node).some(id => isGone(sources[id])))
      return { refused: unreadableWords(node) };
  const own = chainRefusal(result.definition, useChainsStore.getState().versions, {
    isEffectOp,
    sizeOf: 'sizeOf' in values ? values.sizeOf : undefined,
    titleOf: id => {
      const node = sheet.nodes.find(n => n.id === id);
      return node && nodeTitle(node);
    },
  });
  if (own) return { refused: wordsOf(own) };
  return { ...result, nextId: nextId + 1 };
}

/** A value of the document that isn't in it any more */
const isGone = (source: SourceRuntime | undefined) =>
  !!source && isEmbedded(source.ref) && !source.value;

export const unreadableWords = (node: BmUiNode): string =>
  i18n.t('tools.bitsmixer.collapse.refused.unreadable', { node: nodeTitle(node) });

/** Why no chain can be made of them, but for a value that can't be read; null: one can */
export function chainRefused(plan: ChainPlan): string | null {
  const result = tryCollapse(plan, measuredSources());
  return 'refused' in result ? result.refused : null;
}

/** What tells whether two chains made of a sheet's nodes compute the same with the same wires */
export function chainAnswer(plan: ChainPlan, values: ChainValues): unknown {
  const result = tryCollapse(plan, values);
  if ('refused' in result) return result;
  const { definition, instance, moved, outer } = result;
  const wires = outer.edges.flatMap(({ from, to }) =>
    from.node === instance.id || to.node === instance.id
      ? canonicalJson([from, to].map(end => (end.node === instance.id ? end.port : end)))
      : []
  );
  return { hash: definition.hash, moved, wires: wires.sort() };
}

/** `tryCollapse`, its refusal said; what is too large already is refused before it's converted */
function prepareCollapse(plan: ChainPlan, values?: ChainValues) {
  const refused = chainRefused(plan);
  const result = refused === null ? tryCollapse(plan, values) : { refused };
  if (!('refused' in result)) return result;
  sayRefused(result.refused);
  return null;
}

/** Why these nodes of the shown sheet can't become a chain, nor be copied into one; null: they can */
export function collapseRefused(ids: readonly string[]): {
  collapse: string | null;
  copy: string | null;
} {
  const sheet = useSheetStore.getState();
  const { levels } = useOpenChain.getState();
  const of = [
    ...[sheet.nodes, sheet.edges, sheet.frames, levels, i18n.language],
    ...[useSourceStore.getState().sources, useChainsStore.getState().versions, ...ids],
  ];
  if (lastRefused?.of.length === of.length && of.every((one, k) => one === lastRefused?.of[k]))
    return lastRefused.is;
  const inDefinition = isOpen();
  const refused = (copy: boolean) =>
    chainRefused({ sheet, ids, options: { inDefinition, copy, name: newChainName() } });
  const copy = refused(true);
  const is = { copy, collapse: inDefinition ? refused(false) : copy };
  lastRefused = { of, is };
  return is;
}

/** The bar and a menu ask for the same nodes, one after the other */
let lastRefused: { of: readonly unknown[]; is: Record<'collapse' | 'copy', string | null> } | null =
  null;

/** These nodes of the shown sheet, to go into a chain */
export const collapsePlan = (ids: readonly string[]): ChainPlan => ({
  sheet: useSheetStore.getState(),
  ids,
  options: { inDefinition: isOpen(), name: newChainName(), useMeasuredBounds: true },
});

/** Move the selection into a new definition and open its instance for editing. */
export function collapse(
  ids: readonly string[] = useSheetStore.getState().selected,
  values?: ChainValues
): boolean {
  if (shownReadOnly()) {
    refuse();
    return false;
  }
  commitPendingTyping();
  const store = useSheetStore.getState();
  const result = prepareCollapse(collapsePlan(ids), values);
  if (!result) return false;
  nameHistoryEdit('collapse');
  const chains = useChainsStore.getState();
  const before = { versions: chains.versions, bases: chains.bases };
  const commit = commitDefinition(chains, null, result.definition);
  chains.setVersions(commit.state);
  const moved = new Set(result.moved);
  const next = {
    nodes: result.outer.nodes,
    edges: result.outer.edges,
    frames: result.outer.frames,
    selected: [result.instance.id],
    zStack: [...store.zStack.filter(id => !moved.has(id)), result.instance.id],
    nextId: result.nextId,
  };
  if (isOpen()) {
    // The definition shown gets a new version holding the instance (the history rule); refused
    // (nesting past 16), the sheet is back and the new chain goes
    applyQuietly(() => useSheetStore.setState(next));
    if (!commitShownNow()) {
      useChainsStore.setState({
        versions: [...before.versions],
        bases: { ...before.bases },
        revision: useChainsStore.getState().revision + 1,
      });
      return false;
    }
  } else {
    useSheetStore.setState(next);
    dropMovedSources(store.nodes.filter(n => moved.has(n.id)));
    settle();
  }
  openInstance(result.instance.id, undefined, omittedOutputText(result.omitted));
  takeBackRefusal();
  return true;
}

/** *Collapse all into a chain* (a tab's menu): every node of the sheet but its File nodes */
export function collapseAll(values?: ChainValues): boolean {
  const store = useSheetStore.getState();
  return collapse(collapseAllIds(store), values);
}

function omittedOutputText(ports: readonly string[]): string | undefined {
  return ports.length
    ? i18n.t('tools.bitsmixer.collapse.omittedOutputs', { ports: ports.join(', ') })
    : undefined;
}

/** A sheet's copy uses the same boundary inference and leaves the document graph alone. */
export function sheetPlan(tabId: string): ChainPlan | null {
  const tab = documentTabs().find(s => s.id === tabId);
  if (!tab) return null;
  const sheet = { nodes: [...tab.nodes], edges: [...tab.edges], frames: tab.frames };
  const name = [...tab.place].slice(0, CHAIN_NAME_MAX).join('').trim() || newChainName();
  const options: CollapseOptions = {
    inDefinition: false,
    copy: true,
    name,
    wholeSheet: true,
    useMeasuredBounds: !isOpen() && useSheetsStore.getState().activeId === tabId,
  };
  return { sheet, ids: collapseAllIds(sheet), options };
}

/** These nodes of the shown sheet, or of the definition shown, to be copied into a chain */
export function selectionPlan(ids: readonly string[]): ChainPlan {
  commitPendingTyping();
  const plan = collapsePlan(ids);
  return { ...plan, options: { ...plan.options, copy: true } };
}

/** The plan's nodes copied into a chain; null without one, or for a refusal, which is said */
export function copiedChain(
  plan: ChainPlan | null,
  onOmitted?: (text: string) => void,
  values?: ChainValues
): ChainDoc | null {
  const result = plan && prepareCollapse(plan, values);
  if (!result) return null;
  const note = omittedOutputText(result.omitted);
  if (note) onOmitted?.(note);
  takeBackRefusal();
  return result.definition;
}

/** Open a duplicate under its own id, with the versions its definition uses. */
export function duplicateChain(version: ChainDoc, uses: readonly ChainDoc[] = []): boolean {
  nameHistoryEdit('duplicateChain', version.card.name);
  commitPendingTyping();
  const copy = newChainCopy(version);
  goTo(0);
  if (!bringVersions(copy, uses)) return false;
  return openAlone(copy);
}

/** The document's sources the moved Inputs read, now that no sheet reads them, go */
function dropMovedSources(moved: readonly BmUiNode[]): void {
  const sheets = [
    useSheetStore.getState().nodes,
    ...Object.values(useSheetsStore.getState().held).map(h => h.nodes),
    ...useOpenChain.getState().above.map(h => h.nodes),
  ];
  const store = useSourceStore.getState();
  for (const id of new Set(moved.flatMap(nodeSources))) {
    const read = sheets.some(nodes => nodes.some(node => nodeSources(node).includes(id)));
    if (!read && store.sources[id]) store.remove(id);
  }
}

/** A source of the document (or of the definition shown), under a new id, as `ref` holds it */
function putSourceRef(ref: Omit<InlineDataDoc, 'id'>): string {
  const store = useSourceStore.getState();
  const id = store.newId();
  const own = { ...ref, id } as InlineDataDoc;
  store.put(id, inlineRuntime(own));
  return id;
}

/** A new source: inline hex, or text in `encoding` (UTF-8 when absent) */
function putSource(form: 'text' | 'hex', value: string, encoding?: string): string {
  return putSourceRef({
    kind: 'data',
    kindVersion: 1,
    mode: 'inline',
    form,
    value,
    ...(encoding ? { encoding } : {}),
  });
}

/**
 * *Expand* (the instance's menu): the instance replaced by its definition's nodes, one level, its
 * values unchanged. The version it used stays while something uses it
 */
export function expand(instanceId: string): boolean {
  nameHistoryEdit('expand', instanceId);
  if (shownReadOnly()) {
    refuse();
    return false;
  }
  commitPendingTyping();
  const store = useSheetStore.getState();
  const node = store.nodes.find(n => n.id === instanceId);
  if (node?.kind !== 'chain') return false;
  const definition = node.definition;
  const made: string[] = [];
  const sourceIds = new Map<string, string>();
  // Each source whole (its form, its text's encoding, its view), under a new id
  for (const source of definition.sources) {
    const id = putSourceRef(source);
    made.push(id);
    sourceIds.set(source.id, id);
  }
  const chains = useChainsStore.getState();
  const inner = definitionSheet(
    definition,
    chainReadOf(chains.versions, chains.unreadable),
    sourceIds
  );
  let nextId = store.nextId;
  const result = expandInstance(
    store,
    instanceId,
    inner,
    expandEnvOf(
      () => `n${nextId++}`,
      (form, value, encoding) => {
        const id = putSource(form, value, encoding);
        made.push(id);
        return id;
      }
    )
  );
  if ('refusal' in result) {
    for (const id of made) useSourceStore.getState().remove(id);
    sayRefused(wordsOf(result.refusal));
    return false;
  }
  const next = {
    nodes: result.sheet.nodes,
    edges: result.sheet.edges,
    frames: result.sheet.frames,
    selected: result.added,
    zStack: [...store.zStack.filter(id => id !== instanceId), ...result.added],
    nextId,
  };
  if (isOpen()) {
    // A parameter the shown definition shows that targets the instance's own parameter targets
    // what that one targets, under their new ids: the row stays, and the values written into
    // those targets are the instance's
    const shown = shownChain();
    const version = shown ? versionOf(shown) : undefined;
    const retarget = (targets: ChainDoc['params'][number]['targets']) =>
      targets.flatMap(t => {
        if (t.node !== instanceId) return [t];
        const own = definition.params.find(p => p.id === t.param);
        return (own?.targets ?? []).flatMap(o => {
          const id = result.ids.get(o.node);
          return id ? [{ node: id, param: o.param }] : [];
        });
      });
    const ok = editShownWith(
      () => useSheetStore.setState(next),
      body => ({
        ...body,
        params: (version?.params ?? body.params).flatMap(p => {
          const targets = retarget(p.targets);
          return targets.length ? [{ ...p, targets }] : [];
        }),
      })
    );
    if (!ok) {
      for (const id of made) useSourceStore.getState().remove(id);
      return false;
    }
  } else {
    useSheetStore.setState(next);
    settle();
  }
  return true;
}

// ---- promoted parameters ------------------------------------------------------------------------

/** The promoted parameter that drives a node's parameter, in the shown definition */
export function promotionOf(
  definition: ChainDoc | undefined,
  node: string,
  param: string
): ChainDoc['params'][number] | undefined {
  return definition?.params.find(p => p.targets.some(t => t.node === node && t.param === param));
}

/**
 * Whether two parameters take one value the same way: the same type, control and port, the same
 * choices in the same order, the same range, alphabet and constraint. One value is given to every
 * target, so each must read it as the first does
 */
function sameTaking(a: OpParam, b: OpParam): boolean {
  const facets = (p: OpParam) =>
    JSON.stringify([
      p.type,
      p.control,
      p.port ?? null,
      p.values ?? null,
      p.min ?? null,
      p.max ?? null,
      p.alphabet ?? null,
      p.constraint ?? null,
      p.lenBy ?? null,
    ]);
  return facets(a) === facets(b);
}

/**
 * The promoted parameters a node's parameter could join (*Use ‹Key› of the chain*): those whose
 * first target's parameter takes a value the same way (`sameTaking`), on another node
 */
export function joinable(definition: ChainDoc | undefined, node: OpNode, param: string) {
  const spec = specOf(node.op)?.params.find(p => p.id === param);
  if (!definition || !spec) return [];
  return definition.params.filter(p => {
    if (p.targets.some(t => t.node === node.id)) return false;
    const first = p.targets[0];
    const target = definition.sheet.nodes.find(n => n.id === first?.node) as
      | { type?: string; op?: string }
      | undefined;
    if (target?.type !== 'op' || typeof target.op !== 'string') return false;
    const other = specOf(target.op)?.params.find(q => q.id === first.param);
    return !!other && sameTaking(other, spec);
  });
}

/** *Show on the chain*: a new promoted parameter for the row, named as its label, its id never reused */
export function showOnChain(node: string, param: string, name: string): boolean {
  nameHistoryEdit('showOnChain', name);
  return editShown(body => {
    const id = nextParamId(body);
    return {
      ...body,
      // One more than the highest order, an absent one its place (as the properties sort them): a
      // parameter stopped showing may leave a gap
      params: [
        ...body.params,
        {
          id,
          name,
          order: Math.max(-1, ...body.params.map((p, i) => p.order ?? i)) + 1,
          targets: [{ node, param }],
        },
      ],
      lastPorts: {
        ...((body as { lastPorts?: object }).lastPorts ?? {}),
        p: Number(id.slice(1)),
      },
    } as ChainDoc;
  });
}

/**
 * *Use ‹Key› of the chain*: the row joins a promoted parameter's targets, and in the same edit its
 * inner value becomes the first target's: an instance that sets no value of its own gives every
 * target that value (the parameter's default), so each computes with it
 */
export function joinPromoted(promoted: string, node: string, param: string): boolean {
  nameHistoryEdit('showOnChain', param);
  const shown = shownChain();
  const first = (shown && versionOf(shown))?.params.find(p => p.id === promoted)?.targets[0];
  const takeFirst = () => {
    if (!first) return;
    useSheetStore.setState(s => {
      const source = s.nodes.find(n => n.id === first.node);
      if (source?.kind !== 'op') return {};
      return {
        nodes: s.nodes.map(n => {
          if (n.id !== node || n.kind !== 'op') return n;
          // The first target's value as it computes: the stored one, else its spec's default
          const spec = specOf(source.op);
          const value =
            first.param in source.params
              ? source.params[first.param]
              : spec
                ? defaultParams(spec)[first.param]
                : undefined;
          const params = { ...n.params };
          if (value !== undefined) params[param] = value;
          else delete params[param];
          const forms = { ...n.forms };
          const form = source.forms?.[first.param];
          if (form !== undefined) forms[param] = form;
          else delete forms[param];
          const { forms: _old, ...rest } = n;
          void _old;
          return { ...rest, params, ...(Object.keys(forms).length ? { forms } : {}) };
        }),
      };
    });
  };
  return editShownWith(takeFirst, body => ({
    ...body,
    params: body.params.map(p =>
      p.id === promoted ? { ...p, targets: [...p.targets, { node, param }] } : p
    ),
  }));
}

/**
 * *Stop showing on the chain*: the row leaves its promoted parameter; the last target gone, the
 * parameter goes, and the instances' values for it with it
 */
export function stopShowing(node: string, param: string): boolean {
  nameHistoryEdit('stopShowing', param);
  return editShown(body => ({
    ...body,
    params: body.params.flatMap(p => {
      const targets = p.targets.filter(t => t.node !== node || t.param !== param);
      return targets.length ? [{ ...p, targets }] : [];
    }),
  }));
}

// ---- the chain's properties ---------------------------------------------------------------------

export type ChainCard = ChainDoc['card'];

/** A version's card: outside the hash (2.1), so no new version, but a change of the document */
export function setCard(ref: ChainRef, card: ChainCard): boolean {
  nameHistoryEdit('setCard', card.name);
  return editVersion(ref, v => ({ ...v, card }));
}

/** A chain's name, renamed in place (an instance's title) */
export function renameChain(ref: ChainRef, name: string): boolean {
  nameHistoryEdit('renameChain', name);
  const trimmed = name.trim();
  if (!trimmed || [...trimmed].length > CHAIN_NAME_MAX) return false;
  const version = versionOf(ref);
  if (!version) return false;
  return setCard(ref, { ...version.card, name: trimmed });
}

/**
 * The interface order of the shown definition: the Chain inputs' and outputs' `order` (their
 * nodes'), and the promoted parameters'. Presentation, outside the hash: no new version
 */
export function setInterfaceOrder(
  kind: 'inputs' | 'outputs' | 'params',
  ids: readonly string[]
): boolean {
  nameHistoryEdit('setInterfaceOrder');
  if (kind === 'params')
    return editShown(body => ({
      ...body,
      params: ids.flatMap((id, order) => {
        const p = body.params.find(x => x.id === id);
        return p ? [{ ...p, order }] : [];
      }),
    }));
  if (shownReadOnly()) {
    refuse();
    return false;
  }
  const store = useSheetStore.getState();
  const type = kind === 'inputs' ? 'chainInput' : 'chainOutput';
  // Every moved row in one change of the sheet: one commit, one notice
  const patches: Record<string, { order: number }> = {};
  for (const n of store.nodes) {
    if (n.kind !== type) continue;
    const order = ids.indexOf(n.raw.port);
    if (order >= 0 && order !== n.raw.order) patches[n.id] = { order };
  }
  if (Object.keys(patches).length) store.setBoundaries(patches);
  return true;
}

/** The pair for bypass and repeat: part of the hash, so a new version */
export function setPair(pair: ChainDoc['pair']): boolean {
  nameHistoryEdit('setPair');
  return editShown(body => ({ ...body, pair }));
}

/** Whether the shown definition can be edited (a document's chain) */
export function shownEditable(): boolean {
  const shown = shownChain();
  return !!shown && !isBuiltInChainId(shown.id);
}
