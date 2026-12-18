/**
 * Which parameter rows a node shows (UI.md, "A port follows its row"): a row hidden
 * by `visibleWhen` hides its port too, but a wired parameter's row is never hidden. While a
 * parameter's port has a wire, the setting that would hide its row is locked: its control is
 * disabled, and its hover names the wired rows. So is a setting that would hide a wired output.
 * A sheet saved with a wire on a hidden row (an older build's) shows the row, and the setting its
 * saved value, locked; nothing is removed.
 */
import { paramShown } from '@shared/tools/bitsmixer/op-spec';
import { opText } from '@shared/tools/bitsmixer/ops';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';

/** A wired parameter's port: by its id (the map op-node.tsx keeps, or any set of ids) */
interface Wired {
  has(id: string): boolean;
}

/**
 * The ids of the parameters whose rows are shown, in the spec's order; an internal one never (the
 * node writes it from its own controls)
 */
export function rowsShown(
  spec: Pick<OpSpec, 'params'>,
  values: Readonly<Record<string, unknown>>,
  wired: Wired
): string[] {
  return spec.params
    .filter(p => !p.internal && (paramShown(spec, p, values) || (!!p.port && wired.has(p.id))))
    .map(p => p.id);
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
    if (!p.visibleWhen || !p.port || !wired.has(p.id)) continue;
    add(p.visibleWhen.param, label(`params.${p.id}.label`));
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
  wiredOuts: ReadonlySet<string>
): OpSpec['outputs'] {
  return spec.outputs.filter(
    p => !p.internal && (!p.visibleWhen || wiredOuts.has(p.id) || paramShown(spec, p, params))
  );
}
