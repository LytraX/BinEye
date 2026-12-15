import type { BmParam } from '../client/types';
import type { OpParam, OpSpec } from '../op-spec';

/** The default value of each parameter: the spec's `default`, else the first value or zero */
export function defaultParams(spec: OpSpec): Record<string, BmParam> {
  const out: Record<string, BmParam> = {};
  for (const p of spec.params) out[p.id] = defaultParam(p);
  return out;
}

export function defaultParam(p: OpParam): BmParam {
  if (p.default !== undefined) return p.default as BmParam;
  switch (p.type) {
    case 'enum':
      return p.values?.[0] ?? '';
    case 'bool':
      return false;
    case 'int':
    case 'number':
      return p.min ?? 0;
    case 'bytes':
      return { hex: '' };
    default:
      return '';
  }
}

/** Whether a value is the parameter's default; a bytes one's is compared by its hex */
export function isDefaultValue(p: OpParam, value: unknown): boolean {
  const usual = defaultParam(p);
  const hex = hexOf(value);
  return hex === null ? value === usual : hex === hexOf(usual);
}

const hexOf = (value: unknown): string | null =>
  typeof value === 'object' && value !== null && 'hex' in value
    ? String(value.hex).toLowerCase()
    : null;
