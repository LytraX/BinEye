/**
 * What an agent's edit of an open document may collide with (docs/en/architecture/MCP.md, "An open
 * document"): the parts that changed since the agent read it, against the parts its edit changes.
 * Both tools' documents are taken as their files' JSON
 */
import { canonicalJson } from '../../format/bitsmixer/chains';
import { say } from '../../headless/texts';
import { isObject } from '../protocol';

/** The most changes a refusal names */
const NAMED_MOST = 5;
/** Where the user looks, and what is counted with the wires and the nodes: no part of their own */
const LOOKS = new Set([
  'id',
  'zoom',
  'pan',
  'nodes',
  'edges',
  'convertedEdges',
  'twinSockets',
  'exactHeights',
  'frames',
]);

interface Part {
  /** Canonical, so two documents' are compared as text */
  text: string;
  /** What the part is called in a refusal */
  called(): string;
  /** A node's kind, or the nodes a wire joins */
  kind?: string;
  ends?: string[];
}

type Parts = Map<string, Part>;

const objects = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isObject) : [];
const said = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The parts of a document that an edit can touch: nodes, wires, rules, sheets, values, chains */
export function partsOf(text: string): Parts {
  const document = JSON.parse(text) as Record<string, unknown>;
  const parts: Parts = new Map();
  const sources = new Map(objects(document.sources).map(one => [said(one.id), one]));
  const read = new Set<string>();
  for (const sheet of objects(document.sheets)) {
    const on = said(sheet.id);
    const name = said(sheet.displayName);
    const own = Object.fromEntries(Object.entries(sheet).filter(([field]) => !LOOKS.has(field)));
    parts.set(`sheet ${on}`, {
      text: canonicalJson(own),
      called: () => say('mcp.edits.changed.sheet', { name }),
    });
    const names = new Map<string, string>();
    const exact = new Set(Array.isArray(sheet.exactHeights) ? sheet.exactHeights : []);
    for (const node of objects(sheet.nodes)) {
      const id = said(node.id);
      const ref = `${on}/${id}`;
      const words = said(node.name) ? `“${said(node.name)}” (${ref})` : ref;
      names.set(id, words);
      const { rows, source, ...rest } = node;
      const isCheck = node.monitorType === 'check';
      // An input's value is a part of its own: typing in it isn't a change of the node
      if (source !== undefined) {
        const { id: _id, ...value } = sources.get(said(source)) ?? {};
        void _id;
        read.add(said(source));
        parts.set(`value ${ref}`, {
          text: canonicalJson(value),
          called: () => say('mcp.edits.changed.value', { node: words }),
        });
      }
      parts.set(`node ${ref}`, {
        text: canonicalJson({
          ...rest,
          ...(isCheck || rows === undefined ? {} : { rows }),
          ...(exact.has(id) ? { exactHeight: true } : {}),
        }),
        called: () => say('mcp.edits.changed.node', { node: words }),
        kind: [node.type, node.op, node.monitorType, node.chain].map(said).join(' '),
      });
      if (!isCheck) continue;
      for (const row of objects(rows))
        parts.set(`rule ${ref}/${said(row.id)}`, {
          text: canonicalJson(row),
          called: () => say('mcp.edits.changed.rule', { rule: said(row.id), node: words }),
        });
    }
    for (const frame of objects(sheet.frames)) {
      const title = said(frame.title);
      const ref = `${on}/${said(frame.id)}`;
      parts.set(`frame ${ref}`, {
        text: canonicalJson(frame),
        called: () =>
          say('mcp.edits.changed.frame', { frame: title ? `“${title}” (${ref})` : ref }),
      });
    }
    const wires = new Map<string, { all: unknown[]; ends: Set<string>; to: string }>();
    for (const { fromTwin: _out, toTwin: _in, ...wire } of [
      ...objects(sheet.edges),
      ...objects(sheet.convertedEdges),
    ]) {
      // At which sides it runs follows where its nodes are: no part of its own
      void _out;
      void _in;
      const [from, to] = [wire.from, wire.to].map(end => (isObject(end) ? end : {}));
      const key = `wire ${on}/${said(to.node)}.${said(to.port)}`;
      const one = wires.get(key) ?? { all: [], ends: new Set<string>(), to: said(to.node) };
      one.all.push(wire);
      one.ends.add(`node ${on}/${said(from.node)}`).add(`node ${on}/${said(to.node)}`);
      wires.set(key, one);
    }
    for (const [key, { all, ends, to }] of wires)
      parts.set(key, {
        text: canonicalJson(all),
        called: () => say('mcp.edits.changed.wire', { node: names.get(to) ?? `${on}/${to}` }),
        ends: [...ends],
      });
  }
  // What a node reads beside its own value, such as a Report's pictures
  for (const [id, source] of sources) {
    if (read.has(id)) continue;
    parts.set(`source ${id}`, {
      text: canonicalJson(source),
      called: () => say('mcp.edits.changed.value', { node: id }),
    });
  }
  for (const chain of objects(document.chains)) {
    const name = isObject(chain.card) ? said(chain.card.name) : said(chain.id);
    parts.set(`chain ${said(chain.id)} ${said(chain.hash)}`, {
      text: canonicalJson({ ...chain, view: undefined }),
      called: () => say('mcp.edits.changed.chain', { name }),
    });
  }
  return parts;
}

