/**
 * What an agent does with a document as a whole (docs/en/architecture/MCP.md, "An open document"):
 * a new one, a file opened, a save, a close. Each waits for a user in the middle of something, and
 * none takes the place of a document of theirs
 */
import i18n from 'i18next';
import { TOOL_ROUTES, type Tool } from '@shared/domain/tools';
import { createEmptyDocument } from '@shared/format/words';
import type { CloseAnswer, PlacedAnswer, SaveAnswer, ShowAnswer } from '@shared/mcp/app/messages';
import { baseName } from '@shared/utils/path';
import { closeDocument, openDocument } from '@/words/stores';
import {
  kindOfPath,
  requestBitsMixerOpen,
  type NotOpened,
} from '@features/tools/bitsmixer/open-request';
import { openFileFromPath } from '@services/host-open-file';
import { goToPage, pageNavigation } from './agent-navigation';
import { revisionOf } from './document-copy';
import {
  claimNew,
  documentCalled,
  idIn,
  inDocuments,
  isPlaceTaken,
  keepPlace,
  placeFor,
  shownTool,
  type LiveDocument,
} from './open-documents';
import { untilFree, whenFree } from './open-edits';

interface By {
  session: string;
  name: string;
}

const NAME_MOST = 200;
/** How long a page may take to show in place of another */
const SHOW_MS = 2000;

/** Why a file isn't open here, or null once it is */
type Opened = Promise<NotOpened | null>;

/** Runs `open` where the tool's place is free, and answers with what is there then */
function place(
  tool: Tool,
  wait: number,
  open: () => Opened,
  idOf: (tool: Tool) => string | null,
  answer: (given: PlacedAnswer) => void
): () => void {
  return untilFree<(() => Opened) | PlacedAnswer>(
    wait,
    () => {
      const there = placeFor(tool);
      if (there === 'taken') return { over: { taken: true } };
      return there === 'opening' || inDocuments() ? null : { go: () => open };
    },
    given => {
      if (typeof given !== 'function') return answer(given);
      void keepPlace(tool, given()).then(failure => {
        if (failure !== null && typeof failure !== 'string') return answer({ taken: true });
        const id = failure === null ? idOf(tool) : null;
        const called = id === null ? null : documentCalled(id);
        const live = called?.source.live;
        if (id === null || !called || !live) return answer({ refused: failure ?? openError() });
        answer({ id, name: called.now.name, revision: revisionOf(id, live) });
      });
    }
  );
}

const openError = () => i18n.t('messages.file.open.error');

const inBitsMixer = (
  request: { new: true; sheet?: string } | { path: string; isFree: () => boolean }
): Opened =>
  new Promise(told => {
    void requestBitsMixerOpen({ ...request, told });
    void pageNavigation()?.(TOOL_ROUTES.bitsmixer);
  });

export function createNew(
  { tool, sheet, wait }: { tool: Tool; sheet?: string; wait: number },
  answer: (given: PlacedAnswer) => void
): () => void {
  const name = sheet?.trim().slice(0, NAME_MOST);
  const open = (): Opened => {
    if (tool === 'bitsmixer') return inBitsMixer({ new: true, ...(name ? { sheet: name } : {}) });
    const document = createEmptyDocument();
    if (name) document.sheets[0].displayName = name;
    closeDocument();
    openDocument(document, undefined, { unsaved: false });
    void pageNavigation()?.(TOOL_ROUTES.words);
    return Promise.resolve(null);
  };
  return place(tool, wait, open, claimNew, answer);
}

export function openFile(
  { path, wait }: { path: string; wait: number },
  answer: (given: PlacedAnswer) => void
): () => void {
  let callOff: (() => void) | null = null;
  let off = false;
  void kindOfPath(path).then(kind => {
    if (off) return;
    const tool = kind === 'bitsmixer' ? 'bitsmixer' : 'words';
    const open = async () => {
      const isFree = () => !off && !isPlaceTaken(tool);
      if (tool === 'bitsmixer') return inBitsMixer({ path, isFree });
      const navigate = pageNavigation();
      if (!navigate) return openError();
      const failure = await openFileFromPath(path, navigate, { isFree });
      if (failure === null) return null;
      if (failure.kind === 'taken') return { replaced: true as const };
      return failure.kind === 'parse' ? failure.message : openError();
    };
    callOff = place(tool, wait, open, idIn, answer);
  });
  return () => {
    off = true;
    callOff?.();
  };
}

