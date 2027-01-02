/**
 * The documents open in BinEye's windows as the tools read them: the copy a window's page gives,
 * with what no file has yet. What the page says is data: it is bounded here, and its content is
 * read by the format's own reader
 */
import { fileKey } from '../../headless/commands/run-writes';
import { CopyEmbedded, CopyOutdated, type ValueBytes } from '../../headless/bitsmixer/embedded';
import { inEnvironments } from '../../headless/commands/environments';
import { openCopy, type OpenDocument } from '../../headless/document';
import type { WindowAnswer } from '../../headless/host';
import { say } from '../../headless/texts';
import { parseManifest, serializeManifest } from '../../format/bitsmixer';
import type { EmbeddedSourceDoc, ManifestDoc } from '../../format/bitsmixer/schema';
import { parseDocument, serializeDocument, type DocumentV2 } from '../../format/words';
import { noteChanged, noteWritten } from '../../headless/written';
import type { CalledDocument, Content, Edited } from '../called';
import { fullPath, keptDocument, keyIn } from '../documents';
import { existsAlready, madeHere, noteMade } from '../document-writes';
import { isObject } from '../protocol';
import { ToolRefusal } from '../tool';
import { changesBetween, collisions, namesOf, partsOf } from './differences';
import type { AppRequest, DocumentCopy, EntryPlace, PictureFormat } from './messages';
import { bounded, documentsOf, named, ID_MOST, NAME_MOST, PATH_MOST } from './open';
import {
  ANSWER_SECONDS,
  nobody,
  olderWindow,
  PAGE_SECONDS,
  refusal,
  type AppSession,
} from './session';

/** An id as the windows give them (open-documents.ts there) */
const ID = /^(bitsmixer|words)-[\w-]{10}$/;
/** How long the windows may take to say what they have open, for a path alone */
const LIST_SECONDS = 3;
/** How often a copy is asked for anew, when the app wrote its files meanwhile */
const TRIES = 4;
/** How long a window may wait for a user who drags, types or has a menu open, in milliseconds */
export const WAIT_MS = 4000;
/** How long a save may take: a document may be gigabytes */
const SAVE_SECONDS = 50;
/** The contents kept, for an edit over a revision the agent read before */
const MOST_KEPT = 12;
const MOST_KEPT_CHARACTERS = 64 * 1024 * 1024;

export const documentGone = (document: string, sure = true): ToolRefusal => {
  const key = sure ? 'mcp.app.documentGone' : 'mcp.app.documentUnsure';
  return new ToolRefusal({ key, text: say(key, { document: bounded(document, ID_MOST) }) });
};

/** A copy as it came, its content there always */
export interface Copy extends DocumentCopy {
  id: string;
  content: string;
  entries: Record<string, EntryPlace>;
  sizes: NonNullable<DocumentCopy['sizes']>;
}

let reading = 0;

/** The long values of a copy, its files open from the first one asked for until `close` */
class CopyValues {
  private embedded: CopyEmbedded | undefined;

  constructor(
    private readonly copy: Copy,
    /** What the app has written since isn't waited for any more */
    private readonly isLast: boolean
  ) {}

  readonly bytesOf = (ref: EmbeddedSourceDoc): Promise<ValueBytes> => {
    const { entries, path } = this.copy;
    this.embedded ??= new CopyEmbedded(entries, path ?? '', `values-${++reading}`, this.isLast);
    return this.embedded.bytes(ref);
  };

  close(): void {
    this.embedded?.close();
  }
}

/** The document in a copy's text, for an edit */
function contentIn(
  tool: Copy['tool'],
  text: string,
  { bytesOf }: CopyValues,
  drawn?: Copy['sizes']
): Content {
  const read = tool === 'words' ? parseDocument(text) : parseManifest(text);
  if (!read.success) throw unreadable(read.error);
  const sizes = drawn ? { drawn } : {};
  return 'manifest' in read
    ? { kind: 'bitsmixer', manifest: read.manifest, bytesOf, ...sizes }
    : { kind: 'words', document: read.document, ...sizes };
}

