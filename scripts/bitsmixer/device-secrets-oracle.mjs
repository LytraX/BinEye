#!/usr/bin/env node
// The file of the secrets on this device (docs/en/architecture/formats/DEVICE_SECRETS.md) written
// and read outside BinEye: from the page about the format, with Node's own AES, Argon2 and HKDF.
//
//   node scripts/bitsmixer/device-secrets-oracle.mjs            the test files are what this makes
//   node scripts/bitsmixer/device-secrets-oracle.mjs --write    makes them
//   node scripts/bitsmixer/device-secrets-oracle.mjs --read <file> (--password <text> | --key <hex>)
//                                                               a file's secrets, as JSON
//
// Node 24.7 or later, which has Argon2.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src-bin/secrets/tests/files'
);

const argon2 = (password, { memory, passes, lanes, salt }) =>
  crypto.argon2Sync('argon2id', {
    message: Buffer.from(password, 'utf8'),
    nonce: Buffer.from(salt, 'base64'),
    parallelism: lanes,
    tagLength: 32,
    memory,
    passes,
  });

/** `head`: the file's text up to the quote that opens the values */
function seal(key, nonce, head, plain) {
  const aes = crypto.createCipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64'));
  aes.setAAD(Buffer.from(head, 'utf8'));
  return Buffer.concat([aes.update(plain, 'utf8'), aes.final(), aes.getAuthTag()]);
}

function read(text, keyOf) {
  const file = JSON.parse(text);
  const head =
    text.slice(0, text.lastIndexOf('"values"')) +
    text.slice(text.lastIndexOf('"values"')).match(/^"values"\s*:\s*"/)[0];
  const sealed = Buffer.from(file.values, 'base64');
  const aes = crypto.createDecipheriv(
    'aes-256-gcm',
    keyOf(file.key),
    Buffer.from(file.nonce, 'base64')
  );
  aes.setAAD(Buffer.from(head, 'utf8'));
  aes.setAuthTag(sealed.subarray(-16));
  const values = JSON.parse(Buffer.concat([aes.update(sealed.subarray(0, -16)), aes.final()]));
  return file.secrets.map(({ id, name, changed }) => ({ name, changed, value: values[id].value }));
}

const ID = '00112233445566778899aabbccddeeff';
const ONE = 'a0000000000000000000000000000001';
const TWO = 'b0000000000000000000000000000002';
const NONCE = Buffer.from('nonce for 12').toString('base64');
const SECRETS = [
  { id: ONE, name: 'API_KEY', changed: 1_798_740_000_000 },
  { id: TWO, name: '_other2', changed: 0 },
];
const PLAIN = `{ "${ONE}": { "value": "blue-kettle-42" }, "${TWO}": {"value":"\\"\\u03ba\\ud83d\\ude00\\n\\\\/"} }`;

const text = (json, key, plain) => {
  const head = `${JSON.stringify(json, null, 1).replace(/\n}$/, '')},\n "values": "`;
  return `${head}${seal(key, json.nonce, head, plain).toString('base64')}"}`;
};

const passwordKey = (memory, passes, lanes, salt) => ({
  by: 'password',
  derivation: 'argon2id',
  memory,
  passes,
  lanes,
  salt: Buffer.from(salt).toString('base64'),
});
const file = (key, secrets = SECRETS) => ({ version: 1, id: ID, key, secrets, nonce: NONCE });

const usual = passwordKey(65536, 3, 4, 'sixteen bytes ..');
const small = passwordKey(64, 1, 2, 'salt of eighteen b');
const portalKey = Buffer.from(
  crypto.hkdfSync('sha256', Buffer.alloc(64, 'the portal’s own secret '), ID, 'BinEye secrets', 32)
);

const made = {
  'password.secrets': text(file(usual), argon2('blue kettlé 42', usual), PLAIN),
  'small.secrets': text(file(small), argon2('pw', small), PLAIN),
  'portal.secrets': text(file({ by: 'system', system: 'portal' }), portalKey, PLAIN),
  'empty.secrets': text(file({ by: 'system', system: 'portal' }, []), portalKey, '{}'),
  // What a later version could add, in each place where it can
  'more.secrets': text(
    {
      ...file({ by: 'system', system: 'portal' }, [{ ...SECRETS[0], note: ['a', { b: 1.5e3 }] }]),
      order: { by: 'name' },
      nonce: NONCE,
    },
    portalKey,
    `{"${ONE}":{"hosts":["https://api.example.com"],"value":"blue-kettle-42","n":12345678901234567890}}`
  ),
};

const args = process.argv.slice(2);
const option = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
if (args.includes('--read')) {
  const [password, key] = [option('--password'), option('--key')];
  const keyOf = kept => (key ? Buffer.from(key, 'hex') : argon2(password, kept));
  console.log(JSON.stringify(read(fs.readFileSync(option('--read'), 'utf8'), keyOf)));
} else {
  for (const [name, content] of Object.entries(made)) {
    const at = path.join(FILES, name);
    if (args.includes('--write')) fs.writeFileSync(at, content);
    else assert.equal(fs.readFileSync(at, 'utf8'), content, name);
  }
}
