/**
 * The documents open in this window, for the agents' server (`list_open`) and for the host's entry,
 * which marks their files as open here. A tool provides its own; one in a chunk of its own does so
 * when that loads, and has no document before
 */
import { nanoid } from 'nanoid';
import type { Tool } from '@shared/domain/tools';
import type { DocumentCopy, OpenDocument } from '@shared/mcp/app/messages';
import { useStartStore } from '@ui/start-loader/start-status';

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
  /**
   * Puts an agent's content in the place of what it holds, as one step with the agent's name. What
   * is the same stays the object it is, and what the user sees stays where it is. The step's
   * number, null when nothing differed, or the words of why it can't be taken
   */
  apply: (content: string, agent: string) => number | string | null;
  /** The step an undo would take */
  lastStep: () => { id: number; name: string } | null;
  undo: (step: number) => void;
}

export interface DocumentSource {
  /** Null when the tool has none open */
  read: () => DocumentNow | null;
  /** Its document is on its way, so `read` doesn't give it yet */
  opening?: () => boolean;
  /** `changed` whenever `read` may give something else, and after each save */
  subscribe: (changed: () => void) => void;
  live?: LiveDocument;
}

const sources = new Map<Tool, DocumentSource>();
const ids = new Map<Tool, { load: number; id: string }>();
const listeners = new Set<() => void>();
let toolShown: Tool | null = null;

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

/** `paths`: each with its file's path too */
export function openDocuments(paths = false): OpenDocument[] {
  return [...sources].flatMap(([tool, { read }]) => {
    const now = read();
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
    const now = source.read();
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
