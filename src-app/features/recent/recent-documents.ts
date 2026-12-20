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

const inTime = <T>(given: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([
    given.catch(() => null),
    new Promise<null>(resolve => setTimeout(() => resolve(null), ms)),
  ]);

/** The notes that wait for the file system, one after the other: the order they were made in */
let noting: Promise<void> = Promise.resolve();

/** A document was opened from a file, or saved into one */
export function noteRecent(tool: Tool, path: string): void {
  if (!desktop) return;
  const at = Date.now();
  const id = nanoid();
  const looked = host().lookForFile?.(path);
  noting = noting.then(async () => {
    const file = looked && (await inTime(looked, LOOK_MS))?.path;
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
const looks = new Map<string, Promise<void>>();

/** True only when the system said that the file isn't there */
export const isMissing = ({ path }: RecentDocument): boolean => found.get(path) === 'missing';

/** Looks whether the files are there. Nothing is shown later for it: `useLooks` hears of each */
export function lookForRecent(documents: readonly RecentDocument[]): Promise<void> {
  const look = host().lookForFile;
  if (!look) return Promise.resolve();
  const under = documents.map(({ path }) => {
    const running = looks.get(path);
    if (running) return running;
    const started = look(path).then(
      ({ success, error }) => {
        const before = found.get(path);
        if (success) found.set(path, 'there');
        else if (error === 'file-not-found') found.set(path, 'missing');
        else found.delete(path);
        if (found.get(path) === before) return;
        changes++;
        tell();
      },
      () => undefined
    );
    const ended = started.finally(() => looks.delete(path));
    looks.set(path, ended);
    return ended;
  });
  return Promise.all(under).then(() => undefined);
}

/** Draws again when something else is known of the files (`isMissing`) */
export const useLooks = (): number => useSyncExternalStore(subscribe, () => changes);

if (desktop)
  registerBeforeClose(async () => {
    await recentNoted();
    await desktop?.flush();
  });
