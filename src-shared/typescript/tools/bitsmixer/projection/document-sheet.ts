import { tidyTreeWires } from './tree-wires';
import {
  ChainNodeSchema,
  ChainOutputNodeSchema,
  TreeNodeSchema,
  WordsLinkSchema,
  isKnownNodeDoc,
  type EdgeDoc,
  type NodeDoc,
  type SheetDoc,
} from '../../../format/bitsmixer/schema';
import type { ChainRead } from '../../../format/bitsmixer/chains';
import { readFrames } from '../../../format/common/frames';
import { readJunctionDirections } from '../../../format/common/junction';
import { converterRules } from './converters';
import { isHeldInteger } from './number-input';
import { readRepeat } from './repeat-form';
import { ALL_CHANNELS, isChannelSet } from '../../../domain/channels';
import { extraOf } from '../../../format/common/extra-fields';
import { lettersUsed, type CheckRow } from './check';
import {
  ENTROPY_BLOCK_DEFAULT,
  ENTROPY_BLOCK_MIN,
  ENTROPY_BLOCK_MAX,
  PIXEL_ZOOM_MAX,
  type BmUiNode,
  type BmEdge,
  type ParamForm,
} from './sheet';
import type { BmParam } from '../client/types';
import { portRules, type OpLookup } from './ports';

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
  secret: ['id', 'type', 'x', 'y', 'name', 'form'],
  variables: ['id', 'type', 'kindVersion', 'x', 'y', 'group', 'environment'],
  request: ['id', 'type', 'kindVersion', 'x', 'y', 'request', 'source', 'advanced'],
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
  monitorImage: [
    'id',
    'type',
    'monitorType',
    'kindVersion',
    'x',
    'y',
    'width',
    'height',
    'zoom',
    'channels',
  ],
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
  ],
  monitorSave: ['id', 'type', 'monitorType', 'kindVersion', 'x', 'y'],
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
  reroute: ['id', 'type', 'x', 'y', 'angleIn', 'angleOut'],
  tree: ['id', 'type', 'kindVersion', 'treeVersion', 'x', 'y', 'width', 'height', 'outline'],
};

const PIN_FIELDS = ['id', 'name', 'path', 'type', 'first'];

/**
 * Ops that went, read as the op that replaced them (DOCUMENT.md, "Ops that went"): its id, and the
 * parameters that make it do what the old one did, with the same ports. None has gone yet
 */
const REPLACED_OPS: Readonly<
  Partial<Record<string, { op: string; params: Record<string, BmParam> }>>
> = {};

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

/**
 * A manifest node as the sheet's, whatever its kind its name among its own fields. In a chain's
 * `definition` a Number is an ordinary one: a chain reads no document
 */
export function nodeFromDoc(n: NodeDoc, chains?: ChainRead, definition = false): BmUiNode {
  const node = fieldsFromDoc(n, chains, definition);
  if (!('extra' in node) || typeof node.extra?.name !== 'string') return node;
  // A `name` that isn't a text stays with the unknown fields, as it was
  const { name, ...rest } = node.extra;
  const { extra: _read, ...own } = node;
  void _read;
  return {
    ...own,
    name,
    ...(Object.keys(rest).length ? { extra: rest } : {}),
  } as BmUiNode;
}

