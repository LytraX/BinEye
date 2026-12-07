import type { ReportSlotToken } from '@shared/tools/bitsmixer/projection/report-markdown';
import {
  parseReportOptions,
  readReportView,
  reportChoices as choices,
  reportHeight,
  reportViewField,
  reportViewFields,
  type ReportOption,
} from '@shared/tools/bitsmixer/projection/report-view-options';

function token(key: string, label: string, pattern: RegExp): ReportOption {
  return { key, label, accepts: value => pattern.test(value) };
}

const dimension = /^(?:[1-9]\d{0,3})(?:px|%)?$/;
const options: Record<string, readonly ReportOption[]> = {
  text: [
    choices('as', 'Display as', ['auto', 'text', 'code', 'quote', 'hex']),
    token('lang', 'Code language', /^[\w+-]{1,32}$/),
    reportHeight,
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

export function reportOptions(type: string | undefined, raw: string | undefined) {
  const view = readReportView(raw, type)?.view;
  const base = !type
    ? options.text
    : (options[
        type.startsWith('list<') ? 'list' : type === 'bytes' || type === 'record' ? 'text' : type
      ] ?? []);
  const fields = [reportViewField(type), ...(view ? reportViewFields(view) : base)];
  const { entries, warnings } = parseReportOptions(raw, fields);
  return {
    entries,
    fields,
    warnings: view
      ? warnings.map(warning =>
          warning === 'Unknown option: as' ? 'as is ignored while a view is set' : warning
        )
      : warnings,
  };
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
  const oldView = readReportView(slot.options)?.view;
  const remove = new Set([key]);
  if (key === 'view' && oldView && oldView !== value) {
    for (const field of reportViewFields(oldView)) {
      if (!value || field !== reportHeight) remove.add(field.key);
    }
  }
  const rest = entries.filter(part => !remove.has(part.split('=', 1)[0].trim()));
  if (value) rest.push(`${key}=${value}`);
  return head + (rest.length ? ' | ' + rest.join(', ') : '') + close;
}
