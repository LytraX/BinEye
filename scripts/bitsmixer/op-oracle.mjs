#!/usr/bin/env node
// The expected outputs of the op vectors that Node checks, computed outside the engine (the rest
// are in op-oracle.py, which says more):
//
//   node --openssl-legacy-provider scripts/bitsmixer/op-oracle.mjs [--write] [--op <id>]
//
// - Hex decode: the Input's own hex paste parser (src-app/.../features/input-editor/paste.ts), the
//   rule the op follows, run as TypeScript under Node.
// - RC4: Node's crypto, from OpenSSL's legacy provider (hence the flag).
// - PKCS #7 padding: Node's crypto (AES-CBC with its padding, decrypted without removing it).
// - Swap endianness: Buffer's swap16, swap32 and swap64.
//
// Without --write it checks every case it knows against the case's `out`; --write fills in the
// `sha256` of large cases and (re)makes the input files this script owns, then checks.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { casesOf, generate, random } from './lib/generate.mjs';
import { loadSharedParams, OPS_DIR, REPO, resolveSharedParams } from './lib/ops.mjs';
import { parseHexPaste } from '../../src-app/features/tools/bitsmixer/features/input-editor/paste.ts';

const args = process.argv.slice(2);
const write = args.includes('--write');
const only = args.includes('--op') ? args[args.indexOf('--op') + 1] : null;

// ---- the vectors' values (as src-shared/cpp/bitsmixer/tests/vectors.cpp reads them) ---------------

function value(v, dir) {
  if ('text' in v) return Buffer.from(v.text, 'utf8');
  if ('hex' in v) return Buffer.from(v.hex, 'hex');
  if ('base64' in v) return Buffer.from(v.base64, 'base64');
  if ('file' in v) return fs.readFileSync(path.join(dir, v.file));
  if ('generate' in v) return generate(v.generate);
  throw new Error(`a value without bytes: ${JSON.stringify(v)}`);
}

// ---- the input files this script makes ----------------------------------------------------------

/** Hex decode's mixed forms: random bytes written in every form the paste reads, cycling */
function mixedForms() {
  const bytes = random(6000, 71);
  const forms = [
    b => b.toString(16).padStart(2, '0'),
    b => `0x${b.toString(16).padStart(2, '0')}`,
    b => `0X${b.toString(16).toUpperCase()}`, // one digit when small
    b => `\\x${b.toString(16)}`,
    b => `h${b.toString(16).padStart(2, '0').toUpperCase()}`,
  ];
  const seps = [' ', ', ', ':', ';\n', '\t', '\r\n', ',', '  '];
  let out = '[ ';
  for (let i = 0; i < bytes.length; i++) {
    if (i) out += seps[(i * 7) % seps.length];
    out += forms[(i * 3) % forms.length](bytes[i]);
  }
  return Buffer.from(`${out} ];\n`, 'latin1');
}

const INPUTS = {
  'encode/hex-decode/vectors/mixed-forms.txt': mixedForms,
};

// ---- the ops -------------------------------------------------------------------------------------

/** The bytes as a string if they're UTF-8, else undefined */
function utf8(b) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return undefined;
  }
}

/**
 * URL encode through Node's own WHATWG URL code, where it applies: UTF-8 text, and for the URL
 * parser's sets only text it reads as one part (no # in a query, no ? or # or dot segments in a
 * path, no tabs or line breaks, which the parser drops). Elsewhere undefined: op-oracle.py checks.
 */
