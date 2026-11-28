/**
 * The glue between the sheet and the engine (docs/en/architecture/bitsmixer/UI.md, "The glue"):
 * what part of the sheet is the engine's graph, and the edits that turn one graph into the next.
 *
 * - An op node is an engine `op` node with its parameters; a file or input node whose source has
 *   data is an `input` node with the source's value (a file the host opened, an entry of the
 *   document's container, typed bytes). One without data, the monitors and the opaque nodes
 *   aren't in the engine's graph (a monitor only reads windows of the value wired into it).
 * - A text monitor whose value is in the graph adds a hidden op, its line index (`<id>~lines`),
 *   wired from the same value.
 * - A Tree monitor whose record is in the graph adds a hidden op per pin (`<id>~pin~<pin>`,
 *   `parse.path.<type>`), wired from the same record; a wire from a pin's port is that op's. While
 *   a pin's path is typed, `<id>~check` (`parse.path.check`) checks it (task 120); so does a Query
 *   node's expression being typed (task 121: `<query>~check`). While a pin's
 *   value is copied, `<id>~copy` (`parse.path.bytes`) finds its item's bytes (task 120 fix 1).
 * - An Entropy view whose value is in the graph adds a hidden op for its mode (task 140): Entropy
 *   (`<id>~entropy`, its Block size) or Byte frequency (`<id>~freq`), wired from the same value.
 * - A wire is the engine's when both its ends are; a wire into a parameter's port is a wired
 *   parameter (`aes.key`).
 * - A bypassed op is the engine's `bypass` (task 122). Its other outputs give no value (Query's
 *   `count`), so their wires aren't the engine's: what reads them waits as for an unplugged input.
 *   One bypassed without a pair keeps its wires, so the nodes after it show its error.
 * - A repeating op is the engine's `repeat` (task 123), every field given; a change of it (the
 *   pass given too) is a `setRepeat`. One repeating without a pair is sent as it is: the engine
 *   marks it with repeatNoPair.
 * - `diffGraphs` gives the edits in an order the engine accepts: wires out first, then nodes out,
 *   nodes in, parameters and inputs, wires in. Pure, so the order is tested.
 */
import type {
  BmEdit,
  BmGraph,
  BmInputValue,
  BmNode,
  BmWire,
} from '@shared/tools/bitsmixer/client/types';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import { specOf } from './ops';
import { flowOf, outputTypeOf } from '@/bitsmixer/stores/ports';
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import { passingPair } from '@/bitsmixer/stores/bypass';
import { engineRepeat } from '@/bitsmixer/stores/repeat';
import { MONITOR_IN, TEXT_AUTO } from '@/bitsmixer/stores/types';
import type { BmSheet, TreeMonitorNode } from '@/bitsmixer/stores/types';
import {
  checkNodeId,
  completeNodeId,
  copyNodeId,
  pinNodeId,
  queryProbeId,
  usePinDrafts,
  textItemId,
  type CopyProbe,
  type PinDraft,
} from '@/bitsmixer/stores/pin-drafts';

export { checkNodeId, pinNodeId };
import { sourceValue } from '@/bitsmixer/stores/source-store';
import { numberInputHex } from '@/bitsmixer/stores/number-input';
import { listIndexOf } from '@/bitsmixer/features/tree/pin-model';
import {
  checkGraph,
  checkOutputEnd,
  isCheckQuery,
  type CheckGraph,
} from '@/bitsmixer/stores/check';
import type { Edge } from '@features/node-canvas/graph/edges';
import { converterOf, missingInput } from '@/bitsmixer/stores/ports';
import { converterId, passesThrough } from '@/bitsmixer/stores/converters';
import type { BmEdge } from '@/bitsmixer/stores/types';

/** The List input's items (task 133): the internal op that reads its lines */
export const LIST_LINES_OP = 'list.make.lines';

/** The engine's id of a List input's text (a sheet's ids never have a `~`) */
export function listTextId(node: string): string {
  return `${node}~text`;
}

/** Item at: a Text view's item of a list (task 131), a pin on a list's row (task 131 fix 1) */
export const ITEM_AT_OP = 'list.shape.item-at';

