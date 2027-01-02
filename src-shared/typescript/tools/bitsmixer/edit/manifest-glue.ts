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
import { manifestReader } from '@shared/tools/bitsmixer/projection/read-manifest';
import { framesToDoc, type SheetFrame } from '@shared/format/common/frames';
import { DEFAULT_JUNCTION_DIRECTIONS } from '@shared/format/common/junction';
import {
  COUNTS_TYPE,
  DIFF_PATCH,
  ENTROPY_BLOCK_DEFAULT,
  MONITOR_IN,
} from '@shared/tools/bitsmixer/projection/sheet';
import type { BmEdge, BmSheet, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { hasExactHeight } from '@shared/tools/bitsmixer/edit/node-sizes';
import { converterOf, wiredInputType } from '@shared/tools/bitsmixer/edit/wires';
import { passesThrough } from '@shared/tools/bitsmixer/projection/converters';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { manifestRepeat } from '@shared/tools/bitsmixer/projection/repeat-form';
import { CHECK_VERSION } from '@shared/tools/bitsmixer/projection/check';
import { TREE_VERSION } from '@shared/tools/bitsmixer/projection/tree-rows';
import { isPlainObject } from '@shared/utils/object';

export const { sheetFromDoc, fromManifest } = manifestReader(specOf);

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/** A sheet as a document gives it */
export interface LoadedSheet extends BmSheet {
  viewport: Viewport;
  hideSpeedNotes: boolean;
  frames: readonly SheetFrame[];
}

/** A sheet as the manifest has it: with its tab's id and name */
export interface DocSheet extends LoadedSheet {
  id: string;
  displayName: string;
}

/** The op version to write: this build's, or the document's when that is newer or the only one */
function newerVersion(saved: number | undefined, own: number | undefined): number | undefined {
  if (saved === undefined || own === undefined) return saved ?? own;
  return Math.max(saved, own);
}

/** The sheet's node as the manifest's, its name when it has one */
export function nodeToDoc(n: BmUiNode): NodeDoc {
  const doc = fieldsToDoc(n);
  return 'name' in n && n.name !== undefined ? { ...doc, name: n.name } : doc;
}

function fieldsToDoc(n: BmUiNode): NodeDoc {
  switch (n.kind) {
    case 'chain': {
      // Its repeat is the sheet's (setRepeat), as an op's is; bypass is on its document node
      const { repeat: _was, ...raw } = n.raw;
      void _was;
      return {
        ...raw,
        x: n.x,
        y: n.y,
        chain: n.definition.id,
        hash: n.definition.hash,
        params: n.params,
        ...(n.forms ? { forms: n.forms } : {}),
        ...(n.repeat ? { repeat: manifestRepeat(n.repeat) } : {}),
      };
    }
    case 'chainInput':
    case 'chainOutput':
      return { ...n.raw, x: n.x, y: n.y };
    case 'opaque':
      return { ...n.raw, x: n.x, y: n.y };
    case 'op': {
      const opVersion = newerVersion(n.opVersion, specOf(n.op)?.version);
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
        ...(n.width !== undefined ? { width: n.width } : {}),
        ...(n.height !== undefined ? { height: n.height } : {}),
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
        ...(n.widthChosen && { widthChosen: true }),
        ...(n.link && { link: withoutLentPath(n.link) }),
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
    case 'secret':
      return { id: n.id, type: 'secret', x: n.x, y: n.y, name: n.name, form: n.form, ...n.extra };
    case 'variables': {
      const { id, x, y, group, environment, extra } = n;
      const fixed = environment === undefined ? {} : { environment };
      return { id, type: 'variables', kindVersion: 1, x, y, group, ...fixed, ...extra };
    }
    case 'request.http': {
      const { id, kind: _kind, x, y, name: _name, advanced, source, extra, ...request } = n;
      void [_kind, _name];
      return {
        ...extra,
        id,
        type: 'request.http',
        kindVersion: 1,
        x,
        y,
        // Switched off, what came back goes from the document with its next write
        ...(source !== undefined && n.options.save ? { source } : {}),
        request,
        ...(advanced !== undefined ? { advanced } : {}),
      };
    }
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
                ...p.extra,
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
    case 'tree':
      return {
        ...n.extra,
        id: n.id,
        type: 'tree',
        kindVersion: 1,
        treeVersion: TREE_VERSION,
        x: n.x,
        y: n.y,
        width: n.width,
        height: n.height,
        outline: n.rows,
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
    case 'monitor.save':
      return {
        ...n.extra,
        id: n.id,
        type: 'monitor',
        monitorType: 'save',
        kindVersion: 1,
        x: n.x,
        y: n.y,
      };
    case 'monitor.report': {
      const { id, x, y, width, height, text, syntax, slots, mode, images } = n;
      return {
        ...n.extra,
        id,
        type: 'monitor',
        monitorType: 'report',
        kindVersion: 1,
        x,
        y,
        width,
        height,
        text,
        syntax,
        slots,
        mode,
        images,
      };
    }
    case 'monitor.diff':
      return {
        id: n.id,
        type: 'monitor',
        monitorType: 'diff',
        kindVersion: 1,
        x: n.x,
        y: n.y,
        width: n.width,
        height: n.height,
        ...(n.mode ? { mode: n.mode } : {}),
        ...(n.ignoreWhitespace ? { ignoreWhitespace: true } : {}),
        ...(n.ignoreCase ? { ignoreCase: true } : {}),
        ...(n.compareLineEndings ? { compareLineEndings: true } : {}),
        ...n.extra,
      };
    case 'monitor.image':
      return {
        id: n.id,
        type: 'monitor',
        monitorType: 'image',
        kindVersion: 1,
        x: n.x,
        y: n.y,
        width: n.width,
        height: n.height,
        ...(n.zoom !== 'fit' ? { zoom: n.zoom } : {}),
        ...(n.channels ? { channels: n.channels } : {}),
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

/**
 * A wire with a converter as the app's: its parameters that aren't the defaults. One
 * this build can't run (another op, fields it doesn't know) is kept as read (`raw`), and written back
 */
/**
 * A sheet's wires as the manifest's: a wire with a converter (Decode text, or Encode text
 * that isn't the UTF-8 pass-through) in `convertedEdges`, its op's version and every parameter;
 * plain wires in `edges`. This includes UTF-8 text into a bytes port, unless its converter has what
 * only a newer BinEye knows.
 */
function edgesToDoc(sheet: Pick<DocSheet, 'nodes' | 'edges'>): {
  edges: EdgeDoc[];
  convertedEdges?: ConvertedEdgeDoc[];
} {
  const edges: EdgeDoc[] = [];
  const converted: ConvertedEdgeDoc[] = [];
  for (const e of sheet.edges) {
    const plain = {
      ...e.extra,
      from: { node: e.from.node, port: e.from.port },
      to: { node: e.to.node, port: e.to.port },
    };
    const raw = e.converter?.raw;
    if (raw) {
      converted.push({ ...plain, converter: raw as ConvertedEdgeDoc['converter'] });
      continue;
    }
    const conv = converterOf(sheet, e);
    if (!conv || (passesThrough(conv) && !conv.newer)) {
      edges.push(plain);
      continue;
    }
    converted.push({
      ...plain,
      converter: {
        op: conv.op,
        opVersion: newerVersion(conv.opVersion, specOf(conv.op)?.version) ?? 1,
        params: { ...conv.params },
      },
    });
  }
  return { edges, ...(converted.length ? { convertedEdges: converted } : {}) };
}

/** The key of a wire by its two ports, as `twinSockets` names it */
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

/**
 * The sheet's nodes as the manifest's. A Diff whose patch a wire takes is `kindVersion` 2, and so is
 * an Entropy view that a list of counts is wired into: a BinEye without that port, or whose view
 * takes bytes alone, keeps the node as a frame, where such a wire would stop the whole sheet
 */
function nodesToDoc(sheet: Pick<DocSheet, 'nodes' | 'edges'>): NodeDoc[] {
  const patched = new Set(
    sheet.edges.filter(e => e.from.port === DIFF_PATCH).map(e => e.from.node)
  );
  return sheet.nodes.map(n => {
    const doc = nodeToDoc(n);
    const newer =
      n.kind === 'monitor.entropy'
        ? wiredInputType(sheet, { node: n.id, port: MONITOR_IN }) === COUNTS_TYPE
        : n.kind === 'monitor.diff' && patched.has(n.id);
    return newer ? { ...doc, kindVersion: 2 } : doc;
  });
}

/** The app's sheet as the manifest's, on top of the sheet read (its unknown fields stay) */
export function sheetToDoc(sheet: DocSheet, base: SheetDoc | undefined): SheetDoc {
  // The wires, the nodes and the frames are the sheet's: what was read of them is written again
  // from it
  const {
    convertedEdges: _read,
    twinSockets: _twins,
    exactHeights: _heights,
    frames: _frames,
    ...kept
  } = base ?? ({} as Partial<SheetDoc>);
  void _read;
  void _twins;
  void _heights;
  void _frames;
  const twinSockets = twinSocketsToDoc(sheet.edges);
  const exactHeights = sheet.nodes.flatMap(n => (hasExactHeight(n) ? [n.id] : []));
  return {
    ...kept,
    id: sheet.id,
    displayName: sheet.displayName,
    zoom: sheet.viewport.zoom,
    pan: { ...(base?.pan ?? {}), x: sheet.viewport.x, y: sheet.viewport.y },
    nodes: nodesToDoc(sheet),
    ...edgesToDoc(sheet),
    ...(twinSockets.length ? { twinSockets } : {}),
    ...(exactHeights.length ? { exactHeights } : {}),
    ...framesToDoc(sheet.frames),
    ...(sheet.hideSpeedNotes || base?.hideSpeedNotes !== undefined
      ? { hideSpeedNotes: sheet.hideSpeedNotes }
      : {}),
  };
}

// The names a sandbox's file portal lends files by
const LENT_NAME = /^\/run\/(user\/\d+|flatpak)\/doc\//;

function isLent(at: unknown): boolean {
  const path = isPlainObject(at) ? at.path : null;
  return isPlainObject(path) && typeof path.absolute === 'string' && LENT_NAME.test(path.absolute);
}

/** `at` without a file's place that only a sandbox knows, which leads nowhere another day */
const withoutLentPath = <T extends object>(at: T): T =>
  isLent(at) ? { ...at, path: undefined } : at;

function sourceToDoc(source: SourceDoc): SourceDoc {
  const { origin } = source;
  return withoutLentPath(
    isPlainObject(origin) ? { ...source, origin: withoutLentPath(origin) } : source
  );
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
    sources: sources.map(sourceToDoc),
  };
}
