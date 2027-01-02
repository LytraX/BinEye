/**
 * A node new on a sheet, as the picker, Quick add and an agent's edit make it: its kind's fields and
 * defaults, and its id
 */
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type {
  ChainDoc,
  ChainInputNodeDoc,
  ChainOutputNodeDoc,
} from '@shared/format/bitsmixer/schema';
import type { VariableGroup } from '@shared/format/bitsmixer/variables';
import { DEFAULT_JUNCTION_DIRECTIONS } from '@shared/format/common/junction';
import { wholePlace } from '@shared/domain/geometry';
import { randomHex } from '@shared/utils/hex';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import { TREE_ROOT } from '@shared/tools/bitsmixer/projection/tree-rows';
import { newRequest } from '@shared/tools/bitsmixer/projection/request';
import {
  newSecretName,
  secretNamesIn,
  type SecretForm,
} from '@shared/tools/bitsmixer/projection/secret';
import {
  ENTROPY_BLOCK_DEFAULT,
  TEXT_AUTO,
  type BmUiNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import {
  CHECK_MONITOR_DEFAULT_SIZE,
  DIFF_MONITOR_DEFAULT_SIZE,
  ENTROPY_MONITOR_DEFAULT_SIZE,
  HEX_MONITOR_DEFAULT_SIZE,
  IMAGE_MONITOR_DEFAULT_SIZE,
  TEXT_MONITOR_DEFAULT_SIZE,
  TREE_MONITOR_DEFAULT_SIZE,
  TREE_NODE_DEFAULT_SIZE,
} from './node-sizes';

export type NewNode =
  // `params`: set over the op's defaults (the picker's Math entries, ADD for Arithmetic)
  // `opVersion`: a newer one than this build's, kept with the node
  | { kind: 'op'; op: string; params?: Record<string, BmParam>; opVersion?: number }
  | { kind: 'file' }
  // `mode`: how a new Input is edited (Text unless said: a wire picked onto a bytes port gives Hex)
  | { kind: 'input'; mode?: 'hex' | 'text' }
  // The Number and List inputs
  | { kind: 'input.number' }
  | { kind: 'input.list' }
  | { kind: 'secret'; name?: string; form?: SecretForm }
  | { kind: 'request.http' }
  // One that shows a group that the document has, or without it a new one, made as the node is
  // added; `environment`: always that one of its environments
  | { kind: 'variables'; group?: VariableGroup; environment?: string }
  // The Reroute: a dot on the sheet — its sides are all it is
  | { kind: 'reroute' }
  | { kind: 'monitor.hex' }
  | { kind: 'monitor.text' }
  | { kind: 'monitor.tree' }
  // The Check monitor
  | { kind: 'monitor.check' }
  | { kind: 'tree' }
  // The Entropy view
  | { kind: 'monitor.entropy' }
  // The Diff monitor
  | { kind: 'monitor.diff' }
  | { kind: 'monitor.report' }
  // The Image view
  | { kind: 'monitor.image' }
  | { kind: 'monitor.save' }
  // A chain's port, inside a definition (open-chain.ts gives its port id)
  | { kind: 'chainInput' }
  | { kind: 'chainOutput' }
  // A chain's instance (the picker's chains): the version it names, with the versions it holds,
  // brought into the document as it's added
  | { kind: 'chain'; version: ChainDoc; uses: readonly ChainDoc[] };

/** A new Chain input's or output's fields: its port id, name and order (open-chain.ts) */
export type BoundaryMaker = (
  kind: 'chainInput' | 'chainOutput',
  nodes: readonly BmUiNode[]
) => ChainInputNodeDoc | ChainOutputNodeDoc | null;

/** The next node id of a sheet: past every `n<k>` it has */
export function nextNodeId(nodes: readonly BmUiNode[]): number {
  let next = 1;
  for (const n of nodes) {
    const m = /^n(\d+)$/.exec(n.id);
    if (m) next = Math.max(next, Number(m[1]) + 1);
  }
  return next;
}

/**
 * A Secret without a name gets one that no secret of the document has (`names`): with another's it is
 * that one
 */
export const withSecretName = (node: NewNode, names: () => ReadonlySet<string>): NewNode =>
  node.kind === 'secret' && node.name === undefined
    ? { ...node, name: newSecretName(names()) }
    : node;

/** The defaults, with a seed of its own where the op asks for one */
function newParams(spec: OpSpec): Record<string, BmParam> {
  const params = defaultParams(spec);
  for (const { id, fresh, actionBytes } of spec.params)
    if (fresh && actionBytes) params[id] = randomHex(actionBytes);
  return params;
}

/**
 * The node a picker entry makes, as the sheet holds it (no side effects): what `addNode` adds, and
 * what Quick add asks the ports of (`portsOf`), so both see one node. `source`: an Input's or List
 * input's, made by the caller. `boundary` makes a Chain input's or output's document node, inside a
 * chain's definition. Null when it can't be made here (a Chain input or output with no definition
 * shown)
 */
export function newNodeOf(
  node: NewNode,
  {
    id,
    at: place,
    nodes,
    source = null,
    boundary = () => null,
  }: {
    id: string;
    at: { x: number; y: number };
    nodes: readonly BmUiNode[];
    source?: string | null;
    boundary?: BoundaryMaker;
  }
): BmUiNode | null {
  const at = wholePlace(place);
  let created: BmUiNode;
  if (node.kind === 'op') {
    const spec = specOf(node.op);
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'op',
      op: node.op,
      params: { ...(spec ? newParams(spec) : {}), ...(node.params ?? {}) },
      ...(node.opVersion !== undefined ? { opVersion: node.opVersion } : {}),
    };
  } else if (node.kind === 'file') {
    created = { id, x: at.x, y: at.y, kind: 'file', source: null };
  } else if (node.kind === 'input') {
    created = { id, x: at.x, y: at.y, kind: 'input', source: source ?? '' };
  } else if (node.kind === 'input.number') {
    created = { id, x: at.x, y: at.y, kind: 'input.number', text: '0', bits: 8, signed: false };
  } else if (node.kind === 'input.list') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'input.list',
      source: source ?? '',
      itemType: 'text',
      mark: 'dot',
      group: 'none',
      as: 'automatic',
    };
  } else if (node.kind === 'secret') {
    const { name = newSecretName(secretNamesIn(nodes, undefined)), form = 'text' } = node;
    created = { id, x: at.x, y: at.y, kind: 'secret', name, form };
  } else if (node.kind === 'request.http') {
    created = { id, x: at.x, y: at.y, kind: 'request.http', ...newRequest() };
  } else if (node.kind === 'variables') {
    const { group, environment } = node;
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'variables',
      group: group?.id ?? '',
      ...(environment === undefined ? {} : { environment }),
      definition: group,
    };
  } else if (node.kind === 'chainInput' || node.kind === 'chainOutput') {
    const raw = boundary(node.kind, nodes);
    if (!raw) return null;
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: node.kind,
      raw: { ...raw, id, x: at.x, y: at.y },
    } as BmUiNode;
  } else if (node.kind === 'chain') {
    const { version } = node;
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'chain',
      raw: {
        id,
        type: 'chain',
        x: at.x,
        y: at.y,
        chain: version.id,
        hash: version.hash,
        params: {},
      },
      definition: version,
      params: {},
    };
  } else if (node.kind === 'reroute') {
    created = { id, x: at.x, y: at.y, kind: 'reroute', ...DEFAULT_JUNCTION_DIRECTIONS };
  } else if (node.kind === 'monitor.text') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.text',
      ...TEXT_MONITOR_DEFAULT_SIZE,
      // A new view detects; a document's keeps the encoding it was saved with
      encoding: TEXT_AUTO,
    };
  } else if (node.kind === 'monitor.tree') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.tree',
      ...TREE_MONITOR_DEFAULT_SIZE,
      pins: [],
    };
  } else if (node.kind === 'tree') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'tree',
      ...TREE_NODE_DEFAULT_SIZE,
      rows: [{ id: TREE_ROOT, parent: null, kind: 'object' }],
    };
  } else if (node.kind === 'monitor.check') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.check',
      ...CHECK_MONITOR_DEFAULT_SIZE,
      inputs: [],
      rows: [],
    };
  } else if (node.kind === 'monitor.entropy') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.entropy',
      ...ENTROPY_MONITOR_DEFAULT_SIZE,
      blockSize: ENTROPY_BLOCK_DEFAULT,
      mode: 'entropy',
    };
  } else if (node.kind === 'monitor.report') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.report',
      ...DIFF_MONITOR_DEFAULT_SIZE,
      text: '',
      syntax: 'dollar',
      mode: 'split',
      slots: [],
      images: [],
    };
  } else if (node.kind === 'monitor.diff') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.diff',
      ...DIFF_MONITOR_DEFAULT_SIZE,
      ignoreWhitespace: false,
      ignoreCase: false,
      compareLineEndings: false,
    };
  } else if (node.kind === 'monitor.save') {
    created = { id, x: at.x, y: at.y, kind: 'monitor.save' };
  } else if (node.kind === 'monitor.image') {
    created = {
      id,
      x: at.x,
      y: at.y,
      kind: 'monitor.image',
      ...IMAGE_MONITOR_DEFAULT_SIZE,
      zoom: 'fit',
    };
  } else if (node.kind === 'monitor.hex') {
    created = { id, x: at.x, y: at.y, kind: 'monitor.hex', ...HEX_MONITOR_DEFAULT_SIZE };
  } else {
    // Every kind a picker entry can make is made above: a new one fails to compile here
    const unmade: never = node;
    return unmade;
  }
  return created;
}
