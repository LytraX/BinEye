/**
 * Which parameter rows a node shows (task 133 fix 1; UI.md, "A port follows its row"): a row hidden
 * by `visibleWhen` hides its port too, but a wired parameter's row is never hidden. While a
 * parameter's port has a wire, the setting that would hide its row is locked: its control is
 * disabled, and its hover names the wired rows. A sheet saved with a wire on a hidden row (133's
 * builds) shows the row, and the setting its saved value, locked; nothing is removed.
 */
import { paramShown } from '@shared/bitsmixer/op-spec';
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
 * The settings that would hide a wired parameter's row: by the setting's id, the wired rows'
 * labels (", "-joined)
 */
export function hidingLocks(
  spec: Pick<OpSpec, 'id' | 'params'>,
  wired: Wired
): Map<string, string> {
  const labels = new Map<string, string[]>();
  for (const p of spec.params) {
    if (!p.visibleWhen || !p.port || !wired.has(p.id)) continue;
    const list = labels.get(p.visibleWhen.param) ?? [];
    list.push(opText(spec.id, `params.${p.id}.label`));
    labels.set(p.visibleWhen.param, list);
  }
  return new Map([...labels].map(([k, v]) => [k, v.join(', ')]));
}
