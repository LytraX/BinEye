/**
 * The edits an agent makes (document-edits.ts) against the app's own: many seeded sequences of
 * random edits, each made through the shared functions as the MCP tools call them and through the
 * sheet stores' actions as the canvas calls them, give the same manifest, and are refused alike.
 *
 * Both go through the same rules (edit/wires.ts, edit/bypass.ts, …), so a rule that is wrong is
 * wrong on both sides and passes here. What this proves is what each side does around them: the ids
 * it gives nodes, sources and rows, the nodes' order, the sources it drops, the node kept or changed
 * besides the field edited, and the manifest it writes. The rules have tests of their own, with the
 * answers written by hand: document-edits.test.ts, and the stores' tests it names.
 */
import { serializeManifest } from '@shared/format/bitsmixer';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { specOf } from '@shared/tools/bitsmixer/ops';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import * as edits from '@shared/tools/bitsmixer/edit/document-edits';
import { inlineRef, loadedFrom } from '@shared/tools/bitsmixer/edit/input-value';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { canBypass } from '@shared/tools/bitsmixer/edit/bypass';
import { canRepeat, defaultChainRepeat, defaultRepeat } from '@shared/tools/bitsmixer/edit/repeat';
import { arrangedAmong, arrangedPlaces } from '@shared/tools/bitsmixer/edit/arrange';
import type { EdgeSockets } from '@shared/domain/edges';
import { paramValue } from '@shared/tools/bitsmixer/edit/param-value';
import type { CheckRow } from '@shared/tools/bitsmixer/projection/check';
import type { RepeatMode } from '@shared/tools/bitsmixer/projection/sheet';
import type { SlotSyntax } from '@shared/tools/bitsmixer/projection/text-slots';
import { saveChain } from '@shared/mcp/chain-save';
import { leastSizeOf } from '@shared/tools/bitsmixer/edit/node-sizes';
import { hasTwinSockets, portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { bytesToHex } from '@shared/utils/hex';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import {
  chainWith,
  instanceOf,
  openInStores,
  parsed,
  savedFromStores,
  sheetWith,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { useBmSettings } from './bm-settings';
import { collapse } from './chain-actions';
import { useChainsStore } from './chains';
import { nameNode } from './node-name';
import { goTo, isOpen } from './open-chain';
import { Rng } from './rng-test-utils';
import { useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';
import { useSourceStore } from './source-store';

let mockChains = 0;
jest.mock('@shared/tools/bitsmixer/chain-edit', () => ({
  ...jest.requireActual<object>('@shared/tools/bitsmixer/chain-edit'),
  // Random in the app: the same here for both sides of one step
  newChainId: () => `ch-${mockChains.toString(16).padStart(32, 'a')}`,
}));

const OPS = [
  'encode.base64.encode',
  'encode.hex.encode',
  'encode.hex.decode',
  'hash.crc.checksum',
  'hash.sha2.digest',
  'text.template.fill',
  'list.split.split',
  'math.arithmetic.two',
];

const KINDS: NewNode[] = [
  ...OPS.map(op => ({ kind: 'op' as const, op })),
  { kind: 'input' },
  { kind: 'input', mode: 'hex' },
  { kind: 'input.number' },
  { kind: 'monitor.hex' },
  { kind: 'monitor.text' },
  { kind: 'monitor.check' },
  { kind: 'monitor.report' },
  { kind: 'reroute' },
  { kind: 'file' },
  { kind: 'input.list' },
  { kind: 'tree' },
  { kind: 'monitor.tree' },
  { kind: 'monitor.diff' },
  { kind: 'monitor.entropy' },
  { kind: 'monitor.image' },
];

const ROWS: Omit<CheckRow, 'id'>[] = [
  { what: { input: 'a', prop: 'size' }, test: 'empty' },
  {
    what: { input: 'b', prop: 'value' },
    test: 'contains',
    against: { kind: 'typed', text: 'x' },
  },
];

const MODES: Partial<RepeatMode>[] = [
  {},
  { max: 5 },
  { until: 'count', max: 3 },
  { until: 'same' },
  { pass: 1 },
  { maxSize: 4096 },
];

const NAMES = ['Key', 'Data', 'key', 'Hex', 'Output', '', 'Bytes'];
const TEXTS = ['abc', 'Hello, world', 'καλημέρα', '{{a}} and {{b}}', '$x $y'];

type Edit =
  | { do: 'add'; sheet: string; node: NewNode; at: { x: number; y: number } }
  | { do: 'remove'; sheet: string; id: string }
  | { do: 'move'; sheet: string; id: string; x: number; y: number }
  | { do: 'name'; sheet: string; id: string; text: string }
  | { do: 'param'; sheet: string; id: string; param: string; value: BmParam }
  | { do: 'value'; sheet: string; id: string; text: string; mode: 'text' | 'hex' }
  | { do: 'number'; sheet: string; id: string; text: string }
  | {
      do: 'connect';
      sheet: string;
      from: { node: string; port: string };
      to: { node: string; port: string };
      sockets: EdgeSockets;
    }
  | { do: 'resize'; sheet: string; id: string; width: number; height: number }
  | { do: 'disconnect'; sheet: string; to: { node: string; port: string } }
  | { do: 'repeat'; sheet: string; id: string; on: boolean; mode: Partial<RepeatMode> }
  | { do: 'instance'; sheet: string; at: { x: number; y: number } }
  | { do: 'addRow'; sheet: string; id: string; row: Omit<CheckRow, 'id'> }
  | { do: 'changeRow'; sheet: string; id: string; row: string; patch: Partial<CheckRow> }
  | { do: 'removeRow'; sheet: string; id: string; row: string }
  | { do: 'reportSyntax'; sheet: string; id: string; syntax: SlotSyntax }
  | { do: 'saveChain'; sheet: string; ids: string[] }
  | { do: 'arrange'; sheet: string; ids: string[] | null }
  | { do: 'bypass'; sheet: string; id: string; on: boolean }
  | { do: 'report'; sheet: string; id: string; text: string }
  | { do: 'addSheet' }
  | { do: 'renameSheet'; sheet: string; name: string }
  | { do: 'removeSheet'; sheet: string };

/** An edit that fits the document as it is now, mostly; some are meant to be refused */
function randomEdit(rng: Rng, doc: edits.EditedDocument): Edit {
  const sheet = rng.pick(doc.sheets);
  const nodes = sheet.nodes;
  const any = (): BmUiNode | undefined => (nodes.length ? rng.pick(nodes) : undefined);
  const kind = rng.weighted<Edit['do']>([
    ['add', 6],
    ['connect', 8],
    ['remove', 1],
    ['move', 1],
    ['resize', 2],
    ['name', 2],
    ['param', 2],
    ['value', 2],
    ['number', 1],
    ['disconnect', 2],
    ['repeat', 1],
    ['bypass', 1],
    ['report', 1],
    ['addSheet', 1],
    ['renameSheet', 1],
    ['removeSheet', 1],
    ['instance', 1],
    ['addRow', 3],
    ['changeRow', 2],
    ['removeRow', 2],
    ['reportSyntax', 1],
    ['saveChain', 1],
    ['arrange', 1],
  ]);
  const at = { x: rng.int(2000), y: rng.int(1200) };
  const node = any();
  const add: Edit = { do: 'add', sheet: sheet.id, node: rng.pick(KINDS), at };
  switch (kind) {
    case 'add':
      return add;
    case 'remove':
    case 'move':
      if (!node) return add;
      return kind === 'remove'
        ? { do: 'remove', sheet: sheet.id, id: node.id }
        : { do: 'move', sheet: sheet.id, id: node.id, ...at };
    case 'resize':
      // Some under the least a node may have
      return node
        ? { do: 'resize', sheet: sheet.id, id: node.id, width: rng.int(1200), height: rng.int(900) }
        : add;
    case 'name':
      return node ? { do: 'name', sheet: sheet.id, id: node.id, text: rng.pick(NAMES) } : add;
    case 'param': {
      const op = nodes.filter(n => n.kind === 'op');
      if (!op.length) return add;
      const n = rng.pick(op);
      if (n.kind !== 'op') return add;
      const spec = specOf(n.op);
      const param = spec?.params.length ? rng.pick(spec.params) : undefined;
      // What the node writes from its own controls has no field to set it in
      if (!param || param.internal) return add;
      const value: BmParam =
        n.op === 'text.template.fill' && param.id === 'template'
          ? rng.pick(TEXTS)
          : param.type === 'bool'
            ? rng.int(2) === 0
            : param.type === 'enum' && param.values?.length
              ? rng.pick(param.values)
              : ((param.default as BmParam | undefined) ?? '');
      if ('problem' in paramValue(param, value)) return add;
      return { do: 'param', sheet: sheet.id, id: n.id, param: param.id, value };
    }
    case 'value': {
      const inputs = nodes.filter(n => n.kind === 'input');
      return inputs.length
        ? {
            ...{ do: 'value', sheet: sheet.id, id: rng.pick(inputs).id },
            ...{ text: rng.pick(TEXTS), mode: rng.pick(['text', 'hex'] as const) },
          }
        : add;
    }
    case 'number': {
      const inputs = nodes.filter(n => n.kind === 'input.number');
      return inputs.length
        ? { do: 'number', sheet: sheet.id, id: rng.pick(inputs).id, text: String(rng.int(300)) }
        : add;
    }
    case 'connect': {
      const a = any();
      const b = any();
      // A Tree record's cells aren't an agent's to wire
      if (!a || !b || b.kind === 'tree') return add;
      const outs = portsOf(a).filter(p => p.direction === 'out');
      const ins = portsOf(b).filter(p => p.direction === 'in');
      if (!outs.length || !ins.length) return add;
      return {
        do: 'connect',
        sheet: sheet.id,
        from: { node: a.id, port: rng.pick(outs).id },
        to: { node: b.id, port: rng.pick(ins).id },
        sockets: rng.pick<EdgeSockets>([
          {},
          { fromTwin: true },
          { toTwin: true },
          { fromTwin: true, toTwin: true },
        ]),
      };
    }
    case 'disconnect':
      return sheet.edges.length
        ? { do: 'disconnect', sheet: sheet.id, to: rng.pick(sheet.edges).to }
        : add;
    case 'repeat':
    case 'bypass': {
      // A chain instance is rare among the nodes: half of the time, one if there is
      const chains = nodes.filter(n => n.kind === 'chain');
      const chosen = chains.length && rng.int(2) ? rng.pick(chains) : node;
      if (!chosen) return add;
      const on = rng.int(3) > 0;
      return kind === 'bypass'
        ? { do: kind, sheet: sheet.id, id: chosen.id, on }
        : { do: kind, sheet: sheet.id, id: chosen.id, on, mode: rng.pick(MODES) };
    }
    case 'instance':
      return { do: 'instance', sheet: sheet.id, at };
    case 'addRow':
    case 'changeRow':
    case 'removeRow': {
      const checks = nodes.filter(n => n.kind === 'monitor.check');
      if (!checks.length) return add;
      const check = rng.pick(checks);
      const on = { sheet: sheet.id, id: check.id };
      if (kind === 'addRow' || !check.rows.length)
        return { do: 'addRow', ...on, row: rng.pick(ROWS) };
      const row = rng.pick(check.rows).id;
      return kind === 'removeRow'
        ? { do: kind, ...on, row }
        : { do: kind, ...on, row, patch: rng.pick([ROWS[0], { disabled: true }]) };
    }
    case 'reportSyntax': {
      const reports = nodes.filter(n => n.kind === 'monitor.report');
      const syntax = rng.pick(['brace', 'dollar', 'percent'] as const);
      return reports.length ? { do: kind, sheet: sheet.id, id: rng.pick(reports).id, syntax } : add;
    }
    case 'saveChain':
    case 'arrange': {
      if (!nodes.length) return add;
      const ids = nodes.filter(() => rng.int(3) === 0).map(n => n.id);
      if (kind === 'arrange') return { do: kind, sheet: sheet.id, ids: ids.length ? ids : null };
      return ids.length ? { do: kind, sheet: sheet.id, ids } : add;
    }
    case 'report': {
      const reports = nodes.filter(n => n.kind === 'monitor.report');
      return reports.length
        ? { do: 'report', sheet: sheet.id, id: rng.pick(reports).id, text: rng.pick(TEXTS) }
        : add;
    }
    case 'addSheet':
      return { do: 'addSheet' };
    case 'renameSheet':
      return { do: 'renameSheet', sheet: sheet.id, name: `Part ${rng.int(9)}` };
    case 'removeSheet':
      return { do: 'removeSheet', sheet: sheet.id };
  }
}

/** The edit through the shared functions; false when refused */
function byTool(doc: edits.EditedDocument, edit: Edit): boolean | string {
  try {
    switch (edit.do) {
      case 'add':
        return edits.addNode(
          doc,
          edit.sheet,
          edit.node as Parameters<typeof edits.addNode>[2],
          edit.at
        );
      case 'remove':
        edits.removeNode(doc, edit.sheet, edit.id);
        break;
      case 'move':
        edits.moveNode(doc, edit.sheet, edit.id, edit.x, edit.y);
        break;
      case 'resize':
        edits.resizeNode(doc, edit.sheet, edit.id, { width: edit.width, height: edit.height });
        break;
      case 'name':
        edits.nameNode(doc, edit.sheet, edit.id, edit.text);
        break;
      case 'param':
        edits.setParam(doc, edit.sheet, edit.id, edit.param, edit.value);
        break;
      case 'value':
        edits.setInputValue(
          doc,
          edit.sheet,
          edit.id,
          new TextEncoder().encode(edit.text),
          edit.mode
        );
        break;
      case 'number':
        edits.setNumberInput(doc, edit.sheet, edit.id, { text: edit.text });
        break;
      case 'connect':
        edits.connect(doc, edit.sheet, edit.from, edit.to, edit.sockets);
        break;
      case 'disconnect':
        edits.disconnect(doc, edit.sheet, edit.to);
        break;
      case 'repeat':
        edits.setRepeat(doc, edit.sheet, edit.id, edit.on, edit.mode);
        break;
      case 'instance':
        return edits.addNode(
          doc,
          edit.sheet,
          { kind: 'chain', version: doc.pool[0], uses: doc.pool },
          edit.at
        );
      case 'addRow':
        return edits.addCheckRow(doc, edit.sheet, edit.id, edit.row);
      case 'changeRow':
        edits.updateCheckRow(doc, edit.sheet, edit.id, edit.row, edit.patch);
        break;
      case 'removeRow':
        edits.removeCheckRow(doc, edit.sheet, edit.id, edit.row);
        break;
      case 'reportSyntax':
        edits.editReport(doc, edit.sheet, edit.id, { syntax: edit.syntax });
        break;
      case 'saveChain':
      case 'arrange':
        throw new Error('made by the sequence itself');
      case 'bypass':
        edits.setBypass(doc, edit.sheet, edit.id, edit.on);
        break;
      case 'report':
        edits.editReport(doc, edit.sheet, edit.id, { text: edit.text });
        break;
      case 'addSheet':
        return edits.addSheet(doc);
      case 'renameSheet':
        edits.renameSheet(doc, edit.sheet, edit.name);
        break;
      case 'removeSheet':
        edits.removeSheet(doc, edit.sheet);
        break;
    }
    return true;
  } catch (error) {
    if (error instanceof edits.EditRefusal) return false;
    throw error;
  }
}

/** The canvas has no Arrange of its own: each node moved where the tool puts it */
function arranged(doc: edits.EditedDocument, edit: Extract<Edit, { do: 'arrange' }>): void {
  const sheet = edits.sheetOf(doc, edit.sheet);
  const places = edit.ids
    ? arrangedAmong(sheet, edit.ids, edits.sourcesOf(doc))
    : arrangedPlaces(sheet, edits.sourcesOf(doc));
  useSheetsStore.getState().select(edit.sheet);
  for (const [id, { x, y }] of places) {
    edits.moveNode(doc, edit.sheet, id, x, y);
    useSheetStore.getState().moveNode(id, x, y);
  }
}

/** `save_chain` against Collapse; the document going on from what the tool wrote, or null: refused */
function chainSaved(
  doc: edits.EditedDocument,
  edit: Extract<Edit, { do: 'saveChain' }>
): edits.EditedDocument | null {
  mockChains++;
  const names = new Set(useChainsStore.getState().versions.map(v => v.card.name));
  let n = 1;
  while (names.has(`Chain ${n}`)) n++;
  useSheetsStore.getState().select(edit.sheet);
  const saved = saveChain(doc, edit.sheet, edit.ids, `Chain ${n}`);
  const app = collapse(edit.ids);
  if (app !== !('refused' in saved)) throw new Error(`Collapse: ${app}, ${JSON.stringify(saved)}`);
  if (isOpen()) goTo(0);
  if ('refused' in saved) return null;
  return {
    ...doc,
    base: saved.manifest,
    pool: edits.editDocument(saved.manifest, true).pool,
    // The definition the app opened and left took ids for its own sources
    nextSource: useSourceStore.getState().nextId,
  };
}

/** The edit through the stores, as the canvas makes it; false where the canvas refuses it */
function byApp(edit: Edit): boolean | string {
  if ('sheet' in edit) useSheetsStore.getState().select(edit.sheet);
  const store = useSheetStore.getState();
  const node = 'id' in edit ? store.nodes.find(n => n.id === edit.id) : undefined;
  switch (edit.do) {
    case 'add':
      return store.addNode(edit.node, edit.at) || false;
    case 'remove':
      store.removeNode(edit.id);
      return true;
    case 'move':
      store.moveNode(edit.id, edit.x, edit.y);
      return true;
    case 'resize': {
      // The canvas stops the pointer at the least, and gives a node without a size no corner
      const least = node && leastSizeOf(node);
      if (!least || edit.width < least.width || edit.height < least.height) return false;
      store.resizeNode(edit.id, edit.width, edit.height);
      return true;
    }
    case 'name': {
      const before = store.nodes;
      const refused = nameNode(edit.id, edit.text);
      if (refused !== null) return false;
      // A node the title editor can't name
      const after = useSheetStore.getState().nodes;
      const was = before.find(n => n.id === edit.id);
      const name = was && 'name' in was ? (was.name ?? '') : '';
      return after !== before || !edit.text.trim() || edit.text.trim() === name;
    }
    case 'param': {
      if (node?.kind !== 'op') return false;
      if (node.op === 'text.template.fill' && edit.param === 'syntax')
        store.setTemplateSyntax(edit.id, edit.value as SlotSyntax);
      else store.setParam(edit.id, edit.param, edit.value);
      return true;
    }
    case 'value': {
      if (node?.kind !== 'input') return false;
      const bytes = new TextEncoder().encode(edit.text);
      const was = useSourceStore.getState().sources[node.source]?.ref;
      const look = { ...lookOf(was), mode: edit.mode };
      const ref = inlineRef(node.source, bytes, look, loadedFrom(was));
      const value = { hex: bytesToHex(bytes) };
      useSourceStore.getState().patch(node.source, { ref, value, size: bytes.length });
      return true;
    }
    case 'number':
      if (node?.kind !== 'input.number') return false;
      store.setInputFields(edit.id, { text: edit.text });
      return true;
    case 'connect': {
      const kindOf = (id: string) => store.nodes.find(n => n.id === id)?.kind ?? 'reroute';
      // No such port is drawn there
      if (edit.sockets.fromTwin && !hasTwinSockets(kindOf(edit.from.node))) return false;
      if (edit.sockets.toTwin && !hasTwinSockets(kindOf(edit.to.node))) return false;
      return store.connect(edit.from, edit.to, edit.sockets);
    }
    case 'disconnect':
      if (!store.edges.some(e => e.to.node === edit.to.node && e.to.port === edit.to.port))
        return false;
      store.disconnect(edit.to);
      return true;
    case 'repeat':
      if (!edit.on) {
        store.setRepeat([edit.id], null);
        return true;
      }
      if (!canRepeat(node)) return false;
      store.setRepeat([edit.id], {
        ...(node.repeat ??
          (node.kind === 'chain'
            ? defaultChainRepeat(node.definition, useChainsStore.getState().versions)
            : defaultRepeat(specOf(node.op)))),
        ...edit.mode,
      });
      return true;
    case 'instance': {
      const { versions } = useChainsStore.getState();
      return store.addNode({ kind: 'chain', version: versions[0], uses: versions }, edit.at);
    }
    case 'addRow':
      return store.addCheckRow(edit.id, edit.row) ?? false;
    case 'changeRow':
      store.updateCheckRow(edit.id, edit.row, edit.patch);
      return true;
    case 'removeRow':
      store.removeCheckRow(edit.id, edit.row);
      return true;
    case 'reportSyntax':
      store.editReport(edit.id, { syntax: edit.syntax });
      return true;
    case 'saveChain':
    case 'arrange':
      throw new Error('made by the sequence itself');
    case 'bypass':
      if (!canBypass(node)) return false;
      store.setBypass([edit.id], edit.on);
      return true;
    case 'report':
      if (node?.kind !== 'monitor.report') return false;
      store.editReport(edit.id, { text: edit.text });
      return true;
    case 'addSheet':
      return useSheetsStore.getState().add();
    case 'renameSheet': {
      const { tabs } = useSheetsStore.getState();
      const name = edit.name.trim();
      if (tabs.some(t => t.id !== edit.sheet && t.displayName === name)) return false;
      useSheetsStore.getState().rename(edit.sheet, name);
      return true;
    }
    case 'removeSheet':
      if (useSheetsStore.getState().tabs.length <= 1) return false;
      useSheetsStore.getState().close(edit.sheet);
      return true;
  }
}

const asJson = (manifest: ManifestDoc) =>
  JSON.parse(serializeManifest(manifest)) as Record<string, unknown>;

/**
 * The document the sequences start from: a sheet with an Input wired through Hex into a view, the
 * wire into the view on its twin sockets, a UTF-16 Input loaded from a file, and an instance of a
 * chain
 */
function start(): ManifestDoc {
  const chain = chainWith([], { pair: { from: 'i1', to: 'o1' } });
  const first = asJson(
    sheetWith(
      [{ id: 'wide', type: 'input', x: 0, y: 400, source: 'src-2' }, instanceOf(chain)],
      [],
      [chain]
    )
  ) as unknown as { sheets: object[]; sources: object[] };
  first.sheets[0] = {
    ...first.sheets[0],
    twinSockets: [
      {
        ...{ from: { node: 'hex', port: 'out' }, to: { node: 'view', port: 'in' } },
        ...{ fromTwin: true, toTwin: true },
      },
    ],
  };
  first.sources[1] = {
    ...{ id: 'src-2', kind: 'data', kindVersion: 2, mode: 'inline', form: 'text', value: 'x' },
    ...{ encoding: 'utf-16le', name: 'a.txt', origin: { name: 'a.txt' } },
  };
  return parsed(asJson(edits.editedManifest(edits.editDocument(parsed(first), true))));
}

describe('an agent edits a document as the canvas does', () => {
  const SEEDS = 60;
  const STEPS = 40;
  /** How many of each kind were made, over every seed */
  const accepted: Record<string, number> = {};

  afterAll(() => {
    // Each kind of edit was made, not only refused
    for (const kind of ['add', 'remove', 'move', 'name', 'param', 'value', 'number', 'connect'])
      expect(accepted[kind]).toBeGreaterThan(5);
    for (const kind of [
      'resize',
      'connect twin',
      'disconnect',
      'repeat',
      'bypass',
      'report',
      'addSheet',
      'removeSheet',
    ])
      expect(accepted[kind]).toBeGreaterThan(5);
    for (const kind of ['instance', 'addRow', 'changeRow', 'removeRow', 'reportSyntax'])
      expect(accepted[kind]).toBeGreaterThan(5);
    for (const kind of ['saveChain', 'arrange', 'repeat chain', 'bypass chain', 'value hex'])
      expect(accepted[kind]).toBeGreaterThan(5);
    useBmSettings.setState({
      sheet: { ...useBmSettings.getState().sheet, insertConverters: true },
    });
  });

  it.each(Array.from({ length: SEEDS }, (_, i) => i + 1))('seed %i', seed => {
    const rng = new Rng(seed);
    const manifest = start();
    openInStores(manifest);
    const insertConverters = seed % 4 !== 0;
    useBmSettings.setState({ sheet: { ...useBmSettings.getState().sheet, insertConverters } });
    let doc = edits.editDocument(manifest, insertConverters);
    const count = (kind: string) => (accepted[kind] = (accepted[kind] ?? 0) + 1);
    const done: Edit[] = [];
    for (let step = 0; step < STEPS; step++) {
      const edit = randomEdit(rng, doc);
      done.push(edit);
      if (edit.do === 'arrange') {
        arranged(doc, edit);
        count(edit.do);
        continue;
      }
      if (edit.do === 'saveChain') {
        const read = chainSaved(doc, edit);
        if (read) {
          doc = read;
          count(edit.do);
        }
        continue;
      }
      const tool = byTool(doc, edit);
      const app = byApp(edit);
      if (tool !== false) {
        count(edit.do);
        if (edit.do === 'connect' && (edit.sockets.fromTwin || edit.sockets.toTwin))
          count('connect twin');
        if (edit.do === 'value' && edit.mode === 'hex') count('value hex');
        if ((edit.do === 'repeat' || edit.do === 'bypass') && edit.on)
          if (edits.nodeOf(doc, edit.sheet, edit.id).kind === 'chain') count(`${edit.do} chain`);
      }
      if (tool !== app) throw new Error(`step ${step}: ${JSON.stringify(done)}: ${tool} ≠ ${app}`);
    }
    // The app saves the sheet it shows as the active one, which each edit here picks
    const { activeSheet: _shown, ...saved } = asJson(savedFromStores(manifest));
    const { activeSheet: _kept, ...out } = asJson(edits.editedManifest(doc));
    void _shown;
    void _kept;
    expect(out).toEqual(saved);
  });
});
