import { normalizeAngle } from '@features/node-canvas/geometry/ports';
import {
  DEFAULT_JUNCTION_DIRECTIONS,
  JUNCTION_MIN_SEPARATION,
} from '@features/node-canvas/nodes/junction';
/**
 * The sheet and its sources as a manifest, and back (DOCUMENT.md, "The manifest"). Pure.
 *
 * - Every sheet is read and written, in the manifest's order, and the active one (`activeSheet`,
 *   ); the manifest's unknown fields and every node and source this build doesn't know
 *   are kept as they were read, and written back.
 * - A node's unknown fields ride along in its `extra`; an opaque node is its raw object.
 * - Sources are written in the order they were read, new ones after.
 */
import type {
  ConvertedEdgeDoc,
  EdgeDoc,
  ManifestDoc,
  NodeDoc,
  OpNodeDoc,
  SheetDoc,
  SourceDoc,
  SourceNodeDoc,
  TwinSocketsDoc,
} from '@shared/format/bitsmixer/schema';
import { isKnownNodeDoc } from '@shared/format/bitsmixer/schema';
import {
  ChainNodeSchema,
  type ChainDoc,
  type ChainInputNodeDoc,
} from '@shared/format/bitsmixer/schema';
import type { BmChain, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { bytesToHex, inlineBytes } from '@/bitsmixer/features/input-editor/input-value';
import { chainsOf, type ChainRead } from '@shared/format/bitsmixer/chains';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type { DocSheet } from '@/bitsmixer/stores/sheets-store';
import type { BmEdge, BmUiNode, ParamForm } from '@/bitsmixer/stores/types';
import { converterOf } from '@/bitsmixer/stores/ports';
import {
  DECODE_TEXT,
  ENCODE_TEXT,
  passesThrough,
  withConverterParam,
} from '@/bitsmixer/stores/converters';
import { specOf } from '@/bitsmixer/engine/ops';
import { manifestRepeat, readRepeat } from '@/bitsmixer/stores/repeat';
import { CHECK_VERSION, lettersUsed, type CheckRow } from '@/bitsmixer/stores/check';
import {
  ENTROPY_BLOCK_DEFAULT,
  ENTROPY_BLOCK_MAX,
  ENTROPY_BLOCK_MIN,
} from '@/bitsmixer/stores/types';

const KNOWN: Record<string, string[]> = {
  op: [
    'id',
    'type',
    'x',
    'y',
    'op',
    'opVersion',
    'params',
    'forms',
    'advanced',
    'bypass',
    'repeat',
  ],
  source: ['id', 'type', 'x', 'y', 'source'],
  input: ['id', 'type', 'x', 'y', 'source', 'width', 'height'],
  numberInput: ['id', 'type', 'x', 'y', 'text', 'bits', 'signed'],
  listInput: [
    'id',
    'type',
    'x',
    'y',
    'source',
    'itemType',
    'mark',
    'group',
    'as',
    'width',
    'height',
  ],
  monitor: ['id', 'type', 'monitorType', 'x', 'y', 'width', 'height'],
  monitorText: ['id', 'type', 'monitorType', 'x', 'y', 'width', 'height', 'encoding'],
  monitorTree: ['id', 'type', 'monitorType', 'kindVersion', 'x', 'y', 'width', 'height', 'pins'],
  monitorEntropy: [
    'id',
    'type',
    'monitorType',
    'kindVersion',
    'x',
    'y',
    'width',
    'height',
    'blockSize',
    'mode',
  ],
  monitorCheck: [
    'id',
    'type',
    'monitorType',
    'kindVersion',
    'checkVersion',
    'x',
    'y',
    'width',
    'height',
    'inputs',
    'rows',
  ],
  reroute: ['id', 'type', 'x', 'y', 'angleIn', 'angleOut', 'sideIn', 'sideOut'],
};

function extraOf(
  node: Record<string, unknown>,
  known: string[]
): Record<string, unknown> | undefined {
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) if (!known.includes(k)) extra[k] = v;
  return Object.keys(extra).length ? extra : undefined;
}

/**
 * Ops that went, read as the op that replaced them (DOCUMENT.md, "Ops that went"): its id, and the
 * parameters that make it do what the old one did. AES-CBC decrypt is AES decrypt in
 * CBC mode, with the same parameters (key, IV, padding) and ports
 */
