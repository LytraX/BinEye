/**
 * A model test of what a later BinEye wrote while the rest of the document is edited: a document with
 * unknown fields on everything, newer nodes, a light's colour and a flag no build here has, through
 * seeded random orders of every edit of the document store, sheets closed and brought back, undo
 * and redo, the session, and the text VS Code sends back. After each, what a save writes is compared:
 *
 * - a sheet or a known node that is there has the fields it was opened with, a newer node is as it
 *   was read but for its place, and a wire keeps its fields while it is the same wire, also through
 *   reroutes put into it and taken out;
 * - a new thing has none, and no wire's fields are there twice.
 *
 * At the end all is undone and redone. `WORDS_NEWER_SEQUENCES` and `WORDS_NEWER_FIRST` run more seeds.
 */
import '@i18n';
import { parseDocument, serializeDocument } from '@shared/format/words';
import { parseSession, serializeSession } from '@shared/format/session';
import { JUNCTION_IN, JUNCTION_OUT } from '@features/node-canvas/nodes/junction';
import { useDocumentStore } from './document-store';
import { applyHistory, flushHistory } from './history';
import { ACTIONS, calculatorSheet, freshId, type ActionRow } from './history-test-utils';
import './persistence';
import { closeDocument, openDocument, removeSheet, setActiveSheet } from './sheet-actions';
import { sessionFromStores } from './session-storage';
import { useViewStateStore } from './view-state-store';

const SEQUENCES = Number(process.env.WORDS_NEWER_SEQUENCES ?? 40);
const FIRST = Number(process.env.WORDS_NEWER_FIRST ?? 1);
const EVENTS = 60;
const FILE = { name: 'Newer.words.bineye', path: 'C:\\Newer.words.bineye' };

type Fields = Record<string, unknown>;
interface PortJson {
  node: string;
  port: string;
}
interface EdgeJson extends Fields {
  from: PortJson;
  to: PortJson;
}
interface SheetJson extends Fields {
  id: string;
  type: string;
  nodes?: (Fields & { id: string })[];
  edges?: EdgeJson[];
}
interface DocumentJson extends Fields {
  sheets: SheetJson[];
}

const doc = () => useDocumentStore.getState();
const view = () => useViewStateStore.getState();

