/**
 * The documentation's sections: one for each of BinEye's tools, *Install* and *The app*. A tool that
 * is added to `TOOLS` has to be answered for here before anything compiles.
 */
import type { Tool } from '../domain/tools';

export type SectionId = Tool | 'install' | 'app';

/** What fills a tool's reference: ops, from their folders, or nodes, as the tool describes them */
export type ReferenceKind = 'ops' | 'nodes';

interface SectionSpec {
  /** Its place in the contents, from the lowest */
  order: number;
  /** None: the section has no reference */
  reference: ReferenceKind | null;
}

const SECTION_SPECS: Record<SectionId, SectionSpec> = {
  install: { order: 0, reference: null },
  words: { order: 1, reference: 'nodes' },
  bitsmixer: { order: 2, reference: 'ops' },
  app: { order: 3, reference: null },
};

export const SECTIONS = (Object.keys(SECTION_SPECS) as SectionId[]).sort(
  (a, b) => SECTION_SPECS[a].order - SECTION_SPECS[b].order
);

export const referenceOf = (section: SectionId): ReferenceKind | null =>
  SECTION_SPECS[section].reference;

export const isSection = (name: string): name is SectionId =>
  (SECTIONS as readonly string[]).includes(name);