const REPLACED_OPS: Readonly<Record<string, { op: string; params: Record<string, BmParam> }>> = {
  'cipher.aes.cbc-decrypt': { op: 'cipher.aes.decrypt', params: { mode: 'cbc' } },
};

/** A manifest node as the sheet's */
export function nodeFromDoc(n: NodeDoc, chains?: ChainRead): BmUiNode {
  const raw = n as Record<string, unknown>;
  if (n.type === 'chain') {
    const result = chains?.instance(n);
    const entry = result?.entry;
    if (entry && 'definition' in entry) {
      const raw = ChainNodeSchema.parse(n);
      return {
        id: raw.id,
        x: raw.x,
        y: raw.y,
        kind: 'chain',
        raw,
        definition: entry.definition,
        repeat: readRepeat(raw.repeat),
        params: raw.params as Record<string, BmParam>,
        ...(raw.forms ? { forms: raw.forms as Record<string, ParamForm> } : {}),
        ...(entry.changedOutside ? { chainNotice: entry.changedOutside } : {}),
      };
    }
    return {
      id: n.id,
      x: n.x,
      y: n.y,
      kind: 'opaque',
      raw: n,
      ...(result?.reason ? { chainNotice: result.reason } : {}),
    };
  }
  if (n.type === 'source' && !raw.source)
    return { id: n.id, x: n.x, y: n.y, kind: 'file', source: null };
  if (!isKnownNodeDoc(n)) {
    return { id: n.id, x: n.x, y: n.y, kind: 'opaque', raw: n };
  }
  switch (n.type) {
    case 'op': {
      const o = n;
      const replaced = REPLACED_OPS[o.op];
      return {
        id: o.id,
        x: o.x,
        y: o.y,
        kind: 'op',
        op: replaced?.op ?? o.op,
        params: { ...(o.params as Record<string, BmParam>), ...replaced?.params },
        ...(o.forms ? { forms: o.forms as Record<string, ParamForm> } : {}),
        ...(o.advanced !== undefined ? { advanced: o.advanced } : {}),
        // Only `true` bypasses: off is the field's absence, and anything else reads as
        // off, so a wrong value never fails a document
        ...(raw.bypass === true ? { bypass: true } : {}),
        // Repeat: an object; each field checked, the default where it's wrong, so a
        // hand edit never fails a document
        ...(readRepeat(raw.repeat) ? { repeat: readRepeat(raw.repeat) } : {}),
        ...(extraOf(raw, KNOWN.op) ? { extra: extraOf(raw, KNOWN.op) } : {}),
      };
    }
    case 'source': {
      const s = n;
      const extra = extraOf(raw, KNOWN.source);
      return {
        id: s.id,
        x: s.x,
        y: s.y,
        kind: 'file',
        source: s.source ?? null,
        ...(extra ? { extra } : {}),
      };
    }
    case 'input': {
      const s = n;
      const extra = extraOf(raw, KNOWN.input);
      return {
        id: s.id,
        x: s.x,
        y: s.y,
        kind: 'input',
        source: s.source,
        ...(s.width !== undefined ? { width: s.width } : {}),
        ...(s.height !== undefined ? { height: s.height } : {}),
        ...(extra ? { extra } : {}),
      };
    }
    case 'numberInput': {
      const extra = extraOf(raw, KNOWN.numberInput);
      return {
        id: n.id,
        x: n.x,
        y: n.y,
        kind: 'input.number',
        text: n.text,
        bits: n.bits,
        signed: n.signed,
        ...(extra ? { extra } : {}),
      };
    }
    case 'listInput': {
      const extra = extraOf(raw, KNOWN.listInput);
      return {
        id: n.id,
        x: n.x,
        y: n.y,
        kind: 'input.list',
        source: n.source,
        itemType: n.itemType,
        mark: n.mark ?? 'dot',
        group: n.group ?? 'none',
        as: n.as ?? 'automatic',
        ...(n.width !== undefined ? { width: n.width } : {}),
        ...(n.height !== undefined ? { height: n.height } : {}),
        ...(extra ? { extra } : {}),
      };
    }
    case 'reroute': {
      // Read saved angles or migrate named sides.
      const extra = extraOf(raw, KNOWN.reroute);
      const legacyAngles = { left: 180, right: 0, top: 270, bottom: 90 };
      const angleIn = normalizeAngle(
        n.angleIn ?? (n.sideIn ? legacyAngles[n.sideIn] : DEFAULT_JUNCTION_DIRECTIONS.angleIn)
      );
      const angleOut = normalizeAngle(
        n.angleOut ?? (n.sideOut ? legacyAngles[n.sideOut] : DEFAULT_JUNCTION_DIRECTIONS.angleOut)
      );
      const gap = normalizeAngle(angleOut - angleIn);
      return {
        id: n.id,
        x: n.x,
        y: n.y,
        kind: 'reroute',
        angleIn,
        // Keep the input direction when two stored directions overlap.
        angleOut:
          gap < JUNCTION_MIN_SEPARATION
            ? normalizeAngle(angleIn + JUNCTION_MIN_SEPARATION)
            : gap > 360 - JUNCTION_MIN_SEPARATION
              ? normalizeAngle(angleIn - JUNCTION_MIN_SEPARATION)
              : angleOut,
        ...(extra ? { extra } : {}),
      };
    }
    case 'monitor': {
      const m = n;
      if (m.monitorType === 'check') {
        // The Check monitor: its rows as saved, their letters kept as inputs
        const extra = extraOf(raw, KNOWN.monitorCheck);
        const rows = (m.rows ?? []).map(r => ({ ...r }) as CheckRow);
        const inputs = [...(m.inputs ?? [])];
        for (const l of lettersUsed(rows)) if (!inputs.includes(l)) inputs.push(l);
        return {
          id: m.id,
          x: m.x,
          y: m.y,
          kind: 'monitor.check',
          width: m.width,
          height: m.height,
          inputs,
          rows,
          ...(extra ? { extra } : {}),
        };
      }
      if (m.monitorType === 'entropy') {
        // The Entropy view
        const extra = extraOf(raw, KNOWN.monitorEntropy);
        const block = typeof m.blockSize === 'number' ? Math.round(m.blockSize) : NaN;
        return {
          id: m.id,
          x: m.x,
          y: m.y,
          kind: 'monitor.entropy',
          width: m.width,
          height: m.height,
          blockSize:
            block >= ENTROPY_BLOCK_MIN && block <= ENTROPY_BLOCK_MAX
              ? block
              : ENTROPY_BLOCK_DEFAULT,
          mode: m.mode === 'frequency' ? 'frequency' : 'entropy',
          ...(extra ? { extra } : {}),
        };
      }
      if (m.monitorType === 'tree') {
        const extra = extraOf(raw, KNOWN.monitorTree);
        return {
          id: m.id,
          x: m.x,
          y: m.y,
          kind: 'monitor.tree',
          width: m.width,
          height: m.height,
          // A pin's own unknown fields aren't kept: a pin is the four fields
          pins: (m.pins ?? []).map(p => ({
            id: p.id,
            name: p.name,
            path: p.path,
            type: p.type,
            ...(p.first ? { first: true } : {}),
          })),
          ...(extra ? { extra } : {}),
        };
      }
      if (m.monitorType === 'text') {
        const extra = extraOf(raw, KNOWN.monitorText);
        return {
          id: m.id,
          x: m.x,
          y: m.y,
          kind: 'monitor.text',
          width: m.width,
          height: m.height,
          encoding: typeof m.encoding === 'string' ? m.encoding : 'utf-8',
          ...(extra ? { extra } : {}),
        };
      }
      const extra = extraOf(raw, KNOWN.monitor);
      return {
        id: m.id,
        x: m.x,
        y: m.y,
        kind: 'monitor.hex',
        width: m.width,
        height: m.height,
        ...(extra ? { extra } : {}),
      };
    }
  }
  return { id: n.id, x: n.x, y: n.y, kind: 'opaque', raw: n };
}