/**
 * The engine's graph of a sheet; `valueOf` gives a source's engine value (the source store's)
 *
 * A Reroute (task 160) is never in the engine's graph: a wire that arrives at its input leaves
 * from its output, so `engineEndOf` walks a wire's start back through the reroutes it passed and
 * the graph carries one wire from the real source to the real receiver. The converter chip of a
 * wire belongs to the segment its receiver ends on, and comes along with the resolved wire.
 */
export function projectGraph(
  sheet: BmSheet,
  valueOf: (source: string | null) => BmInputValue | null = sourceValue,
  drafts: Record<string, PinDraft> = usePinDrafts.getState().drafts,
  probes: Record<string, CopyProbe> = usePinDrafts.getState().probes,
  queries: Record<string, readonly string[]> = usePinDrafts.getState().queries,
  completes: Record<string, string> = usePinDrafts.getState().completes,
  steps: Record<string, number> = usePinDrafts.getState().steps,
  /** Filled with each Check monitor's hidden graph (task 134), when given */
  checks?: Map<string, CheckGraph>,
  /** The encodings the Text views' Auto found (task 144), for their line index */
  detected: Record<string, string> = usePinDrafts.getState().detected
): BmGraph {
  const nodes: Record<string, BmNode> = {};
  for (const n of sheet.nodes) {
    if (n.kind === 'op') {
      const spec = specOf(n.op);
      nodes[n.id] = {
        type: 'op',
        op: n.op,
        ...(spec ? { opVersion: spec.version } : {}),
        params: { ...n.params },
        ...(n.bypass ? { bypass: true } : {}),
        ...(n.repeat ? { repeat: engineRepeat(n.repeat) } : {}),
      };
    } else if (n.kind === 'file' || n.kind === 'input') {
      const value = valueOf(n.source);
      if (value) nodes[n.id] = { type: 'input', value };
    } else if (n.kind === 'input.number') {
      // The Number input (task 133): its number value, typed
      nodes[n.id] = { type: 'input', value: { hex: numberInputHex(n), valueType: 'number' } };
    }
  }
  const wires: BmWire[] = [];
  // The List input (task 133): its text a hidden input, read by the internal op list.make.lines,
  // which is the node itself in the engine's graph (so a wire from it is that op's)
  for (const n of sheet.nodes) {
    if (n.kind !== 'input.list') continue;
    const value = valueOf(n.source);
    if (!value) continue;
    const spec = specOf(LIST_LINES_OP);
    nodes[listTextId(n.id)] = { type: 'input', value: { ...value, valueType: 'text' } };
    nodes[n.id] = {
      type: 'op',
      op: LIST_LINES_OP,
      ...(spec ? { opVersion: spec.version } : {}),
      params: { itemType: n.itemType, mark: n.mark, group: n.group, as: n.as },
    };
    wires.push({ from: `${listTextId(n.id)}.out`, to: `${n.id}.in` });
  }
  // Where a sheet's output port is in the engine: its node's, or a pin's hidden op (null while
  // it isn't in the graph)
  const endOf = (from: { node: string; port: string }): string | null => {
    const e = engineEndOf(sheet, from);
    return e && nodes[e.node] ? `${e.node}.${e.port}` : null;
  };
  // What a wire gives its port (task 136): a converter that runs is a hidden op between its ends
  // (`<to>~conv~<port>`, Decode text or Encode text with the wire's parameters), wired from the
  // wire's start; any other wire, its start (an Encode text at UTF-8 passes the text's bytes on)
  const intoEnd = (e: BmEdge): string | null => {
    const from = endOf(e.from);
    if (!from) return null;
    const conv = converterOf(sheet, e);
    if (!conv || passesThrough(conv)) return from;
    const id = converterId(e.to);
    if (!nodes[id]) {
      const spec = specOf(conv.op);
      nodes[id] = {
        type: 'op',
        op: conv.op,
        ...(spec ? { opVersion: spec.version } : {}),
        params: { ...conv.params },
      };
      wires.push({ from, to: `${id}.in` });
    }
    return `${id}.out`;
  };
  // A Tree monitor's pins (task 120): a hidden op each, reading the record wired into the
  // monitor; a record pin can feed another monitor, so the monitors are taken until none adds more
  const trees = sheet.nodes.filter((n): n is TreeMonitorNode => n.kind === 'monitor.tree');
  const done = new Set<string>();
  for (let more = true; more; ) {
    more = false;
    for (const t of trees) {
      if (done.has(t.id)) continue;
      const e = sheet.edges.find(x => x.to.node === t.id && x.to.port === MONITOR_IN);
      const from = e ? endOf(e.from) : null;
      if (!from) continue;
      done.add(t.id);
      more = true;
      // A Tree view on a list (task 131 fix 1): a pin is an item, Item at with its index; a path
      // that isn't an index has no hidden op (its row says so)
      if (e && isList(outputTypeOf(sheet, e.from))) {
        const spec = specOf(ITEM_AT_OP);
        for (const pin of t.pins) {
          const index = listIndexOf(pin.path);
          if (index === null) continue;
          const id = pinNodeId(t.id, pin.id);
          nodes[id] = {
            type: 'op',
            op: ITEM_AT_OP,
            ...(spec ? { opVersion: spec.version } : {}),
            params: { index },
          };
          wires.push({ from, to: `${id}.in` });
        }
        continue;
      }
      for (const pin of t.pins) {
        // A list pin (task 131): the array's items, `parse.path.list` with the item type
        const item = itemOf(pin.type);
        const op = item ? 'parse.path.list' : `parse.path.${pin.type}`;
        const spec = specOf(op);
        const id = pinNodeId(t.id, pin.id);
        nodes[id] = {
          type: 'op',
          op,
          ...(spec ? { opVersion: spec.version } : {}),
          params: {
            path: pin.path,
            ...(pin.first ? { first: true } : {}),
            ...(item ? { itemType: item } : {}),
          },
        };
        wires.push({ from, to: `${id}.in` });
      }
      // A copy from a pin: its item's own bytes, while it's asked (features/tree/copy.ts)
      const probe = probes[t.id];
      if (probe) {
        const spec = specOf('parse.path.bytes');
        nodes[copyNodeId(t.id)] = {
          type: 'op',
          op: 'parse.path.bytes',
          ...(spec ? { opVersion: spec.version } : {}),
          params: { path: probe.path, ...(probe.first ? { first: true } : {}) },
        };
        wires.push({ from, to: `${copyNodeId(t.id)}.in` });
      }
      // A row menu's queries, for their counts (task 121)
      const qspec = specOf('parse.record.query');
      (queries[t.id] ?? []).forEach((expression, k) => {
        const id = queryProbeId(t.id, k);
        nodes[id] = {
          type: 'op',
          op: 'parse.record.query',
          ...(qspec ? { opVersion: qspec.version } : {}),
          params: { expression },
        };
        wires.push({ from, to: `${id}.in` });
      });
    }
  }
  // The Check monitors (task 134): each checkable row a chain of hidden ops, and the summary
  // whose outputs are the node's; rows that can't be checked are counted, with no ops
  for (const c of sheet.nodes) {
    if (c.kind !== 'monitor.check') continue;
    const edgeOf = (letter: string) =>
      sheet.edges.find(x => x.to.node === c.id && x.to.port === letter);
    const g = checkGraph(
      c,
      {
        type: letter => {
          const e = edgeOf(letter);
          return e ? outputTypeOf(sheet, e.from) : undefined;
        },
        noValue: letter => {
          const e = edgeOf(letter);
          return (
            !!e && missingInput(sheet, e.from.node, new Set(), s => valueOf(s) !== null) !== null
          );
        },
      },
      {
        endOf: letter => {
          const e = edgeOf(letter);
          return e ? endOf(e.from) : null;
        },
        versionOf: op => specOf(op)?.version,
      }
    );
    Object.assign(nodes, g.nodes);
    wires.push(...g.wires);
    checks?.set(c.id, g);
  }
  // A path being typed (a pin's, a Query node's expression, task 121, or a Check row's, task
  // 134): the engine's parser checks it (no input)
  const pathCheck = (id: string, d: PinDraft) => {
    const spec = specOf('parse.path.check');
    nodes[checkNodeId(id)] = {
      type: 'op',
      op: 'parse.path.check',
      ...(spec ? { opVersion: spec.version } : {}),
      params: { path: d.text, language: d.language ?? 'jsonpath' },
    };
  };
  for (const t of sheet.nodes) {
    const d = drafts[t.id];
    if (!d || (t.kind !== 'monitor.tree' && t.kind !== 'op')) continue;
    pathCheck(t.id, d);
  }
  for (const [id, d] of Object.entries(drafts)) if (isCheckQuery(id)) pathCheck(id, d);
  for (const e of sheet.edges) {
    if (!endOf(e.from) || !nodes[e.to.node]) continue;
    // A newer BinEye's converter (task 136): not this build's to run, so what it feeds waits as for
    // an unplugged input
    if (e.converter?.raw) continue;
    // A list wire whose type no longer holds (an item type changed upstream, a list reaching an
    // op that would give a list per item, task 131): not the engine's, so what it feeds waits as
    // for an unplugged input. Any other mismatch is the engine's to refuse, as before
    const ty = flowOf(sheet, e.to.node).typing;
    if (ty && !ty.ok && isList(outputTypeOf(sheet, e.from))) {
      if (ty.error !== 'types' || ty.port === e.to.port) continue;
    }
    const from = intoEnd(e);
    if (from) wires.push({ from, to: `${e.to.node}.${e.to.port}` });
  }
  // A Query field completing (task 121): the prefix's query, from the Query's own record
  for (const [query, expression] of Object.entries(completes)) {
    const e = sheet.edges.find(x => x.to.node === query && x.to.port === 'in');
    // A Check row's path (task 134): its hidden Query's record
    const from = isCheckQuery(query)
      ? (wires.find(w => w.to === `${query}.in`)?.from ?? null)
      : e && nodes[query]
        ? endOf(e.from)
        : null;
    if (!from) continue;
    const spec = specOf('parse.record.query');
    const id = completeNodeId(query);
    nodes[id] = {
      type: 'op',
      op: 'parse.record.query',
      ...(spec ? { opVersion: spec.version } : {}),
      params: { expression },
    };
    wires.push({ from, to: `${id}.in` });
  }
  // Decode text on Detect (task 135): a hidden Detect encoding on the same input, which the strip
  // names (the same bytes, the same pick), and its candidates as JSON for the strip's hover. Not on
  // a list: Detect encoding gives a record, which the run per item refuses
  for (const n of sheet.nodes) {
    if (n.kind !== 'op' || n.op !== DECODE_OP || n.params.encoding !== 'detect') continue;
    const e = sheet.edges.find(x => x.to.node === n.id && x.to.port === 'in');
    const from = e ? intoEnd(e) : null;
    if (!e || !from || isList(outputTypeOf(sheet, e.from))) continue;
    const det = detectId(n.id);
    const detSpec = specOf(DETECT_OP);
    nodes[det] = {
      type: 'op',
      op: DETECT_OP,
      ...(detSpec ? { opVersion: detSpec.version } : {}),
      params: {},
    };
    wires.push({ from, to: `${det}.in` });
    const json = detectJsonId(n.id);
    const fmtSpec = specOf(FORMAT_JSON_OP);
    nodes[json] = {
      type: 'op',
      op: FORMAT_JSON_OP,
      ...(fmtSpec ? { opVersion: fmtSpec.version } : {}),
      params: { style: 'minified' },
    };
    wires.push({ from: `${det}.candidates`, to: `${json}.in` });
  }
  // List archive and Extract file on Detect (task 141 fix 1): a hidden Archive format on the same
  // input, which the strip names ("found: tar (ustar)"), by the ops' own rule. Not on a list
  for (const n of sheet.nodes) {
    if (n.kind !== 'op' || !ARCHIVE_OPS.has(n.op) || (n.params.format ?? 'detect') !== 'detect')
      continue;
    const e = sheet.edges.find(x => x.to.node === n.id && x.to.port === 'in');
    const from = e ? intoEnd(e) : null;
    if (!e || !from || isList(outputTypeOf(sheet, e.from))) continue;
    const id = archiveDetectId(n.id);
    const spec = specOf(ARCHIVE_DETECT_OP);
    nodes[id] = {
      type: 'op',
      op: ARCHIVE_DETECT_OP,
      ...(spec ? { opVersion: spec.version } : {}),
      params: {},
    };
    wires.push({ from, to: `${id}.in` });
  }
  // A record's JSON (task 135 fix 1): a hidden Format JSON (minified) on each op's record output
  // and on each record a Text view shows. The strip's preview is its start, a Text view shows it as
  // text, never the record's own bytes (its input, then its index). The engine runs it only when
  // one of them asks. XML and HTML have no single JSON form: there it refuses, and the strip and
  // the view say what the record is instead
  const recordJson = (from: string): string => {
    const dot = from.lastIndexOf('.');
    const id = recordJsonId(from.slice(0, dot), from.slice(dot + 1));
    if (!nodes[id]) {
      const fmtSpec = specOf(FORMAT_JSON_OP);
      nodes[id] = {
        type: 'op',
        op: FORMAT_JSON_OP,
        ...(fmtSpec ? { opVersion: fmtSpec.version } : {}),
        params: { style: 'minified', bytesItems: 'base64' },
      };
      wires.push({ from, to: `${id}.in` });
    }
    return id;
  };
  for (const n of sheet.nodes) {
    if (n.kind !== 'op') continue;
    const spec = specOf(n.op);
    for (const p of spec?.outputs ?? []) {
      if (p.internal || p.type !== 'record' || p.id === 'comments') continue;
      if (outputTypeOf(sheet, { node: n.id, port: p.id }) !== 'record') continue;
      const from = endOf({ node: n.id, port: p.id });
      if (from) recordJson(from);
    }
  }
  // A text monitor's line index (UI.md, "The text monitor's line index"): a hidden op reading the
  // value wired into the monitor
  for (const n of sheet.nodes) {
    if (n.kind !== 'monitor.text') continue;
    const e = sheet.edges.find(x => x.to.node === n.id && x.to.port === MONITOR_IN);
    const fromNode = e && sheet.nodes.find(x => x.id === e.from.node);
    const from = e ? endOf(e.from) : null;
    if (!e || !fromNode || !from) continue;
    let type = outputTypeOf(sheet, e.from);
    let indexed = from;
    // A record isn't text: the view shows its JSON (task 135 fix 1), and indexes that
    if (type === 'record') {
      indexed = `${recordJson(from)}.out`;
      type = 'text';
    }
    const item = itemOf(type);
    if (item) {
      // A list (task 131): the view shows one item, a hidden Item at on the list, and indexes it
      const spec = specOf(ITEM_AT_OP);
      nodes[textItemId(n.id)] = {
        type: 'op',
        op: ITEM_AT_OP,
        ...(spec ? { opVersion: spec.version } : {}),
        params: { index: steps[n.id] ?? 0 },
      };
      wires.push({ from, to: `${textItemId(n.id)}.in` });
      indexed = `${textItemId(n.id)}.out`;
      type = item;
    }
    // A number or a bool is shown as its value, one line (task 131 fix 1): no lines to index, and
    // the index (bytes in) would be refused, as it was for a number pin since task 120
    if (type === 'number' || type === 'bool') continue;
    const text = type === 'text';
    // Auto (task 144): a hidden Detect encoding on the bytes shown (a list's item), whose Encoding
    // and Found the view reads (never its Candidates, a record that shares the whole input). Never
    // on a text (UTF-8 already) or a record's JSON
    let encoding = n.encoding;
    if (n.encoding === TEXT_AUTO && !text) {
      const det = textDetectId(n.id);
      const detSpec = specOf(DETECT_OP);
      nodes[det] = {
        type: 'op',
        op: DETECT_OP,
        ...(detSpec ? { opVersion: detSpec.version } : {}),
        params: {},
      };
      wires.push({ from: indexed, to: `${det}.in` });
      // The lines are counted once the encoding is known: in its units, and after the detector,
      // which a 1 GiB count would otherwise hold up on the web's one thread
      if (detected[n.id] === undefined) continue;
      encoding = detected[n.id];
    }
    const op = text ? 'text.lines.index' : 'bytes.lines.index';
    const spec = specOf(op);
    const id = lineIndexId(n.id);
    nodes[id] = {
      type: 'op',
      op,
      ...(spec ? { opVersion: spec.version } : {}),
      params: { unit: lineUnit(text ? 'utf-8' : encoding) },
    };
    wires.push({ from: indexed, to: `${id}.in` });
  }
  // The Entropy view (task 140): its mode's op, hidden, on the value wired into it
  for (const n of sheet.nodes) {
    if (n.kind !== 'monitor.entropy') continue;
    const e = sheet.edges.find(x => x.to.node === n.id && x.to.port === MONITOR_IN);
    const from = e ? endOf(e.from) : null;
    if (!from) continue;
    const entropy = n.mode === 'entropy';
    const op = entropy ? ENTROPY_OP : FREQUENCY_OP;
    const spec = specOf(op);
    const id = entropy ? entropyId(n.id) : frequencyId(n.id);
    nodes[id] = {
      type: 'op',
      op,
      ...(spec ? { opVersion: spec.version } : {}),
      params: entropy ? { blockSize: n.blockSize } : {},
    };
    wires.push({ from, to: `${id}.in` });
  }
  wires.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return { nodes, wires };
}

