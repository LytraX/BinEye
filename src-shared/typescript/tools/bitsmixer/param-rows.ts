/**
 * Which parameter rows a node shows (UI.md, "A port follows its row"): a row hidden
 * by `visibleWhen` hides its port too, but a wired parameter's row is never hidden. While a
 * parameter's port has a wire, the setting that would hide its row is locked: its control is
 * disabled, and its hover names the wired rows. So is a setting that would hide a wired output.
 * A sheet saved with a wire on a hidden row (an older build's) shows the row, and the setting its
 * saved value, locked; nothing is removed. The options folded under More options follow the same
 * rule: a wired one's row stays there while the others fold away, their ports with them.
 */
import { nodeEdges, type Edge } from '@shared/domain/edges';
import { paramShown } from '@shared/tools/bitsmixer/op-spec';
import { opText } from '@shared/tools/bitsmixer/ops';
import { isDefaultValue } from '@shared/tools/bitsmixer/projection/op-defaults';
import type { OpParam, OpSpec } from '@shared/tools/bitsmixer/op-spec';

/** A wired port: by its id (the map op-node.tsx keeps, or any set of ids) */
export interface Wired {
  has(id: string): boolean;
}

/**
 * The rows and the outputs that say something only of more than one picture: a file's, or a list's.
 * They show while there are more (`many`), and always once set or wired
 */
const OF_MANY: Readonly<Record<string, readonly string[]>> = {
  'image.file.decode': ['frame', 'take', 'all', 'frames', 'delay', 'delays'],
  'image.qr.read': ['misfit'],
};

/** The output that shows while the file says it (`oriented`), and always once wired */
const OF_ORIENTED: Readonly<Record<string, string>> = { 'image.file.decode': 'orientation' };

const ofMany = (op: string | undefined, id: string) =>
  op !== undefined && OF_MANY[op]?.includes(id) === true;

/** The ports of a node that these wires go into or come from: no two of a node's have the same id */
export const wiredAt = (edges: readonly Edge[], node: string): Wired => ({
  has: port =>
    nodeEdges(edges, node).some(edge =>
      [edge.from, edge.to].some(end => end.node === node && end.port === port)
    ),
});

/**
 * The ids of the parameters whose rows are shown, in the spec's order; an internal one never (the
 * node writes it from its own controls)
 */
export function rowsShown(
  spec: Pick<OpSpec, 'params'> & { id?: string },
  values: Readonly<Record<string, unknown>>,
  wired: Wired,
  many = false
): string[] {
  const shown = (p: OpParam) =>
    paramShown(spec, p, values) &&
    (many || !ofMany(spec.id, p.id) || !isDefaultValue(p, values[p.id] ?? p.default));
  return spec.params
    .filter(p => !p.internal && (shown(p) || (!!p.port && wired.has(p.id))))
    .map(p => p.id);
}

/** A node's parameters by where their rows are, each in the spec's order */
export interface ParamRows {
  /** Over More options */
  basic: OpParam[];
  /** Drawn under More options: all of them while it is open, else the wired ones */
  options: OpParam[];
  /** Folded away under it: no row, so no port */
  folded: OpParam[];
}

/** The rows a node draws, with More options `open` or not */
export function paramRows(
  spec: Pick<OpSpec, 'params'> & { id?: string },
  values: Readonly<Record<string, unknown>>,
  wired: Wired,
  open: boolean,
  many = false
): ParamRows {
  const ids = new Set(rowsShown(spec, values, wired, many));
  const shown = spec.params.filter(p => ids.has(p.id));
  const drawn = (p: OpParam) => open || (!!p.port && wired.has(p.id));
  const advanced = shown.filter(p => p.advanced);
  return {
    basic: shown.filter(p => !p.advanced),
    options: advanced.filter(drawn),
    folded: advanced.filter(p => !drawn(p)),
  };
}

/**
 * The settings that would hide a wired parameter's row, or a wired output (AES encrypt's
 * Tag, drawn in GCM only): by the setting's id, the wired rows' and outputs' labels (", "-joined)
 */
export function hidingLocks(
  spec: Pick<OpSpec, 'id' | 'params'> & Partial<Pick<OpSpec, 'outputs'>>,
  wired: Wired,
  wiredOutputs: Wired = new Set<string>(),
  label: (field: string) => string = field => opText(spec.id, field)
): Map<string, string> {
  const labels = new Map<string, string[]>();
  const add = (setting: string, text: string) => {
    const list = labels.get(setting) ?? [];
    list.push(text);
    labels.set(setting, list);
  };
  for (const p of spec.params) {
    if (!p.port || !wired.has(p.id)) continue;
    // A setting that shows another setting hides what that one shows
    for (let when = p.visibleWhen; when; ) {
      const { param } = when;
      add(param, label(`params.${p.id}.label`));
      when = spec.params.find(q => q.id === param)?.visibleWhen;
    }
  }
  for (const p of spec.outputs ?? []) {
    if (!p.visibleWhen || p.internal || !wiredOutputs.has(p.id)) continue;
    add(p.visibleWhen.param, label(`ports.${p.id}.label`));
  }
  return new Map([...labels].map(([k, v]) => [k, v.join(', ')]));
}

/**
 * The outputs a node draws: one with `visibleWhen` while its parameters give it, and always while
 * it's wired; an internal one never
 */
export function outputsShownOf(
  spec: OpSpec,
  params: Record<string, unknown>,
  wiredOuts: Wired,
  many = false,
  oriented = false
): OpSpec['outputs'] {
  return spec.outputs.filter(
    p =>
      !p.internal &&
      (wiredOuts.has(p.id) ||
        ((!p.visibleWhen || paramShown(spec, p, params)) &&
          (many || !ofMany(spec.id, p.id)) &&
          (oriented || OF_ORIENTED[spec.id] !== p.id)))
  );
}