/** The sheet's node as the manifest's */
export function nodeToDoc(n: BmUiNode): NodeDoc {
  switch (n.kind) {
    case 'chain':
      return {
        ...n.raw,
        x: n.x,
        y: n.y,
        chain: n.definition.id,
        hash: n.definition.hash,
        params: n.params,
        ...(n.forms ? { forms: n.forms } : {}),
      };
    case 'chainInput':
    case 'chainOutput':
      return { ...n.raw, x: n.x, y: n.y };
    case 'opaque':
      return { ...n.raw, x: n.x, y: n.y };
    case 'op': {
      const spec = specOf(n.op);
      const opVersion =
        spec?.version ?? (typeof n.extra?.opVersion === 'number' ? n.extra.opVersion : undefined);
      return {
        id: n.id,
        type: 'op',
        x: n.x,
        y: n.y,
        op: n.op,
        ...(opVersion !== undefined ? { opVersion } : {}),
        params: n.params,
        ...(n.forms ? { forms: n.forms } : {}),
        ...(n.advanced !== undefined ? { advanced: n.advanced } : {}),
        ...(n.bypass ? { bypass: true } : {}),
        ...(n.repeat ? { repeat: manifestRepeat(n.repeat) } : {}),
        ...n.extra,
      } as OpNodeDoc;
    }
    case 'file':
      // A File node without a file has no source yet: it's kept with none, as an empty node
      return {
        id: n.id,
        type: 'source',
        x: n.x,
        y: n.y,
        ...(n.source ? { source: n.source } : {}),
        ...n.extra,
      } as SourceNodeDoc;
    case 'input':
      return {
        id: n.id,
        type: 'input',
        x: n.x,
        y: n.y,
        source: n.source,
        ...(n.width !== undefined ? { width: n.width } : {}),
        ...(n.height !== undefined ? { height: n.height } : {}),
        ...n.extra,
      };
    case 'input.number':
      return {
        id: n.id,
        type: 'numberInput',
        x: n.x,
        y: n.y,
        text: n.text,
        bits: n.bits,
        signed: n.signed,
        ...n.extra,
      };
    case 'input.list':
      // The reader's parameters are written only when they aren't the defaults
      return {
        id: n.id,
        type: 'listInput',
        x: n.x,
        y: n.y,
        source: n.source,
        itemType: n.itemType,
        ...(n.mark !== 'dot' ? { mark: n.mark } : {}),
        ...(n.group !== 'none' ? { group: n.group } : {}),
        ...(n.as !== 'automatic' ? { as: n.as } : {}),
        ...(n.width !== undefined ? { width: n.width } : {}),
        ...(n.height !== undefined ? { height: n.height } : {}),
        ...n.extra,
      };
    case 'reroute':
      // Write only angles that differ from their defaults.
      return {
        id: n.id,
        type: 'reroute',
        x: n.x,
        y: n.y,
        ...(n.angleIn !== DEFAULT_JUNCTION_DIRECTIONS.angleIn ? { angleIn: n.angleIn } : {}),
        ...(n.angleOut !== DEFAULT_JUNCTION_DIRECTIONS.angleOut ? { angleOut: n.angleOut } : {}),
        ...n.extra,
      };
    case 'monitor.text':
      return {
        id: n.id,
        type: 'monitor',
        monitorType: 'text',
        x: n.x,
        y: n.y,
        width: n.width,
        height: n.height,
        ...(n.encoding !== 'utf-8' ? { encoding: n.encoding } : {}),
        ...n.extra,
      };
    case 'monitor.tree':
      return {
        id: n.id,
        type: 'monitor',
        monitorType: 'tree',
        // A list pin is version 2: a build before lists keeps the node whole, opaque
        kindVersion: n.pins.some(p => p.type.startsWith('list<')) ? 2 : 1,
        x: n.x,
        y: n.y,
        width: n.width,
        height: n.height,
        ...(n.pins.length
          ? {
              pins: n.pins.map(p => ({
                id: p.id,
                name: p.name,
                path: p.path,
                type: p.type,
                ...(p.first ? { first: true } : {}),
              })),
            }
          : {}),
        ...n.extra,
      };
    case 'monitor.check':
      return {
        id: n.id,
        type: 'monitor',
        monitorType: 'check',
        kindVersion: 1,
        checkVersion: CHECK_VERSION,
        x: n.x,
        y: n.y,
        width: n.width,
        height: n.height,
        ...(n.inputs.length ? { inputs: n.inputs } : {}),
        ...(n.rows.length ? { rows: n.rows.map(r => ({ ...r })) } : {}),
        ...n.extra,
      };
    case 'monitor.entropy':
      return {
        id: n.id,
        type: 'monitor',
        monitorType: 'entropy',
        kindVersion: 1,
        x: n.x,
        y: n.y,
        width: n.width,
        height: n.height,
        ...(n.blockSize !== ENTROPY_BLOCK_DEFAULT ? { blockSize: n.blockSize } : {}),
        ...(n.mode !== 'entropy' ? { mode: n.mode } : {}),
        ...n.extra,
      };
    case 'monitor.hex':
      return {
        id: n.id,
        type: 'monitor',
        monitorType: 'hex',
        x: n.x,
        y: n.y,
        width: n.width,
        height: n.height,
        ...n.extra,
      };
  }
}

