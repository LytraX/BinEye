import i18n from 'i18next';
import { Converter, converterFloatVariant } from '@utils/integer/convert';
import { DecodedFloat, decodeFloat, nanPayload } from '@utils/float/decode';
import { FloatFormat, FloatVariant, floatFormatFor } from '@utils/float/formats';
import { roundToFormat } from '@utils/float/parse';
import { exactTextOf, floatText, powerOfTwoText } from '@utils/float/text';
import { nextDown, nextUp, stepTo } from '@utils/float/neighbours';
import { BitsLabel } from './bits';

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

/** The significand (1.f or 0.f) as a float of the same format: its shortest and exact texts */
function significandTexts(d: DecodedFloat): { shortest: string; exact: string } {
  const r = roundToFormat(false, d.significand, 1n << BigInt(d.format.mantissaBits), d.format);

  if (!r.ok) {
    return { shortest: '', exact: '' };
  }

  return {
    shortest: floatText(r.pattern, d.format).shortest,
    exact: exactTextOf(decodeFloat(r.pattern, d.format), EXACT_HOVER_DIGITS).text,
  };
}

/** The significand in binary: `1.0110…` or `0.0110…` */
function significandBits(d: DecodedFloat): string {
  const p = d.format.mantissaBits;
  return `${d.class === 'normal' ? 1 : 0}.${fieldBits(d.fraction, p)}`;
}

/**
 * The label strip of a word read in `format`: sign, exponent and mantissa, each with its value
 * where it fits (`texts`, longest first) and today's name where it doesn't (`label`), and a hover
 * text with the field's bits
 */
export function floatBitsLabels(format: FloatFormat, pattern: bigint): BitsLabel[] {
  const { bits, exponentBits: E, mantissaBits: p } = format;
  const d = decodeFloat(pattern, format);
  const name = format.label;
  const t = i18n.t.bind(i18n);
  const finite = d.class === 'normal' || d.class === 'subnormal';
  const expBits = fieldBits(BigInt(d.biasedExponent), E);
  const manBits = fieldBits(d.fraction, p);
  const significand = finite ? significandTexts(d) : null;

  let exponentTitle: string;
  switch (d.class) {
    case 'zero':
      exponentTitle = t('tools.words.float.exponentZero', { format: name, bits: expBits });
      break;
    case 'subnormal':
      exponentTitle = t('tools.words.float.exponentSubnormal', {
        format: name,
        bits: expBits,
        exponent: signed(d.exponent),
      });
      break;
    case 'normal':
      exponentTitle = t('tools.words.float.exponent', {
        format: name,
        bits: expBits,
        biased: d.biasedExponent,
        bias: format.bias,
        exponent: signed(d.exponent),
      });
      break;
    default:
      exponentTitle = t('tools.words.float.exponentSpecial', { format: name, bits: expBits });
  }

  let mantissaTitle: string;
  switch (d.class) {
    case 'infinity':
      mantissaTitle = t('tools.words.float.mantissaInfinity', { format: name, bits: manBits });
      break;
    case 'nan':
      mantissaTitle = t('tools.words.float.mantissaNaN', {
        format: name,
        bits: manBits,
        kind: t(
          d.nanKind === 'quiet'
            ? 'tools.words.float.quietNaN'
            : d.nanKind === 'signaling'
              ? 'tools.words.float.signalingNaN'
              : 'tools.words.float.nan'
        ),
        payload: nanPayload(d).toString(16).toUpperCase(),
      });
      break;
    default:
      mantissaTitle = t('tools.words.float.mantissa', {
        format: name,
        bits: manBits,
        significand: significandBits(d),
        value: significand?.exact ?? '0.0',
      });
  }

  const exponentName = 'Exponent' + (bits > 8 ? ` (${E})` : '');
  const mantissaName = 'Mantissa' + (bits > 8 ? ` (${p})` : '');

  return [
    {
      from: bits - 1,
      bits: 1,
      label: 'S',
      texts: [`S ${d.negative ? '−' : '+'}`],
      title: t('tools.words.float.sign', {
        format: name,
        bit: d.negative ? 1 : 0,
        sign: t(d.negative ? 'tools.words.float.negative' : 'tools.words.float.positive'),
      }),
      bgcolor: '#d32f2f',
      fgcolor: '#ffffff',
    },
    {
      from: bits - 1 - E,
      bits: E,
      label: exponentName,
      texts: finite ? [`Exponent ${signed(d.exponent)}`, `Exp ${signed(d.exponent)}`] : undefined,
      title: exponentTitle,
      bgcolor: '#1976d2',
      fgcolor: '#ffffff',
    },
    {
      from: 0,
      bits: p,
      label: mantissaName,
      texts: significand ? [`Mantissa ${significand.shortest}`] : undefined,
      title: mantissaTitle,
      bgcolor: '#be5693ff',
      fgcolor: '#ffffff',
    },
  ];
}

/** The class tag at the end of a float line; normal numbers have none */
export function floatClassTag(d: DecodedFloat): string {
  switch (d.class) {
    case 'subnormal':
      return 'subnormal';
    case 'zero':
      return d.negative ? '−0' : '';
    case 'infinity':
      return d.negative ? '−∞' : '+∞';
    case 'nan':
      return d.nanKind === 'quiet' ? 'qNaN' : d.nanKind === 'signaling' ? 'sNaN' : 'NaN';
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
      value: next === null ? '' : floatText(next, format).shortest,
    });
  }

  const text = powerOfTwoText(step.exponent2, format);
  return t(direction === 'up' ? 'tools.words.float.stepUp' : 'tools.words.float.stepDown', {
    format: name,
    step: text,
  });
}
