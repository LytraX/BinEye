/**
 * The folders agents may use (Settings, Agents), kept in the desktop's storage file under one key,
 * as JSON: `bineye-cli mcp` reads it there at each path it is asked for (src-shared/cpp/headless/folders.cpp,
 * kFoldersKey) and never writes it. Desktop only: the web and VS Code have no agents' server.
 */
import { useSyncExternalStore } from 'react';
import { settingsStorage } from '@utils/store/host-storage';

export const AGENT_FOLDERS_KEY = 'bineye.agents.folders';

export type FolderAccess = 'read' | 'readWrite';

export interface AgentFolder {
  path: string;
  access: FolderAccess;
}

const listeners = new Set<() => void>();

function parse(text: string | null): AgentFolder[] {
  if (!text) return [];
  try {
    const list: unknown = JSON.parse(text);
    if (!Array.isArray(list)) return [];
    return list.flatMap((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null) return [];
      const { path, access } = entry as Record<string, unknown>;
      if (typeof path !== 'string' || !path) return [];
      return [{ path, access: access === 'readWrite' ? 'readWrite' : 'read' } as AgentFolder];
    });
  } catch {
    return [];
  }
}

let text = settingsStorage.getItem(AGENT_FOLDERS_KEY);
let folders = parse(text);

function current(): AgentFolder[] {
  // Another window may have changed it (the storage takes its writes in)
  const now = settingsStorage.getItem(AGENT_FOLDERS_KEY);
  if (now !== text) {
    text = now;
    folders = parse(now);
  }
  return folders;
}

function save(next: AgentFolder[]): void {
  text = JSON.stringify(next);
  folders = next;
  settingsStorage.setItem(AGENT_FOLDERS_KEY, text);
  listeners.forEach(fn => fn());
}

/** The same folder, as the system compares names: Windows and macOS ignore case */
const sameFolder = (a: string, b: string, caseless: boolean) =>
  caseless ? a.toLowerCase() === b.toLowerCase() : a === b;

/** Adds a folder, to be read; one already listed stays as it is */
export function addAgentFolder(path: string, caseless: boolean): void {
  const list = current();
  if (list.some(one => sameFolder(one.path, path, caseless))) return;
  save([...list, { path, access: 'read' }]);
}

export function setAgentFolderAccess(path: string, access: FolderAccess): void {
  save(current().map(one => (one.path === path ? { ...one, access } : one)));
}

export function removeAgentFolder(path: string): void {
  save(current().filter(one => one.path !== path));
}

export function useAgentFolders(): AgentFolder[] {
  return useSyncExternalStore(fn => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, current);
}