/** An edited document as the window takes it: one that can't be read again never goes there */
function written(tool: Copy['tool'], next: ManifestDoc | DocumentV2): string {
  if (tool === 'words') {
    const text = serializeDocument(next as DocumentV2);
    const again = parseDocument(text);
    if (!again.success) throw unreadable(again.error);
    return text;
  }
  const text = serializeManifest(next as ManifestDoc);
  const again = parseManifest(text);
  if (!again.success) throw unreadable(again.error);
  return text;
}

const unreadable = (error: unknown): ToolRefusal =>
  new ToolRefusal({
    key: 'mcp.edits.unreadable',
    text: say('mcp.edits.unreadable', { error: JSON.stringify(error) }),
  });

/** The refusal of an edit of what somebody else changed since the agent read it */
const collided = (
  keys: readonly string[],
  now: ReturnType<typeof partsOf>,
  read: ReturnType<typeof partsOf>
): ToolRefusal =>
  new ToolRefusal({
    key: 'mcp.app.collided',
    text: say('mcp.app.collided', { changes: namesOf(keys, now, read) }),
  });

/** Why a window changed nothing, as it says */
function notChanged(
  answer: Record<string, unknown>,
  refused: 'readOnly' | 'notSaved' | 'notClosed' | 'notDrawn' = 'readOnly'
): ToolRefusal {
  if (typeof answer.refused === 'string') {
    const key = `mcp.app.${refused}` as const;
    return new ToolRefusal({ key, text: say(key, { why: bounded(answer.refused, 1000) }) });
  }
  if (answer.not === true) return refusal('notYourStep');
  return refusal(answer.busy === true || answer.changed === true ? 'busy' : 'late');
}

/** Whether the host has no file for one the page named: a save is putting another in its place */
const placeUnknown = (given: unknown, files: Record<string, string>): boolean =>
  Object.values(isObject(given) ? given : {}).some(place => {
    const id = isObject(place) ? (place.container ?? place.file) : undefined;
    return typeof id === 'string' && files[id] === undefined;
  });

function entriesOf(given: unknown, files: Record<string, string>): Record<string, EntryPlace> {
  const places = new Map<string, EntryPlace>();
  for (const [entry, place] of Object.entries(isObject(given) ? given : {})) {
    if (!isObject(place)) continue;
    const { container, file, hex, mark } = place;
    // Only what the window's host knows as a file of its own has a name here
    const shared = (id: unknown) => (typeof id === 'string' ? files[id] : undefined);
    const marked = typeof mark === 'string' && /^\d+\/\d+$/.test(mark) ? { mark } : {};
    if (shared(container)) places.set(entry, { container: shared(container) as string, ...marked });
    else if (shared(file)) places.set(entry, { file: shared(file) as string });
    else if (typeof hex === 'string' && /^([0-9a-f]{2})*$/i.test(hex)) places.set(entry, { hex });
  }
  return Object.fromEntries(places);
}

function sizesOf(given: unknown): Copy['sizes'] {
  const size = (value: unknown): value is [number, number] =>
    Array.isArray(value) &&
    value.length === 2 &&
    value.every(n => typeof n === 'number' && n > 0 && n < 1e6);
  return Object.fromEntries(
    Object.entries(isObject(given) ? given : {}).map(([sheet, nodes]) => [
      sheet,
      Object.fromEntries(
        Object.entries(isObject(nodes) ? nodes : {}).filter(
          (one): one is [string, [number, number]] => size(one[1])
        )
      ),
    ])
  );
}

export class LiveDocuments {
  /** The window of each id that answered */
  private readonly windows = new Map<string, string>();
  /** The last content of each document, by its id: what `have` spares */
  private readonly last = new Map<string, { stamp: string; content: string }>();
  /** The content of each revision given, the oldest first */
  private readonly given = new Map<string, string>();

  constructor(private readonly session: AppSession) {}

  /**
   * The document open in a window that an argument names: by its id, or by its path where the agent
   * may use the app already. Null for one that is read as a file. `toChange`: the user is asked for
   * leave also for a path, whose file can't be changed while it is open
   */
  called(given: string, toChange: boolean): CalledDocument | null {
    const id = this.openId(given, toChange);
    return id === null ? null : this.document(id);
  }

  /** The id of the open document an argument names; refused when none is open there */
  idOf(given: string): string {
    const id = this.openId(given, true, true);
    if (id === null) throw documentGone(given);
    return id;
  }