/** What the user said of each agent's saves over a file of a document, once for both */
const leaves = new Map<string, 'save' | 'no'>();

/** The key of that answer, and the file's name; null when there is no such file any more */
export function leaveToSave(session: string, id: string): { key: string; file: string } | null {
  const path = documentCalled(id)?.now.path;
  return path ? { key: JSON.stringify([session, id, path]), file: baseName(path) } : null;
}

export const keepLeave = (key: string, given: 'save' | 'no'): void => void leaves.set(key, given);
export const leaveKept = (key: string): 'save' | 'no' | undefined => leaves.get(key);

export function saveOpen(
  { session }: By,
  { id, path, own, wait }: { id: string; path?: string; own?: true; wait: number },
  answer: (given: SaveAnswer) => void
): () => void {
  const refusedFirst = (live: LiveDocument): SaveAnswer | null => {
    if (path !== undefined) return null;
    const leave = live.hasFile() ? leaveToSave(session, id) : null;
    if (!leave) return { noFile: true };
    if (own) return null;
    const said = leaves.get(leave.key);
    return said === 'save' ? null : said === 'no' ? { no: true } : { ask: true };
  };
  const save = async (live: LiveDocument): Promise<SaveAnswer> => {
    const failure = await live.save(path ?? null);
    if (failure !== null) return { refused: failure };
    const now = documentCalled(id)?.now;
    if (!now?.path) return { gone: true };
    const leave = path === undefined ? null : leaveToSave(session, id);
    if (leave) leaves.set(leave.key, 'save');
    return { revision: revisionOf(id, live), name: now.name, path: now.path };
  };
  return whenFree<SaveAnswer | (() => Promise<SaveAnswer>)>(
    id,
    wait,
    live => refusedFirst(live) ?? (() => save(live)),
    given => (typeof given === 'function' ? void given().then(answer) : answer(given))
  );
}

/** Shows a sheet of a document, and nodes of it, in its tool */
export function showOpen(
  request: { id: string; sheet: string; nodes: string[]; monitor?: true; wait: number },
  answer: (given: ShowAnswer) => void
): () => void {
  const { id, sheet, nodes, monitor, wait } = request;
  return whenFree<ShowAnswer>(
    id,
    wait,
    live => {
      const tool = documentCalled(id)?.tool;
      const failure = live.show(sheet, nodes, monitor === true);
      if (failure === 'notMonitor') return { notMonitor: true };
      if (failure !== null || !tool) return { changed: true };
      goToPage(TOOL_ROUTES[tool]);
      return { shown: true };
    },
    answer
  );
}

/** The start screen first, so that nobody sees the tool without its document: whether it was left */
async function leaveTool(tool: Tool): Promise<boolean> {
  const navigate = pageNavigation();
  if (!navigate || shownTool() !== tool) return false;
  void navigate('/');
  for (const until = Date.now() + SHOW_MS; shownTool() === tool && Date.now() < until; )
    await new Promise(resolve => setTimeout(resolve, 20));
  return true;
}

export function closeOpen(
  { id, discard, wait }: { id: string; discard?: true; wait: number },
  answer: (given: CloseAnswer) => void
): () => void {
  let off = false;
  const close = async (live: LiveDocument): Promise<CloseAnswer> => {
    const called = documentCalled(id);
    if (called && (await leaveTool(called.tool))) {
      // The user could still type and press while the page went
      live.content();
      const unsaved = !discard && documentCalled(id)?.now.unsaved === true;
      if (off || unsaved) goToPage(TOOL_ROUTES[called.tool]);
      if (off) return { busy: true };
      if (unsaved) return { unsaved };
    }
    const failure = await live.close();
    return failure === null ? { closed: true } : { refused: failure };
  };
  const callOff = whenFree<CloseAnswer | (() => Promise<CloseAnswer>)>(
    id,
    wait,
    live => (documentCalled(id)?.now.unsaved && !discard ? { unsaved: true } : () => close(live)),
    given => (typeof given === 'function' ? void given().then(answer) : answer(given))
  );
  return () => {
    off = true;
    callOff();
  };
}