export interface ReadDocument {
  /** Every sheet, in the manifest's order (at least one) */
  sheets: DocSheet[];
  /** The sheet to show: the manifest's `activeSheet` when it names one, else the first */
  activeSheet: string;
  sources: SourceDoc[];
  chains: ChainRead;
}

/**
 * A wire with a converter as the app's: its parameters that aren't the defaults. One
 * this build can't run (another op, a newer version) is kept as read (`raw`), and written back
 */
function edgeFromConverted(e: ConvertedEdgeDoc, opaqueChainEnd: boolean): BmEdge {
  const edge = {
    from: { node: e.from.node, port: e.from.port },
    to: { node: e.to.node, port: e.to.port },
  };
  const c = e.converter;
  const spec = specOf(c.op);
  if (
    opaqueChainEnd ||
    (c.op !== DECODE_TEXT && c.op !== ENCODE_TEXT) ||
    !spec ||
    c.opVersion > spec.version
  ) {
    return { ...edge, converter: { op: c.op, params: {}, raw: c as Record<string, unknown> } };
  }
  let out: BmEdge = edge;
  for (const [k, v] of Object.entries(c.params ?? {})) {
    out = withConverterParam(out, c.op, k, v as BmParam);
  }
  return out;
}

/**
 * A sheet's wires as the manifest's: a wire with a converter (Decode text, or Encode text
 * that isn't the UTF-8 pass-through) in `convertedEdges`, its op's version and every parameter;
 * plain wires in `edges`. This includes UTF-8 text into a bytes port.
 */
