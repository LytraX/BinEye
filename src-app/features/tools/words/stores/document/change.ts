/**
 * What differs between two states of a document, for the history: whether they are the same
 * document, what a change did, and to which nodes. Read from the states, not told by the actions,
 * so every change has a name, also one made by an action added later.
 */
import { isKnownNode, type CalculatorSheetV2, type NodeV2 } from '@shared/format/words';
import type { SheetId } from '@shared/tools/words/domain/sheet';
import type { Edge } from '@shared/domain/edges';
import { changedFields } from '@shared/utils/same-data';
import type { DocumentData } from '@shared/tools/words/edit/sheets';
import type { FrameEdit } from '@features/node-canvas/frames/frame-store';
import { NO_FRAMES, type SheetFrame } from '@shared/format/common/frames';
import type { NodesChanged } from '@features/node-canvas/canvas/selection';

/** The names a step has, each with its text in `tools.words.history` */
export type ChangeAction =
  | 'edit'
  | 'addSheet'
  | 'closeSheet'
  | 'renameSheet'
  | 'reorderSheets'
  | 'setResolution'
  | 'setSigns'
  | 'setRows'
  | 'setFormats'
  | 'addNode'
  | 'removeNode'
  | 'moveNode'
  | FrameEdit
  | 'renameNode'
  | 'connect'
  | 'disconnect'
  | 'turnReroute'
  | 'setInputs'
  | 'setFlags'
  | 'setColor'
  | 'toggleSwitch'
  | 'linkNumber'
  | 'unlinkNumber';

export interface DocumentChange {
  action: ChangeAction;
  /** A sheet's name, or a node (with the document it's read in) whose title is the subject */
  subject?: string | { node: NodeV2; document: DocumentData };
  /** The nodes of the calculator `shown` it's about, also those that are gone */
  nodes: string[];
  /** Those of them that changed themselves, not by their wires alone */
  own: NodesChanged;
}

const NONE: NodesChanged = { added: [], removed: [], edited: [] };

/** A calculator's pan and zoom are where its reader looks, not what it holds */
export const VIEW_FIELDS: ReadonlySet<string> = new Set(['zoom', 'pan']);

/**
 * The fields that differ, but for what a later build wrote (`extra`): nothing shows it, so a change
 * of it alone has no name and isn't a step
 */
const changesOf: typeof changedFields = (a, b) => changedFields(a, b, 'extra');

function sheetChanges(
  before: DocumentData,
  after: DocumentData,
  id: SheetId,
  changes = changesOf
): string[] {
  const a = before.sheets[id];
  const b = after.sheets[id];
  if (a === b) return [];
  const fields = changes(a ?? {}, b ?? {});
  return b?.type === 'calculator' ? fields.filter(field => !VIEW_FIELDS.has(field)) : fields;
}

function sameSheets(a: DocumentData, b: DocumentData, changes: typeof changedFields): boolean {
  if (a.sheets === b.sheets && a.sheetOrder === b.sheetOrder) return true;
  return (
    a.sheetOrder.length === b.sheetOrder.length &&
    a.sheetOrder.every((id, i) => id === b.sheetOrder[i]) &&
    a.sheetOrder.every(id => sheetChanges(a, b, id, changes).length === 0)
  );
}

/** The same sheets in the same order, whatever their calculators' pan and zoom */
export function sameDocument(a: DocumentData, b: DocumentData): boolean {
  return sameSheets(a, b, changedFields);
}

/** The same but for what a later build wrote: from one to the other there's no step */
export function sameToTheReader(a: DocumentData, b: DocumentData): boolean {
  return sameSheets(a, b, changesOf);
}

/** A number sheet's fields that have a name of their own; its value is its "Edit" */
const NUMBER_FIELDS: [field: string, action: ChangeAction][] = [
  // A resolution changes the value, the signs and the rows with it
  ['intResolution', 'setResolution'],
  ['int', 'edit'],
  ['signMap', 'setSigns'],
  ['numberDefinitions', 'setRows'],
  ['converters', 'setFormats'],
];

/** The same for a node; the rest is its "Edit" */
const NODE_FIELDS: [field: string, action: ChangeAction][] = [
  ['name', 'renameNode'],
  ['int', 'edit'],
  ['angleIn', 'turnReroute'],
  ['angleOut', 'turnReroute'],
  ['inputCount', 'setInputs'],
  ['flags', 'setFlags'],
  ['converters', 'setFormats'],
  ['ledColor', 'setColor'],
  ['on', 'toggleSwitch'],
];

function fieldAction(fields: string[], names: [string, ChangeAction][]): ChangeAction {
  return names.find(([field]) => fields.includes(field))?.[1] ?? 'edit';
}

function nodeAction(before: NodeV2, after: NodeV2): ChangeAction {
  const fields = changesOf(before, after);
  if (fields.every(field => field === 'x' || field === 'y')) return 'moveNode';
  if (fields.includes('refId'))
    return 'refId' in after && after.refId !== null ? 'linkNumber' : 'unlinkNumber';
  return fieldAction(fields, NODE_FIELDS);
}

function edgesOnlyIn(edges: readonly Edge[], others: readonly Edge[]): Edge[] {
  const known = new Set(others);
  return edges.filter(
    edge => !known.has(edge) && !others.some(other => changesOf(edge, other).length === 0)
  );
}

const EMPTY = { nodes: [] as NodeV2[], edges: [] as Edge[] };

