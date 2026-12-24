/**
 * What the op-spec suites share: the op folders under src-shared/ops read once, and the checks of
 * each folder (spec rules, texts, vectors, round trips), which the suites run by category
 */
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { findOpDirs } from './op-folders';
import {
  checkOpExamples,
  checkOpSpecRules,
  checkOpTexts,
  opExamplesSchema,
  opSpecSchema,
  opTextsSchema,
  resolveSharedParams,
  sharedParamsSchema,
  type OpExamples,
  type OpSpec,
  type OpTexts,
} from './op-spec';
import { placeholders } from './op-texts';

export const OPS = path.resolve(__dirname, '../../../ops');
export const REPO = path.resolve(__dirname, '../../../..');
export const formatIds = new Set(
  Array.from(
    fs
      .readFileSync(path.join(REPO, 'src-shared/cpp/bineye/detect/formats.inc'), 'utf8')
      .matchAll(/^FORMAT\("([a-z0-9+-]+)"/gm),
    m => m[1]
  )
);

export const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));

// The parameters several ops share, resolved before the spec is checked
export const shared = sharedParamsSchema.parse(readJson(path.join(OPS, 'shared-params.json')));

export interface Op {
  dir: string;
  rel: string;
  spec: OpSpec;
  texts: OpTexts;
  /** Its examples.json, when it has one */
  examples?: OpExamples;
}

/**
 * An op folder's examples.json, checked against its schema; undefined when the folder has none.
 * Throws naming the file when it isn't JSON or doesn't fit the schema
 */
export function readOpExamples(dir: string): OpExamples | undefined {
  const file = path.join(dir, 'examples.json');
  if (!fs.existsSync(file)) return undefined;
  const where = path.relative(REPO, file).split(path.sep).join('/');
  let raw: unknown;
  try {
    raw = readJson(file);
  } catch (e) {
    throw new Error(`${where}: ${(e as Error).message}`);
  }
  const parsed = opExamplesSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`${where}: ${issues.join('; ')}`);
  }
  return parsed.data;
}

export const ops: Op[] = findOpDirs(OPS).map(dir => ({
  dir,
  rel: path.relative(OPS, dir).split(path.sep).join('/'),
  spec: opSpecSchema.parse(resolveSharedParams(readJson(path.join(dir, 'op.json')), shared)),
  texts: opTextsSchema.parse(readJson(path.join(dir, 'texts.en.json'))),
  examples: readOpExamples(dir),
}));
const opVersions = new Map(ops.map(o => [o.spec.id, o.spec.version]));
const engineTexts = readJson(path.join(OPS, 'engine.texts.en.json')) as {
  errors: Record<string, string>;
};

/** The categories each suite of the op folders checks; the last suite takes the rest */
export const FOLDER_GROUPS: Record<string, string[]> = {
  hash: ['hash'],
  math: ['math'],
  cipher: ['cipher'],
  rest: [],
};

