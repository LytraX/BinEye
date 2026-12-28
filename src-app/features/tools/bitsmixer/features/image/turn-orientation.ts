/**
 * What an Exif orientation wired into Turn makes of its two settings: the rows show it in the place
 * of the node's own, which stay in the document for when the wire goes.
 */
import { useMemo } from 'react';
import { opText } from '@shared/tools/bitsmixer/ops';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import type { Given } from '@/bitsmixer/features/nodes/param-row';
import { useWiredSource } from '@/bitsmixer/features/nodes/use-wired-source';

export const TURN_OP = 'image.area.turn';
const PORT = 'orientation';

interface Upright {
  mirror: boolean;
  turn: 'none' | 'right' | 'half' | 'left';
}

/** The engine's (turn.cpp, setUpright), from the orientation 1 on */
const UPRIGHT: readonly Upright[] = [
  { mirror: false, turn: 'none' },
  { mirror: true, turn: 'none' },
  { mirror: false, turn: 'half' },
  { mirror: true, turn: 'half' },
  { mirror: true, turn: 'left' },
  { mirror: false, turn: 'right' },
  { mirror: true, turn: 'right' },
  { mirror: false, turn: 'left' },
];

/** The settings a number value comes to; null when the op refuses it */
export function uprightBy(head: Uint8Array): Upright | null {
  const n = readNumber(head);
  if (n?.kind !== 'integer' && n?.kind !== 'float') return null;
  const orientation = Number(n.value);
  return Number.isInteger(orientation) ? (UPRIGHT[orientation - 1] ?? null) : null;
}

/** A Turn's two settings by the wire on its Orientation; null for another op, or with no wire */
export function useTurnedBy(nodeId: string | null): ReadonlyMap<string, Given> | null {
  const { source, result, value } = useWiredSource(nodeId ?? '', PORT);
  const wired = nodeId !== null && source !== null;
  const known = result !== null;
  return useMemo(() => {
    if (!wired) return null;
    const upright = value && uprightBy(value.head);
    const by = opText(TURN_OP, `ports.${PORT}.label`);
    const of = (id: keyof Upright): Given => ({
      by,
      value: known ? (upright?.[id] ?? null) : undefined,
    });
    return new Map([
      ['mirror', of('mirror')],
      ['turn', of('turn')],
    ]);
  }, [wired, known, value]);
}
