/**
 * The ports of an entry that isn't a node yet, as small marks in a line of text: the canvas's own
 * port component at the sidebar's size, inputs then outputs. A tool says which ports an entry has,
 * their shapes and their hovers.
 */
import cc from 'classcat';
import type { PortGlyph } from '@shared/domain/ports';
import { hintProps } from '@ui/controls/hint-tooltip';
import { PortShape } from '../ui/connection-dot';
import styles from './port-marks.module.scss';

export interface PortMarkSpec {
  side: 'in' | 'out';
  /** The port's shape; a circle when not given */
  glyph?: PortGlyph;
  /** A list: the shape with its outline */
  stacked?: boolean;
  hover?: string;
}

/** The marks' radius: 8 px across, beside an entry's 13 px text */
const RADIUS = 4;

/** One port, in its side's colour and always at full strength (an entry has no wires) */
export function PortMark({ port }: { port: PortMarkSpec }) {
  const { side, glyph, stacked, hover } = port;
  return (
    <span
      className={cc([styles.mark, stacked && styles.stacked])}
      {...hintProps({ help: hover })}
      data-picker-glyph={side}
    >
      <PortShape
        type={side === 'in' ? 'receiver' : 'transmitter'}
        glyph={glyph}
        stacked={stacked}
        radius={RADIUS}
        ring={1}
      />
    </span>
  );
}

/** With more of them than this a row has no room for its name: the first of each side then */
const MOST = 10;
const MOST_OF_SIDE = 3;

/** An entry's signature in its row: its inputs, an arrow, its outputs */
export function PortMarks({
  inputs,
  outputs,
}: {
  inputs: readonly PortMarkSpec[];
  outputs: readonly PortMarkSpec[];
}) {
  const most = inputs.length + outputs.length > MOST ? MOST_OF_SIDE : MOST;
  const more = (ports: readonly PortMarkSpec[]) =>
    ports.length > most && <span className={styles.arrow}>…</span>;
  return (
    <span className={styles.ports}>
      {inputs.slice(0, most).map((port, i) => (
        <PortMark key={`i${i}`} port={port} />
      ))}
      {more(inputs)}
      {(inputs.length > 0 || outputs.length > 0) && <span className={styles.arrow}>→</span>}
      {outputs.slice(0, most).map((port, i) => (
        <PortMark key={`o${i}`} port={port} />
      ))}
      {more(outputs)}
    </span>
  );
}
