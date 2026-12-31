/**
 * The values of the document's secrets: typed by the user, and only here. They go with the
 * document (`clearSecrets`) and with the page. Nothing else in the page keeps one: the sheet, its
 * history and what is saved have the name alone, and the engine gets the value with its graph.
 *
 * A node's secret is known by the node itself, not by its name, which others can have before and
 * after it: the history puts the very nodes of a step back, so an undo gives each its own again.
 */
import { create } from 'zustand';
import type { BmUiNode, SecretNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { SecretOf } from '@shared/tools/bitsmixer/projection/secret';

/** One secret, the same for all nodes that have its name at a time */
interface Secret {
  value?: string;
  /** Every name it has had */
  names: Set<string>;
}

/** The nodes of each sheet, by its id */
type Sheets = readonly { id: string; nodes: readonly BmUiNode[] }[];

/** The values of the secrets that the sheets have now, by name */
export const useSecrets = create<{ values: Readonly<Record<string, string>> }>(() => ({
  values: {},
}));

/** Those that the sheets have now, by name */
let inUse: ReadonlyMap<string, Secret> = new Map();
/** Also those that only an undo or a redo brings back */
const all = new Set<Secret>();
/** `mark`: another one once the node takes the name of another secret, not with a new name */
let ownOf = new WeakMap<SecretNode, { secret: Secret; mark: number }>();
let marks = 0;

export const secretOf: SecretOf = name => useSecrets.getState().values[name];

/** Which secret a node is: the same number while it stays the same one, whatever its name */
export const secretMark = (node: SecretNode): number | undefined => ownOf.get(node)?.mark;

function publish(): void {
  const { values } = useSecrets.getState();
  const next: Record<string, string> = {};
  for (const [name, { value }] of inUse) if (value !== undefined) next[name] = value;
  const names = Object.keys(next);
  if (names.length === Object.keys(values).length && names.every(n => next[n] === values[n]))
    return;
  useSecrets.setState({ values: next });
}

export function setSecret(name: string, value: string): void {
  const secret = inUse.get(name);
  if (!secret) return;
  secret.value = value;
  publish();
}

/** Its value goes, and from what only an undo brings back, that of its name and any copy of it */
export function forgetSecret(name: string): void {
  const forgotten = inUse.get(name);
  const value = forgotten?.value;
  delete forgotten?.value;
  const used = new Set(inUse.values());
  for (const secret of all)
    if (!used.has(secret) && (secret.names.has(name) || secret.value === value))
      delete secret.value;
  publish();
}

export function clearSecrets(): void {
  for (const secret of all) delete secret.value;
  all.clear();
  inUse = new Map();
  ownOf = new WeakMap();
  publish();
}

const NO_NODES: readonly SecretNode[] = [];
const secretNodes = new WeakMap<readonly BmUiNode[], readonly SecretNode[]>();

function secretsIn(nodes: readonly BmUiNode[]): readonly SecretNode[] {
  let secrets = secretNodes.get(nodes);
  if (!secrets) {
    secrets = nodes.filter(n => n.kind === 'secret');
    if (!secrets.length) secrets = NO_NODES;
    secretNodes.set(nodes, secrets);
  }
  return secrets;
}

function newSecret(value?: string): Secret {
  const secret: Secret = { names: new Set(), value };
  all.add(secret);
  return secret;
}

/** Follows the secrets' nodes from one state of the sheets to the next */
export function secretsFollower(): (sheets: Sheets) => void {
  let before: Sheets = [];
  return sheets => {
    // Halfway through a switch the sheet to show has the nodes of the one shown until now
    if (sheets.some(({ id, nodes }) => before.some(b => b.id !== id && b.nodes === nodes))) return;
    const was = new Map(
      before.flatMap(({ id, nodes }) => secretsIn(nodes).map(n => [`${id}/${n.id}`, n] as const))
    );
    before = sheets;
    const placed = sheets.flatMap(({ id, nodes }) =>
      secretsIn(nodes).map(node => ({ node, old: was.get(`${id}/${node.id}`) }))
    );
    if (!placed.length && !inUse.size) return;

    const now = new Map<string, Secret>();
    // Those with the name they had, or put back by an undo: a name that is there keeps its secret
    const others = placed.filter(({ node, old }) => {
      const own = ownOf.get(node) ?? (old?.name === node.name ? ownOf.get(old) : undefined);
      if (!own) return true;
      ownOf.set(node, own);
      if (!now.has(node.name)) now.set(node.name, own.secret);
      return false;
    });
    const taken = new Set(now.values());
    for (const { node, old } of others) {
      const last = old && ownOf.get(old);
      let secret = now.get(node.name);
      const mark = last && !secret ? last.mark : ++marks;
      // A new name: the secret goes along, or a copy of it while another node still has it
      if (!secret) {
        const own = last?.secret;
        secret = own && !taken.has(own) ? own : newSecret(own?.value);
        now.set(node.name, secret);
        taken.add(secret);
      }
      ownOf.set(node, { secret, mark });
    }
    for (const [name, secret] of now) secret.names.add(name);
    inUse = now;
    publish();
  };
}
