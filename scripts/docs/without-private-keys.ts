/**
 * The documentation without the examples that hold a private key, for the VS Code extension: what
 * packages it refuses a key in any file, and it can't tell an example's from a real one. Where such
 * an example was, the page says where it is.
 */
import type { Block } from '../../src-shared/typescript/docs/body';
import type { DocPage } from '../../src-shared/typescript/docs/page';

/** A key with its lines in it, in JSON; the packager has the same rule for what a key is */
const PRIVATE_KEY =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\w+/=]|\\[rn]){50,}-----END [A-Z ]*PRIVATE KEY-----/;

const hasKey = (value: unknown) => PRIVATE_KEY.test(JSON.stringify(value));

interface Examples {
  pages: DocPage[];
  documents: Record<string, unknown>;
}

/** `elsewhere`: what stands in an example's place, on the page at `address` */
export function withoutPrivateKeys<Site extends Examples>(
  site: Site,
  elsewhere: (address: string) => Block
): Site {
  const pages = site.pages.map(page => {
    if (!hasKey(page)) return page;
    const body = page.body.map(block =>
      block.kind === 'component' && block.name === 'Example' && hasKey(block)
        ? elsewhere(page.address)
        : block
    );
    if (hasKey({ ...page, body }))
      throw new Error(`${page.address}: a private key outside an example`);
    return { ...page, body };
  });
  const documents = Object.fromEntries(
    Object.entries(site.documents).filter(([, document]) => !hasKey(document))
  );
  return { ...site, pages, documents };
}
