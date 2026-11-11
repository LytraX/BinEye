import i18n from 'i18next';
import { Converter, converterFloatVariant } from '@utils/integer/convert';
import { DecodedFloat, decodeFloat, nanPayload } from '@utils/float/decode';
import { FloatFormat, FloatVariant, floatFormatFor } from '@utils/float/formats';
import { roundToFormat } from '@utils/float/parse';
import { exactTextOf, floatText, powerOfTwoText, roundedFloatText } from '@utils/float/text';
import { nextDown, nextUp, stepTo } from '@utils/float/neighbours';
import { BitsLabel, BitsLabelText } from './bits';

/** One float line of a block: a float converter that applies to the word */
export interface FloatLine {
  variant: FloatVariant;
  format: FloatFormat;
  /** The line's label: `F`, `BF16` or `E5M2` */
  label: string;
}

const LINE_LABELS: Record<FloatVariant, string> = { FLOAT: 'F', BF16: 'BF16', E5M2: 'E5M2' };

/** The float lines of a word of `bits` bits, in the converters' order (formats that apply only) */
export function floatLines(converters: readonly Converter[], bits: number): FloatLine[] {
  const lines: FloatLine[] = [];

  for (const converter of converters) {
    if (converter.type !== 'float') continue;
    const variant = converterFloatVariant(converter);
    const format = floatFormatFor(variant, bits);
    if (format) lines.push({ variant, format, label: LINE_LABELS[variant] });
  }

  return lines;
}

/** The exact decimals in a hover are complete up to this many digits (every binary64 is) */
export const EXACT_HOVER_DIGITS = 800;

/** A number with a real minus sign, as the label strip and the hover texts show them */
function signed(n: number): string {
  return n < 0 ? `−${-n}` : String(n);
}

/** A field's value as `count` binary digits */
function fieldBits(value: bigint, count: number): string {
  return count === 0 ? '' : value.toString(2).padStart(count, '0');
}

/** The significand (1.f or 0.f) as a float of the same format (exponent 0 is in every format) */
function significandPattern(d: DecodedFloat): bigint | null {
  const r = roundToFormat(false, d.significand, 1n << BigInt(d.format.mantissaBits), d.format);
  return r.ok ? r.pattern : null;
}

/** The significand in binary: `1.0110…` or `0.0110…` */
function significandBits(d: DecodedFloat): string {
  const p = d.format.mantissaBits;
  return `${d.class === 'normal' ? 1 : 0}.${fieldBits(d.fraction, p)}`;
}

/** The hover text of the exponent field */
function exponentHint(d: DecodedFloat): string {
  const t = i18n.t.bind(i18n);
  const format = d.format.label;
  const bits = fieldBits(BigInt(d.biasedExponent), d.format.exponentBits);

  switch (d.class) {
    case 'zero':
      return t('tools.words.float.exponentZero', { format, bits });
    case 'subnormal':
      return t('tools.words.float.exponentSubnormal', {
        format,
        bits,
        exponent: signed(d.exponent),
      });
    case 'normal':
      return t('tools.words.float.exponent', {
        format,
        bits,
        biased: d.biasedExponent,
        bias: d.format.bias,
        exponent: signed(d.exponent),
      });
    default:
      return t('tools.words.float.exponentSpecial', { format, bits });
  }
}

/** The hover text of the mantissa field */
function mantissaHint(d: DecodedFloat): string {
  const t = i18n.t.bind(i18n);
  const format = d.format.label;
  const bits = fieldBits(d.fraction, d.format.mantissaBits);

  switch (d.class) {
    case 'infinity':
      return t('tools.words.float.mantissaInfinity', { format, bits });
    case 'nan':
      return t('tools.words.float.mantissaNaN', {
        format,
        bits,
        kind: t(
          d.nanKind === 'quiet'
            ? 'tools.words.float.quietNaN'
            : d.nanKind === 'signaling'
              ? 'tools.words.float.signalingNaN'
              : 'tools.words.float.nan'
        ),
        payload: nanPayload(d).toString(16).toUpperCase(),
      });
    default: {
      const pattern = d.class === 'zero' ? null : significandPattern(d);
      return t('tools.words.float.mantissa', {
        format,
        bits,
        significand: significandBits(d),
        value:
          pattern === null
            ? '0.0'
            : exactTextOf(decodeFloat(pattern, d.format), EXACT_HOVER_DIGITS).text,
      });
    }
  }
}