function edgesToDoc(sheet: Pick<DocSheet, 'nodes' | 'edges'>): {
  edges: EdgeDoc[];
  convertedEdges?: ConvertedEdgeDoc[];
} {
  const edges: EdgeDoc[] = [];
  const converted: ConvertedEdgeDoc[] = [];
  for (const e of sheet.edges) {
    const plain = {
      from: { node: e.from.node, port: e.from.port },
      to: { node: e.to.node, port: e.to.port },
    };
    const raw = e.converter?.raw;
    if (raw) {
      converted.push({ ...plain, converter: raw as ConvertedEdgeDoc['converter'] });
      continue;
    }
    const conv = converterOf(sheet, e);
    if (!conv || passesThrough(conv)) {
      edges.push(plain);
      continue;
    }
    converted.push({
      ...plain,
      converter: {
        op: conv.op,
        opVersion: specOf(conv.op)?.version ?? 1,
        params: { ...conv.params },
      },
    });
  }
  return { edges, ...(converted.length ? { convertedEdges: converted } : {}) };
}

/** The key of a wire by its two ports, as `twinSockets` names it */
function wireKey(e: { from: { node: string; port: string }; to: { node: string; port: string } }) {
  return JSON.stringify([e.from.node, e.from.port, e.to.node, e.to.port]);
}

/**
 * The sheet's wires with the twin sockets `twinSockets` names for them. An entry for a wire the
 * sheet doesn't have (gone, or wired again from another source by a BinEye that kept the field
 * without knowing it) is dropped
 */