  /** `open`: it must be open, so windows that can't tell are said */
  private openId(given: string, toChange: boolean, open = false): string | null {
    if (ID.test(given)) {
      this.enter();
      return given;
    }
    fullPath(given);
    if (toChange && bineyeHost.openInApp(bineyeHost.absolutePath(given))) this.enterAny();
    return this.idOfPath(given, this.session.letIn(), open);
  }

  /** The windows there are, for an agent the user let in */
  private enter(): string[] {
    const windows = bineyeHost.windows(0);
    if (!windows.length) throw refusal('noWindow');
    this.session.enter(windows);
    return windows;
  }

  /** The same where there may be none, as for a file whose window was closed just now */
  private enterAny(): void {
    if (bineyeHost.windows(0).length) this.enter();
  }

  /** The id of the document open at a path; refused when two windows have it */
  private idOfPath(path: string, letIn: boolean, open: boolean): string | null {
    if (!letIn || !bineyeHost.openInApp(bineyeHost.absolutePath(path))) return null;
    const windows = bineyeHost.windows(0);
    if (!windows.length) return null;
    const key = fileKey(bineyeHost.absolutePath(path));
    const answers = this.session.ask({ type: 'list', paths: true }, windows, LIST_SECONDS);
    const found = answers.flatMap(({ window, result }) =>
      documentsOf(result)
        .filter(one => one.path !== undefined && fileKey(one.path) === key)
        .map(({ id }) => ({ id, window }))
    );
    if (found.length > 1)
      throw new ToolRefusal({
        key: 'mcp.app.openTwice',
        text: say('mcp.app.openTwice', { path, ids: found.map(({ id }) => id).join(', ') }),
      });
    if (!found.length) {
      const silent = answers.filter(({ outcome }) => outcome !== 'answered' && outcome !== 'gone');
      if (open && silent.length) throw nobody(silent, 'late');
      if (open && answers.some(({ result }) => isObject(result) && result.opening === true))
        throw refusal('opening');
      return null;
    }
    this.session.enter(windows);
    this.windows.set(found[0].id, found[0].window);
    return found[0].id;
  }

  private document(id: string): CalledDocument {
    let copy = this.copy(id);
    let isOld = false;
    return {
      name: copy.name,
      path: copy.path ?? null,
      note: { openId: id },
      inWindow: () => {
        const { unsaved, shown } = copy;
        if (isOld || unsaved === undefined) return {};
        return { unsaved, ...(shown ? { shown } : {}) };
      },
      revision: () => {
        this.keep(copy.revision, copy.content);
        return copy.revision;
      },
      open: (environments = []) => {
        // The window gave no copy after the change: what it holds now can't be run
        if (isOld) throw documentGone(id);
        for (let tries = 1; ; tries++) {
          const { tool, path, stamp, content, entries } = copy;
          const without = tries === TRIES;
          try {
            return keptDocument(
              keyIn(`open ${id}`, environments),
              JSON.stringify([stamp, path, entries]),
              copy.name,
              engineId =>
                openCopy(
                  { tool, path },
                  {
                    content: environments.length ? inEnvironments(content, environments) : content,
                    entries,
                  },
                  engineId,
                  without
                )
            );
          } catch (error) {
            if (!(error instanceof CopyOutdated) || without) throw error;
            copy = this.copy(id);
          }
        }
      },
      change: async (revision, edit) => {
        const made = await this.change(copy, revision.trim(), edit);
        // Read again for what the reply says of it: the user goes on working meanwhile
        if (made.revision !== copy.revision) {
          const now = this.copyAfter(id);
          if (now) copy = now;
          else isOld = true;
        }
        return made;
      },
    };
  }

