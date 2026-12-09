import '@i18n';
import { render, screen, within } from '@testing-library/react';
import {
  FLAG,
  FORMAT,
  TRAILER_SCATTERED,
  type RecordItem,
  type RecordTrailer,
} from '@shared/tools/bitsmixer/record/record';
import { COPY_MAX, itemValueText } from './copy';
import { CopyMenu } from './copy-menu';
import {
  combinedCopyTooLarge,
  copyRowText,
  guardRowRead,
  rowHasKey,
  rowValuePages,
} from './row-value';
import scalarVectors from '@shared/tools/bitsmixer/record/scalar-text-vectors.json';
import xmlVectors from '@shared/tools/bitsmixer/record/xml-text-vectors.json';
import htmlVectors from '@shared/tools/bitsmixer/record/html-text-vectors.json';

const encode = (text: string) => new TextEncoder().encode(text);
const readFrom = (bytes: Uint8Array) => (offset: number, length: number) =>
  Promise.resolve(bytes.subarray(offset, offset + length));

it('rejects a row offset whose source changed before or during a request', async () => {
  let current = false;
  const read = jest.fn(() => {
    current = false;
    return Promise.resolve(encode('new value'));
  });
  const guarded = guardRowRead(read, () => current);
  await expect(guarded(17, 9)).rejects.toMatchObject({ problem: 'changed' });
  expect(read).not.toHaveBeenCalled();
  current = true;
  await expect(guarded(17, 9)).rejects.toMatchObject({ problem: 'changed' });
  expect(read).toHaveBeenCalledTimes(1);
});

it('preflights the combined size from a known key and unescaped string length', () => {
  const key = encode('"name"');
  const row = item(new Uint8Array(0), {
    keyLength: key.length,
    offset: key.length,
    length: COPY_MAX - 2,
  });
  const bytes = (offset: number) => (offset === 0 ? key : undefined);
  expect(combinedCopyTooLarge(row, trailer(), bytes)).toBe(true);
  expect(combinedCopyTooLarge({ ...row, flags: FLAG.valueEscapes }, trailer(), bytes)).toBe(false);
});

function item(bytes: Uint8Array, fields: Partial<RecordItem> = {}): RecordItem {
  return {
    kind: 'string',
    flags: 0,
    style: 0,
    format: FORMAT.json,
    offset: 0,
    length: bytes.length,
    count: 0,
    first: 0,
    keyDelta: 0,
    keyLength: 0,
    keyOffset: 0,
    attrs: 0,
    ...fields,
  };
}

function trailer(format: number = FORMAT.json, flags = 0): RecordTrailer {
  return {
    format,
    flags,
    documents: 1,
    itemCount: 1,
    root: 0,
    itemsOffset: 0,
    maxDepth: 1,
    declared: null,
    dialect: 0,
    comments: 0,
    version: 3,
    htmlErrors: 0,
    namesAt: 0,
    tablesAt: 0,
    tables: 0,
  };
}

const top = ['View full value', 'Copy key', 'Copy value', 'Copy key and value', 'Copy as JSON'];

describe.each([
  [FORMAT.yaml, scalarVectors.yaml.map(c => ({ ...c, count: c.indent ?? 0 }))],
  [FORMAT.toml, scalarVectors.toml],
  [FORMAT.xml, xmlVectors.cases],
  [FORMAT.html, htmlVectors.cases.filter(c => !('name' in c) || !c.name)],
] as const)('paged scalar format %i', (format, vectors) => {
  it.each(vectors.map(c => [c.raw.slice(0, 40), c] as const))(
    'matches Copy value for %s',
    async (_, c) => {
      const raw = encode(c.raw);
      const row = item(raw, {
        format,
        style: c.style,
        kind: 'kind' in c ? (c.kind as RecordItem['kind']) : 'string',
        count: 'count' in c ? c.count : 0,
        flags: 'flags' in c ? c.flags : 0,
      });
      const expected = itemValueText(row, raw);
      for (const window of [1, 3, 7]) {
        const actual = [];
        for await (const part of rowValuePages(readFrom(raw), trailer(format), row, window))
          actual.push(part.text);
        expect(actual.join('')).toBe(expected);
      }
    }
  );
});
it.each([
  ['member', { keyLength: 4 }, top],
  ['array item', {}, ['View full value', 'Copy value', 'Copy as JSON']],
  [
    'markup element',
    { kind: 'element', format: FORMAT.xml, keyLength: 4 },
    ['View full value', 'Copy name', 'Copy value', 'Copy key and value', 'Copy as written'],
  ],
  ['built record member', { format: FORMAT.plist, keyLength: 4 }, top],
] as const)('presents the actions for a %s in order', (_, fields, labels) => {
  const row = item(encode(''), fields);
  const markup = row.format === FORMAT.xml;
  render(
    <CopyMenu
      at={{ x: 10, y: 10 }}
      hasKey={rowHasKey(row)}
      xml={markup}
      asWritten={markup}
      onView={jest.fn()}
      onPick={jest.fn()}
      onClose={jest.fn()}
    />
  );
  const entries = within(screen.getByRole('menu')).getAllByRole('menuitem');
  expect(entries.map(entry => entry.textContent)).toEqual([
    ...labels,
    markup ? 'Copy XPath' : 'Copy path',
  ]);
});

