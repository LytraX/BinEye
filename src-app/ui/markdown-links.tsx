import type { KeyboardEvent, ReactNode } from 'react';
import { Link as RouterLink } from 'react-router';
import { Link } from '@mui/joy';
import i18n from 'i18next';
import { showSnack } from '@shared/ui/snack';
import { supportsExternalUrlOpening } from '@utils/system';

/**
 * Opens an external link on the desktop. The binding rejects (never throws: the host answers with
 * `{ error }`, HOST.md#bindings) for a URL it refuses and for a launcher that fails; without this
 * catch the rejection would go unhandled and the user would see nothing at all. One short snack,
 * the app stays as it is.
 */
export const openExternalLink = (href: string) => {
  window.openExternalUrl?.(href).catch(() => {
    showSnack(i18n.t('messages.link.open.error'), { variant: 'error' });
  });
};

/** On the desktop a link has no address for the web view to go to: it is a link by its role and keys */
const desktopLink = (href: string) => ({
  role: 'link',
  tabIndex: 0,
  onClick: () => openExternalLink(href),
  onKeyDown: (event: KeyboardEvent) => {
    if (event.key === 'Enter') openExternalLink(href);
  },
});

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
        {...(supportsExternalUrlOpening && desktopLink(href))}
        sx={{ fontSize: 'inherit' }}
      >
        {text}
      </Link>
    ),
};
