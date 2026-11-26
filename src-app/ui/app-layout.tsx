/**
 * The app's frame: the sidebar and the page shown. A tool's route (every `/tools/<tool>`, the
 * tools to come too: no list to edit) is mounted at its first visit and stays mounted, hidden by
 * React's `<Activity>` while another page shows (task 151, docs/en/architecture/LOADING.md "Tools
 * kept alive"): a switch shows the tool as it was instead of building it again. A hidden tool's
 * effects are cleaned up (its listeners, monitors, open requests); its state, DOM and canvas
 * viewport stay. A tool never visited isn't mounted, so Words alone never loads BitsMixer's chunk
 * (task 111). Settings, Help and the index stay plain routes, mounted anew at each visit.
 */
import { Activity, useState, type ReactNode } from 'react';
import { useLocation, useOutlet, Outlet } from 'react-router';
import { AnimatePresence } from 'framer-motion';
import { isVSCode } from '@utils/system';
import { SideBar } from '@features/side-bar';
import { Root } from './root';

const TOOL_PATH = /^\/tools\/[^/]+/;

/** The tool a path is in (`/tools/words`), or null for the app's other pages */
export function toolOfPath(pathname: string): string | null {
  return TOOL_PATH.exec(pathname)?.[0] ?? null;
}

interface KeptTool {
  tool: string;
  path: string;
  /** Its route's element, kept as the same object: a hidden tool isn't rendered again */
  element: ReactNode;
}

export function AppLayout() {
  const location = useLocation();
  const outlet = useOutlet();
  const tool = toolOfPath(location.pathname);
  const [kept, setKept] = useState<KeptTool[]>([]);
  // A tool's first visit (or another path in it) keeps its element, during this render
  if (tool && outlet && !kept.some(k => k.tool === tool && k.path === location.pathname)) {
    const entry = { tool, path: location.pathname, element: outlet };
    setKept(
      kept.some(k => k.tool === tool)
        ? kept.map(k => (k.tool === tool ? entry : k))
        : [...kept, entry]
    );
  }

  return (
    <AnimatePresence initial={false}>
      <Root>
        {!isVSCode && <SideBar />}
        {!tool && <Outlet key={location.key} />}
        {kept.map(k => (
          <Activity key={k.tool} mode={k.tool === tool ? 'visible' : 'hidden'}>
            {k.element}
          </Activity>
        ))}
      </Root>
    </AnimatePresence>
  );
}