function withTwinSockets(edges: BmEdge[], entries: SheetDoc['twinSockets']): BmEdge[] {
  if (!entries?.length) return edges;
  const byWire = new Map(entries.map(e => [wireKey(e), e]));
  return edges.map(e => {
    const entry = byWire.get(wireKey(e));
    if (!entry || (!entry.fromTwin && !entry.toTwin)) return e;
    return {
      ...e,
      ...(entry.fromTwin ? { fromTwin: true as const } : {}),
      ...(entry.toTwin ? { toTwin: true as const } : {}),
    };
  });
}

/** The `twinSockets` of a sheet's wires: an entry for each wire with a twin end, none for others */
function twinSocketsToDoc(edges: readonly BmEdge[]): TwinSocketsDoc[] {
  return edges.flatMap(e =>
    e.fromTwin || e.toTwin
      ? [
          {
            from: { node: e.from.node, port: e.from.port },
            to: { node: e.to.node, port: e.to.port },
            ...(e.fromTwin ? { fromTwin: true } : {}),
            ...(e.toTwin ? { toTwin: true } : {}),
          },
        ]
      : []
  );
}

/** A manifest sheet as the app's */
export function sheetFromDoc(doc: SheetDoc, chains?: ChainRead, definition = false): DocSheet {
  const nodes = doc.nodes.map(n => {
    if (definition && (n.type === 'chainInput' || n.type === 'chainOutput'))
      return { id: n.id, x: n.x, y: n.y, kind: n.type, raw: n } as BmUiNode;
    return nodeFromDoc(n, chains);
  });
  const chainNodes = new Set(
    nodes.filter(node => node.kind === 'opaque' && node.raw.type === 'chain').map(node => node.id)
  );
  const rerouteNodes = new Set(
    doc.nodes.filter(node => node.type === 'reroute').map(node => node.id)
  );
  const rerouteStarts = new Map<string, string>();
  if (chainNodes.size && doc.convertedEdges?.length) {
    for (const edge of [...doc.edges, ...doc.convertedEdges]) {
      if (
        edge.to.port === 'in' &&
        rerouteNodes.has(edge.to.node) &&
        !rerouteStarts.has(edge.to.node)
      )
        rerouteStarts.set(edge.to.node, edge.from.node);
    }
  }
  const startsAtChain = (node: string): boolean => {
    const seen = new Set<string>();
    while (!seen.has(node)) {
      const start = rerouteStarts.get(node);
      if (start === undefined) break;
      seen.add(node);
      node = start;
    }
    return chainNodes.has(node);
  };
  return {
    id: doc.id,
    displayName: doc.displayName,
    nodes,
    edges: withTwinSockets(
      [
        ...doc.edges.map(e => ({
          from: { node: e.from.node, port: e.from.port },
          to: { node: e.to.node, port: e.to.port },
        })),
        ...(doc.convertedEdges ?? []).map(edge =>
          edgeFromConverted(edge, chainNodes.has(edge.to.node) || startsAtChain(edge.from.node))
        ),
      ],
      doc.twinSockets
    ),
    viewport: { x: doc.pan.x, y: doc.pan.y, zoom: doc.zoom },
    hideSpeedNotes: doc.hideSpeedNotes ?? false,
  };
}

function inputDefault(node: ChainInputNodeDoc): BmInputValue | undefined {
  const data = node.default;
  if (!data) return undefined;
  if (data.form === 'bool') return { hex: data.value === true ? '01' : '00', valueType: 'bool' };
  if (node.valueType === 'number') {
    const value = String(data.value);
    const prefix =
      data.form === 'hex' ? '0x' : data.form === 'bin' ? '0b' : data.form === 'oct' ? '0o' : '';
    const text =
      prefix && !/^[+-]?0[xbo]/i.test(value) ? value.replace(/^([+-]?)/, `$1${prefix}`) : value;
    return { text, valueType: 'number' };
  }
  if (data.form === 'hex') return { hex: String(data.value) };
  return { text: String(data.value) };
}

