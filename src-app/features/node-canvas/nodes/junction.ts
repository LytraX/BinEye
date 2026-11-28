/**
 * The junction node (task 160): a dot a wire passes through — one input, any number of wires out
 * — with its two ports and their sides. It is a shape the shared canvas knows: a tool decides its
 * own rules (what may connect, what its document looks like, what its engine sees) and names it in
 * its picker. BitsMixer calls it *Reroute*.
 */
import type { ConnectionPointDefinition, PortSide } from '../geometry/ports';
import { turnSide } from '../geometry/ports';

/** The junction's input port id */
export const JUNCTION_IN = 'in';
/** The junction's output port id: any number of wires leave from it */
export const JUNCTION_OUT = 'out';

/** A junction's port sides, where its wires come in and leave (default: in left, out right) */
export interface JunctionSides {
  in: PortSide;
  out: PortSide;
}

export const DEFAULT_JUNCTION_SIDES: JunctionSides = { in: 'left', out: 'right' };

/** The junction's body: a dot the size of a port, centred on its position */
export const JUNCTION_SIZE = 16;

/**
 * A quarter turn (clockwise) of both sides: left → top → right → bottom, as the sides are listed.
 * The junction's shortcut and its menu turn the dot with this.
 */
export function turnJunctionSides(sides: JunctionSides): JunctionSides {
  return { in: turnSide(sides.in), out: turnSide(sides.out) };
}

/**
 * The junction's two port definitions. Both sit at the dot's own centre; the engine places them
 * from its measured body, and their sides carry the wires' handles (geometry/ports.ts). Same-side
 * sockets share the edge at its quarter and three-quarter point, so both dots stay clickable.
 */
export function junctionPortDefs(
  sides: JunctionSides,
  dataType?: string
): ConnectionPointDefinition[] {
  // Both sockets on the same edge share it at its quarter and three-quarter point
  const shared = sides.in === sides.out;
  return [
    {
      id: JUNCTION_IN,
      type: 'receiver',
      x: sideX(sides.in, shared ? 0.25 : 0.5),
      y: sideY(sides.in, shared ? 0.25 : 0.5),
      side: sides.in,
      ...(dataType !== undefined ? { dataType } : {}),
    },
    {
      id: JUNCTION_OUT,
      type: 'transmitter',
      x: sideX(sides.out, shared ? 0.75 : 0.5),
      y: sideY(sides.out, shared ? 0.75 : 0.5),
      side: sides.out,
      ...(dataType !== undefined ? { dataType } : {}),
    },
  ];
}

/** Where along its side a socket sits: the middle, unless both sides are the same */
function sideX(side: PortSide, along: number): number {
  if (side === 'left') return 0;
  if (side === 'right') return 1;
  return along;
}

function sideY(side: PortSide, along: number): number {
  if (side === 'top') return 0;
  if (side === 'bottom') return 1;
  return along;
}
