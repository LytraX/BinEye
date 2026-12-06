import type { ReportSlotToken } from '@shared/tools/bitsmixer/projection/report-markdown';

interface Option {
  key: string;
  label: string;
  choices?: readonly string[];
  accepts: (value: string) => boolean;
}

function choices(key: string, label: string, values: readonly string[]): Option {
  return { key, label, choices: values, accepts: value => values.includes(value) };
}

function token(key: string, label: string, pattern: RegExp): Option {
  return { key, label, accepts: value => pattern.test(value) };
}

const dimension = /^(?:[1-9]\d{0,3})(?:px|%)?$/;
const options: Record<string, readonly Option[]> = {
  text: [
    choices('as', 'Display as', ['auto', 'text', 'code', 'quote', 'hex']),
    token('lang', 'Code language', /^[\w+-]{1,32}$/),
  ],
  image: [
    token('width', 'Width', dimension),
    token('height', 'Height', dimension),
    choices('align', 'Alignment', ['left', 'center', 'right']),
  ],
  number: [
    choices('base', 'Base', ['10', '16', '2']),
    choices('group', 'Group digits', ['on', 'off']),
  ],
  list: [choices('as', 'Display as', ['bullets', 'numbered', 'table'])],
};

export function reportOptions(type: string | undefined): readonly Option[] {
  return options[type === 'bytes' || type === 'record' ? 'text' : (type ?? '')] ?? [];
}

export function readOptions(raw: string | undefined, fields: readonly Option[]) {
  const entries = new Map<string, string>();
  const warnings: string[] = [];
  if (raw !== undefined) {
    for (const part of raw.split(',')) {
      const piece = /^([a-z][a-z0-9_-]*)\s*=\s*([^\s,|{}]+)$/.exec(part.trim());
      if (!piece) {
        warnings.push(
          part.trim() ? `Incomplete option: ${part.trim()}` : 'Enter an option after the separator.'
        );
        continue;
      }
      const [, key, value] = piece;
      const field = fields.find(option => option.key === key);
      if (!field) warnings.push(`Unknown option: ${key}`);
      else if (!field.accepts(value)) warnings.push(`Invalid value for ${key}: ${value}`);
      else entries.set(key, value);
    }
  }
  return { entries, warnings };
}

/** Rewrites just this occurrence and preserves other options as typed, even when incomplete. */
export function writeOption(slot: ReportSlotToken, close: string, key: string, value: string) {
  const head = slot.raw
    .slice(0, slot.raw.length - close.length)
    .split('|', 1)[0]
    .trimEnd();
  const entries =
    slot.options
      ?.split(',')
      .map(part => part.trim())
      .filter(Boolean) ?? [];
  const rest = entries.filter(part => part.split('=', 1)[0].trim() !== key);
  if (value) rest.push(`${key}=${value}`);
  return head + (rest.length ? ' | ' + rest.join(', ') : '') + close;
}