/** The Entropy view's ops (task 140) */
export const ENTROPY_OP = 'analyse.bytes.entropy';
export const FREQUENCY_OP = 'analyse.bytes.frequency';

/** The Entropy view's hidden Entropy op (task 140) */
export function entropyId(monitor: string): string {
  return `${monitor}~entropy`;
}

/** The Entropy view's hidden Byte frequency op (task 140) */
export function frequencyId(monitor: string): string {
  return `${monitor}~freq`;
}

const checksMemo = new WeakMap<
  readonly BmSheet['nodes'][number][],
  WeakMap<readonly Edge[], Map<string, CheckGraph>>
>();

/**
 * Each Check monitor's hidden graph, as projectGraph makes it for the sheet (task 134): which
 * hidden op is a row's result, its left and right values, its bools. Memoised per sheet
 */
export function checkGraphsOf(
  sheet: BmSheet,
  valueOf?: (source: string | null) => BmInputValue | null
): Map<string, CheckGraph> {
  // Another source of values (the tests'): not memoised
  if (valueOf) {
    const m = new Map<string, CheckGraph>();
    projectGraph(sheet, valueOf, {}, {}, {}, {}, {}, m);
    return m;
  }
  let byEdges = checksMemo.get(sheet.nodes);
  if (!byEdges) {
    byEdges = new WeakMap();
    checksMemo.set(sheet.nodes, byEdges);
  }
  let m = byEdges.get(sheet.edges);
  if (!m) {
    m = new Map();
    projectGraph(sheet, sourceValue, {}, {}, {}, {}, {}, m);
    byEdges.set(sheet.edges, m);
  }
  return m;
}

