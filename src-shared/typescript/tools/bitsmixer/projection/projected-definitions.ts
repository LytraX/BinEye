/** The sheet a chain's graph was made from, kept outside the engine's graph */
import type { ChainDoc } from '../../../format/bitsmixer/schema';
import type { BmChain } from '../client/types';
import type { BmSheet } from './sheet';

export interface ProjectedDefinition {
  definition: ChainDoc;
  /** With the graphs of every chain inside it, at any depth */
  sheet: BmSheet;
}

const projectedDefinitions = new WeakMap<BmChain, ProjectedDefinition>();

export function keepDefinition(chain: BmChain, from: ProjectedDefinition): void {
  projectedDefinitions.set(chain, from);
}

/** Canvas data for page-owned producers, kept outside the engine graph. */
export function definitionOfProjection(chain: BmChain): ProjectedDefinition | undefined {
  return projectedDefinitions.get(chain);
}
