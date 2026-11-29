/**
 * The Repeat popover's *Size limit*: a size in bytes read from what's typed and
 * shown back in the form it was typed in. Pure.
 *
 * - **Read:** plain digits (`65536`, separators allowed), hex with `0x` (`0x4000000`), or a number
 *   with a binary unit (`64 MiB`, `1.5 GiB`; `K`, `KB`, `M`, `MB`, `G`, `GB` read as the binary
 *   ones; any case). A decimal in front of a unit gives whole bytes (rounded); bytes themselves
 *   (`B`) take no decimal.
 * - **Shown:** hex stays hex, digits stay digits, a unit stays that unit while the size is at least
 *   one of it (below, the largest unit it fills). Up to three decimals; the hover has the exact
 *   bytes. A size with no form (*Run with 10×*) is shown in the largest unit it fills.
 * - **A step** doubles or halves (a big step: 1024 times), since a byte means nothing here.
 */
import type { StepTo } from '@ui/controls/number-field/number-field';
import {
  SIZE_UNITS,
  type SizeForm,
  type SizeUnit,
} from '@shared/tools/bitsmixer/projection/repeat-form';

/** Each unit's bytes */
const UNIT_BYTES: Record<SizeUnit, number> = {
  B: 1,
  KiB: 2 ** 10,
  MiB: 2 ** 20,
  GiB: 2 ** 30,
  TiB: 2 ** 40,
  PiB: 2 ** 50,
};

/** A unit as typed (lower case, no spaces) to its unit */
const UNIT_OF: Record<string, SizeUnit> = {
  b: 'B',
  k: 'KiB',
  kb: 'KiB',
  kib: 'KiB',
  m: 'MiB',
  mb: 'MiB',
  mib: 'MiB',
  g: 'GiB',
  gb: 'GiB',
  gib: 'GiB',
  t: 'TiB',
  tb: 'TiB',
  tib: 'TiB',
  p: 'PiB',
  pb: 'PiB',
  pib: 'PiB',
};

/** A size typed: its bytes and the form to show it in, or null when it isn't one */
export function parseSize(text: string): { bytes: number; form: SizeForm } | null {
  const t = text.trim();
  const hex = /^0x([0-9a-f_]+)$/i.exec(t);
  if (hex) {
    const digits = hex[1].replace(/_/g, '');
    if (!digits) return null;
    const bytes = parseInt(digits, 16);
    return Number.isSafeInteger(bytes) ? { bytes, form: 'hex' } : null;
  }
  if (/^\d[\d,_ ]*$/.test(t)) {
    const bytes = Number(t.replace(/[,_ ]/g, ''));
    return Number.isSafeInteger(bytes) ? { bytes, form: 'dec' } : null;
  }
  const m = /^(\d+(?:\.\d+)?)\s*([a-z]+)$/i.exec(t);
  if (!m) return null;
  const unit = UNIT_OF[m[2].toLowerCase()];
  if (!unit || (unit === 'B' && m[1].includes('.'))) return null;
  const bytes = Math.round(Number(m[1]) * UNIT_BYTES[unit]);
  return Number.isSafeInteger(bytes) ? { bytes, form: unit } : null;
}

/** The largest unit a size fills (bytes below 1 KiB) */
export function unitFor(bytes: number): SizeUnit {
  for (let i = SIZE_UNITS.length - 1; i > 0; i--) {
    if (bytes >= UNIT_BYTES[SIZE_UNITS[i]]) return SIZE_UNITS[i];
  }
  return 'B';
}

/** A size in a unit: up to three decimals, none trailing */
function inUnit(bytes: number, unit: SizeUnit): string {
  return `${Number((bytes / UNIT_BYTES[unit]).toFixed(3))} ${unit}`;
}

/** A size shown in its form (a unit while it fills one of it); with no form, its largest unit */
export function formatSize(bytes: number, form?: SizeForm): string {
  if (form === 'hex') return `0x${bytes.toString(16)}`;
  if (form === 'dec') return String(bytes);
  const unit = form && bytes >= UNIT_BYTES[form] ? form : unitFor(bytes);
  return inUnit(bytes, unit);
}

/** The exact bytes, grouped by thousands (the hover) */
export function groupedBytes(bytes: number): string {
  return String(bytes).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** A step doubles or halves; a big one multiplies or divides by 1024 */
export const doubleStep: StepTo = (from, dir, big) => {
  const f = big ? 1024 : 2;
  return dir > 0 ? from * f : Math.floor(from / f);
};
