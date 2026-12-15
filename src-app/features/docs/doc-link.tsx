/** A link in the documentation: to a page of it, a heading, another page of the app, or outside */
import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import { markdownLinkRenderer } from '@ui/markdown-links';

export function DocLink({ href, children }: { href: string; children: ReactNode }) {
  const { pathname } = useLocation();
  // The page's own base is the app's root, so a heading's link names its page too
  return markdownLinkRenderer.link(href.startsWith('#') ? pathname + href : href, children);
}
