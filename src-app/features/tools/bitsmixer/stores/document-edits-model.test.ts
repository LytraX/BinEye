/**
 * The edits an agent makes (document-edits.ts) against the app's own: many seeded sequences of
 * random edits, each made through the shared functions as the MCP tools call them and through the
 * sheet stores' actions as the canvas calls them, give the same manifest, and are refused alike.
 */
import { serializeManifest } from '@shared/format/bitsmixer';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { specOf } from '@shared/tools/bitsmixer/ops';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import * as edits from '@shared/tools/bitsmixer/edit/document-edits';
import { inlineRef } from '@shared/tools/bitsmixer/edit/input-value';
import { canBypass } from '@shared/tools/bitsmixer/edit/bypass';
import { canRepeat, defaultRepeat } from '@shared/tools/bitsmixer/edit/repeat';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { DEFAULT_ENCODING } from '@shared/tools/bitsmixer/encodings/encodings';
import {
  openInStores,
  parsed,
  savedFromStores,
  sheetWith,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { nameNode } from './node-name';
import { Rng } from './rng-test-utils';
import { useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';
import { useSourceStore } from './source-store';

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
];

const NAMES = ['Key', 'Data', 'key', 'Hex', 'Output', '', 'Bytes'];
const TEXTS = ['abc', 'Hello, world', 'καλημέρα', '{{a}} and {{b}}', '$x $y'];

type Edit =
  | { do: 'add'; sheet: string; node: NewNode; at: { x: number; y: number } }
  | { do: 'remove'; sheet: string; id: string }
  | { do: 'move'; sheet: string; id: string; x: number; y: number }
  | { do: 'name'; sheet: string; id: string; text: string }
  | { do: 'param'; sheet: string; id: string; param: string; value: BmParam }
  | { do: 'value'; sheet: string; id: string; text: string }
  | { do: 'number'; sheet: string; id: string; text: string }
  | {
      do: 'connect';
      sheet: string;
      from: { node: string; port: string };
      to: { node: string; port: string };
    }
  | { do: 'disconnect'; sheet: string; to: { node: string; port: string } }
  | { do: 'repeat'; sheet: string; id: string; on: boolean }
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
    case 'name':
      return node ? { do: 'name', sheet: sheet.id, id: node.id, text: rng.pick(NAMES) } : add;
    case 'param': {
      const op = nodes.filter(n => n.kind === 'op');
      if (!op.length) return add;
      const n = rng.pick(op);
      if (n.kind !== 'op') return add;
      const spec = specOf(n.op);
      const param = spec?.params.length ? rng.pick(spec.params) : undefined;
      if (!param) return add;
      const value: BmParam =
        n.op === 'text.template.fill' && param.id === 'template'
          ? rng.pick(TEXTS)
          : param.type === 'bool'
            ? rng.int(2) === 0
            : param.type === 'enum' && param.values?.length
              ? rng.pick(param.values)
              : ((param.default as BmParam | undefined) ?? '');
      return { do: 'param', sheet: sheet.id, id: n.id, param: param.id, value };
    }
    case 'value': {
      const inputs = nodes.filter(n => n.kind === 'input');
      return inputs.length
        ? { do: 'value', sheet: sheet.id, id: rng.pick(inputs).id, text: rng.pick(TEXTS) }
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
      if (!a || !b) return add;
      const outs = portsOf(a).filter(p => p.direction === 'out');
      const ins = portsOf(b).filter(p => p.direction === 'in');
      if (!outs.length || !ins.length) return add;
      return {
        do: 'connect',
        sheet: sheet.id,
        from: { node: a.id, port: rng.pick(outs).id },
        to: { node: b.id, port: rng.pick(ins).id },
      };
    }
    case 'disconnect':
      return sheet.edges.length
        ? { do: 'disconnect', sheet: sheet.id, to: rng.pick(sheet.edges).to }
        : add;
    case 'repeat':
    case 'bypass':
      return node ? { do: kind, sheet: sheet.id, id: node.id, on: rng.int(3) > 0 } : add;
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
      case 'name':
        edits.nameNode(doc, edit.sheet, edit.id, edit.text);
        break;
      case 'param':
        edits.setParam(doc, edit.sheet, edit.id, edit.param, edit.value);
        break;
      case 'value':
        edits.setInputValue(doc, edit.sheet, edit.id, {
          bytes: new TextEncoder().encode(edit.text),
          mode: 'text',
        });
        break;
      case 'number':
        edits.setInputValue(doc, edit.sheet, edit.id, { number: edit.text });
        break;
      case 'connect':
        edits.connect(doc, edit.sheet, edit.from, edit.to);
        break;
      case 'disconnect':
        edits.disconnect(doc, edit.sheet, edit.to);
        break;
      case 'repeat':
        edits.setRepeat(doc, edit.sheet, edit.id, edit.on);
        break;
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
      store.setParam(edit.id, edit.param, edit.value);
      return true;
    }
    case 'value': {
      if (node?.kind !== 'input') return false;
      const bytes = new TextEncoder().encode(edit.text);
      const ref = inlineRef(node.source, bytes, { mode: 'text', encoding: DEFAULT_ENCODING });
      useSourceStore.getState().patch(node.source, { ref });
      return true;
    }
    case 'number':
      if (node?.kind !== 'input.number') return false;
      store.setInputFields(edit.id, { text: edit.text });
      return true;
    case 'connect':
      return store.connect(edit.from, edit.to);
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
      if (!canRepeat(node) || node.kind !== 'op') return false;
      store.setRepeat([edit.id], node.repeat ?? defaultRepeat(specOf(node.op)));
      return true;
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

/** The document the sequences start from: a sheet with an Input wired through Hex into a view */
function start(): ManifestDoc {
  const first = sheetWith([]);
  return parsed(asJson(edits.editedManifest(edits.editDocument(first, true))));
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
    for (const kind of ['disconnect', 'repeat', 'bypass', 'report', 'addSheet', 'removeSheet'])
      expect(accepted[kind]).toBeGreaterThan(5);
  });

  it.each(Array.from({ length: SEEDS }, (_, i) => i + 1))('seed %i', seed => {
    const rng = new Rng(seed);
    const manifest = start();
    openInStores(manifest);
    const doc = edits.editDocument(manifest, true);
    const done: Edit[] = [];
    for (let step = 0; step < STEPS; step++) {
      const edit = randomEdit(rng, doc);
      done.push(edit);
      const tool = byTool(doc, edit);
      const app = byApp(edit);
      if (tool !== false) accepted[edit.do] = (accepted[edit.do] ?? 0) + 1;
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