/**
 * Where the value on a sheet's output port is in the engine: the node's own port, or for a Tree
 * monitor's pin, its hidden op's. A Reroute's output isn't in the engine at all: the value is
 * whatever feeds the reroute, walked back through any number of them (task 160). A reroute with
 * nothing on its input names no engine end: what it feeds waits, as for an unplugged input.
 */
export function engineEndOf(
  sheet: BmSheet,
  from: { node: string; port: string }
): { node: string; port: string } | null {
  let cur = from;
  for (let hops = 0; hops < 64; hops++) {
    const n = sheet.nodes.find(x => x.id === cur.node);
    if (n?.kind !== 'reroute') break;
    const e = sheet.edges.find(x => x.to.node === cur.node && x.to.port === 'in');
    if (!e) return null;
    cur = e.from;
  }
  // A bypassed node's other outputs give no value (task 122)
  const pair = passingPair(sheet.nodes.find(x => x.id === cur.node));
  if (pair && cur.port !== pair.to) return null;
  const node = sheet.nodes.find(x => x.id === cur.node);
  if (node?.kind === 'monitor.tree') return { node: pinNodeId(node.id, cur.port), port: 'out' };
  // The Check monitor's outputs are its summary's (task 134)
  if (node?.kind === 'monitor.check') return checkOutputEnd(node.id, cur.port);
  return cur;
}

