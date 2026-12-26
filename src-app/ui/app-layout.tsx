/**
 * The app's frame: the sidebar and the page shown. A tool's route (`TOOL_ROUTES`) is mounted at
 * its first visit and stays mounted, hidden by React's `<Activity>` while another page shows
 * (docs/en/architecture/LOADING.md "Tools kept alive"): a switch shows the tool as it was instead
 * of building it again. A hidden tool's effects are cleaned up (its listeners, monitors,
 * open requests); its state, DOM and canvas viewport stay. A tool never visited isn't mounted, so
 * Words alone never loads BitsMixer's chunk. Settings, Help and the index stay plain routes,
 * mounted anew at each visit: keyed by their first path segment, so a move inside one (a settings
 * section to another) keeps the page mounted, without the page's fade-in, its list's scroll and
 * focus as they were. A tool may also be drawn under another page, unseen (`useDrawnTool`).
 */
import { Activity, useLayoutEffect, useState, type ReactNode } from 'react';
import { useLocation, useOutlet, Outlet } from 'react-router';
import { AnimatePresence } from 'framer-motion';
import { TOOL_ROUTES, toolOfPath, type Tool } from '@shared/domain/tools';
import { isVSCode } from '@utils/system';
import { SideBar } from '@features/side-bar';
import { useDrawnTool } from './drawn-tool';
import { Root } from './root';
import styles from './app-layout.module.scss';

/** A page's first path segment (`/settings/words`: `settings`; the index: empty) */
export function pageOfPath(pathname: string): string {
  return pathname.split('/')[1] ?? '';
}

interface KeptTool {
  tool: Tool;
  path: string;
  /** Its route's element, kept as the same object: a hidden tool isn't rendered again */
  element: ReactNode;
}

/** `pages`: a tool's page as its route has it, for one that is drawn before its first visit */
export function AppLayout({ pages }: { pages?: Record<Tool, ReactNode> }) {
  const location = useLocation();
  const outlet = useOutlet();
  const tool = toolOfPath(location.pathname);
  const [kept, setKept] = useState<KeptTool[]>([]);
  const under = useDrawnTool(state => (state.tool === tool ? null : state.tool));
  if (under && !kept.some(k => k.tool === under))
    setKept([...kept, { tool: under, path: TOOL_ROUTES[under], element: pages?.[under] }]);
  // A tool's first visit (or another path in it) keeps its element, during this render
  if (tool && outlet && !kept.some(k => k.tool === tool && k.path === location.pathname)) {
    const entry = { tool, path: location.pathname, element: outlet };
    setKept(
      kept.some(k => k.tool === tool)
        ? kept.map(k => (k.tool === tool ? entry : k))
        : [...kept, entry]
    );
  }

  // Text selected in a page goes with it: all of it, by Ctrl+A in the help, is selected in the
  // tools behind it too
  useLayoutEffect(
    () => () => {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed) selection.removeAllRanges();
    },
    [location.pathname]
  );

  return (
    <AnimatePresence initial={false}>
      <Root>
        {!isVSCode && <SideBar />}
        {!tool && <Outlet key={pageOfPath(location.pathname)} />}
        {kept.map(k => (
          <Activity key={k.tool} mode={k.tool === tool || k.tool === under ? 'visible' : 'hidden'}>
            <div
              className={k.tool === under ? styles.under : styles.shown}
              aria-hidden={k.tool === under || undefined}
            >
              {k.element}
            </div>
          </Activity>
        ))}
      </Root>
    </AnimatePresence>
  );
}
