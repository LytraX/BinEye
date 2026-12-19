/**
 * The documents open in BinEye's windows as the tools read them: the copy a window's page gives,
 * with what no file has yet. What the page says is data: it is bounded here, and its content is
 * read by the format's own reader
 */
import { fileKey } from '../../headless/commands/run-writes';
import { CopyOutdated } from '../../headless/bitsmixer/embedded';
import { openCopy } from '../../headless/document';
import type { WindowAnswer } from '../../headless/host';
import { say } from '../../headless/texts';
import type { CalledDocument } from '../called';
import { keptDocument } from '../documents';
import { isObject } from '../protocol';
import { ToolRefusal } from '../tool';
import type { AppRequest, DocumentCopy, EntryPlace } from './messages';
import { bounded, documentsOf, ID_MOST, NAME_MOST, PATH_MOST } from './open';
import { nobody, olderWindow, PAGE_SECONDS, refusal, type AppSession } from './session';

/** An id as the windows give them (open-documents.ts there) */
const ID = /^(bitsmixer|words)-[\w-]{10}$/;
/** How long the windows may take to say what they have open, for a path alone */
const LIST_SECONDS = 3;
/** How often a copy is asked for anew, when the app wrote its files meanwhile */
const TRIES = 4;
/** The contents kept, for an edit over a revision the agent read before */
const MOST_KEPT = 12;
const MOST_KEPT_CHARACTERS = 64 * 1024 * 1024;

export const documentGone = (document: string, sure = true): ToolRefusal => {
  const key = sure ? 'mcp.app.documentGone' : 'mcp.app.documentUnsure';
  return new ToolRefusal({ key, text: say(key, { document: bounded(document, ID_MOST) }) });
};

/** A copy as it came, its content there always */
export interface Copy extends DocumentCopy {
  content: string;
  entries: Record<string, EntryPlace>;
  sizes: NonNullable<DocumentCopy['sizes']>;
}

function entriesOf(given: unknown, files: Record<string, string>): Record<string, EntryPlace> {
  const places = new Map<string, EntryPlace>();
  for (const [entry, place] of Object.entries(isObject(given) ? given : {})) {
    if (!isObject(place)) continue;
    const { container, file, hex } = place;
    // Only what the window's host knows as a file of its own has a name here
    const shared = (id: unknown) => (typeof id === 'string' ? files[id] : undefined);
    if (shared(container)) places.set(entry, { container: shared(container) as string });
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
   * may use the app already. Null for one that is read as a file
   */
  called(given: string): CalledDocument | null {
    if (ID.test(given)) {
      this.enter();
      return this.document(given);
    }
    const id = this.idOfPath(given, this.session.letIn());
    return id === null ? null : this.document(id);
  }

  /** The windows there are, for an agent the user let in */
  private enter(): string[] {
    const windows = bineyeHost.windows(0);
    if (!windows.length) throw refusal('noWindow');
    this.session.enter(windows);
    return windows;
  }

  /** The id of the document open at a path; refused when two windows have it */
  private idOfPath(path: string, letIn: boolean): string | null {
    if (!letIn || !bineyeHost.openInApp(bineyeHost.absolutePath(path))) return null;
    const windows = bineyeHost.windows(0);
    if (!windows.length) return null;
    const key = fileKey(bineyeHost.absolutePath(path));
    const found = this.session
      .ask({ type: 'list', paths: true }, windows, LIST_SECONDS)
      .flatMap(({ window, result }) =>
        documentsOf(result)
          .filter(one => one.path !== undefined && fileKey(one.path) === key)
          .map(({ id }) => ({ id, window }))
      );
    if (found.length > 1)
      throw new ToolRefusal({
        key: 'mcp.app.openTwice',
        text: say('mcp.app.openTwice', { path, ids: found.map(({ id }) => id).join(', ') }),
      });
    if (!found.length) return null;
    this.session.enter(windows);
    this.windows.set(found[0].id, found[0].window);
    return found[0].id;
  }

  private document(id: string): CalledDocument {
    let copy = this.copy(id);
    return {
      name: copy.name,
      path: copy.path ?? null,
      note: { openId: id },
      revision: () => copy.revision,
      open: () => {
        for (let tries = 1; ; tries++) {
          const { tool, path, stamp, content, entries } = copy;
          try {
            return keptDocument(
              `open ${id}`,
              JSON.stringify([stamp, path, entries]),
              copy.name,
              engineId => openCopy({ tool, path }, { content, entries }, engineId)
            );
          } catch (error) {
            if (!(error instanceof CopyOutdated) || tries === TRIES) throw error;
            copy = this.copy(id);
          }
        }
      },
    };
  }

  /** What one window's page answers to a request about a document of its own */
  ask(id: string, request: AppRequest, seconds = PAGE_SECONDS): WindowAnswer {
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
        : nobody(rest, 'late');
    }
    if (isObject(answer.result) && answer.result.unknown === true)
      throw new ToolRefusal(olderWindow(answer));
    this.windows.set(id, answer.window);
    return answer;
  }

  /** The document as it is now */
  copy(id: string): Copy {
    const had = this.last.get(id);
    const { result, files = {} } = this.ask(id, {
      type: 'document',
      id,
      ...(had ? { have: had.stamp } : {}),
    });
    const given = isObject(result) ? result : {};
    const stamp = bounded(given.stamp, ID_MOST);
    const revision = bounded(given.revision, ID_MOST * 2);
    const content =
      typeof given.content === 'string'
        ? given.content
        : had && had.stamp === stamp
          ? had.content
          : undefined;
    if (!revision || content === undefined) throw refusal('late');
    this.last.delete(id);
    this.last.set(id, { stamp, content });
    if (this.last.size > 4) this.last.delete([...this.last.keys()][0]);
    this.keep(revision, content);
    return {
      name: bounded(given.name, NAME_MOST),
      tool: given.tool === 'words' ? 'words' : 'bitsmixer',
      ...(typeof given.path === 'string' ? { path: bounded(given.path, PATH_MOST) } : {}),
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