export function projectDefinition(definition: ChainDoc, chains: ChainRead): BmChain {
  const { x, y } = definition.view.pan;
  const sheet = sheetFromDoc(
    {
      ...definition.sheet,
      id: definition.id,
      displayName: definition.card.name,
      zoom: definition.view.zoom,
      pan: { x, y },
    } as SheetDoc,
    chains,
    true
  );
  const inline = new Map(definition.sources.map(source => [source.id, inlineBytes(source)]));
  const outputs: BmChain['outputs'] = [];
  const graph = projectGraph(
    sheet,
    id => {
      const bytes = id ? inline.get(id) : null;
      return bytes ? { hex: bytesToHex(bytes) } : null;
    },
    {},
    {},
    {},
    {},
    {},
    undefined,
    {},
    outputs
  );
  const nodes: BmChain['nodes'] = { ...graph.nodes };
  for (const node of definition.sheet.nodes) {
    if (node.type !== 'chainInput') continue;
    const input = node as ChainInputNodeDoc;
    const value = inputDefault(input);
    nodes[input.id] = {
      type: 'chainInput',
      port: input.port,
      valueType: input.valueType,
      ...(value ? { default: value } : {}),
    };
  }
  return {
    id: definition.id,
    nodes,
    wires: graph.wires ?? [],
    outputs,
    params: definition.params.map(p => ({
      id: p.id,
      targets: p.targets.map(t => `${t.node}.${t.param}`),
    })),
    ...(definition.pair ? { pair: definition.pair } : {}),
  };
}

/** Every sheet, the one to show, and every source */
export function fromManifest(m: ManifestDoc): ReadDocument {
  const chains = chainsOf(m.chains);
  const sheets = m.sheets.map(sheet => sheetFromDoc(sheet, chains));
  const graph: Record<string, BmChain> = {};
  const names: Record<string, string> = {};
  for (const entry of chains.entries) {
    if (!('definition' in entry)) continue;
    const d = entry.definition;
    graph[d.hash] = projectDefinition(d, chains);
    names[d.hash] = d.card.name;
  }
  if (Object.keys(graph).length) {
    const context = { graph, names };
    for (const sheet of sheets) sheet.chains = context;
  }
  if (sheets.length === 0) {
    sheets.push({
      id: 'sheet-1',
      displayName: 'Sheet 1',
      nodes: [],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      hideSpeedNotes: false,
    });
  }
  const named = typeof m.activeSheet === 'string' ? m.activeSheet : null;
  const activeSheet = sheets.some(s => s.id === named) ? (named as string) : sheets[0].id;
  return { sheets, activeSheet, sources: m.sources, chains };
}

/** The app's sheet as the manifest's, on top of the sheet read (its unknown fields stay) */
export function sheetToDoc(sheet: DocSheet, base: SheetDoc | undefined): SheetDoc {
  // The wires are the sheet's: the converted ones and the twin sockets read are written again
  // from it
  const { convertedEdges: _read, twinSockets: _twins, ...kept } = base ?? ({} as Partial<SheetDoc>);
  void _read;
  void _twins;
  const twinSockets = twinSocketsToDoc(sheet.edges);
  return {
    ...kept,
    id: sheet.id,
    displayName: sheet.displayName,
    zoom: sheet.viewport.zoom,
    pan: { ...(base?.pan ?? {}), x: sheet.viewport.x, y: sheet.viewport.y },
    nodes: sheet.nodes.map(nodeToDoc),
    ...edgesToDoc(sheet),
    ...(twinSockets.length ? { twinSockets } : {}),
    ...(sheet.hideSpeedNotes || base?.hideSpeedNotes !== undefined
      ? { hideSpeedNotes: sheet.hideSpeedNotes }
      : {}),
  };
}

/**
 * The manifest of the sheets and their sources, on top of `base` (the manifest read or last
 * written): each sheet's unknown fields are kept from the sheet of the same id, and the
 * document's own. The sheets are written in the tabs' order; a sheet closed is gone. The active
 * sheet id is written when it differs from the first sheet or when the manifest has the field.
 */
export function toManifest(
  base: ManifestDoc,
  sheets: DocSheet[],
  activeSheet: string,
  sources: SourceDoc[]
): ManifestDoc {
  const byId = new Map(base.sheets.map(s => [s.id, s]));
  const { activeSheet: _was, ...rest } = base;
  void _was;
  return {
    ...rest,
    sheets: sheets.map(s => sheetToDoc(s, byId.get(s.id))),
    ...(activeSheet !== sheets[0]?.id || base.activeSheet !== undefined ? { activeSheet } : {}),
    sources,
  };
}