  /**
   * One change of an open document, over what it holds now: refused when the user, or another
   * agent, changed the same parts of it since the revision given
   */
  private async change<T>(
    copy: Copy,
    given: string,
    edit: (content: Content) => Edited<T> | Promise<Edited<T>>
  ): Promise<{ revision: string; value: T }> {
    const { id } = copy;
    const read = this.contentOf(given);
    if (read === undefined || !given.startsWith(`${id}-`)) throw refusal('revisionUnknown');
    for (let tries = 1; ; tries++) {
      const values = new CopyValues(copy, tries === TRIES);
      let made;
      try {
        made = await this.over(copy, copy.revision === given ? null : read, edit, values);
      } catch (error) {
        if (!(error instanceof CopyOutdated) || tries === TRIES) throw error;
        copy = this.copy(id);
        continue;
      } finally {
        values.close();
      }
      const { next, value } = made;
      if (next === null) return { revision: copy.revision, value };
      const answer = this.apply(id, {
        type: 'apply',
        id,
        revision: copy.revision,
        content: next,
        wait: WAIT_MS,
      });
      if (typeof answer.revision === 'string') {
        const revision = bounded(answer.revision, ID_MOST * 2);
        noteChanged({ revision });
        this.keep(revision, next);
        if (bineyeHost.agentStopped()) throw refusal('stopped');
        return { revision, value };
      }
      if (answer.changed !== true || tries === TRIES) throw notChanged(answer);
      copy = this.copy(id);
    }
  }

  /** What the edit makes of the document now; `read`: what the agent read, where that is another */
  private async over<T>(
    copy: Copy,
    read: string | null,
    edit: (content: Content) => Edited<T> | Promise<Edited<T>>,
    values: CopyValues
  ): Promise<{ next: string | null; value: T }> {
    const { tool, sizes } = copy;
    const make = async (text: string, drawn?: Copy['sizes']) => {
      const { next, value } = await edit(contentIn(tool, text, values, drawn));
      return { next: next && written(tool, next), value };
    };
    if (read === null) return make(copy.content, sizes);
    const [before, now] = [partsOf(read), partsOf(copy.content)];
    const onRead = await make(read).catch((error: unknown) => {
      if (error instanceof ToolRefusal) return null;
      throw error;
    });
    let made;
    try {
      made = await make(copy.content, sizes);
    } catch (error) {
      if (!(error instanceof ToolRefusal) || !onRead) throw error;
      throw collided(changesBetween(before, now), now, before);
    }
    const sides = [{ from: now, to: made.next === null ? now : partsOf(made.next) }];
    if (onRead) sides.push({ from: before, to: onRead.next ? partsOf(onRead.next) : before });
    const both = collisions(before, now, sides);
    if (both.length) throw collided(both, now, before);
    return made;
  }

  /**
   * Asks the document's window for a change. Its answer is looked at before a *Stop*: a change
   * that was made is always told
   */
  private apply(
    id: string,
    request: AppRequest,
    seconds = PAGE_SECONDS,
    does: 'change' | 'save' | 'close' = 'change'
  ): Record<string, unknown> {
    const window = this.windowOf(id);
    const [answer] = bineyeHost.askWindows(JSON.stringify(request), [window], seconds, false);
    if (answer.outcome === 'answered' && isObject(answer.result)) {
      if (answer.result.unknown === true) throw new ToolRefusal(olderWindow(answer));
      if (answer.result.gone === true) throw documentGone(id);
      return answer.result;
    }
    const unsure = answer.outcome === 'late' || answer.outcome === 'gone';
    if (unsure && does !== 'close') noteChanged({ revision: null });
    if (bineyeHost.agentStopped()) throw refusal('stopped');
    const late = { change: 'applyLate', save: 'saveLate', close: 'closeLate' } as const;
    throw nobody([answer], answer.outcome === 'gone' ? 'applyGone' : late[does]);
  }

  /** The copy after a change that was made: null when the window doesn't give one any more */
  private copyAfter(id: string): Copy | null {
    try {
      return this.copy(id);
    } catch (error) {
      if (error instanceof ToolRefusal) return null;
      throw error;
    }
  }

  /** An open document, as a tool reads one */
  opened(id: string): OpenDocument {
    return this.document(id).open();
  }

  /** Shows a place in an open document, in its window */
  show(id: string, place: { sheet: string; nodes: string[] }, monitor: boolean): void {
    const { result } = this.ask(id, {
      ...{ type: 'show', id, ...place, wait: WAIT_MS },
      ...(monitor ? { monitor: true } : {}),
    });
    const answer = isObject(result) ? result : {};
    if (answer.notMonitor === true) throw refusal('notMonitor');
    if (answer.shown !== true) throw notChanged(answer);
  }

