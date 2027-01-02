/**
 * @jest-environment node
 *
 * The op folders under src-shared/ops (bitsmixer-nodes.md 3.6): what the specs say as a whole, and
 * op.schema.json against the zod schema. Each folder's own checks are in op-spec.<group>.test.ts
 * (op-spec-support.ts), by category.
 */
import { spawnNode } from '../../../../scripts/jest/child-node';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { opSpecs as pageSpecs } from 'virtual:bitsmixer-ops';
import {
  bypassPair,
  isBypassPair,
  repeatPair,
  checkOpExamples,
  checkOpTexts,
  checkOpSpecRules,
  examplesSchemaJson,
  opSchemaJson,
  opSpecSchema,
  opTextsSchema,
  paramShown,
  resolveSharedParams,
  sizedParam,
} from './op-spec';
import { formatIds, ops, OPS, readJson, readOpExamples, REPO, shared } from './op-spec-support';

describe('op field texts', () => {
  const base = { title: 'Op', description: 'What it does', ports: {}, params: {}, errors: {} };

  for (const fields of ['ports', 'params'] as const) {
    const field = (tooltip: string, description?: string) =>
      opTextsSchema.safeParse({
        ...base,
        [fields]: { out: { label: 'Out', tooltip, description } },
      });

    it(`refuses a ${fields} tooltip of 161 characters`, () => {
      expect(field('t'.repeat(160)).success).toBe(true);
      expect(field('t'.repeat(161)).error?.issues).toEqual([
        expect.objectContaining({ code: 'too_big', path: [fields, 'out', 'tooltip'] }),
      ]);
    });

    it.each([160, 0])(`refuses a ${fields} description of %i characters`, length => {
      expect(field('Short', 'd'.repeat(161)).success).toBe(true);
      expect(field('Short', 'd'.repeat(length)).error?.issues).toEqual([
        expect.objectContaining({ code: 'too_small', path: [fields, 'out', 'description'] }),
      ]);
    });
  }
});

it('requires a short summary exactly when the first sentence is too long', () => {
  const base = { title: 'Op', ports: {}, params: {}, errors: {} };
  const short = `${'a'.repeat(159)}. ${'b'.repeat(200)}.`;
  const long = `${'a'.repeat(160)}. More details.`;
  expect(opTextsSchema.safeParse({ ...base, description: short }).success).toBe(true);
  expect(opTextsSchema.safeParse({ ...base, description: short, summary: 'Short' }).success).toBe(
    false
  );
  expect(opTextsSchema.safeParse({ ...base, description: long }).success).toBe(false);
  expect(
    opTextsSchema.safeParse({ ...base, description: long, summary: 's'.repeat(160) }).success
  ).toBe(true);
  expect(
    opTextsSchema.safeParse({ ...base, description: long, summary: 's'.repeat(161) }).success
  ).toBe(false);
});

