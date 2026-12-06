import '@i18n';
import { render, screen, within } from '@testing-library/react';
import {
  FORMAT,
  TRAILER_SCATTERED,
  type RecordItem,
  type RecordTrailer,
} from '@shared/tools/bitsmixer/record/record';
import { COPY_MAX } from './copy';
import { CopyMenu } from './copy-menu';
import { copyRowText, rowHasKey, rowValuePages } from './row-value';

const encode = (text: string) => new TextEncoder().encode(text);
const readFrom = (bytes: Uint8Array) => (offset: number, length: number) =>
  Promise.resolve(bytes.subarray(offset, offset + length));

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
  };
}

const top = ['View full value', 'Copy key', 'Copy value', 'Copy key and value', 'Copy as JSON'];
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