  /** A sheet of an open document, drawn by its window */
  picture(
    id: string,
    asked: {
      sheet: string;
      nodes: string[];
      format: PictureFormat;
      scale?: number;
      fit?: { scale: number; side: number; bytes: number };
    },
    seconds: number
  ): {
    data: string;
    width: number;
    height: number;
    scale?: number;
    late: boolean;
    leftOut: number;
  } {
    const request: AppRequest = { type: 'picture', id, ...asked, wait: WAIT_MS };
    const { result } = this.ask(id, request, seconds, 'pictureLate');
    const answer = isObject(result) ? result : {};
    const { data, width, height, scale, leftOut } = answer;
    if (typeof data === 'string' && typeof width === 'number' && typeof height === 'number')
      return {
        ...{ data, width, height, late: answer.late === true },
        leftOut: typeof leftOut === 'number' ? leftOut : 0,
        ...(typeof scale === 'number' ? { scale } : {}),
      };
    if (answer.number === true) throw refusal('pictureNumber');
    if (answer.empty === true) throw refusal('pictureEmpty');
    if (answer.secret === true) throw refusal('pictureSecret');
    if (answer.held === true) throw refusal('pictureHeld');
    if (answer.changed === true) throw refusal('pictureChanged');
    if (answer.busy === true) throw refusal('pictureBusy');
    throw notChanged(answer, 'notDrawn');
  }

  /** The window an open document is in */
  windowOf(id: string): string {
    return this.windows.get(id) ?? this.ask(id, { type: 'document', id }).window;
  }

  /** A document that is in a window since now: its name, and the revision it starts with */
  added(
    id: string,
    window: string,
    given: { name: string; revision: string }
  ): { name: string; revision: string } {
    this.windows.set(id, window);
    const copy = this.copyAfter(id);
    if (!copy) return given;
    this.keep(copy.revision, copy.content);
    return { name: copy.name, revision: copy.revision };
  }

  /**
   * Saves an open document, over its own file or into `path`, as the app's Save does. The user is
   * asked once before anything goes over a file of theirs
   */
  save(id: string, path?: string): { name: string; path: string; revision: string } {
    const { path: own, revision: before, content } = this.copy(id);
    const request: AppRequest = {
      ...{ type: 'save' as const, id, wait: WAIT_MS },
      ...(path === undefined ? {} : { path }),
      ...(own !== undefined && madeHere(own) ? { own: true as const } : {}),
    };
    const send = () => this.apply(id, request, SAVE_SECONDS, 'save');
    let answer = send();
    if (answer.ask === true) {
      this.askToSave(id);
      answer = send();
    }
    if (answer.no === true) throw refusal('saveRefused');
    if (answer.noFile === true) throw refusal('noFile');
    if (answer.exists === true) throw existsAlready(path ?? '');
    if (typeof answer.revision !== 'string') throw notChanged(answer, 'notSaved');
    const revision = bounded(answer.revision, ID_MOST * 2);
    const file = bounded(answer.path, PATH_MOST);
    noteWritten(file, true);
    if (path !== undefined) noteMade(path);
    if (bineyeHost.agentStopped()) throw refusal('stopped');
    // The agent goes on from the revision it has: a save changes nothing of the content
    if (revision === before) this.keep(revision, content);
    return { name: bounded(answer.name, NAME_MOST), path: file, revision };
  }

  private askToSave(id: string): void {
    const { outcome, result } = this.ask(
      id,
      { type: 'saveLeave', id },
      ANSWER_SECONDS,
      'saveWaiting'
    );
    const said = isObject(result) ? result.answer : undefined;
    if (outcome === 'answered' && said === 'save') return;
    throw refusal(said === 'no' ? 'saveRefused' : 'saveLater');
  }

  /** Closes an open document; false for one with changes that are in no file, which stays open */
  close(id: string, discard: boolean): boolean {
    const answer = this.apply(
      id,
      { type: 'close', id, wait: WAIT_MS, ...(discard ? { discard: true as const } : {}) },
      PAGE_SECONDS,
      'close'
    );
    if (answer.unsaved === true) return false;
    if (answer.closed !== true) throw notChanged(answer, 'notClosed');
    this.windows.delete(id);
    this.last.delete(id);
    if (bineyeHost.agentStopped()) throw refusal('stopped');
    return true;
  }

