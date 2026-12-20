/**
 * The folders agents may use (Settings, Agents), kept in the desktop's storage file under one key,
 * as JSON: the agents' servers read it there at each path they are asked for
 * (src-shared/cpp/running/settings.h, kAgentsFoldersKey) and never write it. Desktop only: the web and
 * VS Code have no agents' server.
 */
import { parseList, storedValue } from '@utils/store/stored-value';

export const AGENT_FOLDERS_KEY = 'bineye.agents.folders';

export type FolderAccess = 'read' | 'readWrite';

export interface AgentFolder {
  path: string;
  access: FolderAccess;
}

const stored = storedValue<AgentFolder[]>(
  AGENT_FOLDERS_KEY,
  text =>
    parseList(text, entry => {
      if (typeof entry !== 'object' || entry === null) return null;
      const { path, access } = entry as Record<string, unknown>;
      if (typeof path !== 'string' || !path) return null;
      return { path, access: access === 'readWrite' ? 'readWrite' : 'read' };
    }),
  folders => JSON.stringify(folders)
);

/** The same folder, as the system compares names: Windows and macOS ignore case */
const sameFolder = (a: string, b: string, caseless: boolean) =>
  caseless ? a.toLowerCase() === b.toLowerCase() : a === b;

/** Adds a folder, to be read; one already listed stays as it is */
export function addAgentFolder(path: string, caseless: boolean): void {
  const list = stored.get();
  if (list.some(one => sameFolder(one.path, path, caseless))) return;
  stored.set([...list, { path, access: 'read' }]);
}

export function setAgentFolderAccess(path: string, access: FolderAccess): void {
  stored.set(stored.get().map(one => (one.path === path ? { ...one, access } : one)));
}

export function removeAgentFolder(path: string): void {
  stored.set(stored.get().filter(one => one.path !== path));
}

export const useAgentFolders = stored.use;
