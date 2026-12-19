/**
 * Which side of its nodes a wire leaves and enters, as an agent says it and reads it: a port's own
 * place (an output's right, an input's left) or its twin's (the bottom, the top), which the edge
 * keeps as `EdgeSockets`
 */
import type { EdgeSockets } from '@shared/format/common/edge-sockets';
import type { Rect } from './placement';

export interface WireSides {
  fromSide?: 'bottom';
  toSide?: 'top';
}

/** The sides of a wire that aren't the ports' usual ones */
export const sidesOf = ({ fromTwin, toTwin }: EdgeSockets): WireSides => ({
  ...(fromTwin ? { fromSide: 'bottom' as const } : {}),
  ...(toTwin ? { toSide: 'top' as const } : {}),
});

/**
 * Whether a wire between two nodes goes from the bottom of one to the top of the other, where
 * nobody chose: the receiver is whole under the sender, and no further right than its right edge
 */
export const goesDown = (from: Rect, to: Rect): boolean =>
  to.y > from.y + from.height && to.x <= from.x + from.width;
