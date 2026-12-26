/**
 * What a sidebar's own window holds (node-canvas/README.md, "The sidebar's window"): the tool's
 * sidebar over the window's own tabs, at the window's size. Drawn above the app's routes
 * (`AppWindows`), so it stays while the page shows the settings or another tool. The effects of a
 * hidden tool are stopped, so what the window needs whatever the page shows runs here (`needs`): its
 * undo, redo and typing steps, and its tabs' sync.
 */
import { useEffect, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { WindowPortal } from '@ui/window-portal';
import { showAppWindow } from '@ui/window-portal/app-windows';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { NodeCanvasEngineProvider, useNodeCanvasEngine } from '../engine/engine-context';
import type { createReveal } from './reveal';
import type { SidebarWindow } from './sidebar-window';

/**
 * Hands the window's content to the app, with the canvas of the sheet it's called in, which *Reveal*
 * moves. `name` is the window's among the app's; `draw` gives a `SidebarWindowView`
 */
export function useSidebarWindowHost({
  name,
  sidebarWindow,
  reveal,
  draw,
}: {
  name: string;
  sidebarWindow: SidebarWindow;
  reveal: ReturnType<typeof createReveal>;
  draw: (engine: NodeCanvasEngine) => ReactNode;
}): void {
  const engine = useNodeCanvasEngine();
  useEffect(() => {
    sidebarWindow.prepare();
    showAppWindow(name, draw(engine));
  }, [engine, name, sidebarWindow, draw]);
  // This runs each time the page shows the sheet again. A sheet changed while hidden (an undo in the
  // window) is drawn as it was first, then anew: the frame after that has its nodes and viewport
  useEffect(() => {
    const frame = requestAnimationFrame(() => reveal.whenShown(engine));
    return () => cancelAnimationFrame(frame);
  }, [engine, reveal]);
}

export function SidebarWindowView({
  sidebarWindow,
  title,
  engine,
  needs,
  children,
}: {
  sidebarWindow: SidebarWindow;
  title: string;
  engine: NodeCanvasEngine;
  /** Run while the window is open; the returned function stops it. The same function at each render */
  needs: (win: Window) => () => void;
  children: ReactNode;
}) {
  const { win, page } = useStore(sidebarWindow.state, state => state);
  useEffect(() => (win ? needs(win) : undefined), [win, needs]);
  if (!win || !page) return null;
  return (
    <WindowPortal
      // A reload gives the window another document: everything is drawn anew
      key={page}
      win={win}
      title={title}
      onClose={sidebarWindow.pageGone}
    >
      <NodeCanvasEngineProvider engine={engine}>{children}</NodeCanvasEngineProvider>
    </WindowPortal>
  );
}
