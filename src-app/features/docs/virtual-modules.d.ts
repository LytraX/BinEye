// The documentation's virtual modules, made by scripts/docs/vite-plugin-docs.ts at build time (and by
// scripts/jest/bineye-docs*.ts under Jest)

declare module 'virtual:bineye-docs' {
  import type { DocPage, DocSectionEntry } from '@shared/docs/page';
  export const contents: DocSectionEntry[];
  /** The addresses of each group's pages */
  export const groups: Record<string, string[]>;
  export const loadGroup: Record<string, () => Promise<{ default: Record<string, DocPage> }>>;
}
declare module 'virtual:bineye-docs/search' {
  import type { DocSearchEntry } from '@shared/docs/page';
  const entries: DocSearchEntry[];
  export default entries;
}
declare module 'virtual:bineye-docs/examples' {
  const documents: Record<string, unknown>;
  export default documents;
}
