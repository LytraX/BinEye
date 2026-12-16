/**
 * The documentation's panel in VS Code (docs/en/architecture/HOST.md, "The documentation's panel"):
 * the app with the documentation alone, its router in memory. The webview has no Back of its own,
 * so the panel follows where its history is, for the extension's buttons and keys; the mouse's
 * buttons go back and forward here. The page shown is kept in the webview's state, which VS Code
 * gives back after a reload of its window.
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import { HELP_ROOT } from '@shared/docs/address';
import { DOCS_ADDRESS_META, isHelpAddress, parseDocsCommand } from '@shared/docs/vscode-panel';
import { SETTINGS_ROUTE } from '@features/settings/registry';
import { hostStorage } from '@utils/store/host-storage';
import { askExtension } from './documentation';

const ADDRESS_KEY = 'bineye.documentation.address';

/** Where the panel starts: where it was, the page it was opened for, or the first page */
export function docsPanelStart(): string {
  const asked = document.querySelector<HTMLMetaElement>(`meta[name="${DOCS_ADDRESS_META}"]`);
  const addresses = [hostStorage.getItem(ADDRESS_KEY), asked?.content];
  return addresses.find(isHelpAddress) ?? HELP_ROOT;
}

const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;

export function DocsPanel() {
  const { pathname, hash, key } = useLocation();
  // string, not the NavigationType union: the lint rule wants no enum-style comparison
  const navigationType: string = useNavigationType();
  const navigate = useNavigate();
  /** The router's keys of the pages shown, and which of them is now */
  const visited = useRef({ keys: [key], at: 0 });

  const latest = useRef({ navigate, address: '' });
  latest.current = { navigate, address: pathname + hash };

  // Listening before the effect below says that the panel is there
  useEffect(() => {
    const go = (delta: -1 | 1) => {
      const { keys, at } = visited.current;
      if (keys[at + delta] !== undefined) void latest.current.navigate(delta);
    };
    const onMessage = ({ data }: MessageEvent) => {
      const command = parseDocsCommand(data);
      if (command?.type === 'bineye.docs.go') go(command.delta);
      else if (command && command.address !== latest.current.address)
        void latest.current.navigate(command.address);
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== MOUSE_BACK && e.button !== MOUSE_FORWARD) return;
      e.preventDefault();
      go(e.button === MOUSE_BACK ? -1 : 1);
    };
    // A link's own way: an outside one is VS Code's, which has no settings page and no other tab
    const onClick = (e: MouseEvent) => {
      const href = (e.target as Element).closest('a')?.getAttribute('href');
      if (!href?.startsWith('/')) return;
      const settings = href.startsWith(SETTINGS_ROUTE);
      if (!settings && !(e.ctrlKey || e.metaKey || e.shiftKey)) return;
      e.preventDefault();
      e.stopPropagation();
      if (settings) askExtension({ type: 'bineye.docs.settings' });
      else void latest.current.navigate(href);
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('click', onClick, true);
    };
  }, []);

  useEffect(() => {
    const { keys, at } = visited.current;
    if (navigationType === 'PUSH')
      visited.current = { keys: [...keys.slice(0, at + 1), key], at: at + 1 };
    else if (navigationType === 'REPLACE') keys[at] = key;
    else visited.current.at = Math.max(0, keys.indexOf(key));
    const now = visited.current;
    hostStorage.setItem(ADDRESS_KEY, pathname + hash);
    askExtension({
      type: 'bineye.docs.place',
      back: now.at > 0,
      forward: now.at < now.keys.length - 1,
    });
  }, [key, navigationType, pathname, hash]);

  return null;
}
