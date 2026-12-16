/**
 * What the page's head says of a page of the documentation: the window's title, the description a
 * search engine shows, and the one address the page goes by. The static pages have the same.
 */
import { useEffect } from 'react';
import type { TFunction } from 'i18next';
import { plainText } from '@shared/docs/body';
import type { DocPage } from '@shared/docs/page';
import { BINEYE_URL } from '@utils/export-signature';

export interface PageHead {
  title: string;
  description?: string;
  /** The page's whole address on BinEye's site */
  canonical?: string;
}

export const canonicalAddress = (address: string) => BINEYE_URL + address;

export function pageHead({ kind, title, description, address }: DocPage, t: TFunction): PageHead {
  return {
    title: kind === 'home' ? t('docs.homeWindowTitle') : t('docs.windowTitle', { title }),
    description: plainText(description),
    canonical: canonicalAddress(address),
  };
}

const DESCRIPTION = 'meta[name="description"]';
const CANONICAL = 'link[rel="canonical"]';

/** Puts the page's head in the document's; the app's own comes back when the page is left */
export function usePageHead(head: PageHead | null) {
  useEffect(() => {
    const { title } = document;
    const meta = document.querySelector<HTMLMetaElement>(DESCRIPTION);
    const description = meta?.content;
    return () => {
      document.title = title;
      if (meta && description !== undefined) meta.content = description;
      document.querySelector(CANONICAL)?.remove();
    };
  }, []);
  const { title, description, canonical } = head ?? {};
  useEffect(() => {
    if (!title) return;
    document.title = title;
    const meta = document.querySelector<HTMLMetaElement>(DESCRIPTION);
    if (meta && description) meta.content = description;
    const link = document.querySelector<HTMLLinkElement>(CANONICAL);
    if (!canonical) link?.remove();
    else if (link) link.href = canonical;
    else {
      const added = document.createElement('link');
      added.rel = 'canonical';
      added.href = canonical;
      document.head.append(added);
    }
  }, [title, description, canonical]);
}