function random(seed: number): (below: number) => number {
  let state = seed;
  return below => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

// ---- the document -------------------------------------------------------------------------------

const later = (tag: string) => ({ later: { tag, of: ['another', { build: 1 }] }, frames: [tag] });

const wire = (from: string, out: string, to: string, port: string): EdgeJson => ({
  from: { node: from, port: out },
  to: { node: to, port },
});
/** Through two reroutes in a row, one of which feeds two nodes, and at the ends of a newer node */
const EDGES = [
  wire('value', 'output', 'dot', JUNCTION_IN),
  wire('dot', JUNCTION_OUT, 'dot2', JUNCTION_IN),
  wire('dot2', JUNCTION_OUT, 'add', 'input-a'),
  wire('dot2', JUNCTION_OUT, 'monitor', 'input'),
  wire('link', 'output', 'add', 'input-b'),
  wire('switch', 'output', 'shift', 'input-a'),
  wire('value', 'output', 'newer', 'anything'),
  // Ports that take several
  wire('switch', 'output', 'newer', 'anything'),
  wire('dot2', JUNCTION_OUT, 'newer', 'anything'),
  wire('add', 'output', 'future', 'content'),
  wire('link', 'output', 'future', 'content'),
  wire('newer', 'something', 'resize', 'input-a'),
  wire('add', 'output', 'led', 'input'),
];

/** The newer nodes, whose ports take several wires */
const SEVERAL: ReadonlySet<string> = new Set(['newer', 'future']);

/** A calculator with every kind an edit is for; with `kindVersion`, all of it is a newer build's */
function calculator(id: string, name: string, kindVersion?: number): SheetJson {
  const sheet = calculatorSheet(id, name, 'na');
  const text = serializeDocument({ tool: 'words', version: 2, sheets: [sheet] });
  const json = (JSON.parse(text) as DocumentJson).sheets[0];
  const newer = { id: 'newer', type: 'number', x: 0, y: 900, refId: 'na', kindVersion: 3 };
  const future = { id: 'future', type: 'frame', x: 0, y: 950, title: 'α', extra: { deep: 1 } };
  const dot2 = { id: 'dot2', type: 'reroute', x: 5, y: 5, angleIn: 90, angleOut: 270 };
  return {
    ...json,
    nodes: [...(json.nodes ?? []), dot2, newer, future].map(node => ({
      ...node,
      ...(node.id === 'led' ? { ledColor: 'ultraviolet' } : {}),
      ...(node.id === 'add' ? { flags: ['glow', 'carry'] } : {}),
      ...(kindVersion && !('kindVersion' in node) ? { kindVersion } : {}),
      ...later(`${id}/${node.id}`),
    })),
    edges: EDGES.map((edge, i) => ({ ...edge, ...later(`${id}/wire-${i}`) })),
    ...later(id),
  };
}

const numberSheet = (id: string, displayName: string): SheetJson => ({
  id,
  displayName,
  type: 'number',
  int: '0xff00',
  intResolution: 64,
  signMap: {},
  numberDefinitions: [],
  ...later(id),
});
const DOCUMENT: DocumentJson = {
  tool: 'words',
  version: 2,
  sheets: [
    numberSheet('na', 'Number A'),
    numberSheet('nb', 'Number B'),
    calculator('ca', 'Calculator A'),
    calculator('cb', 'Calculator B', 2),
  ],
  ...later('document'),
};

// ---- what must stay -----------------------------------------------------------------------------

/** What's of a later build in a thing that this one knows */
const ofLater = ({ later: tagged, frames }: Fields) => JSON.stringify([tagged, frames]);
const NONE = ofLater({});
const tagOf = (thing: Fields) => (thing.later as { tag: string } | undefined)?.tag;
/** A node as it is wherever it was moved */
const unmoved = ({ x: _x, y: _y, ...node }: Fields) => JSON.stringify(node);

const OPENED = new Map(DOCUMENT.sheets.map(sheet => [sheet.id, sheet]));
const NODES = new Map(
  DOCUMENT.sheets.flatMap(sheet =>
    (sheet.nodes ?? []).map(node => [`${sheet.id}/${node.id}`, node] as const)
  )
);
const isNewer = (node: Fields) => 'kindVersion' in node || node.type === 'frame';

const savedText = () => serializeDocument(doc().getDocument());
const savedNow = () => JSON.parse(savedText()) as DocumentJson;

/** The document but for where its calculators are looked at, which no step has */
function contentText(): string {
  const { sheets, ...rest } = savedNow();
  return JSON.stringify({
    ...rest,
    sheets: sheets.map(({ zoom: _zoom, pan: _pan, ...sheet }) => sheet),
  });
}

/** What's wrong with what a save writes now, or null */
function wrong(saved: DocumentJson): string | null {
  if (ofLater(saved) !== ofLater(DOCUMENT)) return `the document: ${ofLater(saved)}`;
  const wires = new Set<string>();
  for (const sheet of saved.sheets) {
    const opened = OPENED.get(sheet.id);
    if (ofLater(sheet) !== ofLater(opened ?? {})) return `${sheet.id}: ${ofLater(sheet)}`;
    for (const node of sheet.nodes ?? []) {
      const was = NODES.get(`${sheet.id}/${node.id}`);
      const same = was && isNewer(was) ? unmoved(node) === unmoved(was) : false;
      if (!same && (isNewer(node) || ofLater(node) !== ofLater(was ?? {})))
        return `${sheet.id}/${node.id}: ${JSON.stringify(node)}`;
      if (was && !isNewer(was) && node.id === 'add' && !(node.flags as string[]).includes('glow'))
        return `${sheet.id}/add: the flag is gone`;
    }
    for (const edge of sheet.edges ?? []) {
      const tag = tagOf(edge);
      if (tag === undefined ? ofLater(edge) !== NONE : wires.has(tag) || !opened)
        return `${sheet.id}: the wire ${JSON.stringify(edge)}`;
      if (tag !== undefined) wires.add(tag);
    }
  }
  return null;
}

interface Edit {
  /** It picked a light's colour */
  coloured?: boolean;
  /** It takes no wire away, so each is still there */
  keepsWires?: boolean;
}

/** The wires, and the colours, that one edit changed and shouldn't have */
function lost(
  before: DocumentJson,
  after: DocumentJson,
  { coloured, keepsWires }: Edit = {}
): string | null {
  for (const sheet of after.sheets) {
    const was = before.sheets.find(({ id }) => id === sheet.id);
    const had = (id: string) => was?.nodes?.some(node => node.id === id);
    const has = (id: string) => sheet.nodes?.some(node => node.id === id);
    for (const edge of was?.edges ?? []) {
      const there = (sheet.edges ?? []).filter(
        ({ to }) => to.node === edge.to.node && to.port === edge.to.port
      );
      // A newer node's port has several
      const now =
        there.find(wire => tagOf(wire) === tagOf(edge)) ??
        there.find(({ from }) => from.node === edge.from.node && from.port === edge.from.port) ??
        (SEVERAL.has(edge.to.node) ? undefined : there[0]);
      if (keepsWires && !now) return `${sheet.id}: no wire ${JSON.stringify(edge)}`;
      if (!now) continue;
      const kept = now.from.node === edge.from.node && now.from.port === edge.from.port;
      // It comes from a reroute that is new in it, or goes on from before one that was taken out
      const rerouted =
        (!had(now.from.node) && has(now.from.node)) ||
        (had(edge.from.node) && !has(edge.from.node));
      if ((kept || rerouted) && ofLater(now) !== ofLater(edge))
        return `${sheet.id}: the wire ${JSON.stringify(edge)}, now ${JSON.stringify(now)}`;
    }
    const led = (of: SheetJson | undefined) => of?.nodes?.find(({ id }) => id === 'led');
    if (!coloured && led(was) && led(sheet) && led(was)?.ledColor !== led(sheet)?.ledColor)
      return `${sheet.id}: the colour ${String(led(was)?.ledColor)}`;
  }
  return null;
}

// ---- the edits ----------------------------------------------------------------------------------

const ROWS = Object.entries(ACTIONS).flatMap(([name, row]) =>
  row && name !== 'removeSheet' ? [[name, row as ActionRow] as const] : []
);

function open(text: string, keepViewState = false): void {
  const result = parseDocument(text);
  if (!result.success) throw new Error(JSON.stringify(result.error));
  openDocument(result.document, FILE, { keepViewState });
}

function undoAll(direction: 'undo' | 'redo'): void {
  while (applyHistory(direction));
}

function run(seed: number): void {
  const below = random(seed);
  closeDocument();
  open(JSON.stringify(DOCUMENT));
  let opened = contentText();
  const done: string[] = [];
  const check = (problem: string | null) => {
    if (problem) throw new Error(`seed ${seed}, after ${done.join(', ')}: ${problem}`);
  };
  check(wrong(savedNow()) ?? lost(DOCUMENT, savedNow(), { keepsWires: true }));

  for (let event = 0; event < EVENTS; event++) {
    const before = savedNow();
    const order = doc().sheetOrder;
    const roll = below(100);
    let coloured = false;
    let back = false;
    if (roll < 66) {
      const [name, row] = ROWS[below(ROWS.length)];
      const on = order.filter(id => row.on === 'document' || doc().sheets[id].type === row.on);
      const id = on[below(on.length)];
      coloured = name === 'setLedMonitorColor';
      done.push(`${name} ${id}`);
      if (id) row.change(id, below(40));
    } else if (roll < 71) {
      const id = order[below(order.length)];
      const sheet = id ? doc().sheets[id] : undefined;
      // A reroute put in and, mostly, taken out again
      const to =
        sheet?.type === 'calculator' ? sheet.edges[below(sheet.edges.length)]?.to : undefined;
      if (to) {
        const dot = freshId();
        done.push(`splitEdge ${id} ${to.node}`);
        const at = { x: 0, y: 0, angleIn: 180, angleOut: 0 };
        doc().splitEdge(id, to, { id: dot, type: 'reroute', ...at });
        check(wrong(savedNow()));
        check(lost(before, savedNow(), { keepsWires: true }));
        if (below(3)) doc().removeNode(id, dot);
        check(lost(before, savedNow(), { keepsWires: true }));
      }
    } else if (roll < 75 && order.length) {
      const id = order[below(order.length)];
      done.push(`close ${id}`);
      removeSheet(id);
    } else if (roll < 79) {
      done.push('switch');
      setActiveSheet(order[below(order.length)] ?? null);
    } else if (roll < 82) {
      // The text VS Code has, sent back after an edit elsewhere
      done.push('text');
      open(savedText(), true);
      opened = contentText();
    } else if (roll < 84) {
      done.push('session');
      const session = parseSession(serializeSession(sessionFromStores()));
      if (!session.success) throw new Error('the session is not read');
      openDocument(session.session.document, FILE);
      opened = contentText();
    } else {
      const direction = roll < 95 ? 'undo' : 'redo';
      done.push(direction);
      back = true;
      for (let i = below(4); i >= 0; i--) applyHistory(direction);
    }
    flushHistory();
    check(wrong(savedNow()));
    if (!back) check(lost(before, savedNow(), { coloured }));
  }

  undoAll('redo');
  const last = contentText();
  undoAll('undo');
  done.push('undo all');
  check(contentText() === opened ? null : 'not what was opened');
  undoAll('redo');
  done.push('redo all');
  check(contentText() === last ? null : 'not what was undone');
}

describe('what a later BinEye wrote, through edits', () => {
  it('is there in the document, and an edit leaves it as it is', () => {
    closeDocument();
    open(JSON.stringify(DOCUMENT));
    expect(doc().sheetOrder).toHaveLength(4);
    expect(view().activeSheetId).toBe('na');
    expect(wrong(savedNow())).toBeNull();
    expect(savedNow().sheets[2].edges).toHaveLength(EDGES.length);
    expect(contentText()).toContain('ultraviolet');
  });

  it('stays with its thing', () => {
    for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) run(seed);
  }, 3_600_000);
});
