/**
 * Words' node kinds: the node canvas library's kind types (features/node-canvas/kinds/types.ts),
 * filled in with the models' types (`WordsNodeModels`), colours and palette groups. See
 * docs/en/architecture/sheets/calculator/NODE_KINDS.md.
 */
import type { IconType } from 'react-icons';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type * as Kinds from '@features/node-canvas/kinds/types';
import type { NodeColorToken } from '@shared/tools/words/node-types/node-colors';
import type { WordsNodeModels } from '@shared/tools/words/node-types/model-types';

/**
 * The sidebar's groups, in their order (see palette.ts). The folded ones are kept in the user's
 * settings by these names
 */
export type PaletteGroup =
  | 'number'
  | 'wiring'
  | 'mapper'
  | 'selector'
  | 'composer'
  | 'converter'
  | 'monitor'
  | 'operation-logic'
  | 'operation-math'
  | 'operation-bits'
  | 'operation-compare'
  | 'operation-width'
  | 'operation-float';

/** What Words' kinds are made of */
export interface WordsNodeKinds extends WordsNodeModels, Kinds.NodeViewTypes {
  colorToken: NodeColorToken;
  paletteGroup: PaletteGroup;
  paletteItem: {
    /** The node links a number sheet: the entry asks for a number sheet first, and
     * `options` gets the chosen sheet's id */
    numberSheet?: boolean;
    /** The row's icon, in place of the colour bar: a monitor's own, a Number Link's link */
    mark?: IconType;
  };
}

/** Props of a kind's node component (the sheet passes them) */
export type KindNodeProps = Kinds.KindNodeProps<WordsNodeKinds>;

export type NodeKindView<N> = Kinds.NodeKindView<WordsNodeKinds, N>;

/** A sidebar entry that creates a node of the kind */
export type PaletteItem<O> = Kinds.PaletteItem<WordsNodeKinds, O> & WordsNodeKinds['paletteItem'];

/** Everything about one node kind: its model plus view */
export type NodeKindDefinition<
  K extends string = string,
  N extends CalculatorNode = CalculatorNode,
  O = unknown,
> = Kinds.NodeKindDefinition<WordsNodeKinds, K, N, O>;
