/**
 * *Edit in sidebar* and *Edit in window* of an Input and a List, and *Edit here* on the node
 * (UI.md, "Editing in the sidebar"). One tab edits a node: opened in the other place, it moves.
 */
import { editorTab } from '@features/node-canvas/monitor-sidebar/tab-model';
import { isWindowOpen } from '@features/node-canvas/monitor-sidebar/sidebar-window-state';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { askEditorFocus } from '@/bitsmixer/features/input-editor/editor-place';
import { openSidebar, sidebarTabs, syncSidebar, windowTabs } from './sidebar';
import { sidebarWindow } from './sidebar-window';
import { useSidebarWindow } from './sidebar-window-state';

export function editInSidebar(node: string): void {
  flushInputs();
  syncSidebar();
  windowTabs.close(editorTab(node));
  sidebarTabs.choose(editorTab(node));
  openSidebar();
  askEditorFocus(node, 'panel');
}

/** In the click's own handler: a browser opens a window only there */
export function editInWindow(node: string): void {
  flushInputs();
  syncSidebar();
  sidebarWindow.open(editorTab(node));
  // Blocked by the browser: the tab stays where it is
  if (!isWindowOpen(useSidebarWindow)) return;
  sidebarTabs.close(editorTab(node));
  askEditorFocus(node, 'window');
}

export function editInNode(node: string): void {
  flushInputs();
  for (const tabs of [sidebarTabs, windowTabs]) tabs.close(editorTab(node));
  askEditorFocus(node, 'node');
}
