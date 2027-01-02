/**
 * Fake data's fields: the op's `fields` parameter, JSON text, as the rows its node shows. The
 * engine checks them (fake.cpp) and names the field that is wrong by its id, so what is typed is
 * kept as it is: a number that JSON can't hold exactly, or no number at all, as text.
 */
import { canonicalJson } from '../../../format/bitsmixer/chains';
import { numberedName } from '../../../utils/names';
import { isPlainObject } from '../../../utils/object';
import {
  FAKE_PASSWORD_LENGTH,
  PASSWORD_DEFAULTS,
  readPasswordOptions,
  type PasswordOptions,
} from '../../../utils/password/password';

export const FAKE_FIELDS_VERSION = 1;
export const FAKE_FIELDS_MAX = 64;
const ID_MAX = 0xffffffff;

export const FAKE_KINDS = [
  'row',
  'name',
  'email',
  'company',
  'city',
  'address',
  'country',
  'number',
  'bool',
  'date',
  'words',
  'oneOf',
  'pattern',
  'uuid',
  'ip',
  'password',
] as const;
export type FakeKind = (typeof FAKE_KINDS)[number];

type Setting = string | number | boolean | string[];

const PASSWORD: PasswordOptions = { ...PASSWORD_DEFAULTS, length: FAKE_PASSWORD_LENGTH };

/** What each setting is when it's left out: fake.cpp's own */
const DEFAULTS: Record<FakeKind, Readonly<Record<string, Setting>>> = {
  row: { first: 1, step: 1 },
  name: { part: 'full' },
  email: {},
  company: {},
  city: {},
  address: {},
  country: {},
  number: { from: 0, to: 100, decimals: 0 },
  bool: { percent: 50 },
  date: { from: '2020-01-01', to: '2029-12-31', time: false },
  words: { count: 5 },
  oneOf: { items: [] },
  pattern: { pattern: 'AAA-####' },
  uuid: {},
  ip: { version: 4 },
  password: { ...PASSWORD },
};
const SHARED: Readonly<Record<string, Setting>> = { empty: 0 };

/** A new field's name, before the number that tells it from another */
const NAMES: Record<FakeKind, string> = {
  row: 'row',
  name: 'name',
  email: 'email',
  company: 'company',
  city: 'city',
  address: 'address',
  country: 'country',
  number: 'number',
  bool: 'flag',
  date: 'date',
  words: 'words',
  oneOf: 'choice',
  pattern: 'code',
  uuid: 'uuid',
  ip: 'ip',
  password: 'password',
};

export interface FakeField {
  id: number;
  name: string;
  kind: FakeKind;
  /** Its other members, as they are written */
  settings: Readonly<Record<string, unknown>>;
}

const isKind = (value: unknown): value is FakeKind => FAKE_KINDS.some(kind => kind === value);

/** The fields of the parameter's text, or null when these rows can't show them */
export function readFakeFields(text: string): FakeField[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !isPlainObject(value) ||
    value.fakeVersion !== FAKE_FIELDS_VERSION ||
    !Array.isArray(value.fields)
  )
    return null;
  const ids = new Set<number>();
  const fields: FakeField[] = [];
  for (const item of value.fields) {
    if (!isPlainObject(item)) return null;
    const { id, name, kind, ...settings } = item;
    if (typeof id !== 'number' || ids.has(id) || typeof name !== 'string' || !isKind(kind))
      return null;
    ids.add(id);
    fields.push({ id, name, kind, settings });
  }
  return fields;
}

export function writeFakeFields(fields: readonly FakeField[]): string {
  return canonicalJson({
    fakeVersion: FAKE_FIELDS_VERSION,
    fields: fields.map(({ id, name, kind, settings }) => ({ ...settings, id, name, kind })),
  });
}

/** The kinds whose settings are on a line of their own, under the field's */
const UNDER: ReadonlySet<FakeKind> = new Set(['row', 'number', 'date', 'oneOf', 'pattern']);

/** What the fields take on the node (fake-fields.module.scss), their label and *Add a field* with them */
export function fakeFieldsSize(text: string): { width: number; height: number } {
  const rows = readFakeFields(text) ?? [];
  const list = rows.reduce((sum, { kind }) => sum + (UNDER.has(kind) ? 66 : 34), 0);
  return { width: 458, height: Math.min(408, list) + 48 };
}

