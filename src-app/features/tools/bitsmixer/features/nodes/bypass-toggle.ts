/**
 * Toggling bypass (task 122): the node menu's item, the shortcut on the selection, the status
 * popover's *Turn on*. Several nodes toggle together: on when any of them that can be isn't
 * bypassed, else off (stores/bypass.ts). The ones that can't be bypassed are skipped, and a quiet
 * notice on the sheet says how many (bypass-notice.tsx).
 */
import { create } from 'zustand';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { bypassToggle } from '@/bitsmixer/stores/bypass';

/**
 * The shortcut: Alt+B (B for bypass). Not the app's, Words' or VS Code's: VS Code binds Ctrl+B
 * (the side bar) and Ctrl+Shift+B (build), and its webview passes Alt+B to the page; a letter on
 * its own is kept for typing into a selected node (bitsmixer-nodes.md 4.6). Matched by the key's
 * place (`KeyB`), so macOS's Option+B (which types ∫) is the same key
 */
export const BYPASS_KEYS = ['Alt', 'B'];

export function isBypassKey(e: KeyboardEvent): boolean {
  return e.code === 'KeyB' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
}

/**
 * The quiet notice after a toggle that skipped nodes: how many, and what they can't do (bypass,
 * or repeat: task 123), until it fades
 */
interface BypassNoticeState {
  skipped: number;
  what: 'bypass' | 'repeat';
  /** Counts the notices, so the same count shown again restarts its timer */
  seq: number;
  show(skipped: number, what?: 'bypass' | 'repeat'): void;
  hide(): void;
}

export const useBypassNotice = create<BypassNoticeState>()(set => ({
  skipped: 0,
  what: 'bypass',
  seq: 0,
  show: (skipped, what = 'bypass') => set(s => ({ skipped, what, seq: s.seq + 1 })),
  hide: () => set({ skipped: 0 }),
}));

/** Toggles bypass on these nodes; returns how many changed */
export function toggleBypassOf(ids: readonly string[]): number {
  const store = useSheetStore.getState();
  const wanted = new Set(ids);
  const nodes = store.nodes.filter(n => wanted.has(n.id));
  if (nodes.length === 0) return 0;
  const toggle = bypassToggle(nodes);
  store.setBypass(toggle.ids, toggle.on);
  if (toggle.skipped > 0) useBypassNotice.getState().show(toggle.skipped);
  return toggle.ids.length;
}
