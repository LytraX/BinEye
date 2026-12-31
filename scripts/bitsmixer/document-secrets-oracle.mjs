#!/usr/bin/env node
// The secrets that a document keeps with a password (docs/en/architecture/formats/DOCUMENT_SECRETS.md)
// written and read outside BinEye: from the page about the format, with Node's own AES, Argon2 and HKDF.
//
//   node scripts/bitsmixer/document-secrets-oracle.mjs            the test file is what this makes
//   node scripts/bitsmixer/document-secrets-oracle.mjs --write    makes it
//   node scripts/bitsmixer/document-secrets-oracle.mjs --read <file> --password <text>
//                                        the secrets of a manifest.json, or of its `secrets` alone
//   node scripts/bitsmixer/document-secrets-oracle.mjs --make <values.json> --password <text>
//                                        a new `secrets` of { "NAME": "value" }
//
// Node 24.7 or later, which has Argon2.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VECTORS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src-shared/cpp/bitsmixer/tests/document-secrets-vectors.json'
);

const base64 = bytes => Buffer.from(bytes).toString('base64');
const bytes = text => Buffer.from(text, 'base64');

/** RFC 8785: a name's order is that of its UTF-16 units, which is how JavaScript sorts */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join()}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const members = Object.keys(value)
    .sort()
    .map(name => `${JSON.stringify(name)}:${canonical(value[name])}`);
  return `{${members.join()}}`;
}

/** The key of the values, and the check beside the salt */
function keysOf(password, { memory, passes, lanes, salt }) {
  const made = crypto.argon2Sync('argon2id', {
    message: Buffer.from(password, 'utf8'),
    nonce: bytes(salt),
    parallelism: lanes,
    tagLength: 32,
    memory,
    passes,
  });
  const derive = (info, length) =>
    Buffer.from(crypto.hkdfSync('sha256', made, bytes(salt), info, length));
  return {
    values: derive('BinEye document secrets: values', 32),
    check: derive('BinEye document secrets: check', 32).subarray(0, 16),
  };
}

function associated(block) {
  const readable = { ...block };
  delete readable.values;
  return Buffer.from(canonical(readable), 'utf8');
}

/** `readable`: the block without its `key.check` and its `values`; `plain`: the text inside */
function seal(password, readable, plain) {
  const keys = keysOf(password, readable.key);
  const block = { ...readable, key: { ...readable.key, check: base64(keys.check) } };
  const aes = crypto.createCipheriv('aes-256-gcm', keys.values, bytes(block.nonce));
  aes.setAAD(associated(block));
  const sealed = Buffer.concat([aes.update(plain, 'utf8'), aes.final(), aes.getAuthTag()]);
  return { ...block, values: base64(sealed) };
}

function open(password, block) {
  const keys = keysOf(password, block.key);
  if (base64(keys.check) !== block.key.check) throw new Error('a wrong password');
  const sealed = bytes(block.values);
  const aes = crypto.createDecipheriv('aes-256-gcm', keys.values, bytes(block.nonce));
  aes.setAAD(associated(block));
  aes.setAuthTag(sealed.subarray(-16));
  const values = JSON.parse(Buffer.concat([aes.update(sealed.subarray(0, -16)), aes.final()]));
  return Object.fromEntries(block.names.map(name => [name, values[name].value]));
}

const keyWith = (memory, passes, lanes, salt) => ({
  derivation: 'argon2id',
  ...{ memory, passes, lanes },
  salt: base64(salt),
});
const usual = salt => keyWith(65536, 3, 4, salt);
const small = keyWith(64, 1, 2, 'salt of eighteen b');
const nonce = base64('nonce for 12');
const readable = (key, names) => ({ version: 1, key, names, nonce });
const plainOf = values => {
  const text = JSON.stringify(
    Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }]))
  );
  return text.padEnd(Math.ceil(Buffer.byteLength(text) / 256) * 256);
};

const VALUES = { API_KEY: 'blue-kettle-42', _other2: '"κ😀\n\\/' };
const NAMES = Object.keys(VALUES);

function vectors() {
  const small1 = names => readable(small, names);
  const opens = [
    ['as BinEye writes it', 'blue kettlé 42', readable(usual('sixteen bytes ..'), NAMES), VALUES],
    ['the least settings', 'pw', small1(NAMES), VALUES],
    ['no secret', 'pw', small1([]), {}],
  ].map(([name, password, of, values]) => ({
    ...{ name, password },
    block: seal(password, of, plainOf(values)),
    values,
  }));
  // What a later version could add, in each place where it can. Its names tell the order of UTF-16
  // from that of UTF-8, and its numbers the way they are written
  const more = {
    ...small1(['API_KEY']),
    key: { ...small, hint: 'a kettle' },
    '\ufb33': 1,
    '😀': [
      1.5e3,
      -0,
      1e21,
      1e-7,
      123456789012345680000,
      0.000001,
      { z: null, a: true, '': '\u0001\u007f/' },
    ],
    order: { by: 'name' },
  };
  opens.push({
    name: 'members that it does not know',
    password: 'pw',
    block: seal(
      'pw',
      more,
      '{ "API_KEY": {"value":"\\u0062lue\\/kettle", "n" : 1},\n"gone":{"value":"x"}}'
    ),
    values: { API_KEY: 'blue/kettle' },
  });
  opens.push({
    name: 'members of a value that it does not know',
    password: 'pw',
    block: seal(
      'pw',
      { ...small1(['API_KEY']), order: { by: 'name' } },
      '{"API_KEY":{"hosts":["https://api.example.com"],"value":"x","n":12345678901234567890}}'
    ),
    values: { API_KEY: 'x' },
  });
  const damaged = [
    ['a name without its value', ['API_KEY', 'OTHER'], '{"API_KEY":{"value":"x"}}'],
    ['an empty value', ['API_KEY'], '{"API_KEY":{"value":""}}'],
    ['a value that is no text', ['API_KEY'], '{"API_KEY":{"value":1}}'],
    ['a value that is no object', ['API_KEY'], '{"API_KEY":"x"}'],
    ['no JSON inside', ['API_KEY'], 'API_KEY=x'],
    ['a value twice', ['API_KEY'], '{"API_KEY":{"value":"x"},"API_KEY":{"value":"y"}}'],
  ].map(([name, names, plain]) => ({
    ...{ name, password: 'pw' },
    block: seal('pw', small1(names), plain),
    refused: 'damaged',
  }));
  return [...opens, ...damaged];
}

const args = process.argv.slice(2);
const option = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const fileOf = name => JSON.parse(fs.readFileSync(option(name), 'utf8'));
if (args.includes('--read')) {
  const file = fileOf('--read');
  console.log(JSON.stringify(open(option('--password'), file.secrets ?? file)));
} else if (args.includes('--make')) {
  const values = fileOf('--make');
  const block = {
    ...readable(usual(crypto.randomBytes(16)), Object.keys(values).sort()),
    nonce: base64(crypto.randomBytes(12)),
  };
  console.log(JSON.stringify(seal(option('--password'), block, plainOf(values))));
} else {
  const made = `${JSON.stringify(vectors(), null, 2)}\n`;
  if (args.includes('--write')) fs.writeFileSync(VECTORS, made);
  else assert.equal(fs.readFileSync(VECTORS, 'utf8').replaceAll('\r\n', '\n'), made);
}
