/**
 * The documents open in this window, for the agents' server (`list_open`) and for the host's entry,
 * which marks their files as open here. A tool provides its own; one in a chunk of its own does so
 * when that loads, and has no document before
 */
import { nanoid } from 'nanoid';
import type { Tool } from '@shared/domain/tools';
import type { DocumentCopy, OpenDocument } from '@shared/mcp/app/messages';
import type { ExportedSheet } from '@features/node-canvas/export/export-sheet';
import { useStartStore } from '@ui/start-loader/start-status';
import { openRequestWaits } from '@features/tools/bitsmixer/open-request';
import {
  bmSessionHasDocument,
  readBmSession,
} from '@features/tools/bitsmixer/features/document/session-record';

/** A tool's open document, as it is now */
export interface DocumentNow extends Omit<OpenDocument, 'id' | 'tool' | 'onScreen' | 'path'> {
  /** Changes when another document takes its place, also when the same file is opened again */
  load: number;
  /** The file it is in, where it has one */
  path: string | null;
}

/** A tool's document as an agent reads it: what its reader sees, saved or not */
export interface LiveDocument<Content = unknown> {
  /**
   * What it holds now. What waits in its fields goes in first, with no step of the history closed:
   * the user goes on typing or dragging
   */
  content: () => Content;
  /** Whether nothing but the view differs */
  same: (a: Content, b: Content) => boolean;
  /** What Save would write now, and the engine's ids of the files its entries are in */
  copy: () => Required<Pick<DocumentCopy, 'content' | 'entries'>> &
    Pick<DocumentCopy, 'sizes'> & { files: string[] };
  /** The user is in the middle of something of the tool's own: a field, a wire in the hand */
  busy: () => boolean;
  /** Why the app takes no edits of it now, in the words it shows */
  refuses: () => string | null;
  /** Loads what that content needs of the app before it can be taken; null where it needs nothing */
  loads?: (content: string) => Promise<void> | null;
  /**
   * Puts an agent's content in the place of what it holds, as one step with the agent's name. What
   * is the same stays the object it is, and what the user sees stays where it is. The step's
   * number, null when nothing differed, or the words of why it can't be taken
   */
  apply: (content: string, agent: string) => number | string | null;
  /** The step an undo would take */
  lastStep: () => { id: number; name: string } | null;
  undo: (step: number) => void;
  /**
   * Shows a sheet, with the nodes given in view and selected, where the tool selects nodes;
   * `monitor`: the one node in the sidebar. What it couldn't, changing nothing then
   */
  show: (
    sheet: string,
    nodes: readonly string[],
    monitor: boolean
  ) => 'missing' | 'notMonitor' | null;
  drawing: SheetDrawing;
  /** It has a file a save can go over */
  hasFile: () => boolean;
  /** Saves it over its file, or into another, with no dialog: why it couldn't, in the app's words */
  save: (path: string | null) => Promise<string | null>;
  /** The user's Save, with the dialog where it has no file: whether it was saved */
  saveAsUser: () => Promise<boolean>;
  /** Closes it as it is, unsaved or not: why it stays, where it does */
  close: () => Promise<string | null>;
}

/** What an agent's picture of a sheet needs of its tool (open-picture.ts) */
export interface SheetDrawing {
  /** The nodes a picture of the sheet would show, by their ids; `number`: it isn't one of nodes */
  nodes: (sheet: string) => readonly string[] | 'missing' | 'number';
  /**
   * Those of them that no agent sees: whether a node made with a secret has a result, a failure or
   * more lines already tells something of the value, and an agent could ask that many times
   */
  secret?: (sheet: string) => ReadonlySet<string>;
  /** Whether the sheet itself is shown, with no chain's definition open over it */
  isShown: (sheet: string) => boolean;
  /** Something of the sheet shown would be lost if another one was shown */
  holds: () => boolean;
  /**
   * Shows a sheet for a moment. Gives what brings back the one shown before, as it was; nothing is
   * where another document was opened meanwhile
   */
  visit: (sheet: string) => () => void;
  /** Results of the sheet shown are still to come */
  waits: () => boolean;
  /** The sheet shown, as the Export menu exports it; null while the tool isn't drawn */
  exported: () => ExportedSheet | null;
}

export interface DocumentSource {
  /** Null when the tool has none open */
  read: () => DocumentNow | null;
  /** Its document is on its way, so `read` doesn't give it yet */
  opening?: () => boolean;
  /** What stands there is no open document, and still nothing may take its place */
  holds?: () => boolean;
  /** `load` of what stands there now, also where `read` gives nothing */
  load?: () => number;
  /** `changed` whenever `read` may give something else, and after each save */
  subscribe: (changed: () => void) => void;
  live?: LiveDocument;
}

