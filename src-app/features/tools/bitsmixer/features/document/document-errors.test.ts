/** The words for what the desktop's host answers to a save. */
import '@i18n';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { errorOfReply } from '@shared/tools/bitsmixer/client/errors';
import { docErrorText } from './document-errors';

const host = readFileSync(
  path.join(__dirname, '../../../../../../src-bin/bitsmixer/EngineHost.cpp'),
  'utf8'
);
// The codes by their literals: some are chosen between two before the call that answers them
const codes = new Set(
  [
    ...host.matchAll(
      /"((?:save|being)-[a-z-]+|open-failed|not-approved|disk-full|(?:file|folder)-read-only)"/g
    ),
  ].map(m => m[1])
);

it('has words of its own for every code the desktop answers to a save', () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  expect([...codes]).toEqual(
    expect.arrayContaining([
      'save-destination',
      'save-file-open',
      'save-folder',
      'save-folder-gone',
      'file-read-only',
      'folder-read-only',
      'disk-full',
      'being-written',
      'being-read',
    ])
  );
  const said = new Map<string, string>();
  for (const code of codes) {
    const error = errorOfReply({ ok: false, error: { code, message: 'the host’s own' } });
    expect([code, error?.code]).toEqual([code, 'refused']);
    said.set(code, docErrorText(error));
  }
  expect(new Set(said.values()).size).toBe(codes.size);
  const general = ['refused', 'engine-gone', 'transport'].map(code =>
    docErrorText(
      errorOfReply({ ok: false, error: { code: code === 'transport' ? 'no such code' : code } })
    )
  );
  expect([...said].filter(([, words]) => general.includes(words))).toEqual([]);
});
