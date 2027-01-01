import '@shared/i18n/init';
import {
  editFakeFields,
  FAKE_FIELDS_MAX,
  FAKE_KINDS,
  fakeSettingText,
  itemsSetting,
  numberSetting,
  readFakeFields,
  writeFakeFields,
  type FakeField,
  type FakeFieldEdit,
} from './fake-fields';
import { specOf } from '../ops';

const stored = specOf('generate.fake.data')?.params.find(p => p.id === 'fields')?.default;
const DEFAULT = typeof stored === 'string' ? stored : '';
const field = (id: number, name: string, settings = {}): FakeField => ({
  id,
  name,
  kind: 'number',
  settings,
});
const edited = (fields: FakeField[], edit: FakeFieldEdit) =>
  editFakeFields(fields, edit)?.fields ?? null;

describe("Fake data's fields", () => {
  test("the op's own fields are written as they were read", () => {
    expect(writeFakeFields(readFakeFields(DEFAULT) ?? [])).toBe(DEFAULT);
  });

  test('what these rows can not show is left as text', () => {
    for (const text of [
      '',
      '[]',
      '{"fakeVersion":2,"fields":[]}',
      '{"fakeVersion":1}',
      '{"fakeVersion":1,"fields":[{"id":1,"name":"a","kind":"phone"}]}',
      '{"fakeVersion":1,"fields":[{"id":1,"name":"a","kind":"uuid"},{"id":1,"name":"b","kind":"ip"}]}',
    ])
      expect(readFakeFields(text)).toBeNull();
    expect(readFakeFields('{"fakeVersion":1,"fields":[]}')).toEqual([]);
  });

  test('a setting this row does not show stays', () => {
    const text = '{"fakeVersion":1,"fields":[{"id":1,"kind":"uuid","later":[1],"name":"a"}]}';
    expect(writeFakeFields(readFakeFields(text) ?? [])).toBe(text);
  });

  test('a new field has a free name and an id of its own', () => {
    let fields: FakeField[] = [];
    for (let i = 0; i < 3; i++) fields = edited(fields, { action: 'add', kind: 'city' }) ?? [];
    expect(fields.map(f => `${f.id} ${f.name}`)).toEqual(['1 city', '2 city 2', '3 city 3']);
    expect(
      edited([field(0xffffffff, 'a'), field(1, 'b')], { action: 'add', kind: 'ip' })?.[2].id
    ).toBe(2);
  });

  test('every kind has a name and its default settings', () => {
    for (const kind of FAKE_KINDS) {
      const [made] = edited([], { action: 'add', kind }) ?? [];
      expect(made).toEqual({ id: 1, name: expect.stringMatching(/^[a-z]+$/), kind, settings: {} });
      expect(fakeSettingText(made, 'empty')).toBe('0');
    }
  });

  test('an id stays with its field when it is moved, renamed or gets another kind', () => {
    const fields = [field(4, 'a'), field(7, 'b', { to: 9, empty: 5 }), field(9, 'c')];
    const ids = (next: FakeField[] | null) => next?.map(f => f.id);
    expect(ids(edited(fields, { action: 'move', id: 9, index: 0 }))).toEqual([9, 4, 7]);
    expect(ids(edited(fields, { action: 'move', id: 4, index: 2 }))).toEqual([7, 9, 4]);
    expect(edited(fields, { action: 'move', id: 4, index: 0 })).toBeNull();
    expect(edited(fields, { action: 'name', id: 7, name: 'x' })?.[1]).toEqual({
      ...fields[1],
      name: 'x',
    });
    // Only what every kind has goes with it
    expect(edited(fields, { action: 'kind', id: 7, kind: 'uuid' })?.[1]).toEqual({
      id: 7,
      name: 'b',
      kind: 'uuid',
      settings: { empty: 5 },
    });
  });

  test('a copy stands under its field, with its settings', () => {
    const next = editFakeFields([field(1, 'a', { to: 5 }), field(2, 'b')], {
      action: 'duplicate',
      id: 1,
    });
    expect(next).toEqual({
      fields: [field(1, 'a', { to: 5 }), field(3, 'a 2', { to: 5 }), field(2, 'b')],
      selected: 3,
    });
  });

  test('there is no room for a field more than the most', () => {
    const fields = Array.from({ length: FAKE_FIELDS_MAX }, (_, i) => field(i + 1, `f${i}`));
    expect(edited(fields, { action: 'add', kind: 'ip' })).toBeNull();
    expect(edited(fields, { action: 'duplicate', id: 3 })).toBeNull();
    expect(edited(fields, { action: 'remove', id: 3 })).toHaveLength(FAKE_FIELDS_MAX - 1);
  });

  test('a setting at its default is not written', () => {
    const fields = [field(1, 'a', { to: 5 })];
    expect(edited(fields, { action: 'set', id: 1, key: 'to', value: 100 })?.[0].settings).toEqual(
      {}
    );
    expect(edited(fields, { action: 'set', id: 1, key: 'from', value: -1 })?.[0].settings).toEqual({
      from: -1,
      to: 5,
    });
  });

  test('a number that JSON would change stays text', () => {
    expect(['5', ' 5 ', '-1.5', '0.001'].map(numberSetting)).toEqual([5, 5, -1.5, 0.001]);
    const kept = [
      '9.90',
      '1234567890123456',
      '0.1234567890123456',
      '1e3',
      'abc',
      '',
      '-0',
      '0.0000001',
    ];
    expect(kept.map(numberSetting)).toEqual(kept);
  });

  test('the list takes a line each, and no empty last one', () => {
    expect(itemsSetting('a\r\nb\n\nc\n\n')).toEqual(['a', 'b', '', 'c']);
    expect(itemsSetting('')).toEqual([]);
  });
});