function fieldsFromDoc(n: NodeDoc, chains?: ChainRead, definition = false): BmUiNode {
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
    if (entry && 'definition' in entry && !result.reason) {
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
        // A replaced op's version is the old op's, which says nothing of the new one
        ...(o.opVersion !== undefined && !replaced ? { opVersion: o.opVersion } : {}),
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
      const link = definition ? undefined : WordsLinkSchema.safeParse(n.link).data;
      const known = KNOWN.numberInput;
      const extra = extraOf(raw, link ? [...known, 'link'] : known);
      return {
        id: n.id,
        x: n.x,
        y: n.y,
        kind: 'input.number',
        text: n.text,
        bits: n.bits,
        signed: n.signed,
        ...(n.widthChosen && { widthChosen: true }),
        // Another number was typed where links aren't known, or it's none that Words gives: it
        // stands, and the link is over
        ...(link && link.value === n.text && isHeldInteger(n) ? { link } : {}),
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
    case 'secret': {
      const { id, x, y, name, form } = n;
      const extra = extraOf(raw, KNOWN.secret);
      return { id, x, y, kind: 'secret', name, form, ...(extra ? { extra } : {}) };
    }
    case 'variables': {
      const { id, x, y, group, environment } = n;
      const extra = extraOf(raw, KNOWN.variables);
      return {
        ...{ id, x, y, kind: 'variables', group },
        ...(environment !== undefined ? { environment } : {}),
        ...(extra ? { extra } : {}),
      };
    }
    case 'request.http': {
      const { id, x, y, request, source, advanced } = n;
      const extra = extraOf(raw, KNOWN.request);
      return {
        ...request,
        ...{ id, x, y, kind: 'request.http' },
        ...(source !== undefined ? { source } : {}),
        ...(advanced !== undefined ? { advanced } : {}),
        ...(extra ? { extra } : {}),
      };
    }
    case 'reroute': {
      const extra = extraOf(raw, KNOWN.reroute);
      return {
        id: n.id,
        x: n.x,
        y: n.y,
        kind: 'reroute',
        ...readJunctionDirections({ angleIn: n.angleIn, angleOut: n.angleOut }),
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
        // The Image view: a zoom out of range is Fit, channels it doesn't know are all
        const extra = extraOf(raw, KNOWN.monitorImage);
        const zoom = typeof m.zoom === 'number' ? m.zoom : NaN;
        return {
          id: m.id,
          x: m.x,
          y: m.y,
          kind: 'monitor.image',
          width: m.width,
          height: m.height,
          zoom: Number.isInteger(zoom) && zoom >= 1 && zoom <= PIXEL_ZOOM_MAX ? zoom : 'fit',
          ...(isChannelSet(m.channels) && m.channels !== ALL_CHANNELS
            ? { channels: m.channels }
            : {}),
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
          pins: (m.pins ?? []).map(p => {
            const pinExtra = extraOf(p, PIN_FIELDS);
            return {
              id: p.id,
              name: p.name,
              path: p.path,
              type: p.type,
              ...(p.first ? { first: true } : {}),
              ...(pinExtra ? { extra: pinExtra } : {}),
            };
          }),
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

/** The nodes with the exact heights `exactHeights` names; one gone, or without a height, is dropped */
function withExactHeights(nodes: BmUiNode[], ids: SheetDoc['exactHeights']): BmUiNode[] {
  if (!ids?.length) return nodes;
  const exact = new Set(ids);
  return nodes.map(n =>
    n.kind === 'input' && n.height !== undefined && exact.has(n.id)
      ? { ...n, exactHeight: true as const }
      : n
  );
}

/** A wire as the sheet's: its ports, and the fields this build doesn't know */
function wireFromDoc(e: EdgeDoc, known: readonly string[]): BmEdge {
  const extra = extraOf(e, known);
  return {
    from: { node: e.from.node, port: e.from.port },
    to: { node: e.to.node, port: e.to.port },
    ...(extra ? { extra } : {}),
  };
}

export function documentSheetReader(specOf: OpLookup) {
  const { withReadConverter } = converterRules(specOf);
  const { unknownEnd } = portRules(specOf);

  /** A manifest sheet as the app's */
  function sheetFromDoc(doc: SheetDoc, chains?: ChainRead, definition = false) {
    const read = doc.nodes.map(n => {
      if (definition && (n.type === 'chainInput' || n.type === 'chainOutput'))
        return { id: n.id, x: n.x, y: n.y, kind: n.type, raw: n } as BmUiNode;
      return nodeFromDoc(n, chains, definition);
    });
    const nodes = withExactHeights(read, doc.exactHeights);
    const plain = doc.edges.map(e => wireFromDoc(e, ['from', 'to']));
    const converted = doc.convertedEdges ?? [];
    const bare = converted.map(e => wireFromDoc(e, ['from', 'to', 'converter']));
    const flow = { nodes, edges: [...plain, ...bare] };
    // A converter this build can't run, or at an end it knows nothing of, is kept as read
    const withConverters = bare.map((edge, at) => {
      const raw = converted[at].converter as Record<string, unknown> & { op: string };
      return (
        (unknownEnd(flow, edge) ? null : withReadConverter(edge, raw)) ?? {
          ...edge,
          converter: { op: raw.op, params: {}, raw },
        }
      );
    });
    const trees = new Set(nodes.filter(node => node.kind === 'tree').map(node => node.id));
    const edges = withTwinSockets([...plain, ...withConverters], doc.twinSockets).map(edge => {
      const { fromTwin, toTwin, ...wire } = edge;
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
      frames: readFrames(doc.frames),
    };
  }

  return sheetFromDoc;
}
