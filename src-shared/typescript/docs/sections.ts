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
  /** What its reference has, in the order the contents list it; a section can have none */
  references: readonly ReferenceKind[];
}

const SECTION_SPECS: Record<SectionId, SectionSpec> = {
  install: { order: 0, references: [] },
  words: { order: 1, references: ['nodes'] },
  bitsmixer: { order: 2, references: ['nodes', 'ops'] },
  app: { order: 3, references: [] },
};

export const SECTIONS = (Object.keys(SECTION_SPECS) as SectionId[]).sort(
  (a, b) => SECTION_SPECS[a].order - SECTION_SPECS[b].order
);

export const referencesOf = (section: SectionId): readonly ReferenceKind[] =>
  SECTION_SPECS[section].references;

export const isSection = (name: string): name is SectionId =>
  (SECTIONS as readonly string[]).includes(name);
