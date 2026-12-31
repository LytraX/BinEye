/**
 * The values of the document's secrets, by name: typed by the user, and only here. They go with the
 * document (`clearSecrets`) and with the page. Nothing else in the page keeps one: the sheet, its
 * history and what is saved have the name alone, and the engine gets the value with its graph.
 */
import { create } from 'zustand';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { SecretOf } from '@shared/tools/bitsmixer/projection/secret';

interface SecretsState {
  values: Readonly<Record<string, string>>;
  /**
   * What a node's own secret had when the node took the name of another one, by node: an undo
   * gives the node that name again, and its value with it
   */
  left: Readonly<Record<string, { name: string; value: string }>>;
}

const NONE: SecretsState = { values: {}, left: {} };

export const useSecrets = create<SecretsState>(() => NONE);

export const secretOf: SecretOf = name => useSecrets.getState().values[name];

export function setSecret(name: string, value: string): void {
  useSecrets.setState(({ values }) => ({ values: { ...values, [name]: value } }));
}

export function forgetSecret(name: string): void {
  useSecrets.setState(({ values: { [name]: _gone, ...values }, left }) => ({
    values,
    left: Object.fromEntries(Object.entries(left).filter(([, own]) => own.name !== name)),
  }));
}

export function clearSecrets(): void {
  useSecrets.setState(NONE);
}

/**
 * A node has another name: its value goes along, and stays with the old name too while another node
 * has that one. A name that another node has already keeps its own value. `isUsed`: by another node
 */
export function secretRenamed(
  node: string,
  from: string,
  to: string,
  isUsed: (name: string) => boolean
): void {
  useSecrets.setState(({ values, left: { [node]: own, ...left } }) => {
    const value = values[from];
    const next = { ...values };
    if (!isUsed(from)) delete next[from];
    if (isUsed(to) && to in values)
      return {
        values: next,
        left:
          value === undefined || from in next ? left : { ...left, [node]: { name: from, value } },
      };
    const carried = own?.name === to ? own.value : value;
    if (carried !== undefined) next[to] = carried;
    return { values: next, left };
  });
}

/** The nodes of each sheet, by its id */
type Sheets = readonly { id: string; nodes: readonly BmUiNode[] }[];

const NO_NAMES: ReadonlyMap<string, string> = new Map();
const namesOf = new WeakMap<readonly BmUiNode[], ReadonlyMap<string, string>>();

/** The names of a sheet's secrets, by node */
function secretsIn(nodes: readonly BmUiNode[]): ReadonlyMap<string, string> {
  let names = namesOf.get(nodes);
  if (!names) {
    const secrets = nodes.flatMap(n => (n.kind === 'secret' ? [[n.id, n.name] as const] : []));
    names = secrets.length ? new Map(secrets) : NO_NAMES;
    namesOf.set(nodes, names);
  }
  return names;
}

/** Follows the names of the secrets from one state of the sheets to the next: a rename, its undo */
export function secretsFollower(): (sheets: Sheets) => void {
  let before: Sheets = [];
  return sheets => {
    // Halfway through a switch the sheet to show has the nodes of the one shown until now
    if (sheets.some(({ id, nodes }) => before.some(b => b.id !== id && b.nodes === nodes))) return;
    const was = new Map(before.map(({ id, nodes }) => [id, secretsIn(nodes)]));
    before = sheets;
    for (const { id, nodes } of sheets)
      for (const [node, name] of secretsIn(nodes)) {
        const old = was.get(id)?.get(node);
        if (old === undefined || old === name) continue;
        secretRenamed(`${id}/${node}`, old, name, used =>
          sheets.some(other =>
            [...secretsIn(other.nodes)].some(
              ([at, has]) => has === used && !(at === node && other.id === id)
            )
          )
        );
      }
  };
}
