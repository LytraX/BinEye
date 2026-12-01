/**
 * The page's chain actions that aren't a sheet's own edit (bitsmixer-chains.md 1.2, 1.5, 1.6):
 * Collapse and Expand (computed by `collapse.ts`, applied here), promoted parameters, and the
 * chain's card, order and pair. Every change of a definition goes through the one edit step
 * (`commitDefinition`, by open-chain.ts), and every refusal is said in words with nothing changed.
 */
import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import type {
  ChainDoc,
  ChainInputNodeDoc,
  InlineDataDoc,
  SourceDoc,
} from '@shared/format/bitsmixer/schema';
import { constantFits, InlineDataSchema, isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { hashChain } from '@shared/format/bitsmixer/chains';
import {
  chainReadOf,
  chainRefusal,
  commitDefinition,
  newChainId,
  nextParamId,
  type ChainRef,
} from '@shared/tools/bitsmixer/chain-edit';
import {
  integerText,
  integerPattern,
  isFloatText,
  floatPattern,
  floatText,
} from '@shared/tools/bitsmixer/projection/number-input';
import { estimatedSize } from './node-sizes';
import { bytesToHex, inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import type { BmEdge, BmUiNode, OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { opText, specOf } from '@/bitsmixer/engine/ops';
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';
import { useSourceStore } from './source-store';
import { useChainsStore, versionOf } from './chains';
import { definitionBody, definitionSheet } from './chain-sheet';
import { chainPortLabel } from './chain-interface';
import { outputTypeOf, portsOf } from './ports';
import { useDocStore } from './doc-store';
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
  tellChainsChanged,
  collapseCheckpoint,
  useOpenChain,
} from './open-chain';
import { collapseAllIds, collapseSelection, expandInstance, type CollapseSheet } from './collapse';
import { newChainCopy } from './chain-copy';
import { expandEnvOf } from './expand-env';

const isEffectOp = (op: string) => specOf(op)?.purity === 'effect';

/** A refusal said in the toolbar's message, and on the bar's line inside a definition */
export function sayRefused(words: string): void {
  useDocStore.getState().set({ message: { kind: 'error', text: words } });
  if (isOpen()) refuse();
}

function wordsOf(r: { key: string; values: Record<string, string | number> }): string {
  return i18n.t(r.key as TranslationKey, r.values);
}

/** An output's label, as a Chain input or output made from it is named */
function outputLabel(node: BmUiNode, port: string): string {
  if (node.kind === 'op') {
    const label = opText(node.op, `ports.${port}.label`);
    if (label && label !== `ports.${port}.label`) return label;
  }
  if (node.kind === 'chain') {
    const out = node.definition.sheet.nodes.find(
      n => n.type === 'chainOutput' && (n as { port?: string }).port === port
    ) as { port: string; name: string } | undefined;
    if (out) return chainPortLabel(node.definition, out);
  }
  if (node.kind === 'monitor.tree') {
    const pin = node.pins.find(p => p.id === port);
    if (pin?.name) return pin.name;
  }
  return nodeTitle(node);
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

/**
 * A new chain's first version from its sheet: a document chain under a new id, named `name`, its
 * Inputs' sources its own (by `localIds`, the source store's id to the definition's), its
 * viewport on its nodes
 */
export function newDefinition(
  inner: { nodes: BmUiNode[]; edges: BmEdge[] },
  name: string,
  sources: Readonly<Record<string, { ref: SourceDoc } | undefined>> = useSourceStore.getState()
    .sources,
  localIds: ReadonlyMap<string, string> = new Map(),
  id: string = newChainId()
): ChainDoc {
  const x = 80 - Math.min(...inner.nodes.map(n => n.x));
  const y = 60 - Math.min(...inner.nodes.map(n => n.y));
  const template = {
    id,
    defVersion: 1,
    hash: '',
    history: [],
    card: { name },
    inputs: [],
    outputs: [],
    params: [],
    pair: null,
    sheet: { nodes: [], edges: [] },
    sources: [],
    view: { zoom: 1, pan: { x, y } },
  } as unknown as ChainDoc;
  const refs: SourceDoc[] = [];
  for (const n of inner.nodes) {
    if (n.kind !== 'input' && n.kind !== 'input.list') continue;
    const source = n.source ? sources[n.source] : undefined;
    if (source) refs.push(source.ref);
  }
  const body = definitionBody(template, { ...inner, viewport: { x, y, zoom: 1 } }, refs, localIds);
  return { ...body, hash: hashChain(body), history: [] };
}

function prepareCollapse(
  sheet: CollapseSheet,
  ids: readonly string[],
  inDefinition: boolean,
  name: string,
  useMeasuredBounds = false
) {
  const sources = useSourceStore.getState().sources;
  const localIds = inDefinition ? shownLocalIds() : new Map<string, string>();
  const taken = new Set(sheet.nodes.map(n => n.id));
  let nextId = useSheetStore.getState().nextId;
  while (taken.has(`n${nextId}`)) nextId++;
  const result = collapseSelection(sheet, ids, {
    outputTypeOf,
    portLabel: outputLabel,
    nodeTitle,
    instanceId: `n${nextId}`,
    promoted: inDefinition ? promotedTargets() : undefined,
    define: inner => newDefinition(inner, name, sources, localIds),
    sizeOf: node => {
      const element =
        useMeasuredBounds && typeof document !== 'undefined'
          ? document.getElementById(`calc-node-${node.id}`)
          : null;
      if (element?.offsetWidth && element.offsetHeight)
        return { width: element.offsetWidth, height: element.offsetHeight };
      const size = estimatedSize(node);
      return node.kind === 'input' || node.kind === 'input.list'
        ? { width: node.width ?? size.width, height: (node.height ?? size.height) + 60 }
        : size;
    },
    infer: {
      inputValue(node): ChainInputNodeDoc['default'] | null {
        if (node.kind === 'input.number') {
          const numberReading = { bits: node.bits, signed: node.signed };
          const value = isFloatText(node.text)
            ? Object.is(Number(node.text), -0)
              ? '-0.0'
              : floatText(floatPattern(node.text))
            : integerText(integerPattern(node), node.bits, node.signed);
          return { form: 'number', value, numberReading };
        }
        const source = sources[node.source];
        if (!source) return undefined;
        const inline = InlineDataSchema.safeParse(source.ref);
        if (!inline.success) return null;
        const { form, value, encoding } = inline.data;
        if (node.kind === 'input.list') {
          if (form !== 'text') return null;
          const { mark, group, as } = node;
          const constant: NonNullable<ChainInputNodeDoc['default']> = {
            form: 'list',
            value,
            ...(node.itemType === 'number' ? { listReading: { mark, group, as } } : {}),
          };
          const type = `list<${node.itemType}>` as const;
          return constantFits(type, constant) ? constant : null;
        }
        if (form === 'text' && (!encoding || encoding === 'utf-8')) return { form, value };
        if (source.value && 'hex' in source.value) return { form: 'hex', value: source.value.hex };
        const bytes = inlineBytes(inline.data);
        return bytes ? { form: 'hex', value: bytesToHex(bytes) } : null;
      },
      outputPorts: node =>
        node.kind === 'op' || node.kind === 'chain'
          ? portsOf(node)
              .filter(p => p.direction === 'out')
              .map(p => p.id)
          : [],
    },
  });
  if ('refusal' in result) {
    sayRefused(wordsOf(result.refusal));
    return null;
  }
  const own = chainRefusal(result.definition, useChainsStore.getState().versions, { isEffectOp });
  if (own) {
    sayRefused(wordsOf(own));
    return null;
  }
  return { ...result, nextId: nextId + 1 };
}

let undoLastCollapse: (() => boolean) | undefined;

useSheetsStore.subscribe((state, prev) => {
  if (state.documentLoad !== prev.documentLoad) undoLastCollapse = undefined;
});

/** Undo one collapse as a unit, including the definition and its instance. */
export function undoCollapse(): boolean {
  const undone = undoLastCollapse?.() ?? false;
  if (undone) undoLastCollapse = undefined;
  return undone;
}

/** Move the selection into a new definition and open its instance for editing. */
export function collapse(ids: readonly string[] = useSheetStore.getState().selected): boolean {
  if (shownReadOnly()) {
    refuse();
    return false;
  }
  commitPendingTyping();
  const store = useSheetStore.getState();
  const result = prepareCollapse(store, ids, isOpen(), newChainName(), true);
  if (!result) return false;
  const checkpoint = collapseCheckpoint();
  const chains = useChainsStore.getState();
  const before = { versions: chains.versions, bases: chains.bases };
  const commit = commitDefinition(chains, null, result.definition);
  chains.setVersions(commit.state);
  const moved = new Set(result.moved);
  const next = {
    nodes: result.outer.nodes,
    edges: result.outer.edges,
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
    tellChainsChanged();
  }
  openInstance(result.instance.id, undefined, omittedOutputText(result.omitted));
  undoLastCollapse = checkpoint(result.instance.id);
  return true;
}

/** *Collapse all into a chain* (a tab's menu): every node of the sheet but its File nodes */
export function collapseAll(): boolean {
  const store = useSheetStore.getState();
  return collapse(collapseAllIds(store));
}

function omittedOutputText(ports: readonly string[]): string | undefined {
  return ports.length
    ? i18n.t('tools.bitsmixer.collapse.omittedOutputs', { ports: ports.join(', ') })
    : undefined;
}

/** A sheet's copy uses the same boundary inference and leaves the document graph alone. */
export function chainFromSheet(tabId: string, onOmitted?: (text: string) => void): ChainDoc | null {
  const tab = documentTabs().find(s => s.id === tabId);
  if (!tab) return null;
  const sheet = { nodes: [...tab.nodes], edges: [...tab.edges] };
  const name = [...tab.place].slice(0, 64).join('').trim() || newChainName();
  const shown = !isOpen() && useSheetsStore.getState().activeId === tabId;
  const result = prepareCollapse(sheet, collapseAllIds(sheet), false, name, shown);
  if (!result) return null;
  const note = omittedOutputText(result.omitted);
  if (note) onOmitted?.(note);
  return result.definition;
}

/** Open a duplicate under its own id, with the versions its definition uses. */
export function duplicateChain(version: ChainDoc, uses: readonly ChainDoc[] = []): boolean {
  commitPendingTyping();
  const copy = newChainCopy(version);
  goTo(0);
  if (!bringVersions(copy, uses)) return false;
  tellChainsChanged();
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
  for (const n of moved) {
    if ((n.kind !== 'input' && n.kind !== 'input.list') || !n.source) continue;
    const id = n.source;
    const read = sheets.some(nodes =>
      nodes.some(m => (m.kind === 'input' || m.kind === 'input.list') && m.source === id)
    );
    if (!read && store.sources[id]) store.remove(id);
  }
}

/** A source of the document (or of the definition shown), under a new id, as `ref` holds it */
function putSourceRef(ref: Omit<InlineDataDoc, 'id'>): string {
  const store = useSourceStore.getState();
  const id = store.newId();
  const own = { ...ref, id } as InlineDataDoc;
  const bytes = inlineBytes(own) ?? new Uint8Array(0);
  store.put(id, {
    ref: own as SourceDoc,
    state: 'ready',
    value: { hex: bytesToHex(bytes) },
    size: bytes.length,
  });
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
  return editVersion(ref, v => ({ ...v, card }));
}

/** A chain's name, renamed in place (an instance's title) */
export function renameChain(ref: ChainRef, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || [...trimmed].length > 64) return false;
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
  return editShown(body => ({ ...body, pair }));
}

/** Whether the shown definition can be edited (a document's chain) */
export function shownEditable(): boolean {
  const shown = shownChain();
  return !!shown && !isBuiltInChainId(shown.id);
}
