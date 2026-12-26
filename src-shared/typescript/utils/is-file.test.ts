import { isBlob, isFile } from './is-file';

it('knows a file of another window, and what is none', () => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const other = frame.contentWindow as Window & typeof globalThis;
  const theirs = new other.File(['x'], 'a.bin');
  expect(theirs instanceof File).toBe(false);
  for (const file of [theirs, new File(['x'], 'a.bin')])
    expect([isFile(file), isBlob(file)]).toEqual([true, true]);
  for (const blob of [new other.Blob(['x']), new Blob(['x'])])
    expect([isFile(blob), isBlob(blob)]).toEqual([false, true]);
  for (const none of [null, 'C:\\a.bin', { path: '/a.bin', name: 'a.bin' }])
    expect([isFile(none), isBlob(none)]).toEqual([false, false]);
});
