import { nanoid } from 'nanoid';
import {
  CalculatorNode,
  CalculatorNodeComposerTypes,
  CalculatorNodeTypes,
} from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { NodeKindModel } from '../model-types';
import {
  composeParts,
  COMPOSER_OUTPUT_PORT,
  composerInvalidInputs,
  composerInvalidReason,
} from '../composer-parts';

export type ColorRGBAComposerNode = Extract<
  CalculatorNode,
  { type: typeof CalculatorNodeTypes.Composer }
> & { composerType: typeof CalculatorNodeComposerTypes.ColorRGBA };

/** The channel inputs, least significant first (R is the low byte), as the Color32 mapper's */
export const COLOR_RGBA_COMPOSER_INPUTS = ['input-r', 'input-g', 'input-b', 'input-a'] as const;

/** Each channel is one byte */
const CHANNEL_BITS = 8;

export const colorRGBAComposerModel: NodeKindModel<
  'composer.color-rgba',
  ColorRGBAComposerNode,
  void
> = {
  kind: 'composer.color-rgba',

  create({ x, y }) {
    return {
      id: nanoid(),
      type: CalculatorNodeTypes.Composer,
      x,
      y,
      composerType: CalculatorNodeComposerTypes.ColorRGBA,
    };
  },

  ports() {
    // The RGBA inputs on the left, anchored to their rows (spaced evenly until measured), and the
    // output on the right
    const labels = ['R', 'G', 'B', 'A'];
    const definitions: ConnectionPointDefinition[] = COLOR_RGBA_COMPOSER_INPUTS.map(
      (id, index) => ({
        id,
        type: 'receiver',
        x: 0,
        y: (index + 1) * 0.2,
        dataType: 'number',
        label: labels[index],
        positionMode: 'anchor',
        anchorId: id,
        anchorAlign: null,
        anchorVerticalAlign: 'center',
      })
    );
    definitions.push({ ...COMPOSER_OUTPUT_PORT, bitResolution: 32 });
    return definitions;
  },

  compute(_node, inputs) {
    return [['output', composeParts(inputs, COLOR_RGBA_COMPOSER_INPUTS, CHANNEL_BITS)]];
  },

  value(_node, ports) {
    return ports?.get('output') ?? null;
  },

  invalidPorts(node, { portValues }) {
    return composerInvalidInputs(portValues.get(node.id), COLOR_RGBA_COMPOSER_INPUTS, CHANNEL_BITS);
  },

  invalidReason(node, port, { portValues }) {
    return composerInvalidReason(portValues.get(node.id), port, CHANNEL_BITS);
  },
};
