/**
 * What the sidebar's own window holds (UI.md, "The sidebar's window"): the strip and the active
 * tab's view at the window's size, over the window's own tabs. Drawn above the app's routes
 * (`AppWindows`), so it stays while the page shows the settings or another tool; `engine` is the
 * sheet's canvas, which *Reveal* moves. The effects of a hidden tool are stopped, so what the window
 * needs whatever the page shows runs here: its undo, redo and typing steps, and its tabs' sync.
 */
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { WindowPortal } from '@ui/window-portal';
import { showAppWindow } from '@ui/window-portal/app-windows';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import {
  NodeCanvasEngineProvider,
  useNodeCanvasEngine,
} from '@features/node-canvas/engine/engine-context';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { installWindowHistory } from '@/bitsmixer/features/document/history-controls';
import { MonitorSidebarColumn, revealAwaited } from './monitor-sidebar';
import { startSidebarSync } from './sidebar';
import { prepareSidebarWindow, sidebarWindowPageGone } from './sidebar-window';
import { useSidebarWindow } from './sidebar-window-state';

/** Hands the window's content to the app, with the canvas of the surface it's drawn in */
export function SidebarWindowHost() {
  const engine = useNodeCanvasEngine();
  useEffect(() => {
    prepareSidebarWindow();
    showAppWindow('bitsmixer-sidebar', <SidebarWindow engine={engine} />);
  }, [engine]);
  // This runs each time the page shows the sheet again. A sheet changed while hidden (an undo in the
  // window) is drawn as it was first, then anew: the frame after that has its nodes and viewport
  useEffect(() => {
    const frame = requestAnimationFrame(() => revealAwaited(engine));
    return () => cancelAnimationFrame(frame);
  }, [engine]);
  return null;
}

export function SidebarWindow({ engine }: { engine: NodeCanvasEngine }) {
  const { t } = useTranslation();
  const { win, page } = useSidebarWindow();
  const name = useDocStore(s => s.name);
  const open = win !== null;
  useEffect(() => (open ? startSidebarSync() : undefined), [open]);
  useEffect(() => (open ? installWindowHistory() : undefined), [open]);
  if (!win || !page) return null;
  return (
    <WindowPortal
      // A reload gives the window another document: everything is drawn anew
      key={page}
      win={win}
      title={t('tools.bitsmixer.sidebar.window.title', { name })}
      onClose={sidebarWindowPageGone}
    >
      <NodeCanvasEngineProvider engine={engine}>
        <MonitorSidebarColumn />
      </NodeCanvasEngineProvider>
    </WindowPortal>
  );
}
