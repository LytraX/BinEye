/**
 * A port's glyph beside an entry.
 */
import cc from 'classcat';
import { portGlyph } from '../nodes/node-ports';
import type { SignaturePort } from '@/bitsmixer/features/nodes/port-hover';
import { PortShape } from '@features/node-canvas/ui/connection-dot';
import styles from './picker.module.scss';

/**
 * One glyph of an entry's signature: the canvas's port component at the picker's size,
 * in its side's colour, always at full strength (an entry has no wires), with its hover in the
 * port's own words
 */
export function Glyph({ port }: { port: SignaturePort }) {
  const { glyph, stacked } = portGlyph(port.type, port.wholeList, port.items);
  return (
    <span
      className={cc([styles.glyph, stacked && styles.glyphList])}
      title={port.hover}
      data-picker-glyph={port.side}
    >
      <PortShape
        type={port.side === 'in' ? 'receiver' : 'transmitter'}
        glyph={glyph}
        stacked={stacked}
        radius={GLYPH_RADIUS}
        ring={1}
      />
    </span>
  );
}

/** The glyphs' radius: 8 px across, beside the entry's 13 px text */
const GLYPH_RADIUS = 4;
