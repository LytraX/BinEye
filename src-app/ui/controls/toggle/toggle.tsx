import cc from 'classcat';
import styles from './toggle.module.scss';

export interface ToggleProps {
  on: boolean;
  /** The control's name, for its accessible label (the row's label) */
  label: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  /** Data attributes (the e2e checks' way in) */
  data?: Record<`data-${string}`, string>;
}

/**
 * An on/off switch, in the segmented control's outline (`segmented/`): a track with a knob that
 * slides to the right and fills the track when on. A button with `role="switch"`: a click, Space
 * or Enter flips it.
 */
export function Toggle({ on, label, disabled = false, onChange, data }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={cc([styles.root, on && styles.on])}
      onClick={() => onChange(!on)}
      {...data}
    >
      <span className={styles.knob} />
    </button>
  );
}