  /** Undoes the last step of an open document, where this agent made it */
  undo(id: string): { name: string; undone: string; revision: string } {
    const { name } = this.copy(id);
    const answer = this.apply(id, { type: 'undo', id, wait: WAIT_MS });
    if (typeof answer.revision !== 'string') throw notChanged(answer);
    const revision = bounded(answer.revision, ID_MOST * 2);
    noteChanged({ revision });
    if (bineyeHost.agentStopped()) throw refusal('stopped');
    const now = this.copyAfter(id);
    if (now) this.keep(now.revision, now.content);
    return { name, undone: bounded(answer.undone, NAME_MOST), revision };
  }

  /** What one window's page answers to a request about a document of its own */
  ask(
    id: string,
    request: AppRequest,
    seconds = PAGE_SECONDS,
    late: 'late' | 'saveWaiting' | 'pictureLate' = 'late'
  ): WindowAnswer {
    const known = this.windows.get(id);
    const windows = known === undefined ? bineyeHost.windows(0) : [known];
    const answers = this.session.ask(request, windows, seconds);
    const isGone = ({ outcome, result }: WindowAnswer) =>
      outcome === 'gone' || (isObject(result) && result.gone === true);
    const answer = answers.find(one => one.outcome === 'answered' && !isGone(one));
    if (!answer) {
      this.windows.delete(id);
      const rest = answers.filter(one => !isGone(one));
      if (!rest.length) throw documentGone(id);
      throw known === undefined && answers.length > 1
        ? documentGone(id, false)
        : nobody(rest, late);
    }
    if (isObject(answer.result) && answer.result.unknown === true)
      throw new ToolRefusal(olderWindow(answer));
    this.windows.set(id, answer.window);
    return answer;
  }

  /** The document as it is now */
  copy(id: string): Copy {
    for (let tries = 1; ; tries++) {
      const had = this.last.get(id);
      const { result, files = {} } = this.ask(id, {
        type: 'document',
        id,
        ...(had ? { have: had.stamp } : {}),
      });
      const given = isObject(result) ? result : {};
      if (tries === TRIES || !placeUnknown(given.entries, files))
        return this.copyIn(id, given, files);
      // A moment for the window's save: the host has no other wait, and no new window ends it
      bineyeHost.windows(0.1, bineyeHost.windows(0));
    }
  }

  private copyIn(id: string, given: Record<string, unknown>, files: Record<string, string>): Copy {
    const had = this.last.get(id);
    const stamp = bounded(given.stamp, ID_MOST);
    const revision = bounded(given.revision, ID_MOST * 2);
    const content =
      typeof given.content === 'string'
        ? given.content
        : had && had.stamp === stamp
          ? had.content
          : undefined;
    if (!revision || content === undefined) throw refusal('late');
    const [shown] = named([given.shown]);
    this.last.delete(id);
    this.last.set(id, { stamp, content });
    if (this.last.size > 4) this.last.delete([...this.last.keys()][0]);
    return {
      id,
      name: bounded(given.name, NAME_MOST),
      tool: given.tool === 'words' ? 'words' : 'bitsmixer',
      ...(typeof given.path === 'string' ? { path: bounded(given.path, PATH_MOST) } : {}),
      ...(typeof given.unsaved === 'boolean' ? { unsaved: given.unsaved } : {}),
      ...(shown ? { shown } : {}),
      revision,
      stamp,
      content,
      entries: entriesOf(given.entries, files),
      sizes: sizesOf(given.sizes),
    };
  }

  private keep(revision: string, content: string): void {
    this.given.delete(revision);
    this.given.set(revision, content);
    let characters = [...this.given.values()].reduce((sum, one) => sum + one.length, 0);
    for (const [oldest, one] of this.given) {
      if (this.given.size <= MOST_KEPT && characters <= MOST_KEPT_CHARACTERS) break;
      if (oldest === revision) break;
      this.given.delete(oldest);
      characters -= one.length;
    }
  }

  /** The content a revision stood for; undefined when it isn't kept any more */
  contentOf(revision: string): string | undefined {
    return this.given.get(revision);
  }
}