it('copies a decoded key, one newline and the full typed value', async () => {
  const key = encode(JSON.stringify('long key ♥'));
  const value = encode(JSON.stringify('line 1\r\nline 2\nline 3'));
  const raw = Uint8Array.from([...key, ...value]);
  const row = item(value, { offset: key.length, keyLength: key.length });
  await expect(copyRowText(readFrom(raw), trailer(), row, 'keyValue')).resolves.toBe(
    'long key ♥\nline 1\r\nline 2\nline 3'
  );
});

it('counts UTF-8 bytes and the newline in the combined limit', async () => {
  const key = encode('"é"');
  const bytes = new Uint8Array(COPY_MAX + key.length);
  bytes.set(key);
  bytes.fill(48, key.length);
  const row = item(bytes, {
    kind: 'number',
    offset: key.length,
    keyLength: key.length,
    length: COPY_MAX - 3,
  });
  await expect(copyRowText(readFrom(bytes), trailer(), row, 'keyValue')).resolves.toHaveLength(
    COPY_MAX - 1
  );
  await expect(
    copyRowText(readFrom(bytes), trailer(), { ...row, length: row.length + 1 }, 'keyValue')
  ).rejects.toMatchObject({ problem: 'tooLarge' });
});

it('explains a combined result over the limit without disabling the individual copies', () => {
  render(
    <CopyMenu
      at={{ x: 10, y: 10 }}
      hasKey
      keyValueTooLarge
      onView={jest.fn()}
      onPick={jest.fn()}
      onClose={jest.fn()}
    />
  );
  const reason = screen.getByRole('menuitem', { name: /Copy key and value/ });
  expect(reason).toHaveAttribute('aria-disabled', 'true');
  expect(reason).toHaveTextContent('Too large to copy: more than 16 MiB');
  expect(screen.getByRole('menuitem', { name: 'Copy key' })).not.toHaveAttribute(
    'aria-disabled',
    'true'
  );
  expect(screen.getByRole('menuitem', { name: 'Copy value' })).not.toHaveAttribute(
    'aria-disabled',
    'true'
  );
});

it.each([5, 7, 17, 64 * 1024])(
  'pages strings to the end using windows of %s bytes',
  async pageSize => {
    const expected = 'line 😀 \\ " \n end '.repeat(pageSize >= 100 ? 64 * 1024 : 32) + 'TAIL';
    const raw = encode(JSON.stringify(expected).replace(/😀/g, '\\ud83d\\ude00') + 'outside');
    const read = jest.fn(readFrom(raw));
    const result = [];
    for await (const page of rowValuePages(
      read,
      trailer(),
      item(raw, { length: raw.length - 7 }),
      pageSize
    )) {
      result.push(page.text);
    }
    expect(result.length).toBeGreaterThan(1);
    expect(result.join('')).toBe(expected);
    expect(Math.max(...read.mock.calls.map(([, n]) => n))).toBeLessThanOrEqual(pageSize);
  }
);

it('reads source containers and generated JSON for a built container', async () => {
  const raw = encode('{"example": 42}');
  const source = item(raw, { kind: 'object' });
  const result = [];
  for await (const page of rowValuePages(readFrom(raw), trailer(), source, 5))
    result.push(page.text);
  expect(result.join('')).toBe('{"example": 42}');
  const built = rowValuePages(jest.fn(), trailer(FORMAT.plist, TRAILER_SCATTERED), {
    ...source,
    format: FORMAT.plist,
    count: 0,
  });
  await expect(built.next()).resolves.toEqual({ value: { text: '{}', last: true }, done: false });
});

it('emits an overlong unfinished markup reference as literal text before reading further', async () => {
  const candidate = '&#' + '0'.repeat(145) + '65;';
  const raw = encode(candidate);
  const read = jest.fn(readFrom(raw));
  const pages = rowValuePages(
    read,
    trailer(FORMAT.html),
    item(raw, { format: FORMAT.html, kind: 'text' }),
    16
  );
  const first = await pages.next();
  expect(first.value).toEqual({ text: candidate.slice(0, 48), last: false });
  expect(read).toHaveBeenCalledTimes(3);
  let actual = first.value?.text;
  for await (const page of pages) actual += page.text;
  expect(actual).toBe(candidate);
});
