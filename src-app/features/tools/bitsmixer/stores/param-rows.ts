/**
 * Which parameter rows a node shows (task 133 fix 1; UI.md, "A port follows its row"): a row hidden
 * by `visibleWhen` hides its port too, but a wired parameter's row is never hidden. While a
 * parameter's port has a wire, the setting that would hide its row is locked: its control is
 * disabled, and its hover names the wired rows. So is a setting that would hide a wired output
 * (task 140). A sheet saved with a wire on a hidden row (133's
 * builds) shows the row, and the setting its saved value, locked; nothing is removed.
 */
import { paramShown } from '@shared/tools/bitsmixer/op-spec';
import { opText, type OpSpec } from '@/bitsmixer/engine/ops';

/** A wired parameter's port: by its id (the map op-node.tsx keeps, or any set of ids) */
interface Wired {
  has(id: string): boolean;
}

/** The ids of the parameters whose rows are shown, in the spec's order */
export function rowsShown(
  spec: Pick<OpSpec, 'params'>,
  values: Readonly<Record<string, unknown>>,
  wired: Wired
): string[] {
  return spec.params
    .filter(p => paramShown(spec, p, values) || (!!p.port && wired.has(p.id)))
    .map(p => p.id);
}

/**
 * The settings that would hide a wired parameter's row, or a wired output (task 140: AES encrypt's
 * Tag, drawn in GCM only): by the setting's id, the wired rows' and outputs' labels (", "-joined)
 */
export function hidingLocks(
  spec: Pick<OpSpec, 'id' | 'params'> & Partial<Pick<OpSpec, 'outputs'>>,
  wired: Wired,
  wiredOutputs: Wired = new Set<string>()
): Map<string, string> {
  const labels = new Map<string, string[]>();
  const add = (setting: string, label: string) => {
    const list = labels.get(setting) ?? [];
    list.push(label);
    labels.set(setting, list);
  };
  for (const p of spec.params) {
    if (!p.visibleWhen || !p.port || !wired.has(p.id)) continue;
    add(p.visibleWhen.param, opText(spec.id, `params.${p.id}.label`));
  }
  for (const p of spec.outputs ?? []) {
    if (!p.visibleWhen || p.internal || !wiredOutputs.has(p.id)) continue;
    add(p.visibleWhen.param, opText(spec.id, `ports.${p.id}.label`));
  }
  return new Map([...labels].map(([k, v]) => [k, v.join(', ')]));
}