const sources = new Map<Tool, DocumentSource>();
const ids = new Map<Tool, { load: number; id: string }>();
const listeners = new Set<() => void>();
/** The new documents agents made here, by their tools: each is one though nobody touched it yet */
const made = new Map<Tool, number>();
let toolShown: Tool | null = null;

export const shownTool = (): Tool | null => toolShown;

/** The tool this window shows, or shows again when Settings or Help close; null on the start screen */
export function showsTool(tool: Tool | null): void {
  toolShown = tool;
}

export function provideOpenDocument(tool: Tool, source: DocumentSource): void {
  sources.set(tool, source);
  const changed = () => listeners.forEach(fn => fn());
  source.subscribe(changed);
  changed();
}

/** What stands in a tool now is a document an agent made. Gives its id */
export function claimNew(tool: Tool): string | null {
  const load = sources.get(tool)?.load?.();
  if (load === undefined) return null;
  made.set(tool, load);
  return idOf(tool, load);
}

export const isClaimed = (tool: Tool, load: number): boolean => made.get(tool) === load;

/** The tools a document is on its way to, for an agent */
const onTheirWay = new Set<Tool>();

/** Nothing else comes to the tool until `arrives` settles */
export function keepPlace<T>(tool: Tool, arrives: Promise<T>): Promise<T> {
  onTheirWay.add(tool);
  return arrives.finally(() => onTheirWay.delete(tool));
}

/** Whether a document of a tool can come here: nothing is in its place, as far as it's known */
export function placeFor(tool: Tool): 'free' | 'taken' | 'opening' {
  const source = sources.get(tool);
  if (tellsOpening() || source?.opening?.() || onTheirWay.has(tool)) return 'opening';
  if (tool === 'bitsmixer' && openRequestWaits()) return 'opening';
  return isPlaceTaken(tool) ? 'taken' : 'free';
}

export function isPlaceTaken(tool: Tool): boolean {
  const source = sources.get(tool);
  if (source) return source.read() !== null || source.holds?.() === true;
  // BitsMixer before its first visit here: it would open the last session's document
  return tool === 'bitsmixer' && bmSessionHasDocument(readBmSession());
}

/** The user is in the middle of something in a document here */
export const inDocuments = (): boolean => [...sources.values()].some(({ live }) => live?.busy());

/**
 * A tool's document once all of it is here: while another opens, its name and path are the new
 * one's already, and its sheets still the old one's
 */
const whole = (source: DocumentSource | undefined): DocumentNow | null =>
  source && !source.opening?.() ? source.read() : null;

/** The id of the document a tool has open */
export function idIn(tool: Tool): string | null {
  const now = whole(sources.get(tool));
  return now ? idOf(tool, now.load) : null;
}

export function onOpenDocuments(changed: () => void): () => void {
  listeners.add(changed);
  return () => listeners.delete(changed);
}

/** An id for one document in this window: the next document gets another */
function idOf(tool: Tool, load: number): string {
  const had = ids.get(tool);
  if (had?.load === load) return had.id;
  const id = `${tool}-${nanoid(10)}`;
  ids.set(tool, { load, id });
  return id;
}

export interface UnsavedDocument {
  tool: Tool;
  name: string;
  live: LiveDocument;
}

/** A tool's document when it has changes its file doesn't, what is being typed among them */
export function unsavedIn(tool: Tool): UnsavedDocument | null {
  const source = sources.get(tool);
  const { live } = source ?? {};
  if (!live || !whole(source)) return null;
  live.content();
  const now = whole(source);
  return now?.unsaved ? { tool, name: now.name, live } : null;
}

/** `paths`: each with its file's path too */
export function openDocuments(paths = false): OpenDocument[] {
  return [...sources].flatMap(([tool, source]) => {
    const now = whole(source);
    if (!now) return [];
    const { load, path, ...document } = now;
    const id = idOf(tool, load);
    const file = path === null || !paths ? {} : { path };
    return [{ id, tool, onScreen: tool === toolShown, ...document, ...file }];
  });
}

/** The document an id is of, while it's open */
export function documentCalled(
  id: string
): { tool: Tool; now: DocumentNow; source: DocumentSource } | null {
  for (const [tool, source] of sources) {
    const now = whole(source);
    if (now && idOf(tool, now.load) === id) return { tool, now, source };
  }
  return null;
}

/** Whether a document may be missing here: the start's tool isn't loaded, or its document isn't */
export function tellsOpening(): boolean {
  const { tool, marks, failure } = useStartStore.getState();
  if (failure) return false;
  const starts =
    tool === null ? !marks.has('react-commit') : tool !== 'index' && !sources.has(tool);
  return starts || [...sources.values()].some(({ opening }) => opening?.());
}

/** The files of the documents open here */
export const openFiles = (): string[] =>
  [...sources.values()].flatMap(({ read }) => read()?.path ?? []);
