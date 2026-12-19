/**
 * The documents open in this window, for the agents' server (`list_open`) and for the host's entry,
 * which marks their files as open here. A tool provides its own; one in a chunk of its own does so
 * when that loads, and has no document before
 */
import { nanoid } from 'nanoid';
import type { Tool } from '@shared/domain/tools';
import type { OpenDocument } from '@shared/mcp/app/messages';
import { useStartStore } from '@ui/start-loader/start-status';

/** A tool's open document, as it is now */
export interface DocumentNow extends Omit<OpenDocument, 'id' | 'tool' | 'onScreen'> {
  /** Changes when another document takes its place, also when the same file is opened again */
  load: number;
  /** The file it is in, where it has one */
  path: string | null;
}

export interface DocumentSource {
  /** Null when the tool has none open */
  read: () => DocumentNow | null;
  /** Its document is on its way, so `read` doesn't give it yet */
  opening?: () => boolean;
  /** `changed` whenever `read` may give something else, and after each save */
  subscribe: (changed: () => void) => void;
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

export function openDocuments(): OpenDocument[] {
  return [...sources].flatMap(([tool, { read }]) => {
    const now = read();
    if (!now) return [];
    const { load, path: _path, ...document } = now;
    void _path;
    return [{ id: idOf(tool, load), tool, onScreen: tool === toolShown, ...document }];
  });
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
