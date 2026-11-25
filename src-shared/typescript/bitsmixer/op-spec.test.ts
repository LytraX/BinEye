/**
 * @jest-environment node
 *
 * Every op folder under src-shared/ops (bitsmixer-nodes.md 3.6): the spec is valid, its texts are
 * complete, its vectors are well-formed, and op.schema.json agrees with the zod schema.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  bypassPair,
  isBypassPair,
  repeatPair,
  checkOpSpecRules,
  checkOpTexts,
  opSchemaJson,
  opSpecSchema,
  opTextsSchema,
  paramShown,
  resolveSharedParams,
  sharedParamsSchema,
  type OpSpec,
  type OpTexts,
} from './op-spec';
import { placeholders } from './op-texts';

const OPS = path.resolve(__dirname, '../../ops');

function opDirs(dir = OPS): string[] {
  const found: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const sub = path.join(dir, e.name);
    if (fs.existsSync(path.join(sub, 'op.json'))) found.push(sub);
    else found.push(...opDirs(sub));
  }
  return found.sort();
}

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));

// The parameters several ops share (task 140 fix 1), resolved before the spec is checked
const shared = sharedParamsSchema.parse(readJson(path.join(OPS, 'shared-params.json')));

interface Op {
  dir: string;
  rel: string;
  spec: OpSpec;
  texts: OpTexts;
}

const ops: Op[] = opDirs().map(dir => ({
  dir,
  rel: path.relative(OPS, dir).split(path.sep).join('/'),
  spec: opSpecSchema.parse(resolveSharedParams(readJson(path.join(dir, 'op.json')), shared)),
  texts: opTextsSchema.parse(readJson(path.join(dir, 'texts.en.json'))),
}));
const engineTexts = readJson(path.join(OPS, 'engine.texts.en.json')) as {
  errors: Record<string, string>;
};

describe('BitsMixer ops', () => {
  it('shows a parameter for one value or for several (visibleWhen, task 132)', () => {
    const spec = ops.find(o => o.spec.id === 'parse.xml.to-json')?.spec;
    const p = spec?.params.find(q => q.id === 'alwaysArrays');
    expect(spec && p).toBeTruthy();
    if (!spec || !p) return;
    expect(p.visibleWhen).toEqual({ param: 'convention', in: ['xmltodict', 'badgerfish'] });
    expect(paramShown(spec, p, { convention: 'xmltodict' })).toBe(true);
    expect(paramShown(spec, p, { convention: 'badgerfish' })).toBe(true);
    expect(paramShown(spec, p, { convention: 'jsonml' })).toBe(false);
    // Not set: the parameter's default (xmltodict)
    expect(paramShown(spec, p, {})).toBe(true);
    const indent = spec.params.find(q => q.id === 'indent');
    if (!indent) throw new Error('indent');
    expect(paramShown(spec, indent, { style: 'pretty' })).toBe(true);
    expect(paramShown(spec, indent, { style: 'minified' })).toBe(false);
    expect(paramShown(spec, spec.params[0], {})).toBe(true);
  });

  it('gives every decompressor and Extract file one Most output (task 140 fix 1)', () => {
    const most = shared.params.mostOutput;
    expect(most.default).toBe(2 ** 32);
    expect(most.max).toBe(2 ** 40);
    const ids = [
      'compress.deflate.decompress',
      'compress.bzip2.decompress',
      'compress.xz.decompress',
      'compress.zstd.decompress',
      'compress.archive.extract',
    ];
    for (const id of ids) {
      const op = ops.find(o => o.spec.id === id);
      if (!op) throw new Error(id);
      // Written as the reference, read as the definition
      const raw = readJson(path.join(op.dir, 'op.json')) as { params: Record<string, unknown>[] };
      expect(raw.params.find(p => p.id === 'maxOutput')).toEqual({
        id: 'maxOutput',
        shared: 'mostOutput',
      });
      expect(op.spec.params.find(p => p.id === 'maxOutput')).toEqual({ id: 'maxOutput', ...most });
    }
    expect(() =>
      resolveSharedParams({ id: 'x.y.z', params: [{ id: 'a', shared: 'none' }] }, shared)
    ).toThrow('no shared parameter "none"');
  });

  it('finds the op folders', () => {
    expect(ops.length).toBeGreaterThanOrEqual(3);
  });

  it('op.schema.json is the zod schema', () => {
    expect(readJson(path.join(OPS, 'op.schema.json'))).toEqual(opSchemaJson());
  });

  it('has unique ids', () => {
    const ids = ops.map(o => o.spec.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // Bypass (bitsmixer-nodes.md 2.10, task 122): every op's pair is known. An op is inferred (one
  // input and one output of the same type), declared (`passThrough`, listed here), or listed as
  // none with its reason, which its greyed menu item gives. A new op that is none of these fails
  // until it declares its pair or is listed
  it("knows every op's bypass", () => {
    const DECLARED: Record<string, string> = {
      'bytes.join.concat': 'a → out',
      'parse.record.query': 'in → out',
      'text.encoding.fix-mojibake': 'in → out',
      // Task 141 fix 1: its Password input made it two ports; its bypass stays the archive's
      'compress.archive.extract': 'in → out',
    };
    const NONE: Record<string, string> = {
      'generate.fill.counter': 'no input',
      'generate.fill.pattern': 'no input',
      'generate.fill.zeros': 'no input',
      'generate.random.bytes': 'no input',
      'parse.path.check': 'no input',
      // Task 140: Entropy's number and list, Byte frequency's list, Strings' three outputs
      'analyse.bytes.entropy': 'several ports, no passThrough',
      'analyse.bytes.frequency': 'bytes in, list out',
      'extract.strings.find': 'several ports, no passThrough',
      'compress.archive.list': 'several ports, no passThrough',
      // Task 141 fix 1: Detect's note (internal)
      'compress.archive.detect': 'bytes in, text out',
      // The parsers' second output, Comments (task 127): two ports, none of them bytes
      'parse.json.parse': 'several ports, no passThrough',
      'parse.yaml.parse': 'several ports, no passThrough',
      'parse.toml.parse': 'several ports, no passThrough',
      'parse.xml.parse': 'several ports, no passThrough',
      'parse.html.parse': 'several ports, no passThrough',
      'parse.json.format': 'record in, text out',
      // The conversions (task 130), as Format JSON
      'parse.yaml.format': 'record in, text out',
      'parse.toml.format': 'record in, text out',
      'parse.xml.to-json': 'record in, text out',
      'parse.path.bool': 'record in, bool out',
      'parse.path.bytes': 'record in, bytes out',
      'parse.path.number': 'record in, number out',
      'parse.path.text': 'record in, text out',
      'text.encoding.decode': 'bytes in, text out',
      'text.encoding.encode': 'text in, bytes out',
      'text.encoding.detect': 'several ports, no passThrough',
      'text.lines.index': 'text in, bytes out',
      // The text ops (task 132): Find all's and Find bytes' three outputs; a text into a bool
      'text.regex.find': 'several ports, no passThrough',
      'text.regex.test': 'bytes in, bool out',
      // Task 133: Contains text, a text into a bool
      'text.test.contains': 'text in, bool out',
      // Task 133: the number bridges, the list ops on numbers and bools, the Math ops with two
      // inputs or another type out
      'bridge.number.is': 'text in, bool out',
      'bridge.number.read': 'bytes in, number out',
      'bridge.number.to-text': 'number in, text out',
      'bridge.number.write': 'number in, bytes out',
      'generate.list.range': 'no input',
      'list.choose.filter': 'several ports, no passThrough',
      'list.make.lines': 'text in, list out',
      'list.reduce.bools': 'list in, bool out',
      'list.reduce.numbers': 'list in, number out',
      'math.arithmetic.fma': 'several ports, no passThrough',
      'math.arithmetic.two': 'several ports, no passThrough',
      'math.bits.bitwise': 'several ports, no passThrough',
      'math.bits.test': 'number in, bool out',
      'math.compare.compare': 'several ports, no passThrough',
      'math.logic.two': 'several ports, no passThrough',
      'bytes.find.find': 'several ports, no passThrough',
      // Task 134: the Check monitor's ops, a test or a measure of another type, or two inputs
      'bytes.measure.size': 'bytes in, number out',
      'bytes.test.contains': 'bytes in, bool out',
      'bytes.test.equal': 'several ports, no passThrough',
      'math.compare.within': 'several ports, no passThrough',
      'math.logic.checks': 'several ports, no passThrough',
      'parse.record.kinds': 'record in, list out',
      'text.compare.compare': 'several ports, no passThrough',
      'text.measure.length': 'text in, number out',
      'text.test.utf8': 'bytes in, bool out',
      // Lists (task 131): a list in or out of a single value, or a record in
      'bridge.text.to-number': 'text in, number out',
      'list.split.split': 'bytes in, list out',
      'list.split.chunk': 'bytes in, list out',
      'list.join.join': 'list in, bytes out',
      'list.shape.count': 'list in, number out',
      'list.shape.item-at': 'list in, bytes out',
      'list.shape.first': 'list in, bytes out',
      'list.shape.last': 'list in, bytes out',
      'parse.path.list': 'record in, list out',
      // Task 136: the checksums, a number out of bytes
      'hash.adler32.checksum': 'bytes in, number out',
      'hash.crc.checksum': 'bytes in, number out',
      // Task 139: AES encrypt's and ChaCha20-Poly1305 encrypt's Tag; the post-quantum ops' keys,
      // two inputs or none
      'cipher.aes.encrypt': 'several ports, no passThrough',
      'cipher.chacha20.poly1305-encrypt': 'several ports, no passThrough',
      'pq.mldsa.keygen': 'no input',
      'pq.mldsa.sign': 'several ports, no passThrough',
      'pq.mldsa.verify': 'several ports, no passThrough',
      'pq.mlkem.decapsulate': 'several ports, no passThrough',
      'pq.mlkem.encapsulate': 'several ports, no passThrough',
      'pq.mlkem.keygen': 'no input',
    };
    const found: Record<string, string> = {};
    for (const { spec } of ops) {
      const p = bypassPair(spec);
      if (isBypassPair(p))
        found[spec.id] = p.declared ? `declared ${p.from} → ${p.to}` : 'inferred';
      else if (p.kind === 'types') found[spec.id] = `none: ${p.from} in, ${p.to} out`;
      else if (p.kind === 'noInput') found[spec.id] = 'none: no input';
      else found[spec.id] = 'none: several ports, no passThrough';
    }
    const expected: Record<string, string> = {};
    for (const { spec } of ops) {
      const id = spec.id;
      expected[id] =
        id in DECLARED ? `declared ${DECLARED[id]}` : id in NONE ? `none: ${NONE[id]}` : 'inferred';
    }
    expect(found).toEqual(expected);
    // The lists name only ops that exist
    for (const id of [...Object.keys(DECLARED), ...Object.keys(NONE)]) {
      expect(ops.some(o => o.spec.id === id)).toBe(true);
    }
  });

  // Repeat's *until it fails* (task 123 fix 1): every op declares whether some inputs fail it, the
  // repeatable ones listed here so a new op's answer is a choice; `failsWith` names a parameter
  it('knows which repeatable ops fail on some inputs', () => {
    const FAILS = [
      'bytes.pad.unpad',
      'bytes.range.slice',
      'cipher.aes.decrypt',
      'cipher.chacha20.crypt',
      'cipher.chacha20.poly1305-decrypt',
      'compress.archive.extract',
      'compress.bzip2.decompress',
      'compress.deflate.decompress',
      'compress.xz.decompress',
      'compress.zstd.decompress',
      'encode.base32.decode',
      'encode.base58.decode',
      'encode.base64.decode',
      'encode.hex.decode',
      'encode.qp.decode',
      'encode.url.decode',
      'parse.path.record',
      // Task 133: a float where integers are taken, the highest bit of 0
      'math.bits.one',
      'math.bits.shift',
      'math.width.change',
      // Task 136: HKDF's Expand on a pseudorandom key shorter than the hash
      'kdf.hkdf.derive',
    ];
    const found = ops
      .filter(({ spec }) => isBypassPair(repeatPair(spec)) && spec.failsOnInput)
      .map(({ spec }) => spec.id)
      .sort();
    expect(found).toEqual([...FAILS].sort());
    for (const { spec } of ops) {
      expect(typeof spec.failsOnInput).toBe('boolean');
      if (spec.failsWith) {
        expect(spec.failsOnInput).toBe(true);
        expect(spec.params.some(p => p.id === spec.failsWith)).toBe(true);
      }
    }
  });

  // Repeat (task 123): the ops with a bypass pair, when they're pure; every such op is pure today
  it('repeats the ops with a bypass pair', () => {
    for (const { spec } of ops) {
      const b = bypassPair(spec);
      const r = repeatPair(spec);
      if (isBypassPair(b)) expect(r).toEqual(spec.purity === 'pure' ? b : { kind: 'impure' });
      else expect(r).toEqual(b);
      if (isBypassPair(b)) expect(spec.purity).toBe('pure');
    }
  });

  describe.each(ops.map(o => [o.rel, o] as const))('%s', (_rel, op) => {
    it('is in the folder of its category', () => {
      expect(op.rel.split('/')[0]).toBe(op.spec.category);
    });

    it("keeps the spec's rules", () => {
      expect(checkOpSpecRules(op.spec)).toEqual([]);
    });

    it('has complete texts', () => {
      expect(checkOpTexts(op.spec, op.texts)).toEqual([]);
    });

    it('names a source for every vectors file, and its cases fit the spec', () => {
      const dir = path.join(op.dir, 'vectors');
      const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')) : [];
      expect(files.length).toBeGreaterThan(0);
      const params = new Set(op.spec.params.map(p => p.id));
      const wired = new Set(op.spec.params.filter(p => p.port).map(p => p.id));
      // A variadic input (task 134) stands for its numbered ports, as lib/ops.mjs expands it
      const inputs = new Set(
        op.spec.inputs.flatMap(p =>
          p.variadic ? Array.from({ length: p.variadic.max }, (_, k) => `${p.id}${k + 1}`) : [p.id]
        )
      );
      const outputs = new Set(op.spec.outputs.map(p => p.id));
      for (const f of files) {
        const doc = readJson(path.join(dir, f)) as {
          source?: string;
          cases: {
            name: string;
            params?: Record<string, unknown>;
            in: Record<string, unknown>;
            out?: Record<string, unknown>;
            error?: string | { key: string; values?: Record<string, string> };
            back?: { op: string; params?: Record<string, unknown> };
          }[];
        };
        expect(typeof doc.source).toBe('string');
        expect(doc.source?.length).toBeGreaterThan(0);
        for (const c of doc.cases) {
          const where = `${f}: ${c.name}`;
          // Unknown params are allowed only in cases that expect the engine's paramUnknown
          const key = typeof c.error === 'string' ? c.error : c.error?.key;
          if (key !== 'engine.errors.paramUnknown') {
            for (const p of Object.keys(c.params ?? {}))
              expect([where, params.has(p)]).toEqual([where, true]);
          }
          for (const p of Object.keys(c.in)) {
            expect([where, inputs.has(p) || wired.has(p)]).toEqual([where, true]);
          }
          for (const p of Object.keys(c.out ?? {}))
            expect([where, outputs.has(p)]).toEqual([where, true]);
          // Out or error; or `back` alone (task 140: a compressor proven by its way back)
          const one = c.back
            ? c.out === undefined && c.error === undefined
            : (c.out === undefined) !== (c.error === undefined);
          expect([where, one]).toEqual([where, true]);
          if (key) {
            const [scope, ...rest] = key.startsWith('engine.')
              ? ['engine', ...key.slice('engine.'.length).split('.')]
              : [op.spec.id, ...key.slice(op.spec.id.length + 1).split('.')];
            expect([where, rest[0]]).toEqual([where, 'errors']);
            // `<op id>.errors.*`: any of the op's own errors (JSONTestSuite's n_ files)
            if (rest[1] === '*' && scope !== 'engine') continue;
            const text =
              scope === 'engine' ? engineTexts.errors[rest[1]] : op.texts.errors[rest[1]];
            expect([where, typeof text]).toEqual([where, 'string']);
            // The values the vector expects are the ones the text shows (an item's number and
            // count, task 131, are the "Item 7 of 12:" before it, the page's for every error)
            if (typeof c.error === 'object' && c.error.values) {
              const shown = Object.keys(c.error.values).filter(k => k !== 'item' && k !== 'items');
              expect([where, shown.sort()]).toEqual([
                where,
                [...new Set(placeholders(text))].sort(),
              ]);
            }
          }
        }
      }
    });

    it('uses every input file of its vectors folder', () => {
      const dir = path.join(op.dir, 'vectors');
      if (!fs.existsSync(dir)) return;
      const named = new Set<string>();
      const collect = (v: unknown): void => {
        if (!v || typeof v !== 'object') return;
        const o = v as Record<string, unknown>;
        if (typeof o.file === 'string') named.add(o.file);
        for (const x of Object.values(o)) collect(x);
      };
      for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
        collect(readJson(path.join(dir, f)));
      }
      // Input files, in subfolders too (Parse JSON's jsontestsuite/, whose .json files are
      // inputs); a folder's LICENSE and *.md say where its files come from
      const files: string[] = [];
      const walk = (sub: string): void => {
        for (const e of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
          const rel = sub ? `${sub}/${e.name}` : e.name;
          if (e.isDirectory()) walk(rel);
          else if (
            sub ? e.name !== 'LICENSE' && !e.name.endsWith('.md') : !e.name.endsWith('.json')
          )
            files.push(rel);
        }
      };
      walk('');
      for (const f of files) expect([f, named.has(f)]).toEqual([f, true]);
      for (const f of named) expect([f, files.includes(f)]).toEqual([f, true]);
    });

    it('names a source and known ops and params in its round trips', () => {
      const file = path.join(op.dir, 'roundtrips.json');
      if (!fs.existsSync(file)) return;
      const doc = readJson(file) as {
        source?: string;
        trips: {
          name: string;
          there?: { op?: string; params?: Record<string, unknown> };
          back: { op?: string; params?: Record<string, unknown> };
          sizes: number[];
        }[];
      };
      expect(doc.source?.length).toBeGreaterThan(0);
      expect(doc.trips.length).toBeGreaterThan(0);
      for (const trip of doc.trips) {
        for (const step of [trip.there ?? {}, trip.back]) {
          const spec = ops.find(o => o.spec.id === (step.op ?? op.spec.id))?.spec;
          expect([trip.name, step.op ?? op.spec.id, spec !== undefined]).toEqual([
            trip.name,
            step.op ?? op.spec.id,
            true,
          ]);
          for (const p of Object.keys(step.params ?? {})) {
            expect([trip.name, p, spec?.params.some(q => q.id === p)]).toEqual([
              trip.name,
              p,
              true,
            ]);
          }
        }
        expect(trip.sizes.length).toBeGreaterThan(0);
      }
    });
  });
});
