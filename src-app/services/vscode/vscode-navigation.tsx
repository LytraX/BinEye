import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useVscodeHostStore } from './host';

/**
 * In VS Code, the route follows the host's state: the Words tool once a document is loaded, the
 * index (which shows the error) on a protocol mismatch or a document that can't be read.
 */
export function VscodeNavigation() {
  const status = useVscodeHostStore(state => state.status);
  const navigate = useNavigate();

  useEffect(() => {
    if (status !== 'waiting') {
      void navigate(status === 'loaded' ? '/tools/words' : '/', { replace: true });
    }
  }, [status, navigate]);

  return null;
}