function urlEncode(p, ins) {
  const s = utf8(ins.in);
  if (s === undefined) return undefined;
  const ascii = str => Buffer.from(str, 'latin1');
  if (/[\t\n\r]/.test(s) && !['unreserved', 'component', 'form'].includes(p.set)) return undefined;
  switch (p.set) {
    case 'component':
      return ascii(encodeURIComponent(s));
    case 'form':
      return ascii(new URLSearchParams([['a', s]]).toString().slice(2));
    case 'fragment':
      return ascii(new URL(`foo://h/#${s}`).hash.slice(1));
    case 'query':
      return s.includes('#') ? undefined : ascii(new URL(`foo://h/?${s}`).search.slice(1));
    case 'path':
      if (!s.startsWith('/') || /[?#]/.test(s) || /(^|\/)(\.|%2e){1,2}(\/|$)/i.test(s)) {
        return undefined;
      }
      return ascii(new URL(`foo://h${s}`).pathname);
    default:
      return undefined;
  }
}

// A fixed key and IV: the padding is all that matters here
const KEY = Buffer.alloc(16, 7);
const IV = Buffer.alloc(16, 9);

const ORACLES = {
  // RC4 from OpenSSL's legacy provider (node --openssl-legacy-provider); drop: the keystream of
  // that many zero bytes first
  'cipher.rc4.crypt': (p, ins) => {
    const key = ins.key ?? p.key;
    if (!key.length || key.length > 256) return null;
    const c = crypto.createCipheriv('rc4', key, null);
    c.update(Buffer.alloc(p.drop));
    return c.update(ins.in);
  },
  'bytes.order.swap-endianness': (p, ins) => {
    const b = Buffer.from(ins.in);
    return { w2: () => b.swap16(), w4: () => b.swap32(), w8: () => b.swap64() }[p.width]();
  },
  // PKCS #7 with 16-byte blocks is AES's: pad by encrypting, then decrypt without unpadding
  'bytes.pad.pad': (p, ins) => {
    if (p.scheme !== 'pkcs7' || p.block !== 16) return undefined;
    const e = crypto.createCipheriv('aes-128-cbc', KEY, IV);
    const ct = Buffer.concat([e.update(ins.in), e.final()]);
    const d = crypto.createDecipheriv('aes-128-cbc', KEY, IV).setAutoPadding(false);
    return Buffer.concat([d.update(ct), d.final()]);
  },
  // and unpad by encrypting without padding, then decrypting with it
  'bytes.pad.unpad': (p, ins) => {
    if (p.scheme !== 'pkcs7' || p.block !== 16) return undefined;
    const e = crypto.createCipheriv('aes-128-cbc', KEY, IV).setAutoPadding(false);
    const ct = Buffer.concat([e.update(ins.in), e.final()]);
    const d = crypto.createDecipheriv('aes-128-cbc', KEY, IV);
    return Buffer.concat([d.update(ct), d.final()]);
  },
  'encode.url.encode': urlEncode,
  'encode.hex.decode': (p, ins) => {
    const got = parseHexPaste(ins.in.toString('latin1'));
    return got === null ? (ins.in.length ? null : Buffer.alloc(0)) : Buffer.from(got);
  },
};

// ---- checking and writing ------------------------------------------------------------------------

function defaults(spec) {
  const out = {};
  for (const q of spec.params) {
    out[q.id] = typeof q.default === 'object' ? value(q.default, '') : q.default;
  }
  return out;
}

if (write) {
  for (const [rel, make] of Object.entries(INPUTS)) {
    const file = path.join(OPS_DIR, rel);
    const bytes = make();
    if (!fs.existsSync(file) || !fs.readFileSync(file).equals(bytes)) {
      fs.writeFileSync(file, bytes);
      console.log(`made ${path.relative(REPO, file)} (${bytes.length} bytes)`);
    }
  }
}

/**
 * A wired parameter's number (ENGINE.md, "The number value"): a 4-byte header (kind: 0 an integer,
 * 1 a binary64; signed; the width in bits, little-endian) and its bytes
 */
function numberValue(b) {
  const kind = b[0];
  const signed = b[1] === 1;
  const width = b[2] | (b[3] << 8);
  const body = b.subarray(4, 4 + width / 8);
  if (kind === 1) return { float: body.readDoubleLE(0) };
  let n = 0n;
  for (let i = body.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(body[i]);
  if (signed && body.length && body[body.length - 1] & 0x80) n -= 1n << BigInt(width);
  return { int: n };
}

/** Moves the case's wired numbers into `params`; the engine's refusal, when one is refused */
function takeWired(spec, ins, params) {
  let refusal = null;
  for (const q of spec.params) {
    if (q.port?.type !== 'number' || !(q.id in ins)) continue;
    const n = numberValue(ins[q.id]);
    delete ins[q.id];
    if ('float' in n) refusal ??= { key: 'engine.errors.wiredFloat', name: q.id };
    else if (n.int < BigInt(q.min) || n.int > BigInt(q.max))
      refusal ??= { key: 'engine.errors.wiredRange', name: q.id };
    else params[q.id] = Number(n.int);
  }
  return refusal;
}

let checked = 0;
let failures = 0;
const walk = dir => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const sub = path.join(dir, e.name);
    if (fs.existsSync(path.join(sub, 'op.json'))) checkOp(sub);
    else walk(sub);
  }
};