const defaultOf = (kind: FakeKind, key: string) => DEFAULTS[kind][key] ?? SHARED[key];

/** A setting, or what it is when it's left out */
export function fakeSetting(field: FakeField, key: string): unknown {
  return field.settings[key] ?? defaultOf(field.kind, key);
}

/** A setting as its field shows it: a list's items a line each */
export function fakeSettingText(field: FakeField, key: string): string {
  const value = fakeSetting(field, key);
  return Array.isArray(value) ? value.join('\n') : String(value);
}

/** A password field's options, those that are left out too */
export const fakePasswordOptions = (field: FakeField): PasswordOptions =>
  readPasswordOptions(field.settings, PASSWORD);

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

/**
 * A number setting's typed text as it is written: a JSON number where that keeps every digit, else
 * the text itself
 */
export function numberSetting(text: string): string | number {
  const typed = text.trim();
  const digits = typed.replace(/\D/g, '').length;
  return NUMBER.test(typed) && digits <= 15 && String(Number(typed)) === typed
    ? Number(typed)
    : typed;
}

/** A list's lines as its items; a line break at the end adds none */
export const itemsSetting = (text: string): string[] => {
  const items = text.split(/\r\n?|\n/);
  while (items.at(-1) === '') items.pop();
  return items;
};

export type FakeFieldEdit =
  | { action: 'add'; kind: FakeKind }
  | { action: 'duplicate' | 'remove'; id: number }
  | { action: 'move'; id: number; index: number }
  | { action: 'name'; id: number; name: string }
  | { action: 'kind'; id: number; kind: FakeKind }
  | { action: 'set'; id: number; key: string; value: Setting };

/** A number no field has: past the largest, so that a new field's values are its own */
function newId(fields: readonly FakeField[]): number {
  const ids = new Set(fields.map(field => field.id));
  let id = Math.max(0, ...ids) + 1;
  if (id > ID_MAX) for (id = 1; ids.has(id); ) id++;
  return id;
}

const inserted = (fields: readonly FakeField[], at: number, field: FakeField) => [
  ...fields.slice(0, at),
  field,
  ...fields.slice(at),
];

/** The fields after an edit: null when it changes nothing or there is no room for one more */
export function editFakeFields(
  fields: readonly FakeField[],
  edit: FakeFieldEdit
): { fields: FakeField[]; selected?: number } | null {
  const names = fields.map(field => field.name);
  const full = fields.length >= FAKE_FIELDS_MAX;
  if (edit.action === 'add') {
    if (full) return null;
    const id = newId(fields);
    const name = numberedName(NAMES[edit.kind], names);
    return { fields: [...fields, { id, name, kind: edit.kind, settings: {} }], selected: id };
  }
  const at = fields.findIndex(field => field.id === edit.id);
  if (at < 0) return null;
  const field = fields[at];
  const others = fields.filter(other => other !== field);
  const replaced = (next: FakeField) => ({
    fields: fields.map(field => (field.id === next.id ? next : field)),
  });
  switch (edit.action) {
    case 'duplicate': {
      if (full) return null;
      const id = newId(fields);
      const copy = { ...field, id, name: numberedName(field.name, names) };
      return { fields: inserted(fields, at + 1, copy), selected: id };
    }
    case 'remove':
      return { fields: others };
    case 'move':
      return edit.index === at
        ? null
        : { fields: inserted(others, edit.index, field), selected: edit.id };
    case 'name':
      return edit.name === field.name ? null : replaced({ ...field, name: edit.name });
    case 'kind': {
      if (edit.kind === field.kind) return null;
      const { empty } = field.settings;
      return replaced({
        ...field,
        kind: edit.kind,
        settings: empty === undefined ? {} : { empty },
      });
    }
    case 'set': {
      const { [edit.key]: _, ...kept } = field.settings;
      const same = canonicalJson(edit.value) === canonicalJson(defaultOf(field.kind, edit.key));
      return replaced({
        ...field,
        settings: same ? kept : { ...kept, [edit.key]: edit.value },
      });
    }
  }
}
