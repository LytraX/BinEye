/**
 * A rename asked of a node from outside it (its menu's *Rename*, F2 on the sheet): the node opens
 * its own rename, as a double-click on its title does
 */
import { create } from 'zustand';

export const useRenameRequest = create<{ node: string | null; count: number }>()(() => ({
  node: null,
  count: 0,
}));

export function requestRename(node: string): void {
  useRenameRequest.setState(s => ({ node, count: s.count + 1 }));
}
