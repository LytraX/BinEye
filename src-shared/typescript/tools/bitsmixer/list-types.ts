/**
 * Lists' types on the page (bitsmixer-lists.md 1, 2.1): a value's type as a wire carries
 * it is one of the single types (`bytes`, `text`, `number`, `bool`, `record`, `image`) or `list<T>`, T one
 * of bytes, text, number, bool and image. `typing` is the engine's rule (graph.cpp's
 * Graph::computeTyping), so the sheet refuses what the engine would:
 *
 * - a port that takes a single value and gets a `list<T>` of a type it takes is lifted: the op runs
 *   once per item, and each output gives a list;
 * - a port of type `list` (Join's, Count's) takes a list of its items whole, and a port that
 *   accepts `list` (Format JSON's) any list besides its own type; a list of images only where the
 *   port's items name them;
 * - a view's port that accepts one kind of list (`list<number>`, the Entropy view's) takes that one
 *   whole, and the others per item: no op has such a port;
 * - an output's type can follow an input's (`typeOf`: Split's list of texts from a text, Join's text
 *   from a list of texts) or an enum parameter (`itemParam`: Query's Values);
 * - an output of a lifted op whose one run would give a list or a record is left out: it has no
 *   value, and no wire goes from it. An op that has no other output is refused: `listOfLists`
 *   (Split on a list), `listOfRecords` (a parser on a list).
 *
 * Kept free of imports other than op-spec: the engine's tests and the page both use it.
 */
import { portTakes, repeatPair, isBypassPair, type OpSpec } from './op-spec';

/** A port as the rule reads it: its type, what else it accepts, a list port's items */
export interface PortLike {
  type: string;
  accepts?: readonly string[];
  items?: readonly string[];
}

export const LIST_ITEMS = ['bytes', 'text', 'number', 'bool'] as const;
export type ListItem = (typeof LIST_ITEMS)[number];

/** `list<text>` */
export function listOf(item: string): string {
  return `list<${item}>`;
}

/** A list type's item type, or null for a single type */
export function itemOf(type: string): string | null {
  const m = /^list<(\w+)>$/.exec(type);
  return m ? m[1] : null;
}

/** The same for the items that a list can have: null for another word in its place too */
export function listItemOf(type: string): ListItem | null {
  return LIST_ITEMS.find(item => listOf(item) === type) ?? null;
}

export function isList(type: string): boolean {
  return itemOf(type) !== null;
}

/** A port takes a list whole: its type is `list`, or it accepts one */
export function takesListWhole(port: PortLike): boolean {
  return port.type === 'list' || !!port.accepts?.includes('list');
}

/** A list port takes a list of these items (its `items`, or any that can be written as text) */
function takesItems(port: PortLike, item: string): boolean {
  const items: readonly string[] = port.items ?? LIST_ITEMS;
  return items.some(i => portTakes(i, item));
}

function takesSingle(port: PortLike, type: string): boolean {
  return portTakes(port.type, type) || !!port.accepts?.includes(type);
}

/** A list port's own name in a message: `list<text>` for one item type, else `list` */
export function listPortName(port: PortLike): string {
  return port.items?.length === 1 ? listOf(port.items[0]) : 'list';
}

/** How an input of this port takes a value of `type`: as it is, per item, whole, or not at all */
export function howTaken(port: PortLike, type: string): 'single' | 'each' | 'whole' | null {
  const item = itemOf(type);
  if (item !== null && port.accepts?.includes(type)) return 'whole';
  if (takesListWhole(port)) {
    if (item !== null) return takesItems(port, item) ? 'whole' : null;
    return port.type === 'list' || !takesSingle(port, type) ? null : 'single';
  }
  if (item !== null) return takesSingle(port, item) ? 'each' : null;
  return takesSingle(port, type) ? 'single' : null;
}

export type NoListOf = 'listOfLists' | 'listOfRecords';

/** Why a run per item can't give this type: a list has no items of it; null when it can */
export function noListOf(type: string): NoListOf | null {
  if (isList(type)) return 'listOfLists';
  return type === 'record' ? 'listOfRecords' : null;
}

/** An output of a run per item, by one run's type */
export interface RunOutput {
  id: string;
  type: string;
  /** No port of the node's: it doesn't make the node worth running */
  internal?: boolean;
}

