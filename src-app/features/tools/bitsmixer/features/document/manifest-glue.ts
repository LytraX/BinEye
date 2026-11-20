/**
 * The sheet and its sources as a manifest, and back (DOCUMENT.md, "The manifest"). Pure.
 *
 * - The app shows a document's first sheet; the others, the manifest's unknown fields and every
 *   node and source this build doesn't know are kept as they were read, and written back.
 * - A node's unknown fields ride along in its `extra`; an opaque node is its raw object.
 * - Sources are written in the order they were read, new ones after.
 */
import type {
  ManifestDoc,
  NodeDoc,
  OpNodeDoc,
  SheetDoc,
  SourceDoc,
  SourceNodeDoc,
} from '@shared/format/bitsmixer/manifest';
import { isKnownNodeDoc } from '@shared/format/bitsmixer/manifest';
import type { BmParam } from '@shared/bitsmixer/client/types';
import type { LoadedSheet } from '@/bitsmixer/stores/sheet-store';
import type { BmUiNode, BytesForm } from '@/bitsmixer/stores/types';
import { specOf } from '@/bitsmixer/engine/ops';

const KNOWN: Record<string, string[]> = {
  op: ['id', 'type', 'x', 'y', 'op', 'opVersion', 'params', 'forms', 'advanced'],
  source: ['id', 'type', 'x', 'y', 'source'],
  input: ['id', 'type', 'x', 'y', 'source', 'width', 'height'],
  monitor: ['id', 'type', 'monitorType', 'x', 'y', 'width', 'height'],
  monitorText: ['id', 'type', 'monitorType', 'x', 'y', 'width', 'height', 'encoding'],
};

function extraOf(
  node: Record<string, unknown>,
  known: string[]
): Record<string, unknown> | undefined {
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) if (!known.includes(k)) extra[k] = v;
  return Object.keys(extra).length ? extra : undefined;
}

/** A manifest node as the sheet's */
export function nodeFromDoc(n: NodeDoc): BmUiNode {
  const raw = n as Record<string, unknown>;
  if (!isKnownNodeDoc(n)) {
    return { id: n.id, x: n.x, y: n.y, kind: 'opaque', raw: n };
  }
  switch (n.type) {
    case 'op': {
      const o = n;
      return {
        id: o.id,
        x: o.x,
        y: o.y,
        kind: 'op',
        op: o.op,
        params: o.params as Record<string, BmParam>,
        ...(o.forms ? { forms: o.forms as Record<string, BytesForm> } : {}),
        ...(o.advanced !== undefined ? { advanced: o.advanced } : {}),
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
    default: {
      const m = n;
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
}

/** The sheet's node as the manifest's */
export function nodeToDoc(n: BmUiNode): NodeDoc {
  switch (n.kind) {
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
  sheet: LoadedSheet;
  sources: SourceDoc[];
}

/** The sheet the app shows (the first) and every source */
export function fromManifest(m: ManifestDoc): ReadDocument {
  const first = m.sheets[0];
  if (!first) {
    return {
      sheet: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, hideSpeedNotes: false },
      sources: m.sources,
    };
  }
  return {
    sheet: {
      // A source node saved without a source (an empty File node) reads as one again
      nodes: first.nodes.map(n =>
        (n as Record<string, unknown>).type === 'source' && !(n as Record<string, unknown>).source
          ? { id: n.id, x: n.x, y: n.y, kind: 'file' as const, source: null }
          : nodeFromDoc(n)
      ),
      edges: first.edges.map(e => ({
        from: { node: e.from.node, port: e.from.port },
        to: { node: e.to.node, port: e.to.port },
      })),
      viewport: { x: first.pan.x, y: first.pan.y, zoom: first.zoom },
      hideSpeedNotes: first.hideSpeedNotes ?? false,
    },
    sources: m.sources,
  };
}

/**
 * The manifest of the sheet and its sources, on top of `base` (the manifest read or last
 * written): its other sheets, unknown fields and opaque parts stay
 */
export function toManifest(
  base: ManifestDoc,
  sheet: LoadedSheet,
  sources: SourceDoc[]
): ManifestDoc {
  const [first, ...rest] = base.sheets;
  const firstDoc: SheetDoc = {
    ...(first ?? {}),
    id: first?.id ?? 'sheet-1',
    displayName: first?.displayName ?? 'Sheet 1',
    zoom: sheet.viewport.zoom,
    pan: { ...(first?.pan ?? {}), x: sheet.viewport.x, y: sheet.viewport.y },
    nodes: sheet.nodes.map(nodeToDoc),
    edges: sheet.edges.map(e => ({
      from: { node: e.from.node, port: e.from.port },
      to: { node: e.to.node, port: e.to.port },
    })),
    ...(sheet.hideSpeedNotes || first?.hideSpeedNotes !== undefined
      ? { hideSpeedNotes: sheet.hideSpeedNotes }
      : {}),
  };
  return { ...base, sheets: [firstDoc, ...rest], sources };
}