const DECODE_OP = 'text.encoding.decode';
const DETECT_OP = 'text.encoding.detect';
const FORMAT_JSON_OP = 'parse.json.format';

/** Decode text on Detect (task 135): its hidden Detect encoding, and that one's candidates as JSON */
/** List archive's and Extract file's hidden Archive format, on Detect (task 141 fix 1) */
export function archiveDetectId(node: string): string {
  return `${node}~archive`;
}
export const ARCHIVE_DETECT_OP = 'compress.archive.detect';
const ARCHIVE_OPS = new Set(['compress.archive.list', 'compress.archive.extract']);

/** A Text view's Auto (task 144): its hidden Detect encoding */
export function textDetectId(monitor: string): string {
  return `${monitor}~autoDetect`;
}

export function detectId(decode: string): string {
  return `${decode}~detect`;
}
export function detectJsonId(decode: string): string {
  return `${decode}~detectJson`;
}

/**
 * A record's JSON (task 135 fix 1): the hidden Format JSON on the record a node's port gives (its
 * engine end: an op's port, or a pin's hidden op)
 */
export function recordJsonId(node: string, port: string): string {
  return `${node}~json~${port}`;
}

/** A record's hidden JSON (task 135 fix 1) */
export function isRecordJsonNode(id: string): boolean {
  return id.includes('~json~');
}

