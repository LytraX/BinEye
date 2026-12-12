import { tidyTreeWires } from './tree-wires';
import {
  ChainNodeSchema,
  ChainOutputNodeSchema,
  TreeNodeSchema,
  isKnownNodeDoc,
  type ConvertedEdgeDoc,
  type NodeDoc,
  type SheetDoc,
} from '../../../format/bitsmixer/schema';
import type { ChainRead } from '../../../format/bitsmixer/chains';
import {
  normalizeAngle,
  DEFAULT_JUNCTION_DIRECTIONS,
  JUNCTION_MIN_SEPARATION,
} from '../../../format/common/junction';
import { converterRules, DECODE_TEXT, ENCODE_TEXT, FORMAT_JSON } from './converters';
import { readRepeat } from './repeat-form';
import { TEMPLATE_OP, templatePortRead } from './template';
import { lettersUsed, type CheckRow } from './check';
import {
  ENTROPY_BLOCK_DEFAULT,
  ENTROPY_BLOCK_MIN,
  ENTROPY_BLOCK_MAX,
  IMAGE_ZOOM_MAX,
  type BmUiNode,
  type BmEdge,
  type ParamForm,
} from './sheet';
import type { BmParam } from '../client/types';
import type { OpLookup } from './ports';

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
    'width',
    'height',
  ],
  source: ['id', 'type', 'x', 'y', 'source'],
  input: ['id', 'type', 'x', 'y', 'source', 'width', 'height'],
  numberInput: ['id', 'type', 'x', 'y', 'text', 'bits', 'signed', 'widthChosen'],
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
  monitorImage: ['id', 'type', 'monitorType', 'kindVersion', 'x', 'y', 'width', 'height', 'zoom'],
  monitorDiff: [
    'id',
    'type',
    'monitorType',
    'kindVersion',
    'x',
    'y',
    'width',
    'height',
    'mode',
    'ignoreWhitespace',
    'ignoreCase',
    'compareLineEndings',
    // Read and dropped: ignoring line endings is the default
    'ignoreLineEndings',
  ],
  monitorSave: ['id', 'type', 'monitorType', 'kindVersion', 'x', 'y', 'title'],
  monitorReport: [
    'id',
    'type',
    'monitorType',
    'kindVersion',
    'x',
    'y',
    'width',
    'height',
    'text',
    'syntax',
    'slots',
    'mode',
    'images',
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
  tree: ['id', 'type', 'kindVersion', 'treeVersion', 'x', 'y', 'width', 'height', 'outline'],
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

/** An opaque definition can still describe its output sockets. */
function opaqueOutputTypes(raw: unknown): Record<string, string> | undefined {
  const nodes = (raw as { sheet?: { nodes?: unknown } } | null)?.sheet?.nodes;
  if (!Array.isArray(nodes)) return undefined;
  return Object.fromEntries(
    nodes.flatMap(node => {
      const port = ChainOutputNodeSchema.safeParse(node);
      return port.success ? [[port.data.port, port.data.valueType]] : [];
    })
  );
}

/** A manifest node as the sheet's */
export function nodeFromDoc(n: NodeDoc, chains?: ChainRead): BmUiNode {
  const raw = n as Record<string, unknown>;
  if (n.type === 'tree' && isKnownNodeDoc(n)) {
    const tree = TreeNodeSchema.parse(n);
    return {
      id: tree.id,
      x: tree.x,
      y: tree.y,
      kind: 'tree',
      width: tree.width,
      height: tree.height,
      rows: tree.outline,
      extra: extraOf(raw, KNOWN.tree),
    };
  }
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
      ...(entry ? { chainOutputs: opaqueOutputTypes(entry.raw) } : {}),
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
        ...(typeof raw.width === 'number' ? { width: raw.width } : {}),
        ...(typeof raw.height === 'number' ? { height: raw.height } : {}),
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
        ...(n.widthChosen && { widthChosen: true }),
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
      if (m.monitorType === 'save') {
        const extra = extraOf(raw, KNOWN.monitorSave);
        return {
          id: m.id,
          x: m.x,
          y: m.y,
          kind: 'monitor.save',
          title: m.title,
          ...(extra ? { extra } : {}),
        };
      }
      if (m.monitorType === 'report') {
        const { id, x, y, width, height, text, syntax, slots, mode, images } = m;
        const extra = extraOf(raw, KNOWN.monitorReport);
        return {
          kind: 'monitor.report',
          id,
          x,
          y,
          width,
          height,
          text,
          syntax,
          slots: slots.map(({ name }) => ({ name })),
          mode,
          images,
          ...(extra ? { extra } : {}),
        };
      }
      if (m.monitorType === 'diff') {
        // The Diff monitor: a mode it doesn't know is chosen from the inputs
        const extra = extraOf(raw, KNOWN.monitorDiff);
        return {
          id: m.id,
          x: m.x,
          y: m.y,
          kind: 'monitor.diff',
          width: m.width,
          height: m.height,
          ...(m.mode === 'lines' || m.mode === 'bytes' ? { mode: m.mode } : {}),
          ignoreWhitespace: m.ignoreWhitespace === true,
          ignoreCase: m.ignoreCase === true,
          compareLineEndings: m.compareLineEndings === true,
          ...(extra ? { extra } : {}),
        };
      }
      if (m.monitorType === 'image') {
        // The Image view: a zoom out of range is Fit
        const extra = extraOf(raw, KNOWN.monitorImage);
        const zoom = typeof m.zoom === 'number' ? m.zoom : NaN;
        return {
          id: m.id,
          x: m.x,
          y: m.y,
          kind: 'monitor.image',
          width: m.width,
          height: m.height,
          zoom: Number.isInteger(zoom) && zoom >= 1 && zoom <= IMAGE_ZOOM_MAX ? zoom : 'fit',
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

// A converter's fields this build reads and writes. One with another is a newer BinEye's, kept as
// read. Its version alone isn't a reason: as an op node, it runs the op this build has
const CONVERTER_FIELDS = new Set(['op', 'opVersion', 'params']);

export function documentSheetReader(specOf: OpLookup) {
  const { withConverterParam } = converterRules(specOf);
  function edgeFromConverted(e: ConvertedEdgeDoc, opaqueChainEnd: boolean): BmEdge {
    const edge = {
      from: { node: e.from.node, port: e.from.port },
      to: { node: e.to.node, port: e.to.port },
    };
    const c = e.converter;
    const spec = specOf(c.op);
    const known = Object.keys(c).every(key => CONVERTER_FIELDS.has(key));
    if (
      opaqueChainEnd ||
      (c.op !== DECODE_TEXT && c.op !== ENCODE_TEXT && c.op !== FORMAT_JSON) ||
      !spec ||
      !known
    ) {
      return { ...edge, converter: { op: c.op, params: {}, raw: c as Record<string, unknown> } };
    }
    let out: BmEdge = edge;
    for (const [k, v] of Object.entries(c.params ?? {})) {
      out = withConverterParam(out, c.op, k, v as BmParam);
    }
    return out;
  }

  /** A manifest sheet as the app's */
  function sheetFromDoc(doc: SheetDoc, chains?: ChainRead, definition = false) {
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
    const trees = new Set(nodes.filter(node => node.kind === 'tree').map(node => node.id));
    // A Template's wires saved with the slot's bare name: its slot port now
    const templates = new Set(
      nodes.filter(node => node.kind === 'op' && node.op === TEMPLATE_OP).map(node => node.id)
    );
    const edges = withTwinSockets(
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
    ).map(edge => {
      const { fromTwin, toTwin, ...read } = edge;
      const wire = templates.has(read.to.node)
        ? { ...read, to: { ...read.to, port: templatePortRead(read.to.port) } }
        : read;
      return {
        ...wire,
        ...(fromTwin && !trees.has(wire.from.node) ? { fromTwin } : {}),
        ...(toTwin && !trees.has(wire.to.node) ? { toTwin } : {}),
      };
    });
    return {
      id: doc.id,
      displayName: doc.displayName,
      nodes: tidyTreeWires(nodes, edges),
      edges,
      viewport: { x: doc.pan.x, y: doc.pan.y, zoom: doc.zoom },
      hideSpeedNotes: doc.hideSpeedNotes ?? false,
    };
  }

  return sheetFromDoc;
}
