import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useVscodeHostStore } from './host';

/**
 * In VS Code, the route follows the host's state: the Words tool once a document is loaded, the
 * index (which shows the error) on a protocol mismatch or a document that can't be read, and
 * BitsMixer in BitsMixer's editor.
 * Only a *change* of that state re-routes: useNavigate() returns a new function whenever the
 * location changes, and re-running the redirect then would bounce any other page - the help
 * pages (/help/...) - straight back to the Words tool.
 */
export function VscodeNavigation() {
  const status = useVscodeHostStore(state => state.status);
  const navigate = useNavigate();
  const routedStatus = useRef<typeof status | null>(null);

  useEffect(() => {
    if (status !== 'waiting' && status !== routedStatus.current) {
      routedStatus.current = status;
      const to =
        status === 'loaded' ? '/tools/words' : status === 'bitsmixer' ? '/tools/bitsmixer' : '/';
      void navigate(to, { replace: true });
    }
    // navigate is deliberately not a dependency: see above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  return null;
}