describe('BitsMixer ops', () => {
  it('uses the category as the ID prefix in the op table', () => {
    expect(pageSpecs.filter(spec => spec.id.split('.')[0] !== spec.category)).toEqual([]);
  });

  it('shows a parameter for one value or for several (visibleWhen)', () => {
    const spec = ops.find(o => o.spec.id === 'record.xml.to-json')?.spec;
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

  it('gives every decompressor and Extract file one Most output', () => {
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

  it('marks the counts of bytes with unit: bytes, read by every reader of the spec', () => {
    const marked = ops
      .flatMap(o => o.spec.params.filter(p => p.unit === 'bytes').map(p => `${o.spec.id} ${p.id}`))
      .sort();
    expect(marked).toEqual(
      [
        'analyse.bytes.entropy blockSize',
        'bits.logic.xor-bruteforce sample',
        'bits.rotate.bytes amount',
        'bridge.number.read offset',
        'bytes.range.slice length',
        'bytes.range.slice start',
        'bytes.range.stride length',
        'bytes.range.stride n',
        'bytes.range.stride offset',
        'cipher.rc4.crypt drop',
        'compress.archive.extract maxOutput',
        'compress.bzip2.decompress maxOutput',
        'compress.deflate.decompress maxOutput',
        'compress.xz.decompress maxOutput',
        'compress.zstd.decompress maxOutput',
        'generate.fill.pattern size',
        'generate.fill.zeros size',
        'generate.random.bytes size',
        'hash.blake2.blake2b length',
        'hash.blake2.blake2s length',
        'hash.blake3.digest length',
        'hash.shake.digest length',
        'image.raw.make rowBytes',
        'image.raw.to-bytes rowBytes',
        'kdf.argon2.derive length',
        'kdf.hkdf.derive length',
        'kdf.pbkdf2.derive length',
        'kdf.scrypt.derive length',
        'list.split.chunk size',
      ].sort()
    );
    // Every one is a number field's int: the field is what reads sizes
    for (const o of ops)
      for (const p of o.spec.params.filter(q => q.unit))
        expect([o.spec.id, p.id, p.type, p.control]).toEqual([o.spec.id, p.id, 'int', 'number']);
    // The schema and the rules: bytes only, an int only
    const found = <T>(x: T | undefined): T => {
      if (x === undefined) throw new Error('not found');
      return x;
    };
    const slice = found(ops.find(o => o.spec.id === 'bytes.range.slice')).spec;
    const withUnit = (unit: string, type = 'int') => ({
      ...slice,
      params: [{ ...slice.params[0], type, unit }],
    });
    expect(opSpecSchema.safeParse(withUnit('bytes')).success).toBe(true);
    expect(opSpecSchema.safeParse(withUnit('bits')).success).toBe(false);
    expect(checkOpSpecRules(opSpecSchema.parse(withUnit('bytes', 'number')))).toContainEqual(
      expect.stringContaining('a unit is an int param')
    );
    // The JSON Schema editors use
    expect(JSON.stringify(opSchemaJson())).toContain('"unit"');
    // The page's specs (Jest's virtual:bitsmixer-ops, the vite plugin's module in the app)
    const pageSlice = found(pageSpecs.find(s => s.id === 'bytes.range.slice'));
    expect(pageSlice.params.find(p => p.id === 'length')?.unit).toBe('bytes');
    const xz = found(pageSpecs.find(s => s.id === 'compress.xz.decompress'));
    expect(xz.params.find(p => p.id === 'maxOutput')?.unit).toBe('bytes');
    // The generators' loader (lib/ops.mjs: the op table, the texts, the vite plugin, fuzz, the
    // version bump): keeps it, and refuses a unit that isn't an int's bytes
    const script = (dir: string) =>
      `import { loadOps } from ${JSON.stringify(pathToFileURL(path.join(REPO, 'scripts/bitsmixer/lib/ops.mjs')).href)};` +
      `const o = loadOps(${JSON.stringify(dir)}); ` +
      `console.log(JSON.stringify(o.flatMap(x => x.spec.params.filter(p => p.unit).map(p => x.spec.id + ' ' + p.id))));`;
    const run = (dir: string) =>
      spawnNode(['--input-type=module', '-e', script(dir)], { encoding: 'utf8' });
    const real = run(OPS);
    expect(real.status).toBe(0);
    expect((JSON.parse(real.stdout) as string[]).sort()).toEqual(marked);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-unit-'));
    try {
      const dir = path.join(tmp, 'bytes', 'x');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'op.json'),
        JSON.stringify({
          id: 'bytes.x.y',
          category: 'bytes',
          params: [{ id: 'n', type: 'text', default: '', control: 'text', unit: 'bytes' }],
        })
      );
      fs.writeFileSync(path.join(dir, 'texts.en.json'), '{}');
      const bad = run(tmp);
      expect(bad.status).not.toBe(0);
      expect(bad.stderr).toContain('the unit "bytes" is an int param');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('writes an int’s bounds past 2^53 as strings, read exactly by every reader', () => {
    const found = <T>(x: T | undefined): T => {
      if (x === undefined) throw new Error('not found');
      return x;
    };
    // The spec's reader is Words' readInt (format/common/int-value.ts), in every reader
    const seed = found(ops.find(o => o.spec.id === 'hash.xxhash.digest')).spec;
    const withSeed = (patch: Record<string, unknown>) => ({
      ...seed,
      params: seed.params.map(p => (p.id === 'seed' ? { ...p, ...patch } : p)),
    });
    expect(checkOpSpecRules(opSpecSchema.parse(withSeed({})))).toEqual([]);
    // A JSON number past 2^53 isn't exact in every reader: refused, write it as a string
    expect(checkOpSpecRules(opSpecSchema.parse(withSeed({ max: 2 ** 64 })))).toContainEqual(
      expect.stringContaining('write it as a string')
    );
    expect(
      checkOpSpecRules(opSpecSchema.parse(withSeed({ max: '0x1' + '0'.repeat(16) })))
    ).toContainEqual(expect.stringContaining('inside 64 bits'));
    expect(checkOpSpecRules(opSpecSchema.parse(withSeed({ min: -1 })))).toContainEqual(
      expect.stringContaining('starts at 0 or more')
    );
    expect(checkOpSpecRules(opSpecSchema.parse(withSeed({ default: '0x10' })))).toEqual([]);
    // The page's specs keep the string; the generators' loader reads it
    const pageSeed = found(pageSpecs.find(s => s.id === 'generate.random.bytes')).params;
    expect(found(pageSeed.find(p => p.id === 'seed')).max).toBe('0xFFFFFFFFFFFFFFFF');
    const script =
      `import { intOfSpec } from ${JSON.stringify(pathToFileURL(path.join(REPO, 'scripts/bitsmixer/lib/ops.mjs')).href)};` +
      `console.log(String(intOfSpec('0xFFFFFFFFFFFFFFFF', 'x')));` +
      `try { intOfSpec(2 ** 64, 'the max'); } catch (e) { console.log(e.message); }`;
    const r = spawnNode(['--input-type=module', '-e', script], {
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('18446744073709551615');
    expect(r.stdout).toContain('the max: not an integer (past 2^53, a string');
  });

  it('lets a text output declare its preview’s summary, read by every reader of the spec', () => {
    const qr = ops.find(o => o.spec.id === 'generate.qr.make')?.spec;
    if (!qr) throw new Error('no Generate QR');
    expect(qr.outputs.map(p => [p.id, p.previewSummary])).toEqual([
      ['image', undefined],
      ['text', 'textArt'],
    ]);
    expect(checkOpSpecRules(qr)).toEqual([]);
    // Only the summaries there are, only on a text output
    const withSummary = (port: 'inputs' | 'outputs', index: number, summary: string) => ({
      ...qr,
      [port]: qr[port].map((p, k) => (k === index ? { ...p, previewSummary: summary } : p)),
    });
    expect(opSpecSchema.safeParse(withSummary('outputs', 1, 'lines')).success).toBe(false);
    expect(
      checkOpSpecRules(opSpecSchema.parse(withSummary('outputs', 0, 'textArt')))
    ).toContainEqual(expect.stringContaining("previewSummary is a text output's"));
    expect(
      checkOpSpecRules(opSpecSchema.parse(withSummary('inputs', 0, 'textArt')))
    ).toContainEqual(expect.stringContaining("previewSummary is an output's"));
    expect(JSON.stringify(opSchemaJson())).toContain('"previewSummary"');
    const page = pageSpecs.find(s => s.id === 'generate.qr.make');
    expect(page?.outputs.find(p => p.id === 'text')?.previewSummary).toBe('textArt');
  });

  it('finds the op folders', () => {
    expect(ops.length).toBeGreaterThanOrEqual(3);
  });

  it('op.schema.json is the zod schema', () => {
    expect(readJson(path.join(OPS, 'op.schema.json'))).toEqual(opSchemaJson([...formatIds]));
  });

  it('examples.schema.json is the zod schema', () => {
    expect(readJson(path.join(OPS, 'examples.schema.json'))).toEqual(examplesSchemaJson());
  });

  it('carries each examples.json on its op', () => {
    const withExamples = ops.filter(o => o.examples).map(o => o.spec.id);
    expect(withExamples).toEqual(
      expect.arrayContaining(['record.path.set', 'record.path.delete', 'text.template.fill'])
    );
  });

  it('rejects duplicate reader formats and invalid parameter presets', () => {
    const op = ops.find(op => op.spec.id === 'compress.deflate.decompress');
    if (!op) throw new Error('missing Deflate decompress spec');
    const spec = {
      ...op.spec,
      reads: ['zlib', { id: 'zlib', params: { format: 'invalid', missing: true } }],
    };
    expect(checkOpSpecRules(spec)).toEqual([
      'compress.deflate.decompress: reads: "zlib" is declared twice',
      'compress.deflate.decompress: reads "zlib": invalid preset for param "format"',
      'compress.deflate.decompress: reads "zlib": invalid preset for param "missing"',
    ]);
  });

  it("gives a parameter the length of its enum's value (lenBy)", () => {
    const spec = ops.find(o => o.spec.id === 'pq.slhdsa.keygen')?.spec;
    const seed = spec?.params.find(q => q.id === 'seed');
    const set = spec?.params.find(q => q.id === 'set');
    if (!spec || !seed || !set) throw new Error('missing SLH-DSA key generation spec');
    const sized = (values: Record<string, unknown>) => {
      const p = sizedParam(spec, seed, values);
      return [p.constraint, p.actionBytes];
    };
    expect(sized({ set: 'shake192s' })).toEqual([{ len: 72 }, 72]);
    expect(sized({ set: 'sha2v256f' })).toEqual([{ len: 96 }, 96]);
    // Not set: the default's
    expect(sized({})).toEqual([{ len: 48 }, 48]);
    expect(sizedParam(spec, seed, { set: 'unknown' })).toBe(seed);
    expect(sizedParam(spec, set, {})).toBe(set);

    const broken = (change: object) =>
      checkOpSpecRules({
        ...spec,
        params: spec.params.map(p => (p.id === 'seed' ? { ...p, ...change } : p)),
      });
    const len = { ...seed.lenBy?.len };
    expect(broken({})).toEqual([]);
    expect(broken({ constraint: { len: [48, 72, 96] } })).toEqual([]);
    expect(broken({ constraint: { len: 48 } })).toEqual([
      'pq.slhdsa.keygen: param "seed": lenBy has a length the constraint refuses',
    ]);
    expect(broken({ actionBytes: 48 })).toEqual([
      'pq.slhdsa.keygen: param "seed": lenBy takes the place of actionBytes',
    ]);
    expect(broken({ lenBy: { param: 'seed', len } })).toEqual([
      'pq.slhdsa.keygen: param "seed": lenBy needs an enum parameter',
    ]);
    delete len.sha2v128s;
    expect(broken({ lenBy: { param: 'set', len } })).toEqual([
      'pq.slhdsa.keygen: param "seed": lenBy needs one length for each value of "set"',
    ]);
  });

  it('Generate’s byte count is a length the constraint allows', () => {
    const spec = ops.find(o => o.spec.id === 'cipher.aes.encrypt')?.spec;
    if (!spec) throw new Error('missing AES encrypt');
    const problems = (len: unknown, actionBytes: number) =>
      checkOpSpecRules({
        ...spec,
        params: spec.params.map(p =>
          p.id === 'key' ? ({ ...p, constraint: { len }, actionBytes } as typeof p) : p
        ),
      });
    const refused = [
      'cipher.aes.encrypt: param "key": Generate needs a byte count its constraint allows',
    ];
    expect(problems(32, 32)).toEqual([]);
    expect(problems([16, 24, 32], 24)).toEqual([]);
    expect(problems({ min: 1, max: 40 }, 40)).toEqual([]);
    expect(problems(undefined, 7)).toEqual([]);
    expect(problems(32, 16)).toEqual(refused);
    expect(problems([16, 24, 32], 20)).toEqual(refused);
    expect(problems({ min: 1, max: 40 }, 41)).toEqual(refused);
  });

  it('has unique ids', () => {
    const ids = ops.map(o => o.spec.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // Bypass (bitsmixer-nodes.md 2.10): every op's pair is known. An op is inferred (one
  // input and one output of the same type), declared (`passThrough`, listed here), or listed as
  // none with its reason, which its greyed menu item gives. A new op that is none of these fails
  // until it declares its pair or is listed
  it("knows every op's bypass", () => {
    const DECLARED: Record<string, string> = {
      'bytes.join.concat': 'a → out',
      'record.path.query': 'in → out',
      'text.encoding.fix-mojibake': 'in → out',
      // Its Password input made it two ports; its bypass stays the archive's
      'compress.archive.extract': 'in → out',
      // The Orientation input made it two ports
      'image.area.turn': 'in → out',
      // The Weak key output is internal; the pair is the bytes
      'cipher.des.decrypt': 'in → out',
      'cipher.des.encrypt': 'in → out',
      // The tree ops: a tree in, a tree out (Set's value and Set's and Delete's Count beside it)
      'record.path.set': 'in → out',
      'record.path.delete': 'in → out',
      'record.tree.merge': 'a → out',
      // Line ends: Found beside the text; bypassed, the text goes on as it came
      'text.lines.ends': 'in → text',
      // The palette's bytes are its second port
      'image.palette.set': 'in → image',
      // The picture that is drawn on goes on as it came
      'image.combine.raster': 'destination → out',
    };
    const NONE: Record<string, string> = {
      'image.raw.make': 'bytes in, image out',
      'image.file.decode': 'several ports, no passThrough',
      'image.qr.read': 'several ports, no passThrough',
      // Its internal Facts aren't counted
      'image.svg.draw': 'bytes in, image out',
      'image.raw.to-bytes': 'image in, bytes out',
      'image.file.encode': 'image in, bytes out',
      'image.bits.lowest': 'image in, bytes out',
      'image.channels.split': 'several ports, no passThrough',
      'image.channels.join': 'several ports, no passThrough',
      'image.view.tiles': 'image in, bytes out',
      'image.view.fit': 'several ports, no passThrough',
      'image.compare.images': 'several ports, no passThrough',
      'image.analyse.histogram': 'several ports, no passThrough',
      // The Tree node's rows: slots of any type in, a tree out
      'record.tree.build': 'bytes in, record out',
      'generate.fake.data': 'no input',
      'generate.fill.counter': 'no input',
      'generate.fill.pattern': 'no input',
      'generate.fill.zeros': 'no input',
      'generate.random.bytes': 'no input',
      'generate.uuid.make': 'no input',
      'date.clock.now': 'no input',
      'date.calendar.difference': 'several ports, no passThrough',
      'generate.qr.make': 'several ports, no passThrough',
      'token.jwt.decode': 'several ports, no passThrough',
      'token.jwt.verify': 'several ports, no passThrough',
      'token.jwt.sign': 'several ports, no passThrough',
      'date.calendar.parts': 'text in, record out',
      'date.epoch.from-number': 'number in, text out',
      'date.epoch.to-number': 'text in, number out',
      'record.path.check': 'no input',
      // Entropy's number and list, Byte frequency's list, Strings' three outputs
      'analyse.bytes.entropy': 'several ports, no passThrough',
      'analyse.bytes.frequency': 'bytes in, list out',
      'analyse.format.detect': 'several ports, no passThrough',
      'analyse.uuid.read': 'text in, record out',
      'extract.strings.find': 'several ports, no passThrough',
      'compress.archive.list': 'several ports, no passThrough',
      // Detect's note (internal)
      'compress.archive.detect': 'bytes in, text out',
      // The parsers' second output, Comments: two ports, none of them bytes
      'parse.json.parse': 'several ports, no passThrough',
      'parse.yaml.parse': 'several ports, no passThrough',
      'parse.toml.parse': 'several ports, no passThrough',
      'parse.xml.parse': 'several ports, no passThrough',
      'parse.html.parse': 'several ports, no passThrough',
      // Parse CSV's tree and the delimiter it read with (internal)
      'parse.csv.parse': 'several ports, no passThrough',
      // A record, a text and a list
      'parse.media.parse': 'several ports, no passThrough',
      // The fields, the errors and the format's id
      'parse.format.read': 'several ports, no passThrough',
      // A record alone: P-lists have no comments
      'parse.plist.parse': 'bytes in, record out',
      'format.json.format': 'record in, text out',
      // The conversions, as Format JSON
      'format.yaml.format': 'record in, text out',
      'format.toml.format': 'record in, text out',
      'format.xml.format': 'record in, text out',
      'format.csv.format': 'record in, text out',
      'record.xml.to-json': 'record in, text out',
      'record.path.bool': 'record in, bool out',
      'record.path.bytes': 'record in, bytes out',
      'record.path.number': 'record in, number out',
      'record.path.text': 'record in, text out',
      'text.encoding.decode': 'bytes in, text out',
      'text.encoding.encode': 'text in, bytes out',
      'text.template.fill': 'bytes in, text out',
      'text.encoding.detect': 'several ports, no passThrough',
      'text.lines.index': 'text in, bytes out',
      // The text ops: Find all's and Find bytes' three outputs; a text into a bool
      'text.regex.find': 'several ports, no passThrough',
      'text.regex.test': 'bytes in, bool out',
      // Contains text, a text into a bool
      'text.test.contains': 'text in, bool out',
      // The number bridges, the list ops on numbers and bools, the Math ops with two
      // inputs or another type out
      'bridge.number.is': 'text in, bool out',
      'bridge.number.read': 'bytes in, number out',
      'bridge.number.to-text': 'number in, text out',
      'bridge.number.write': 'number in, bytes out',
      'generate.list.range': 'no input',
      'generate.password.make': 'no input',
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
      // The Check monitor's ops, a test or a measure of another type, or two inputs
      'bytes.measure.size': 'bytes in, number out',
      'bytes.test.contains': 'bytes in, bool out',
      'bytes.test.equal': 'several ports, no passThrough',
      'math.compare.within': 'several ports, no passThrough',
      'math.logic.checks': 'several ports, no passThrough',
      'record.path.kinds': 'record in, list out',
      'text.compare.compare': 'several ports, no passThrough',
      'record.test.equal': 'several ports, no passThrough',
      'text.measure.length': 'text in, number out',
      'text.test.utf8': 'bytes in, bool out',
      // The Diff monitor's ops: two values compared, and the pick of their answers
      'bytes.diff.ranges': 'several ports, no passThrough',
      'text.diff.lines': 'several ports, no passThrough',
      'text.diff.patch': 'several ports, no passThrough',
      'text.diff.pick': 'several ports, no passThrough',
      // Lists: a list in or out of a single value, or a record in
      'bridge.text.to-number': 'text in, number out',
      'bridge.leb128.decode': 'several ports, no passThrough',
      'bridge.leb128.encode': 'number in, bytes out',
      'list.split.split': 'bytes in, list out',
      'list.split.chunk': 'bytes in, list out',
      'image.animation.encode': 'list in, bytes out',
      'list.join.join': 'list in, bytes out',
      'list.shape.count': 'list in, number out',
      'list.shape.item-at': 'list in, bytes out',
      'list.shape.first': 'list in, bytes out',
      'list.shape.last': 'list in, bytes out',
      'record.path.list': 'record in, list out',
      // The checksums, a number out of bytes
      'hash.adler32.checksum': 'bytes in, number out',
      'hash.crc.checksum': 'bytes in, number out',
      'hash.simple.checksum': 'bytes in, number out',
      'hash.luhn.check-digit': 'several ports, no passThrough',
      // AES encrypt's and ChaCha20-Poly1305 encrypt's Tag; the post-quantum ops' keys,
      // two inputs or none
      'cipher.aes.encrypt': 'several ports, no passThrough',
      'cipher.chacha20.poly1305-encrypt': 'several ports, no passThrough',
      'pq.mldsa.keygen': 'no input',
      'pq.mldsa.sign': 'several ports, no passThrough',
      'pq.mldsa.verify': 'several ports, no passThrough',
      'pq.slhdsa.keygen': 'no input',
      'pq.slhdsa.sign': 'several ports, no passThrough',
      'pq.slhdsa.verify': 'several ports, no passThrough',
      // Argon2's key and its text, a password beside the stored text
      'kdf.argon2.derive': 'several ports, no passThrough',
      'kdf.argon2.verify': 'several ports, no passThrough',
      'pki.key.open': 'several ports, no passThrough',
      'pki.pkcs12.open': 'several ports, no passThrough',
      'pki.x25519.keygen': 'no input',
      'pki.x25519.agree': 'several ports, no passThrough',
      'pq.mlkem.decapsulate': 'several ports, no passThrough',
      'pq.mlkem.encapsulate': 'several ports, no passThrough',
      'pq.mlkem.keygen': 'no input',
      // The analysis and cracking ops: a number out of bytes, or two inputs or several outputs
      'analyse.bytes.coincidence': 'bytes in, number out',
      'analyse.bytes.chi-square': 'bytes in, number out',
      'bits.logic.xor-bruteforce': 'several ports, no passThrough',
      'cipher.rot.bruteforce': 'several ports, no passThrough',
      'analyse.bytes.distance': 'several ports, no passThrough',
      // The keys and certificates ops: PEM and OIDs between bytes and text, the parsers' records,
      // PEM decode's label and Public key's three outputs
      'parse.tlv.parse': 'bytes in, record out',
      'encode.bcd.decode': 'bytes in, text out',
      'encode.bcd.encode': 'text in, bytes out',
      'encode.pem.decode': 'several ports, no passThrough',
      'encode.pem.encode': 'bytes in, text out',
      'encode.oid.decode': 'bytes in, text out',
      'encode.oid.encode': 'text in, bytes out',
      'parse.asn1.parse': 'bytes in, record out',
      'pki.x509.parse': 'bytes in, record out',
      'pq.key.read': 'bytes in, record out',
      'pki.key.public': 'several ports, no passThrough',
      // The web values ops: the parsers' two records, Compose URI's Query beside its URI
      'web.cookie.parse': 'several ports, no passThrough',
      'web.uri.parse': 'several ports, no passThrough',
      'web.uri.compose': 'several ports, no passThrough',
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

  // Repeat's *until it fails*: every op declares whether some inputs fail it, the
  // repeatable ones listed here so a new op's answer is a choice; `failsWith` names a parameter
  it('knows which repeatable ops fail on some inputs', () => {
    const FAILS = [
      'bits.arithmetic.add-key',
      'bytes.pad.unpad',
      'cipher.aes.decrypt',
      'cipher.chacha20.crypt',
      'cipher.chacha20.poly1305-decrypt',
      'compress.archive.extract',
      'compress.bzip2.decompress',
      'compress.deflate.decompress',
      'compress.xz.decompress',
      'compress.zstd.decompress',
      'date.calendar.shift',
      'date.text.format',
      'date.text.parse',
      'encode.base32.decode',
      'encode.base58.decode',
      'encode.base64.decode',
      'encode.base85.decode',
      'encode.base85.encode',
      'encode.hex.decode',
      'encode.qp.decode',
      'encode.radix.decode',
      'encode.radix.encode',
      'encode.url.decode',
      // Text that isn't UTF-8, an escape a style doesn't have, a code past U+10FFFF
      'encode.charcode.decode',
      'encode.charcode.encode',
      'encode.string.escape',
      'encode.string.unescape',
      'encode.unicode.escape',
      'encode.unicode.unescape',
      // Text that isn't UTF-8
      'text.unicode.normalize',
      'text.unicode.remove-diacritics',
      // A line that isn't an IPv4 address, a bad MIME encoded word
      'text.ip.convert',
      'encode.mime.decode',
      // A part outside the picture, a channel or a bit it doesn't have, an index past the palette
      'image.area.crop',
      'image.bits.plane',
      'image.palette.set',
      // A source past the edge, pictures of two depths
      'image.combine.raster',
      // A kernel that isn't numbers in rows
      'image.filter.convolve',
      'record.path.record',
      // An item that By doesn't take: a float in a running AND
      'list.accumulate.numbers',
      // A float where integers are taken, the highest bit of 0
      'math.bits.one',
      'math.bits.shift',
      'math.width.change',
      // HKDF's Expand on a pseudorandom key shorter than the hash
      'kdf.hkdf.derive',
      // Not whole blocks with no padding, a bad PKCS #7 padding, a key of another
      // variant's length (DES's pair declared: its Weak key output is internal)
      'cipher.blowfish.decrypt',
      'cipher.blowfish.encrypt',
      'cipher.des.decrypt',
      'cipher.des.encrypt',
      // The tree ops: a path that isn't JSONPath, an XML tree, a type clash Merge refuses
      'record.path.delete',
      'record.tree.merge',
      'record.path.set',
      // Compose cookie's text in and out: its own header isn't JSON, a value it can't write
      'web.cookie.compose',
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

  // Repeat: the ops with a bypass pair, when they're pure; every such op is pure today
  it('repeats the ops with a bypass pair', () => {
    for (const { spec } of ops) {
      const b = bypassPair(spec);
      const r = repeatPair(spec);
      if (isBypassPair(b)) expect(r).toEqual(spec.purity === 'pure' ? b : { kind: 'impure' });
      else expect(r).toEqual(b);
      if (isBypassPair(b)) expect(spec.purity).toBe('pure');
    }
  });
});

describe("An op's examples", () => {
  const example = (id: string, op = 'text.case.change') => ({
    id,
    source: 'written by hand',
    graph: {
      nodes: {
        src: { type: 'input' as const, value: { text: 'abc', valueType: 'text' as const } },
        op: { type: 'op' as const, op, opVersion: 1, params: { case: 'upper' } },
      },
      wires: [{ from: 'src.out', to: 'op.in' }],
    },
    steps: [
      {
        name: 'the output',
        request: { node: 'op' },
        expect: { outcome: 'value' as const, out: { text: 'ABC' } },
      },
    ],
  });
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-examples-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('an op folder without examples.json has none', () => {
    expect(readOpExamples(dir)).toBeUndefined();
  });

  it('a file that is not JSON fails with its path', () => {
    fs.writeFileSync(path.join(dir, 'examples.json'), '{ "examples": [');
    expect(() => readOpExamples(dir)).toThrow(/examples\.json: /);
  });

  it("a file that doesn't fit the schema fails with its path and the place", () => {
    const bad = { examples: [{ ...example('a'), id: 'Not_Kebab' }] };
    fs.writeFileSync(path.join(dir, 'examples.json'), JSON.stringify(bad));
    expect(() => readOpExamples(dir)).toThrow(/examples\.json: examples\.0\.id: /);
    const five = { examples: ['a', 'b', 'c', 'd', 'e'].map(id => example(id)) };
    fs.writeFileSync(path.join(dir, 'examples.json'), JSON.stringify(five));
    expect(() => readOpExamples(dir)).toThrow(/examples\.json: examples: /);
  });

  it('reads a good file', () => {
    fs.writeFileSync(path.join(dir, 'examples.json'), JSON.stringify({ examples: [example('a')] }));
    expect(readOpExamples(dir)?.examples.map(e => e.id)).toEqual(['a']);
  });

  it('refuses a step name used twice in one example, naming the example', () => {
    const twice = example('twice');
    twice.steps.push({ ...twice.steps[0] });
    expect(
      checkOpExamples(
        { id: 'text.case.change' },
        { examples: { twice: 'T.' } },
        { examples: [twice] }
      )
    ).toEqual(['text.case.change examples: "twice": the step name "the output" is used twice']);
  });

  it('refuses an input that no input node can give, and a list of texts and hex', () => {
    type Value = Parameters<typeof checkOpExamples>[2]['examples'][number]['graph']['nodes'];
    const problems = (value: unknown, expected?: unknown) => {
      const base = example('a');
      const nodes = { ...base.graph.nodes, src: { type: 'input', value } } as Value;
      const steps = expected
        ? [{ ...base.steps[0], expect: { outcome: 'value' as const, list: expected as never } }]
        : base.steps;
      const file = { examples: [{ ...base, graph: { ...base.graph, nodes }, steps }] };
      return checkOpExamples({ id: 'text.case.change' }, { examples: { a: 'A.' } }, file).map(p =>
        p.replace('text.case.change examples: "a": ', '')
      );
    };
    const list = (type: string, ...items: unknown[]) => ({ list: { type, items } });
    const [number, chosen] = [{ hex: '000008000a' }, { hex: '000208000a' }];
    const infinity = { hex: '01014000000000000000f07f' };
    for (const good of [
      { ...chosen, valueType: 'number' },
      { ...infinity, valueType: 'number' },
      list('number', number),
      list('number'),
      list('bool', { hex: '00' }, { hex: '01' }),
      list('bytes', { hex: 'ff' }, { hex: '' }),
      list('text', { text: 'a' }, { text: '' }),
    ])
      expect(problems(good)).toEqual([]);
    for (const [bad, why] of [
      [{ hex: '01', valueType: 'bool' }, 'no input node gives a single true or false'],
      [{ text: '10', valueType: 'number' }, "a number is given as the engine's bytes"],
      [{ hex: '0a', valueType: 'number' }, "0a isn't a number value"],
      [list('number', { text: '10' }), 'a list of numbers has its items as hex'],
      [list('number', chosen), "a List node's numbers have no width of their own"],
      [list('number', infinity), 'a List node takes finite numbers only'],
      [list('bool', { hex: '02' }), "02 isn't a bool"],
      [list('text', { text: 'a\nb' }), 'none has a line break'],
      [list('text', { hex: '61' }), 'a list of texts has its items as text'],
      [list('bytes', { text: 'a' }, { hex: 'ff' }), 'all as text or all as hex'],
    ] as const)
      expect(problems(bad)).toEqual([expect.stringContaining(why)]);
    const mixed = { type: 'bytes', items: [{ text: 'a' }, { hex: 'ff' }] };
    expect(problems({ text: 'a' }, mixed)).toEqual([
      'the step "the output" expects a list with items as text and as hex',
    ]);
  });

  it("keeps the rules a schema can't say", () => {
    const spec = { id: 'text.case.change' };
    const big = example('big');
    big.graph.nodes.src.value.text = 'x'.repeat(1025);
    const file = {
      examples: [
        example('a'),
        example('a'),
        example('other', 'text.trim.trim'),
        {
          ...example('wires'),
          graph: { ...example('w').graph, wires: [{ from: 'x.out', to: 'op.in' }] },
        },
        { ...example('steps'), steps: [{ ...example('s').steps[0], request: { node: 'nope' } }] },
        big,
      ],
    };
    const texts = {
      examples: { a: 'A.', other: 'Other.', wires: 'W.', steps: 'S.', stray: 'Stray.' },
    };
    const versions = new Map([['text.case.change', 1]]);
    expect(checkOpExamples(spec, texts, file, versions)).toEqual([
      'text.case.change examples: the id "a" is used twice',
      `text.case.change examples: "other": the graph doesn't use text.case.change`,
      `text.case.change examples: "other": op runs text.trim.trim, which isn't an op`,
      'text.case.change examples: "wires": the wire x.out -> op.in names no node x',
      'text.case.change examples: "steps": the step "the output" requests no node of the graph',
      'text.case.change examples: "big" has no caption (texts.en.json examples.big)',
      'text.case.change examples: "big": the input src holds 1025 bytes, more than 1024',
      'text.case.change examples: the caption examples.stray has no example',
    ]);
  });
});

describe("An op's error texts", () => {
  const texts = (errors: Record<string, string>) => ({
    title: 'Op',
    description: 'What it does',
    ports: {},
    params: {},
    errors,
  });
  const spec = () => {
    const op = ops.find(o => o.spec.id === 'parse.csv.parse');
    if (!op) throw new Error('Parse CSV is missing');
    return op.spec;
  };

  it('takes a plural form beside its error, as i18next names it', () => {
    const t = texts({ fieldCount: '{{count}} fields', fieldCount_one: '{{count}} field' });
    expect(opTextsSchema.safeParse(t).success).toBe(true);
    expect(checkOpTexts(spec(), opTextsSchema.parse(t))).not.toContainEqual(
      expect.stringContaining('fieldCount')
    );
  });

  it('refuses a plural form without its error, and a suffix that isn’t a plural form', () => {
    const lone = opTextsSchema.parse(texts({ fieldCount_one: '{{count}} field' }));
    expect(checkOpTexts(spec(), lone)).toContain(
      'parse.csv.parse texts: error "fieldCount_one" has no "fieldCount" beside it'
    );
    expect(opTextsSchema.safeParse(texts({ fieldCount_single: 'x' })).success).toBe(false);
  });
});