function calculatorChange(
  before: Pick<CalculatorSheetV2, 'nodes' | 'edges'>,
  after: Pick<CalculatorSheetV2, 'nodes' | 'edges'>
) {
  const previous = new Map(before.nodes.map(node => [node.id, node]));
  const next = new Map(after.nodes.map(node => [node.id, node]));
  return {
    added: after.nodes.filter(node => !previous.has(node.id)),
    removed: before.nodes.filter(node => !next.has(node.id)),
    edited: after.nodes.flatMap(node => {
      const was = previous.get(node.id);
      return was && was !== node && changesOf(was, node).length ? [{ was, node }] : [];
    }),
    wired: edgesOnlyIn(after.edges, before.edges),
    unwired: edgesOnlyIn(before.edges, after.edges),
  };
}

function frameChange(
  before: readonly SheetFrame[],
  after: readonly SheetFrame[]
): Pick<DocumentChange, 'action' | 'subject'> {
  const previous = new Map(before.map(frame => [frame.id, frame]));
  const next = new Map(after.map(frame => [frame.id, frame]));
  const about = (action: FrameEdit, frames: readonly SheetFrame[]) => ({
    action,
    subject: frames.length === 1 ? frames[0].title : undefined,
  });
  const added = after.filter(({ id }) => !previous.has(id));
  if (added.length) return about('addFrame', added);
  const removed = before.filter(({ id }) => !next.has(id));
  if (removed.length) return about('removeFrame', removed);
  const edited = before.filter(frame => changesOf(frame, next.get(frame.id) ?? {}).length);
  const fields = new Set(edited.flatMap(frame => changesOf(frame, next.get(frame.id) ?? {})));
  if (fields.has('title')) return about('renameFrame', edited);
  if (fields.has('colour')) return about('colourFrame', edited);
  return about(fields.has('width') || fields.has('height') ? 'resizeFrame' : 'moveFrame', edited);
}

/** The nodes of the calculator `shown` a change is about */
function changedNodes(
  before: DocumentData,
  after: DocumentData,
  changed: ReadonlySet<SheetId>,
  shown: SheetId | null
): Pick<DocumentChange, 'nodes' | 'own'> {
  const first = shown === null ? undefined : before.sheets[shown];
  const second = shown === null ? undefined : after.sheets[shown];
  if (first?.type !== 'calculator' || second?.type !== 'calculator')
    return { nodes: [], own: NONE };
  const { added, removed, edited, wired, unwired } = calculatorChange(first, second);
  const own = {
    added: added.map(node => node.id),
    removed: removed.map(node => node.id),
    edited: edited.map(({ node }) => node.id),
  };
  // A Number Link shows its sheet's value here, whichever way the sheet was changed
  for (const node of second.nodes) {
    if (!isKnownNode(node) || node.type !== 'number' || !node.refId) continue;
    if (changed.has(node.refId) && !own.added.includes(node.id) && !own.edited.includes(node.id))
      own.edited.push(node.id);
  }
  const ends = [...wired, ...unwired].flatMap(({ from, to }) => [from.node, to.node]);
  const ids = [...own.added, ...own.removed, ...own.edited, ...ends];
  return { nodes: [...new Set(ids)], own };
}

/** What `after` did to `before`; `shown` is the sheet on the screen */
export function describeChange(
  before: DocumentData,
  after: DocumentData,
  shown: SheetId | null
): DocumentChange {
  const closed = before.sheetOrder.filter(id => !after.sheets[id]);
  if (closed.length)
    return {
      action: 'closeSheet',
      subject: closed.length === 1 ? before.sheets[closed[0]].displayName : undefined,
      nodes: [],
      own: NONE,
    };
  const opened = after.sheetOrder.filter(id => !before.sheets[id]);
  if (opened.length)
    return {
      action: 'addSheet',
      subject: opened.length === 1 ? after.sheets[opened[0]].displayName : undefined,
      nodes: [],
      own: NONE,
    };

  const changes = new Map(
    after.sheetOrder
      .map(id => [id, sheetChanges(before, after, id)] as const)
      .filter(([, fields]) => fields.length)
  );
  if (!changes.size) return { action: 'reorderSheets', nodes: [], own: NONE };

  const where = changedNodes(before, after, new Set(changes.keys()), shown);
  // The sheet on the screen says best what was done
  const id = shown !== null && changes.has(shown) ? shown : [...changes.keys()][0];
  const fields = changes.get(id) ?? [];
  const sheet = after.sheets[id];
  if (fields.length === 1 && fields[0] === 'displayName')
    return { action: 'renameSheet', subject: sheet.displayName, ...where };
  if (sheet.type === 'number')
    return { action: fieldAction(fields, NUMBER_FIELDS), subject: sheet.displayName, ...where };

  const was = before.sheets[id];
  const change = calculatorChange(was.type === 'calculator' ? was : EMPTY, sheet);
  const { added, removed, edited, wired, unwired } = change;
  const about = (document: DocumentData, of: readonly NodeV2[]) =>
    of.length === 1 ? { node: of[0], document } : undefined;
  if (added.length) return { action: 'addNode', subject: about(after, added), ...where };
  if (removed.length) return { action: 'removeNode', subject: about(before, removed), ...where };
  if (fields.includes('frames'))
    return {
      ...frameChange(
        (was.type === 'calculator' && was.frames) || NO_FRAMES,
        sheet.frames ?? NO_FRAMES
      ),
      nodes: where.nodes,
      // The nodes a frame took along weren't what was moved
      own: NONE,
    };
  if (edited.length)
    return {
      action: edited
        .map(({ was, node }) => nodeAction(was, node))
        .reduce((first, action) => (first === action ? first : 'edit')),
      subject: about(
        after,
        edited.map(({ node }) => node)
      ),
      ...where,
    };
  if (wired.length) return { action: 'connect', ...where };
  if (unwired.length) return { action: 'disconnect', ...where };
  return { action: 'edit', subject: sheet.displayName, ...where };
}
