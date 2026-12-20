/**
 * The documents opened or saved last, in the desktop app: what the tools tell when a document
 * opens from a file or is saved into one (`noteRecent`), what the start screen, the toolbars,
 * Settings and the agents read and change. On the web and in VS Code there is no list
 * (docs/en/architecture/START_SCREEN.md, "Recent documents").
 */
import { useSyncExternalStore } from 'react';
import { nanoid } from 'nanoid';
import type { DesktopBindings } from '@shared/host/bindings';
import type { Tool } from '@shared/domain/tools';
import { registerBeforeClose } from '@utils/before-close';
import { inTime } from '@utils/in-time';
import { desktop } from '@utils/store/host-storage';
import {
  adding,
  clearing,
  keeping,
  readRecent,
  RECENT_KEY,
  removing,
  type RecentDocument,
  type RecentList,
} from './recent-list';

/** How long the file system has to say where a path leads, before the path alone is kept */
const LOOK_MS = 3000;
/** How long it has for a file that is to be opened */
const LOOK_TO_OPEN_MS = 4000;

const host = () => window as unknown as Partial<DesktopBindings>;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach(fn => fn());

let text: string | null = null;
let list: RecentList = readRecent(null);

/** The list as this window knows it: the same object until it changes */
export function recentList(): RecentList {
  const now = desktop?.getItem(RECENT_KEY) ?? null;
  if (now !== text) {
    text = now;
    list = readRecent(now);
  }
  return list;
}

/** The list as it is in the storage file now, with what other windows did to it */
export function freshRecentList(): RecentList {
  desktop?.refresh();
  return recentList();
}

export function useRecentList(): RecentList {
  return useSyncExternalStore(subscribe, recentList);
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  const unhear = desktop?.onTakenIn(keys => keys.includes(RECENT_KEY) && fn());
  return () => {
    listeners.delete(fn);
    unhear?.();
  };
}

/** What is stored decides, so another window's clear or switch is known before the change */
function change(how: Parameters<NonNullable<typeof desktop>['update']>[1]): void {
  if (!desktop) return;
  desktop.refresh();
  desktop.update(RECENT_KEY, how);
  tell();
}

/** Ends the looks of the notes that wait, which then keep their paths alone */
let stopLooking: () => void = () => undefined;
const stopped = () => new Promise<null>(resolve => (stopLooking = () => resolve(null)));
let leaving = stopped();

/** The notes that wait for the file system, one after the other: the order they were made in */
let noting: Promise<void> = Promise.resolve();

/** A document was opened from a file, or saved into one */
export function noteRecent(tool: Tool, path: string): void {
  if (!desktop) return;
  const at = Date.now();
  const id = nanoid();
  const looked = host().lookForFile?.(path);
  noting = noting.then(async () => {
    const file = looked && (await Promise.race([inTime(looked, LOOK_MS), leaving]))?.path;
    change(adding(id, { path, ...(file && file !== path ? { file } : {}), tool, at }));
    if (file) found.set(path, 'there');
  });
}

/** Resolves once every document noted so far is in the list */
export const recentNoted = (): Promise<void> => noting;

export const clearRecent = (): void => change(clearing(Date.now()));
export const removeRecent = (document: RecentDocument): void =>
  change(removing(document, Date.now()));
export const keepRecent = (keep: boolean): void => change(keeping(keep, Date.now()));

/** Lets BitsMixer open a file of the list: the host knows the ones chosen in this session only */
export async function approveRecent({ path }: RecentDocument): Promise<void> {
  await host().approveRecent?.(path);
}

type Found = 'there' | 'missing';
/** What was last found out of each path */
const found = new Map<string, Found>();
/** How often that changed */
let changes = 0;
/** The looks under way: a folder that sleeps isn't asked again while it wakes */
const looks = new Map<string, Promise<Found | null>>();

/** True only when the system said that the file isn't there */
export const isMissing = ({ path }: RecentDocument): boolean => found.get(path) === 'missing';

/** Null where the system can't tell */
function lookFor(path: string): Promise<Found | null> {
  const running = looks.get(path);
  if (running) return running;
  const look = host().lookForFile;
  if (!look) return Promise.resolve(null);
  const started = look(path).then(
    ({ success, error }) => {
      const now = success ? 'there' : error === 'file-not-found' ? 'missing' : null;
      if ((found.get(path) ?? null) !== now) {
        if (now) found.set(path, now);
        else found.delete(path);
        changes++;
        tell();
      }
      return now;
    },
    () => null
  );
  const ended = started.finally(() => looks.delete(path));
  looks.set(path, ended);
  return ended;
}

/** Looks whether the files are there. Nothing is shown later for it: `useLooks` hears of each */
export async function lookForRecent(documents: readonly RecentDocument[]): Promise<void> {
  await Promise.all(documents.map(({ path }) => lookFor(path)));
}

/**
 * The same for one that is to be opened; null also when nothing says it in time. Only a file that is
 * there may be read: the host reads on its window's own thread, which a computer that doesn't
 * answer would hold for half a minute
 */
export const lookToOpen = ({ path }: RecentDocument): Promise<Found | null> =>
  inTime(lookFor(path), LOOK_TO_OPEN_MS);

/** Draws again when something else is known of the files (`isMissing`) */
export const useLooks = (): number => useSyncExternalStore(subscribe, () => changes);

if (desktop)
  // The host waits 2 seconds for all of it
  registerBeforeClose(async () => {
    stopLooking();
    await recentNoted();
    leaving = stopped();
    await desktop?.flush();
  });
