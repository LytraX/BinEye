/**
 * A rename asked of a node from outside it (its menu's *Rename*, F2 on the sheet): the node opens
 * its own rename, as a double-click on its title does. Each request is handled once, by the node
 * drawn when it's asked: a node drawn later (a level opened again, another chain's node of the
 * same id) never takes it
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';

export const useRenameRequest = create<{
  node: string | null;
  count: number;
  /** A node made just now whose rename opens once it's drawn (a Collapse's new instance) */
  drawn: string | null;
}>()(() => ({
  node: null,
  count: 0,
  drawn: null,
}));

/** A rename for a node not drawn yet: it opens when the node is first drawn, once */
export function requestRenameWhenDrawn(node: string): void {
  useRenameRequest.setState({ drawn: node });
}

export function requestRename(node: string): void {
  useRenameRequest.setState(s => ({ node, count: s.count + 1 }));
}

/** Calls `rename` once for each request made of `node` while it's drawn */
export function useRenameAsked(node: string, rename: () => void): void {
  // The requests made before the node was drawn are never its own
  const seen = useRef(useRenameRequest.getState().count);
  const asked = useRenameRequest(s => (s.node === node ? s.count : 0));
  const latest = useRef(rename);
  latest.current = rename;
  useEffect(() => {
    if (useRenameRequest.getState().drawn !== node) return;
    useRenameRequest.setState({ drawn: null });
    latest.current();
  }, [node]);
  useEffect(() => {
    if (asked <= seen.current) return;
    seen.current = asked;
    useRenameRequest.setState({ node: null });
    latest.current();
  }, [asked]);
}
