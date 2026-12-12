import { ColorRGBAKey, RGBA } from '@shared/domain/colors';
import { BitIntResolution, BlockType } from '@shared/domain/blocks';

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
  /** Read an adaptive integer over the full signed and unsigned ranges and preserve its
   * stored reading when the displayed text is confirmed unchanged. */
  fullIntegerEntry?: boolean;
  /** Show the integer's signed value in every base. */
  exactIntegerDisplay?: boolean;
  /** A disclosure rendered beside the readout when its text overflows. */
  clippedAction?: () => React.ReactNode;
  locked?: boolean;
  showAnalysis?: boolean;
  showColor?: boolean;
  colorLabel?: string;
  colorPart?: ColorRGBAKey;
  colorValue?: Partial<RGBA>;
  /** The width chip and the bit strip (default: shown) */
  showBits?: boolean;
  /** A width control in place of the ordinary width label. */
  widthChip?: React.ReactNode;
  /** Keep a focused or open pill control available and wait for fresh bit hover afterward. */
  keepPillOnBitHover?: boolean;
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
  onTyping?: (field: HTMLTextAreaElement, confirm: () => void) => void;
  onChange?: (
    value: bigint,
    metadata?: { signed: boolean; bits: BitIntResolution; source: 'text' | 'bit' }
  ) => void;
  /** Makes the sign chip a toggle (as `CompactNumberView`'s): called with the other sign */
  onSignChange?: (signed: boolean) => void;
  /**
   * Makes the base chip a toggle between 10 and 16: called with the other base. A number typed
   * with a prefix (`0x1F`, `0b1010`, `0o17`) calls it with the prefix's base on commit,
   * so what was typed stays as typed
   */
  onBaseChange?: (base: number) => void;
  /**
   * The value isn't one its owner takes (a parameter out of its range): the view is drawn as an
   * invalid edit is. Words never sets it
   */
  invalid?: boolean;
  /**
   * Spin (off when absent, so every other input is as it was): Up/Down while it's
   * typed (Shift: `bigStep`, 8 when not given) and the wheel while it has the focus; nothing is
   * drawn. A step is clamped to `min..max` and sent at once. For an integer with fixed `bits` and
   * `signed` (the Bit Range Selector's start and length)
   */
  spin?: { min: number; max: number; step?: number; bigStep?: number };
  /** A width of its own, in px, instead of the one its bits give (a parameter's row) */
  fixedWidth?: number;
  /**
   * A count of bytes (off when absent): an integer also reads a size typed with a unit
   * (`1 GiB`, `1.5 MiB`, `20 kB`: size-units.ts), and the pill shows the value in the largest IEC
   * unit that divides it ("1 GiB"). The value is stored as now; the unit isn't
   */
  sizeUnits?: boolean;
  /**
   * Why the text being typed isn't read, and that text, or null; so the owner can say it in words
   * beside its range. With `sizeUnits`, a size's (`notWhole`: "1.3 KiB"; `notSize`: "1 G"); in every
   * integer field, a prefix's (`prefixDigits` "0x1G", with the digit `found`;
   * `prefixEmpty` "0x"; `prefixUnit` "0x10 MiB"), with the prefix's `base`
   */
  onTextProblem?: (problem: TextProblem | null) => void;
  onWidthWillChange?: (widthDelta: number) => void;
}

/** Why a typed integer isn't read: a size's or a prefix's */
export type TextProblemKind =
  | 'notWhole'
  | 'notSize'
  | 'prefixDigits'
  | 'prefixEmpty'
  | 'prefixUnit';

export interface TextProblem {
  kind: TextProblemKind;
  text: string;
  /** A prefix's base (16, 2, 8) */
  base?: number;
  /** The first character that isn't one of its digits (`prefixDigits`) */
  found?: string;
}
