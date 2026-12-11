import { useEffect, type RefObject } from 'react';
import { create } from 'zustand';
import { ownerWindowOf } from '@ui/owner-window';

interface RowSelection {
  request: { node: string; row: string } | null;
  selectRow(node: string, row: string): void;
}

export const useRowSelection = create<RowSelection>(set => ({
  request: null,
  selectRow: (node, row) => set({ request: { node, row } }),
}));

export function outlineRow(list: HTMLElement | null, attribute: string, id: string) {
  return list?.querySelector<HTMLElement>(`[${attribute}="${id}"]`);
}

export function useRequestedRow(
  node: string,
  list: RefObject<HTMLElement | null>,
  attribute: string,
  select: (row: string) => void
) {
  const request = useRowSelection(s => (s.request?.node === node ? s.request : null));
  useEffect(() => {
    if (!request) return;
    select(request.row);
    // The list's own window: drawn in another window, it paints there
    const win = ownerWindowOf(list.current);
    const frame = win.requestAnimationFrame(() => {
      const row = outlineRow(list.current, attribute, request.row);
      row?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      list.current?.focus({ preventScroll: true });
      useRowSelection.setState(s => (s.request === request ? { request: null } : s));
    });
    return () => win.cancelAnimationFrame(frame);
  }, [request, list, attribute, select]);
}