/** The parts that aren't the same in both, in the order of the first */
function changed(a: Parts, b: Parts): Set<string> {
  return new Set([...a.keys(), ...b.keys()].filter(key => a.get(key)?.text !== b.get(key)?.text));
}

/** What an edit did: from the document it was made on, to what it made of it */
interface Made {
  from: Parts;
  to: Parts;
}

/**
 * Whether a part an edit changed was there before it. A wire was where its node was: one that
 * somebody took away, or put there, is the same wire the edit makes
 */
const isThere = (key: string, parts: Parts): boolean =>
  parts.has(key) ||
  (key.startsWith('wire ') && parts.has(key.replace(/^wire (.*)\.[^.]*$/, 'node $1')));

/**
 * The parts changed by others between the document as the agent read it and as it is now, which
 * the edit changes too. `made`: the edit as made on each of the two, where it could be. What an
 * edit adds isn't one of those, though its id may be one the user's own new part took
 */
export function collisions(read: Parts, now: Parts, made: readonly Made[]): string[] {
  const others = changed(read, now);
  const replaced = new Set(
    [...others].filter(key => {
      const [before, after] = [read.get(key), now.get(key)];
      return before?.kind !== undefined && before.kind !== after?.kind;
    })
  );
  const found = new Set<string>();
  for (const { from, to } of made) {
    for (const key of changed(from, to)) {
      if (others.has(key) && isThere(key, from)) found.add(key);
      // A sheet taken away since, whose id a new one of the edit's own may have by now
      const sheet = `sheet ${key.slice(key.indexOf(' ') + 1).split('/')[0]}`;
      if (from === read && read.has(sheet) && !now.has(sheet)) found.add(sheet);
      for (const end of to.get(key)?.ends ?? []) if (replaced.has(end)) found.add(end);
    }
  }
  return [...found];
}

/** What others changed since, all of it: for an edit that can't be made any more */
export const changesBetween = (read: Parts, now: Parts): string[] => [...changed(read, now)];

/** The parts' names, as a refusal lists them */
export function namesOf(keys: readonly string[], now: Parts, read: Parts): string {
  const names = [...new Set(keys.map(key => (now.get(key) ?? read.get(key))?.called() ?? key))];
  const rest = names.length - NAMED_MOST;
  const list = names.slice(0, NAMED_MOST).join(', ');
  return rest > 0 ? say('mcp.edits.changed.more', { list, count: rest }) : list;
}
