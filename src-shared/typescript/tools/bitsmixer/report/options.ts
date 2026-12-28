import i18n from 'i18next';
import type { ReportSlotToken } from '@shared/tools/bitsmixer/projection/report-markdown';
import {
  parseReportOptions,
  readReportView,
  reportChoices as choices,
  reportHeight,
  reportViewField,
  reportViewFields,
  type ReportOption,
  type ReportOptionKey,
  type ReportOptionWarning,
} from '@shared/tools/bitsmixer/projection/report-view-options';

function token(key: ReportOptionKey, pattern: RegExp): ReportOption {
  return { key, accepts: value => pattern.test(value) };
}

const dimension = /^(?:[1-9]\d{0,3})(?:px|%)?$/;
const options: Record<string, readonly ReportOption[]> = {
  text: [
    choices('as', ['auto', 'text', 'code', 'quote', 'hex']),
    token('lang', /^[\w+-]{1,32}$/),
    reportHeight,
  ],
  image: [
    token('width', dimension),
    token('height', dimension),
    choices('align', ['left', 'center', 'right']),
  ],
  number: [choices('base', ['10', '16', '2']), choices('group', ['on', 'off'])],
  list: [choices('as', ['bullets', 'numbered', 'table'])],
};

/** A warning in words */
export function reportWarningText({ code, values }: ReportOptionWarning): string {
  return i18n.t(`tools.bitsmixer.nodes.report.warnings.${code}`, values);
}

export function reportOptions(type: string | undefined, raw: string | undefined) {
  const view = readReportView(raw, type)?.view;
  const base = !type
    ? options.text
    : (options[
        type.startsWith('list<') ? 'list' : type === 'bytes' || type === 'record' ? 'text' : type
      ] ?? []);
  const fields = [reportViewField(type), ...(view ? reportViewFields(view, type) : base)];
  const { entries, warnings } = parseReportOptions(raw, fields);
  // What the view has no use for with this value stays for another one
  const kept: readonly string[] = view ? reportViewFields(view).map(field => field.key) : [];
  return {
    entries,
    fields,
    warnings: view
      ? warnings
          .filter(({ code, values }) => code !== 'unknown' || !kept.includes(values.option ?? ''))
          .map(
            (warning): ReportOptionWarning =>
              warning.code === 'unknown' && warning.values.option === 'as'
                ? { ...warning, code: 'ignored' }
                : warning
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
