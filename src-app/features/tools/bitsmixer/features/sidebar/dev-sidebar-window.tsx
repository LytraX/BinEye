/**
 * The proofs' sidebar in a window, in the dev server only (dev-sidebar-window-slot.ts loads it
 * only there, so no build holds it): `window.__bmTestSidebarWindow()` opens a window and draws the
 * sidebar's strip and active view into it through `WindowPortal`, with the panel's own tabs. It
 * answers whether the window opened; `window.__bmTestSidebarWindowShown` says whether the portal
 * is mounted. The window closes with the page, and closing it unmounts what was drawn there.
 */
import { useEffect, useState } from 'react';
import { WindowPortal } from '@ui/window-portal';
import { MonitorSidebarColumn } from './monitor-sidebar';

const NAME = 'bm-sidebar-test';
const FEATURES = 'popup,width=480,height=640';

declare global {
  interface Window {
    __bmTestSidebarWindow?: () => boolean;
    __bmTestSidebarWindowShown?: boolean;
  }
}

export default function DevSidebarWindow() {
  const [win, setWin] = useState<Window | null>(null);

  useEffect(() => {
    window.__bmTestSidebarWindow = () => {
      const opened = window.open('', NAME, FEATURES);
      if (!opened) return false;
      setWin(opened);
      return true;
    };
    return () => {
      delete window.__bmTestSidebarWindow;
    };
  }, []);

  // The window goes with the page, and with this harness
  useEffect(() => {
    window.__bmTestSidebarWindowShown = !!win;
    if (!win) return;
    const close = () => win.close();
    // eslint-disable-next-line no-restricted-properties -- the main page's own unload
    window.addEventListener('pagehide', close);
    return () => {
      // eslint-disable-next-line no-restricted-properties -- the main page's own unload
      window.removeEventListener('pagehide', close);
      close();
    };
  }, [win]);

  if (!win) return null;
  return (
    <WindowPortal win={win} title="BinEye · Sidebar (test)" onClose={() => setWin(null)}>
      <MonitorSidebarColumn />
    </WindowPortal>
  );
}