function checkOp(dir) {
  const spec = resolveSharedParams(
    JSON.parse(fs.readFileSync(path.join(dir, 'op.json'), 'utf8')),
    loadSharedParams(OPS_DIR)
  );
  const fn = ORACLES[spec.id];
  if (!fn || (only && spec.id !== only)) return;
  const vdir = path.join(dir, 'vectors');
  for (const name of fs
    .readdirSync(vdir)
    .filter(f => f.endsWith('.json'))
    .sort()) {
    const file = path.join(vdir, name);
    let text = fs.readFileSync(file, 'utf8');
    const doc = JSON.parse(text);
    let changed = false;
    for (const c of casesOf(doc)) {
      if (c.oracle === false) continue;
      const params = defaults(spec);
      for (const [k, v] of Object.entries(c.params ?? {})) {
        params[k] = typeof v === 'object' ? value(v, vdir) : v;
      }
      const ins = Object.fromEntries(Object.entries(c.in).map(([k, v]) => [k, value(v, vdir)]));
      // A number wired to a parameter's port (task 133's wired.json, task 135 fix 1): its value,
      // or the engine's refusal (out of range, a float), never clamped or rounded
      const refusal = takeWired(spec, ins, params);
      if (!c.out) {
        const key = c.error?.key;
        if (key === 'engine.errors.wiredRange' || key === 'engine.errors.wiredFloat') {
          checked++;
          if (!refusal || refusal.key !== key || refusal.name !== c.error.values?.name) {
            failures++;
            console.log(`DIFFERENT ${spec.id} / ${name} / ${c.name}: ${JSON.stringify(refusal)}`);
          }
        }
        continue;
      }
      if (refusal) {
        failures++;
        console.log(`DIFFERENT ${spec.id} / ${name} / ${c.name}: refused ${refusal.key}`);
        continue;
      }
      const got = fn(params, ins);
      if (got === undefined) continue; // a case this oracle can't make
      const where = `${spec.id} / ${name} / ${c.name}`;
      checked++;
      if (got === null) {
        failures++;
        console.log(`REFUSED ${where}: the oracle gives no output`);
        continue;
      }
      const want = c.out.out;
      if ('sha256' in want) {
        const sha = crypto.createHash('sha256').update(got).digest('hex');
        if (sha === want.sha256) continue;
        if (write) {
          // In place, after the case's name: the file keeps its formatting
          const mark = `"sha256": "${want.sha256}"`;
          const at = text.indexOf(mark, text.indexOf(`"name": ${JSON.stringify(c.name)}`));
          text = `${text.slice(0, at)}"sha256": "${sha}"${text.slice(at + mark.length)}`;
          changed = true;
          console.log(`wrote ${where}: ${sha}`);
        } else {
          failures++;
          console.log(`DIFFERENT ${where}: ${sha}`);
        }
      } else if (!got.equals(value(want, vdir))) {
        failures++;
        console.log(`DIFFERENT ${where}: ${got.subarray(0, 32).toString('hex')}`);
      }
    }
    if (changed) fs.writeFileSync(file, text);
  }
}

walk(OPS_DIR);
console.log(`op-oracle.mjs: ${checked} cases checked, ${failures} different`);
process.exit(failures ? 1 : 0);