/** Per-folder checks of the ops in the categories of one group (`rest`: those no group names) */
export function describeOpFolders(group: keyof typeof FOLDER_GROUPS): void {
  const named = new Set(Object.values(FOLDER_GROUPS).flat());
  const mine = ops.filter(o =>
    FOLDER_GROUPS[group].length
      ? FOLDER_GROUPS[group].includes(o.spec.category)
      : !named.has(o.spec.category)
  );
  describe('BitsMixer ops', () => {
    describe.each(mine.map(o => [o.rel, o] as const))('%s', (_rel, op) => {
      it('is in the folder of its category', () => {
        expect(op.rel.split('/')[0]).toBe(op.spec.category);
      });

      it("keeps the spec's rules", () => {
        expect(checkOpSpecRules(op.spec)).toEqual([]);
        const reads = (op.spec.reads ?? []).map(read =>
          typeof read === 'string' ? read : read.id
        );
        expect(new Set(reads).size).toBe(reads.length);
        expect(reads.filter(id => !formatIds.has(id))).toEqual([]);
      });

      it('has complete texts', () => {
        expect(checkOpTexts(op.spec, op.texts)).toEqual([]);
      });

      it("keeps its examples' rules, or has none and no captions", () => {
        if (op.examples)
          expect(checkOpExamples(op.spec, op.texts, op.examples, opVersions)).toEqual([]);
        else expect(Object.keys(op.texts.examples ?? {})).toEqual([]);
      });

      it('names a source for every vectors file, and its cases fit the spec', () => {
        const dir = path.join(op.dir, 'vectors');
        // One check per case is hot (thousands of cases in a series): failures are collected, not asserted
        const wrong: string[] = [];
        const is = (where: string, actual: unknown, want: unknown = true) => {
          if (!isDeepStrictEqual(actual, want))
            wrong.push(`${where}: got ${JSON.stringify(actual)}, want ${JSON.stringify(want)}`);
        };
        const files = fs.existsSync(dir)
          ? fs.readdirSync(dir).filter(f => f.endsWith('.json'))
          : [];
        expect(files.length).toBeGreaterThan(0);
        const params = new Set(op.spec.params.map(p => p.id));
        const wired = new Set(op.spec.params.filter(p => p.port).map(p => p.id));
        // A variadic input stands for its numbered ports, as lib/ops.mjs expands it
        const inputs = new Set(
          op.spec.inputs.flatMap(p =>
            p.variadic
              ? Array.from({ length: p.variadic.max }, (_, k) => `${p.id}${k + 1}`)
              : [p.id]
          )
        );
        const outputs = new Set(op.spec.outputs.map(p => p.id));
        for (const f of files) {
          const doc = readJson(path.join(dir, f)) as {
            source?: string;
            // One generated input at every length, a digest each (xxHash's sanity values)
            series?: {
              name: string;
              params?: Record<string, unknown>;
              generate: Record<string, unknown>;
              from?: number;
              hex: string[];
            }[];
            cases?: {
              name: string;
              params?: Record<string, unknown>;
              in: Record<string, unknown>;
              out?: Record<string, unknown>;
              error?: string | { key: string; values?: Record<string, string> };
              back?: { op: string; params?: Record<string, unknown> };
              keep?: boolean;
            }[];
          };
          expect(typeof doc.source).toBe('string');
          expect(doc.source?.length).toBeGreaterThan(0);
          // A series is its cases, as vectors.cpp's expandSeries makes them
          const cases = [
            ...(doc.cases ?? []),
            ...(doc.series ?? []).flatMap(sr => {
              is(
                f,
                sr.hex.every(h => /^([0-9a-f]{2})+$/.test(h))
              );
              return sr.hex.map((hex, k) => ({
                name: `${sr.name}, ${(sr.from ?? 0) + k} bytes`,
                params: sr.params,
                in: { in: { generate: { ...sr.generate, size: (sr.from ?? 0) + k } } } as Record<
                  string,
                  unknown
                >,
                out: { out: { hex } } as Record<string, unknown>,
                error: undefined,
                back: undefined,
                keep: undefined,
              }));
            }),
          ];
          expect(cases.length).toBeGreaterThan(0);
          for (const c of cases) {
            const where = `${f}: ${c.name}`;
            // Unknown params are allowed only in cases that expect the engine's paramUnknown
            const key = typeof c.error === 'string' ? c.error : c.error?.key;
            if (key !== 'engine.errors.paramUnknown') {
              for (const p of Object.keys(c.params ?? {})) is(where, params.has(p));
            }
            for (const p of Object.keys(c.in)) {
              is(where, inputs.has(p) || wired.has(p));
            }
            for (const p of Object.keys(c.out ?? {})) is(where, outputs.has(p));
            // Out or error; or `back` alone (a compressor proven by its way back); or `keep` alone
            // (an output that the op's oracle decodes)
            const one =
              c.back || (c.keep && !c.out && !c.error)
                ? c.out === undefined && c.error === undefined
                : (c.out === undefined) !== (c.error === undefined);
            is(where, one);
            if (key) {
              const [scope, ...rest] = key.startsWith('engine.')
                ? ['engine', ...key.slice('engine.'.length).split('.')]
                : [op.spec.id, ...key.slice(op.spec.id.length + 1).split('.')];
              is(where, rest[0], 'errors');
              // `<op id>.errors.*`: any of the op's own errors (JSONTestSuite's n_ files)
              if (rest[1] === '*' && scope !== 'engine') continue;
              const text =
                scope === 'engine' ? engineTexts.errors[rest[1]] : op.texts.errors[rest[1]];
              is(where, typeof text, 'string');
              // The values the vector expects are the ones the text shows (an item's number and
              // count, are the "Item 7 of 12:" before it, the page's for every error)
              if (typeof c.error === 'object' && c.error.values) {
                const shown = Object.keys(c.error.values).filter(
                  k => k !== 'item' && k !== 'items'
                );
                is(where, shown.sort(), [...new Set(placeholders(text))].sort());
              }
            }
          }
        }
        expect(wrong).toEqual([]);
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
        // inputs); a LICENSE and a subfolder's *.md say where the files come from, and a top-level
        // src/ holds the sources and build scripts the built inputs are made from, not inputs
        const files: string[] = [];
        const walk = (sub: string): void => {
          for (const e of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
            const rel = sub ? `${sub}/${e.name}` : e.name;
            if (e.isDirectory()) {
              if (rel !== 'src') walk(rel);
            } else if (e.name !== 'LICENSE' && !e.name.endsWith(sub ? '.md' : '.json'))
              files.push(rel);
          }
        };
        walk('');
        for (const f of files) expect([f, named.has(f)]).toEqual([f, true]);
        // A file of another op's vectors folder (List archive's vectors name Extract
        // file's archives, kept once) must be there; its own folder's rule counts it
        for (const f of named) {
          const elsewhere = f.startsWith('../') && fs.existsSync(path.join(dir, f));
          expect([f, elsewhere || files.includes(f)]).toEqual([f, true]);
        }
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
}
