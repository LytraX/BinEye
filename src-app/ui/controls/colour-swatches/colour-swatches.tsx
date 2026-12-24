import cc from 'classcat';
import { LuCheck } from 'react-icons/lu';
import { HoverHint } from '../hint-tooltip';
import styles from './colour-swatches.module.scss';

export interface ColourSwatch<T extends string | null> {
  value: T;
  colour: string;
  hint: string;
}

/** Colours to pick one of, the picked one with a check */
export function ColourSwatches<T extends string | null>({
  swatches,
  current,
  disabled,
  onPick,
  ...rest
}: {
  swatches: readonly ColourSwatch<T>[];
  current: T;
  disabled?: boolean;
  onPick: (value: T) => void;
} & Record<`data-${string}`, string | undefined>) {
  return (
    <span className={styles.swatches} {...rest}>
      {swatches.map(({ value, colour, hint }) => (
        <button
          key={value ?? ''}
          type="button"
          className={cc([styles.swatch, current === value && styles.swatchOn])}
          style={{ '--swatch': colour } as React.CSSProperties}
          disabled={disabled}
          aria-label={hint}
          aria-pressed={current === value}
          data-colour={value ?? ''}
          onClick={() => onPick(value)}
        >
          {current === value && <LuCheck aria-hidden />}
          <HoverHint hint={() => hint} placement="top" />
        </button>
      ))}
    </span>
  );
}
