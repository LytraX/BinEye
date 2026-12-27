import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { TOOL_ROUTES } from '@shared/domain/tools';
import { useVscodeHostStore, type VscodeHostState } from './host';
import { useSelected } from '@utils/store/shown-value';

function routeOf(state: VscodeHostState): string | null {
  switch (state.status) {
    case 'waiting':
      return null;
    case 'ready':
      return TOOL_ROUTES[state.tool];
    case 'error':
      return '/';
  }
}

/**
 * In VS Code, the route follows the host's state: the editor's tool once it's ready (Words once a
 * document is loaded), and the index, which shows the error, on a protocol mismatch or a document
 * that can't be read.
 * Only a *change* of that route re-routes: useNavigate() returns a new function whenever the
 * location changes, and re-running the redirect then would bounce any other page - the help
 * pages (/help/...) - straight back to the tool. A document loaded again keeps the route too.
 */
export function VscodeNavigation() {
  const route = useSelected(useVscodeHostStore, routeOf);
  const navigate = useNavigate();
  const routed = useRef<string | null>(null);

  useEffect(() => {
    if (route !== null && route !== routed.current) {
      routed.current = route;
      void navigate(route, { replace: true });
    }
    // navigate is deliberately not a dependency: see above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  return null;
}