/**
 * The label strip's values have at most this many significant digits (the size of binary32's
 * `Mantissa 1.6033936`): the float line gives the whole value, the strip a glance
 */
export const LABEL_DIGITS = 8;

/** The mantissa field's text: its significand, rounded with a muted `≈` past LABEL_DIGITS */
function mantissaText(significand: bigint, format: FloatFormat): BitsLabelText {
  const t = roundedFloatText(significand, format, LABEL_DIGITS);

  return t.rounded
    ? [{ text: 'Mantissa ' }, { text: '≈', muted: true }, { text: t.text }]
    : `Mantissa ${t.text}`;
}

/**
 * The label strip of a word read in `format`: sign, exponent and mantissa, each with its value
 * where it fits (`texts`, longest first) and today's name where it doesn't (`label`), and a hover
 * text with the field's bits (made when it shows)
 */
export function floatBitsLabels(format: FloatFormat, pattern: bigint): BitsLabel[] {
  const { bits, exponentBits: E, mantissaBits: p } = format;
  const d = decodeFloat(pattern, format);
  const finite = d.class === 'normal' || d.class === 'subnormal';
  const significand = finite ? significandPattern(d) : null;
  const exponentName = 'Exponent' + (bits > 8 ? ` (${E})` : '');
  const mantissaName = 'Mantissa' + (bits > 8 ? ` (${p})` : '');

  return [
    {
      from: bits - 1,
      bits: 1,
      label: 'S',
      texts: [`S ${d.negative ? '−' : '+'}`],
      hint: () =>
        i18n.t('tools.words.float.sign', {
          format: format.label,
          bit: d.negative ? 1 : 0,
          sign: i18n.t(d.negative ? 'tools.words.float.negative' : 'tools.words.float.positive'),
        }),
      bgcolor: '#d32f2f',
      fgcolor: '#ffffff',
    },
    {
      from: bits - 1 - E,
      bits: E,
      label: exponentName,
      texts: finite ? [`Exponent ${signed(d.exponent)}`, `Exp ${signed(d.exponent)}`] : undefined,
      hint: () => exponentHint(d),
      bgcolor: '#1976d2',
      fgcolor: '#ffffff',
    },
    {
      from: 0,
      bits: p,
      label: mantissaName,
      texts: significand !== null ? [mantissaText(significand, format)] : undefined,
      hint: () => mantissaHint(d),
      bgcolor: '#be5693ff',
      fgcolor: '#ffffff',
    },
  ];
}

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
    ? i18n.t('tools.words.float.exactCut', { value: exact.text, digits: exact.digits })
    : i18n.t('tools.words.float.exact', { value: exact.text });
}

/** A step item's accessible name */
export function floatStepLabel(direction: 'up' | 'down'): string {
  return i18n.t(
    direction === 'up' ? 'tools.words.float.stepUpLabel' : 'tools.words.float.stepDownLabel'
  );
}

/** The hover text of a step item: where one float up (or down) goes, and how far */
export function floatStepTitle(
  format: FloatFormat,
  pattern: bigint,
  direction: 'up' | 'down'
): string {
  const t = i18n.t.bind(i18n);
  const step = stepTo(pattern, format, direction);
  const name = format.label;

  if (step === null) {
    return decodeFloat(pattern, format).class === 'nan'
      ? t('tools.words.float.noStepNaN', { format: name })
      : t('tools.words.float.noStep', {
          format: name,
          direction: t(`tools.words.float.${direction}`),
        });
  }

  if (step === 'infinity') {
    // Into an infinity, or out of one to the largest finite value: where it goes
    const next = direction === 'up' ? nextUp(pattern, format) : nextDown(pattern, format);
    return t('tools.words.float.stepToInfinity', {
      format: name,
      direction: t(`tools.words.float.${direction}`),
      value: next === null ? '' : floatText(next, format).text,
    });
  }

  const text = powerOfTwoText(step.exponent2, format);
  return t(direction === 'up' ? 'tools.words.float.stepUp' : 'tools.words.float.stepDown', {
    format: name,
    step: text,
  });
}
