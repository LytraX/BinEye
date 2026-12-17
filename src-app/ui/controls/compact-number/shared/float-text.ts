/**
 * A float's texts that the compact number view shares with Words' bits sheet (bitnum's
 * float-view.ts uses them too): the class tag and the exact decimal of the hover.
 */
import i18n from 'i18next';
import { DecodedFloat } from '@shared/utils/float/decode';
import { exactTextOf } from '@shared/utils/float/text';

/** The exact decimals in a hover are complete up to this many digits (every binary64 is) */
export const EXACT_HOVER_DIGITS = 800;

/**
 * The class tag at the end of a float line, where it says what the value doesn't: `subnormal`,
 * `qNaN` and `sNaN`. Normal numbers, zeros, infinities and the 8-bit formats' one kind of NaN have
 * none (the value already says `-0.0`, `Infinity`, `NaN`)
 */
export function floatClassTag(d: DecodedFloat): string {
  switch (d.class) {
    case 'subnormal':
      return 'subnormal';
    case 'nan':
      return d.nanKind === 'quiet' ? 'qNaN' : d.nanKind === 'signaling' ? 'sNaN' : '';
    default:
      return '';
  }
}

/** A float's exact decimal for a hover: complete up to EXACT_HOVER_DIGITS digits */
export function exactHoverText(d: DecodedFloat): string {
  const exact = exactTextOf(d, EXACT_HOVER_DIGITS);

  return exact.truncated
    ? i18n.t('controls.float.exactCut', { value: exact.text, digits: exact.digits })
    : i18n.t('controls.float.exact', { value: exact.text });
}
