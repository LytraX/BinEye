import { ColorRGBAKey, RGBA } from '@shared/domain/colors';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';

export interface CompactNumberInputProps {
  containerRef?: React.Ref<HTMLDivElement | null>;
  type: BlockType;
  bits?: BitIntResolution;
  /**
   * Integer auto-adapt mode (no `bits`): the width the badge and bit strip show when not editing
   * (see `compactNumberDisplayBits`). Typing still adapts the width, and validation isn't locked.
   */
  displayBits?: BitIntResolution;
  base: number;
  intValue: bigint;
  signed?: boolean;
  /**
   * Integer auto-adapt mode (no `signed`): the sign the value is shown with when not editing (a
   * Number node's stored sign). Typing still adapts the sign, as `displayBits` does the width.
   */
  displaySigned?: boolean;
  locked?: boolean;
  showAnalysis?: boolean;
  showColor?: boolean;
  colorLabel?: string;
  colorPart?: ColorRGBAKey;
  colorValue?: Partial<RGBA>;
  /** The width chip and the bit strip (default: shown) */
  showBits?: boolean;
  /** The base chip (`BASE 16`, `FLOAT 32`; default: hidden) */
  showBase?: boolean;
  /** The sign chip, for integers (default: shown) */
  showSign?: boolean;
  noWrap?: boolean;
  maxNonAutoWidth?: number | string;
  /**
   * An edit: the value, and for integers its sign and width and where it came from (`text`: typed;
   * `bit`: a bit of the strip toggled at the shown width)
   */
  onChange?: (
    value: bigint,
    metadata?: { signed: boolean; bits: BitIntResolution; source: 'text' | 'bit' }
  ) => void;
  /** Makes the sign chip a toggle (as `CompactNumberView`'s): called with the other sign */
  onSignChange?: (signed: boolean) => void;
  /** Makes the base chip a toggle between 10 and 16: called with the other base */
  onBaseChange?: (base: number) => void;
  /**
   * The value isn't one its owner takes (a parameter out of its range): the view is drawn as an
   * invalid edit is. Words never sets it
   */
  invalid?: boolean;
  /**
   * Spin (task 123 fix 3; off when absent, so every other input is as it was): Up/Down while it's
   * typed (Shift: `bigStep`, 8 when not given) and the wheel while it has the focus; nothing is
   * drawn. A step is clamped to `min..max` and sent at once. For an integer with fixed `bits` and
   * `signed` (the Bit Range Selector's start and length)
   */
  spin?: { min: number; max: number; step?: number; bigStep?: number };
  /** A width of its own, in px, instead of the one its bits give (a parameter's row) */
  fixedWidth?: number;
  /**
   * A count of bytes (task 144; off when absent): an integer also reads a size typed with a unit
   * (`1 GiB`, `1.5 MiB`, `20 kB`: size-units.ts), and the pill shows the value in the largest IEC
   * unit that divides it ("1 GiB"). The value is stored as now; the unit isn't
   */
  sizeUnits?: boolean;
  /**
   * With `sizeUnits`: why the text being typed isn't a size (`notWhole`: "1.3 KiB"; `notSize`:
   * "1 G") and that text, or null; so the owner can say it in words beside its range
   */
  onSizeProblem?: (problem: { kind: 'notWhole' | 'notSize'; text: string } | null) => void;
  onWidthWillChange?: (widthDelta: number) => void;
}