/**
 * What a run per item gives, from one run's outputs: the types, a list on each that a list can
 * hold, and why the others are left out; or why the node is refused: nothing on it has a value, or
 * not `passed`, which each repeat's pass gives the next
 */
export function liftOutputs(
  outputs: readonly RunOutput[],
  passed?: string
): { types: Record<string, string>; leftOut: Record<string, NoListOf>; refused: NoListOf | null } {
  const types: Record<string, string> = {};
  const leftOut: Record<string, NoListOf> = {};
  let some = false;
  for (const { id, type, internal } of outputs) {
    const why = noListOf(type);
    if (why) leftOut[id] = why;
    else some ||= !internal;
    types[id] = why ? type : listOf(type);
  }
  const why = Object.values(leftOut)[0] ?? null;
  const first = passed === undefined ? null : (leftOut[passed] ?? null);
  return { types, leftOut, refused: some ? first : why };
}

export type Typing =
  | {
      ok: true;
      lifted: boolean;
      liftedPorts: string[];
      outputs: Record<string, string>;
      /** The outputs that a run per item leaves out, and why; `outputs` has one run's type */
      leftOut?: Record<string, NoListOf>;
    }
  | {
      ok: false;
      /** `types`: a wire whose type the port doesn't take (`port`, `got`, `takes`) */
      error: 'types' | NoListOf;
      port?: string;
      got?: string;
      takes?: string;
    };

/**
 * An op's flow of types: what each input or wired parameter gets (by id; absent: unwired), its
 * parameters (for `itemParam`), and so its outputs' types and which ports run per item. A bypassed
 * op (`passes`) runs nothing per item: an output that no list can hold stays as it is. One that
 * `repeats` needs its pair's output in each pass
 */
export function typing(
  spec: OpSpec,
  inputs: Record<string, string>,
  params: Record<string, unknown>,
  passes = false,
  repeats = false
): Typing {
  const liftedPorts: string[] = [];
  const ports: (PortLike & { id: string })[] = [
    ...spec.inputs,
    ...spec.params.flatMap(p =>
      p.port ? [{ id: p.id, type: p.port.type, accepts: p.port.accepts }] : []
    ),
  ];
  for (const port of ports) {
    const got = inputs[port.id];
    if (got === undefined) continue;
    const how = howTaken(port, got);
    if (how === null) {
      return {
        ok: false,
        error: 'types',
        port: port.id,
        got,
        takes: port.type === 'list' ? listPortName(port) : port.type,
      };
    }
    if (how === 'each') liftedPorts.push(port.id);
  }
  const lifted = liftedPorts.length > 0;
  const one: RunOutput[] = [];
  for (const o of spec.outputs) {
    let type: string = o.type;
    if (o.itemParam) {
      const p = spec.params.find(q => q.id === o.itemParam);
      const v = params[o.itemParam] ?? p?.default;
      type = listOf(typeof v === 'string' ? v : 'bytes');
    } else if (o.typeOf) {
      const src = spec.inputs.find(p => p.id === o.typeOf);
      const got = inputs[o.typeOf];
      const base =
        got !== undefined
          ? (itemOf(got) ?? got)
          : src?.type === 'list'
            ? (src.items?.[0] ?? 'bytes')
            : (src?.type ?? 'bytes');
      type = o.type === 'list' ? listOf(base) : base;
    } else if (o.type === 'list') {
      type = listOf(o.items?.[0] ?? 'bytes');
    }
    one.push({ id: o.id, type, internal: o.internal });
  }
  if (!lifted)
    return {
      ok: true,
      lifted,
      liftedPorts,
      outputs: Object.fromEntries(one.map(o => [o.id, o.type])),
    };
  const pair = repeats ? repeatPair(spec) : null;
  const { types, leftOut, refused } = liftOutputs(
    one,
    pair && isBypassPair(pair) ? pair.to : undefined
  );
  if (passes) return { ok: true, lifted, liftedPorts, outputs: types };
  if (refused) return { ok: false, error: refused };
  return {
    ok: true,
    lifted,
    liftedPorts,
    outputs: types,
    ...(Object.keys(leftOut).length ? { leftOut } : {}),
  };
}
