#!/usr/bin/env node
// Every public op carries what its documentation needs (ENGINE.md, "An op's examples"):
// - an examples.json beside its op.json, with one to four examples, each with its caption in
//   texts.en.json under examples.<id>;
// - every caption under examples. has an example, and an example's id is used once in its op;
// - every example's graph runs its own op.
// Internal ops need none. The rules are lib/op-docs.ts's (its tests: op-docs.test.ts); `npm run
// check` runs this, and so does CI.
//
//   node scripts/bitsmixer/check-op-docs.mjs
//
// ALLOWLIST: the public ops that existed without examples when this check came, sorted. It only
// shrinks: an op on it that gains examples fails the check until it is taken off, and an id on it
// that isn't a public op fails it too. A new op is never added to the list: it comes with its
// examples.
import { OPS_DIR } from './lib/ops.mjs';
import { importRepo } from './lib/ts-hooks.mjs';

const ALLOWLIST = [
  'analyse.bytes.entropy',
  'analyse.bytes.frequency',
  'analyse.format.detect',
  'bits.logic.and',
  'bits.logic.not',
  'bits.logic.or',
  'bits.logic.xor',
  'bits.rotate.bits',
  'bits.rotate.bytes',
  'bridge.number.is',
  'bridge.number.read',
  'bridge.number.to-text',
  'bridge.number.write',
  'bridge.text.to-number',
  'bytes.find.find',
  'bytes.join.concat',
  'bytes.measure.size',
  'bytes.order.reverse',
  'bytes.order.swap-endianness',
  'bytes.pad.pad',
  'bytes.pad.unpad',
  'bytes.range.slice',
  'bytes.test.contains',
  'bytes.test.equal',
  'cipher.aes.decrypt',
  'cipher.aes.encrypt',
  'cipher.blowfish.decrypt',
  'cipher.blowfish.encrypt',
  'cipher.chacha20.crypt',
  'cipher.chacha20.poly1305-decrypt',
  'cipher.chacha20.poly1305-encrypt',
  'cipher.des.decrypt',
  'cipher.des.encrypt',
  'cipher.rc4.crypt',
  'cipher.rot.caesar',
  'cipher.rot.rot13',
  'cipher.rot.rot47',
  'compress.archive.extract',
  'compress.archive.list',
  'compress.bzip2.compress',
  'compress.bzip2.decompress',
  'compress.deflate.compress',
  'compress.deflate.decompress',
  'compress.xz.compress',
  'compress.xz.decompress',
  'compress.zstd.compress',
  'compress.zstd.decompress',
  'extract.strings.find',
  'format.json.format',
  'format.toml.format',
  'format.yaml.format',
  'generate.fill.counter',
  'generate.fill.pattern',
  'generate.fill.zeros',
  'generate.list.range',
  'generate.random.bytes',
  'hash.adler32.checksum',
  'hash.blake2.blake2b',
  'hash.blake2.blake2s',
  'hash.blake3.digest',
  'hash.crc.checksum',
  'hash.fnv.digest',
  'hash.hmac.digest',
  'hash.md4.digest',
  'hash.md5.digest',
  'hash.murmur3.digest',
  'hash.ripemd160.digest',
  'hash.sha1.digest',
  'hash.sha2.digest',
  'hash.sha3.digest',
  'hash.shake.digest',
  'hash.whirlpool.digest',
  'hash.xxhash.digest',
  'kdf.hkdf.derive',
  'kdf.pbkdf2.derive',
  'kdf.scrypt.derive',
  'list.choose.filter',
  'list.choose.sort',
  'list.choose.unique',
  'list.join.join',
  'list.reduce.bools',
  'list.reduce.numbers',
  'list.shape.count',
  'list.shape.first',
  'list.shape.item-at',
  'list.shape.last',
  'list.shape.reverse',
  'list.shape.slice',
  'list.split.chunk',
  'list.split.split',
  'math.arithmetic.fma',
  'math.arithmetic.one',
  'math.arithmetic.two',
  'math.bits.bitwise',
  'math.bits.one',
  'math.bits.shift',
  'math.bits.test',
  'math.compare.compare',
  'math.compare.within',
  'math.float.convert',
  'math.logic.not',
  'math.logic.two',
  'math.width.change',
  'parse.html.parse',
  'parse.json.parse',
  'parse.media.parse',
  'parse.toml.parse',
  'parse.xml.parse',
  'parse.yaml.parse',
  'pq.mldsa.keygen',
  'pq.mldsa.sign',
  'pq.mldsa.verify',
  'pq.mlkem.decapsulate',
  'pq.mlkem.encapsulate',
  'pq.mlkem.keygen',
  'record.path.query',
  'record.xml.to-json',
];

const { checkOpDocs } = await importRepo('scripts/bitsmixer/lib/op-docs.ts');
const problems = checkOpDocs(OPS_DIR, ALLOWLIST);
for (const p of problems) console.log(p);
console.log(
  problems.length
    ? `op docs: ${problems.length} problem(s)`
    : `op docs: ok (${ALLOWLIST.length} public ops still without examples)`
);
process.exit(problems.length ? 1 : 0);