/** The engine's id of a text monitor's line index (a sheet's ids never have a `~`) */
export function lineIndexId(monitor: string): string {
  return `${monitor}~lines`;
}

/** A Tree monitor's pin's hidden op (task 120) */
export function isPinNode(id: string): boolean {
  return id.includes('~pin~');
}

/** A node the page added to the engine's graph, not one of the sheet's */
export function isHiddenNode(id: string): boolean {
  return id.includes('~');
}

/** What a newline is for the line index, in an encoding */
export function lineUnit(encoding: string): string {
  switch (encodingOf(encoding)?.kind) {
    case 'utf-16le':
      return 'utf16le';
    case 'utf-16be':
      return 'utf16be';
    case 'utf-32le':
      return 'utf32le';
    case 'utf-32be':
      return 'utf32be';
    default:
      return 'byte';
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether a node changed in a way an edit can't express (another op, or kind): remove and add */
function replaced(a: BmNode, b: BmNode): boolean {
  if (a.type !== b.type) return true;
  if (a.type === 'op' && b.type === 'op') return a.op !== b.op || a.opVersion !== b.opVersion;
  return false;
}

/** The edits that turn `prev` into `next`, in an order the engine accepts */
export function diffGraphs(prev: BmGraph, next: BmGraph): BmEdit[] {
  const prevWires = new Map((prev.wires ?? []).map(w => [w.to, w]));
  const nextWires = new Map((next.wires ?? []).map(w => [w.to, w]));
  const gone = new Set<string>();
  const added = new Set<string>();
  for (const [id, a] of Object.entries(prev.nodes)) {
    const b = next.nodes[id];
    if (!b || replaced(a, b)) gone.add(id);
  }
  for (const id of Object.keys(next.nodes)) {
    if (!prev.nodes[id] || gone.has(id)) added.add(id);
  }
  const nodeOf = (end: string) => end.slice(0, end.indexOf('.'));
  // A wire whose source isn't a graph node came from a Reroute (task 160): the graph carries the
  // wire from the reroute's real source, named here, so the diff sees one wire in and out
  const graphFrom = (w: BmWire, graph: BmGraph): string | null =>
    graph.nodes[nodeOf(w.from)] ? w.from : null;
  const touches = (w: BmWire) => {
    const from = graphFrom(w, next) ?? graphFrom(w, prev);
    return (from !== null && gone.has(nodeOf(from))) || gone.has(nodeOf(w.to));
  };

  const edits: BmEdit[] = [];
  // Wires out: removed, changed, or on a node that goes (removing the node would take them, but
  // an explicit disconnect keeps the order plain)
  for (const [to, w] of prevWires) {
    const n = nextWires.get(to);
    if (touches(w)) continue;
    if (!n || n.from !== w.from) edits.push({ disconnect: { to } });
  }
  for (const id of gone) edits.push({ removeNode: id });
  for (const id of added) edits.push({ addNode: { id, ...next.nodes[id] } });
  // Parameters and inputs of the nodes that stay
  for (const [id, b] of Object.entries(next.nodes)) {
    const a = prev.nodes[id];
    if (!a || added.has(id)) continue;
    if (a.type === 'op' && b.type === 'op') {
      const ap = a.params ?? {};
      const bp = b.params ?? {};
      for (const [param, value] of Object.entries(bp)) {
        if (!sameJson(ap[param], value)) {
          edits.push({ setParam: { node: id, param, value } });
        }
      }
      for (const param of Object.keys(ap)) {
        if (!(param in bp)) edits.push({ resetParam: { node: id, param } });
      }
      if ((a.bypass ?? false) !== (b.bypass ?? false)) {
        edits.push({ setBypass: { node: id, bypass: b.bypass ?? false } });
      }
      if (!sameJson(a.repeat ?? null, b.repeat ?? null)) {
        edits.push({ setRepeat: { node: id, repeat: b.repeat ?? null } });
      }
    } else if (a.type === 'input' && b.type === 'input' && !sameJson(a.value, b.value)) {
      edits.push({ setInput: { node: id, value: b.value } });
    }
  }
  // Wires in: new or changed, and every wire of a node that was added again
  const connects: BmWire[] = [];
  for (const [to, w] of nextWires) {
    const p = prevWires.get(to);
    if (
      !p ||
      p.from !== w.from ||
      touches(p) ||
      added.has(nodeOf(w.from)) ||
      added.has(nodeOf(to))
    ) {
      connects.push(w);
    }
  }
  // Upstream first (task 134): a wire's type is checked against what its source gives now, so a
  // node's inputs are wired before what reads it (a test run per item on a Query's Values gives a
  // list only once its input is wired, and All after it takes a list)
  const into = new Map<string, BmWire[]>();
  for (const w of connects) {
    const n = nodeOf(w.to);
    const list = into.get(n);
    if (list) list.push(w);
    else into.set(n, [w]);
  }
  const done = new Set<string>();
  const visit = (node: string) => {
    if (done.has(node)) return;
    done.add(node);
    for (const w of into.get(node) ?? []) visit(nodeOf(w.from));
    for (const w of into.get(node) ?? []) {
      // A wire whose source is a Reroute names no graph node (task 160): it goes in below
      if (next.nodes[nodeOf(w.from)]) edits.push({ connect: { from: w.from, to: w.to } });
    }
  };
  for (const w of connects) visit(nodeOf(w.to));
  // A wire whose source is a Reroute names no graph node (task 160): connect it from the source
  // the graph carries now, after everything upstream of it
  for (const w of connects) {
    if (!next.nodes[nodeOf(w.from)]) edits.push({ connect: { from: w.from, to: w.to } });
  }
  return edits;
}

/** Applies one edit to a graph, as the engine does (for the glue's own record of what it sent) */
export function applyEdit(graph: BmGraph, edit: BmEdit): BmGraph {
  const nodes = { ...graph.nodes };
  let wires = [...(graph.wires ?? [])];
  if ('disconnect' in edit) wires = wires.filter(w => w.to !== edit.disconnect.to);
  else if ('connect' in edit) {
    wires = wires.filter(w => w.to !== edit.connect.to);
    wires.push({ from: edit.connect.from, to: edit.connect.to });
  } else if ('removeNode' in edit) {
    const id = edit.removeNode;
    delete nodes[id];
    wires = wires.filter(w => !w.from.startsWith(id + '.') && !w.to.startsWith(id + '.'));
  } else if ('addNode' in edit) {
    const { id, wires: _ignored, ...node } = edit.addNode;
    void _ignored;
    nodes[id] = node as BmNode;
  } else if ('setParam' in edit) {
    const n = nodes[edit.setParam.node];
    if (n?.type === 'op') {
      nodes[edit.setParam.node] = {
        ...n,
        params: { ...n.params, [edit.setParam.param]: edit.setParam.value },
      };
    }
  } else if ('resetParam' in edit) {
    const n = nodes[edit.resetParam.node];
    if (n?.type === 'op') {
      const params = { ...n.params };
      delete params[edit.resetParam.param];
      nodes[edit.resetParam.node] = { ...n, params };
    }
  } else if ('setBypass' in edit) {
    const n = nodes[edit.setBypass.node];
    if (n?.type === 'op') {
      const { bypass: _old, ...rest } = n;
      void _old;
      nodes[edit.setBypass.node] = edit.setBypass.bypass ? { ...rest, bypass: true } : rest;
    }
  } else if ('setRepeat' in edit) {
    const n = nodes[edit.setRepeat.node];
    if (n?.type === 'op') {
      const { repeat: _old, ...rest } = n;
      void _old;
      const r = edit.setRepeat.repeat;
      nodes[edit.setRepeat.node] = r ? { ...rest, repeat: r } : rest;
    }
  } else if ('setInput' in edit) {
    const n = nodes[edit.setInput.node];
    if (n?.type === 'input') nodes[edit.setInput.node] = { ...n, value: edit.setInput.value };
  }
  wires.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return { nodes, wires };
}
