import { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router';
import { Link } from '@mui/joy';
import { supportsExternalUrlOpening } from '@utils/system';

/**
 * The link renderer for the Markdown embedded in the app (the welcome screen, the help pages).
 * Shared by `@features/welcome` and `@features/help`, so links behave the same everywhere:
 * - `/...` is an in-app route: it navigates inside the app, on every host
 * - everything else (downloads, the Store, the privacy policy) opens outside the app:
 *   `window.openExternalUrl` on the desktop, a new tab on the web; the VS Code webview hands
 *   `target="_blank"` http(s) links to the system browser
 */
export const markdownLinkRenderer = {
  link: (href: string, text: ReactNode) =>
    href.startsWith('/') ? (
      <Link key={`md-route-${href}`} component={RouterLink} to={href} sx={{ fontSize: 'inherit' }}>
        {text}
      </Link>
    ) : (
      <Link
        key={`md-link-${href}`}
        href={supportsExternalUrlOpening ? undefined : href}
        target={supportsExternalUrlOpening ? undefined : '_blank'}
        onClick={supportsExternalUrlOpening ? () => void window.openExternalUrl?.(href) : undefined}
        sx={{ fontSize: 'inherit' }}
      >
        {text}
      </Link>
    ),
};
