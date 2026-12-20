/**
 * The list of the documents opened or saved last, as the desktop's storage file keeps it
 * (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md, "Recent documents"). Every change is a
 * function of the stored text: several windows change one list, and a change is made again on what
 * another window wrote meanwhile (desktop-storage.ts, `update`).
 */
import { isTool, type Tool } from '@shared/domain/tools';

export const RECENT_KEY = 'bineye.recent';
export const RECENT_MOST = 20;
const VERSION = 1;
/**
 * How long after it happened a change can still reach the list, in milliseconds. What is dated
 * further ahead comes from a clock that was set back since: without the bound the list would take
 * nothing until it had caught up, and what the user takes out would stay
 */
const LATE = 60_000;
/** Whether `one` happened after `other`, as far as the clock can be believed */
const isAfter = (one: number, other: number) => one > other && one - other < LATE;

export interface RecentDocument {
  /** Random, and the file's as long as it is in the list */
  id: string;
  path: string;
  /** Where the path leads, in the file system's own spelling, when that is written differently */
  file?: string;
  tool: Tool;
  /** When it was last opened or saved, in milliseconds since 1970 */
  at: number;
}

export interface RecentList {
  /** Settings' switch: nothing is kept without it */
  keep: boolean;
  /** When the list was last emptied; 0 for never */
  cleared: number;
  /** The newest first */
  documents: RecentDocument[];
}

type Change = (text: string | null) => string | null;

const EMPTY: RecentList = { keep: true, cleared: 0, documents: [] };
const isTime = (value: unknown): value is number => Number.isFinite(value) && Number(value) >= 0;
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

function documentOf(entry: unknown): RecentDocument | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const { id, path, file, tool, at } = entry as Record<string, unknown>;
  if (!isText(id) || !isText(path) || !isTool(tool) || !isTime(at)) return null;
  return { id, path, ...(isText(file) ? { file } : {}), tool, at };
}

/** The stored list; null for one a newer version wrote */
function listOf(text: string | null): RecentList | null {
  let stored: unknown;
  try {
    stored = text === null ? null : JSON.parse(text);
  } catch {
    return EMPTY;
  }
  if (typeof stored !== 'object' || stored === null) return EMPTY;
  const { version, keep, cleared, documents } = stored as Record<string, unknown>;
  if (typeof version === 'number' && version > VERSION) return null;
  if (keep === false) return { ...EMPTY, keep, cleared: isTime(cleared) ? cleared : 0 };
  const read = (Array.isArray(documents) ? documents : []).flatMap(one => documentOf(one) ?? []);
  return {
    keep: true,
    cleared: isTime(cleared) ? cleared : 0,
    documents: read
      .filter((one, i) => !read.slice(0, i).some(({ id }) => id === one.id))
      .slice(0, RECENT_MOST),
  };
}

/** A damaged value, or a newer version's, is an empty list */
export const readRecent = (text: string | null): RecentList => listOf(text) ?? EMPTY;

const written = (list: RecentList) => JSON.stringify({ version: VERSION, ...list });
const sameFile = (a: Omit<RecentDocument, 'id'>, b: Omit<RecentDocument, 'id'>) =>
  (a.file ?? a.path) === (b.file ?? b.path) || a.path === b.path;

/**
 * What a clock that is put right since dated ahead of `now` comes to be as old as a change can be
 * late, with its order: the next opening goes over it, and a clear that arrives late takes it out
 */
function notAhead(documents: readonly RecentDocument[], now: number): RecentDocument[] {
  let most = Infinity;
  return documents.map(one => {
    if (one.at - now >= LATE) most = Math.max(0, now - LATE);
    return one.at > most ? { ...one, at: most } : one;
  });
}

/** `id`: the new entry's; a file that is in the list keeps its own */
export function adding(id: string, document: Omit<RecentDocument, 'id'>): Change {
  return text => {
    const list = listOf(text);
    if (!list?.keep) return text;
    if (document.at === list.cleared || isAfter(list.cleared, document.at)) return text;
    const known = list.documents.find(one => sameFile(one, document));
    const newer = known && isAfter(known.at, document.at) ? known : document;
    const others = notAhead(list.documents, document.at).filter(one => !sameFile(one, document));
    const place = others.findIndex(one => one.at <= newer.at);
    others.splice(place < 0 ? others.length : place, 0, { ...newer, id: known?.id ?? id });
    return written({ ...list, documents: others.slice(0, RECENT_MOST) });
  };
}

/** By its file: another window may have put it there under another id. Opened after `at`, it stays */
export const removing =
  (document: RecentDocument, at: number): Change =>
  text => {
    const list = listOf(text);
    const documents = list?.documents.filter(
      one => !sameFile(one, document) || isAfter(one.at, at)
    );
    if (!list || documents?.length === list.documents.length) return text;
    return written({ ...list, documents: documents ?? [] });
  };

const lastClear = ({ cleared }: RecentList, at: number) => (isAfter(cleared, at) ? cleared : at);

/** Takes out what was opened up to `at`: what another window opened after it stays */
const emptied = (list: RecentList, at: number): RecentList => ({
  ...list,
  cleared: lastClear(list, at),
  documents: list.documents.filter(one => isAfter(one.at, at)),
});

export const clearing =
  (at: number): Change =>
  text =>
    written(emptied(readRecent(text), at));

/** Settings' switch. Off, the list is emptied; on again, nothing from the time between is in it */
export const keeping =
  (keep: boolean, at: number): Change =>
  text => {
    const list = readRecent(text);
    if (list.keep && keep) return written(list);
    return written({ keep, cleared: lastClear(list, at), documents: [] });
  };
