/**
 * Jest's `virtual:bineye-docs` (jest.config.ts): what scripts/docs/vite-plugin-docs.ts gives the
 * app, all in one group.
 */
import type { DocPage } from '../../src-shared/typescript/docs/page';
import { docsSite } from './bineye-docs-site';

const { pages } = docsSite();

export const { contents } = docsSite();

export const groups: Record<string, string[]> = { all: pages.map(page => page.address) };

export const loadGroup: Record<string, () => Promise<{ default: Record<string, DocPage> }>> = {
  all: () =>
    Promise.resolve({ default: Object.fromEntries(pages.map(page => [page.address, page])) }),
};
