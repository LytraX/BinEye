/**
 * @jest-environment node
 *
 * The documentation check (op-docs.ts, run by check-op-docs.mjs) on op folders made for each case
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkOpDocs } from './op-docs';

let ops: string;

/** An op folder: op.json, texts.en.json with these captions, and examples.json with these ids */
function op(
  rel: string,
  { internal = false, captions, examples }: {
    internal?: boolean;
    captions?: Record<string, string>;
    examples?: string[];
  } = {}
) {
  const dir = path.join(ops, rel);
  const id = rel.replace('/', '.') + '.run';
  fs.mkdirSync(dir, { recursive: true });
  const json = (file: string, v: unknown) =>
    fs.writeFileSync(path.join(dir, file), JSON.stringify(v));
  json('op.json', { id, version: 1, ...(internal ? { internal: true } : {}) });
  json('texts.en.json', { title: 'T', ...(captions ? { examples: captions } : {}) });
  if (examples) {
    json('examples.json', {
      examples: examples.map(ex => ({
        id: ex,
        source: 'written by hand',
        graph: {
          nodes: {
            src: { type: 'input', value: { text: 'abc', valueType: 'text' } },
            op: { type: 'op', op: id, opVersion: 1 },
          },
          wires: [{ from: 'src.out', to: 'op.in' }],
        },
        steps: [{ name: 'out', request: { node: 'op' }, expect: { outcome: 'value', out: { text: 'ABC' } } }],
      })),
    });
  }
  return id;
}

const captioned = (...ids: string[]) => Object.fromEntries(ids.map(id => [id, `${id}.`]));

beforeEach(() => {
  ops = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-op-docs-'));
});

afterEach(() => {
  fs.rmSync(ops, { recursive: true, force: true });
});

describe("an op's examples, required by the check", () => {
  it('every public op with examples and captions, an internal op with none: no problem', () => {
    op('text/upper', { examples: ['one', 'two'], captions: captioned('one', 'two') });
    op('text/index', { internal: true });
    expect(checkOpDocs(ops, [])).toEqual([]);
  });

  it('a public op without examples.json', () => {
    op('text/upper');
    expect(checkOpDocs(ops, [])).toEqual([
      'text/upper: text.upper.run is a public op without an examples.json (one to four examples)',
    ]);
  });

  it('five examples', () => {
    const five = ['a', 'b', 'c', 'd', 'e'];
    op('text/upper', { examples: five, captions: captioned(...five) });
    expect(checkOpDocs(ops, [])).toEqual([
      'text/upper/examples.json: examples: Too big: expected array to have <=4 items',
    ]);
  });

  it('a caption without an example', () => {
    op('text/upper', { examples: ['one'], captions: captioned('one', 'two') });
    op('text/lower', { examples: ['one'], captions: captioned('one') });
    op('text/title', { captions: captioned('alone') });
    expect(checkOpDocs(ops, ['text.title.run'])).toEqual([
      'text/title: the caption examples.alone has no example',
      'text/upper: text.upper.run examples: the caption examples.two has no example',
    ]);
  });

  it('an example without a caption', () => {
    op('text/upper', { examples: ['one', 'two'], captions: captioned('one') });
    expect(checkOpDocs(ops, [])).toEqual([
      'text/upper: text.upper.run examples: "two" has no caption (texts.en.json examples.two)',
    ]);
  });

  it('an id twice', () => {
    op('text/upper', { examples: ['one', 'one'], captions: captioned('one') });
    expect(checkOpDocs(ops, [])).toEqual([
      'text/upper: text.upper.run examples: the id "one" is used twice',
    ]);
  });

  it("an example whose graph doesn't run its op", () => {
    const id = op('text/upper', { examples: ['one'], captions: captioned('one') });
    op('text/lower', { examples: ['one'], captions: captioned('one') });
    const file = path.join(ops, 'text/upper/examples.json');
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8').replace(`"op":"${id}"`, '"op":"text.lower.run"')
    );
    expect(checkOpDocs(ops, [])).toEqual([
      `text/upper: ${id} examples: "one": the graph doesn't use ${id}`,
    ]);
  });

  it('two steps of one example with one name, refused with the example', () => {
    op('text/upper', { examples: ['one'], captions: captioned('one') });
    const file = path.join(ops, 'text/upper/examples.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    doc.examples[0].steps.push(doc.examples[0].steps[0]);
    fs.writeFileSync(file, JSON.stringify(doc));
    expect(checkOpDocs(ops, [])).toEqual([
      'text/upper: text.upper.run examples: "one": the step name "out" is used twice',
    ]);
  });

  it('a file that is not JSON names its path', () => {
    op('text/upper', { captions: captioned('one') });
    fs.writeFileSync(path.join(ops, 'text/upper/examples.json'), '{ "examples": [');
    const problems = checkOpDocs(ops, []);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^text\/upper\/examples\.json: /);
  });
});

describe('the allowlist only shrinks', () => {
  it('a listed op without examples: no problem', () => {
    op('text/lower');
    op('text/upper');
    expect(checkOpDocs(ops, ['text.lower.run', 'text.upper.run'])).toEqual([]);
  });

  it("a listed op whose examples.json isn't JSON: only the file's problem", () => {
    op('text/upper', { captions: captioned('one') });
    fs.writeFileSync(path.join(ops, 'text/upper/examples.json'), '{ "examples": [');
    const problems = checkOpDocs(ops, ['text.upper.run']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^text\/upper\/examples\.json: /);
  });

  it('a listed op that has examples', () => {
    op('text/upper', { examples: ['one'], captions: captioned('one') });
    expect(checkOpDocs(ops, ['text.upper.run'])).toEqual([
      'text.upper.run has examples: take it off the allowlist',
    ]);
  });

  it("a listed id that isn't a public op", () => {
    op('text/index', { internal: true });
    expect(checkOpDocs(ops, ['text.gone.run', 'text.index.run'])).toEqual([
      "the allowlist names text.gone.run, which isn't a public op: take it off",
      "the allowlist names text.index.run, which isn't a public op: take it off",
    ]);
  });

  it('a list out of order, or with an id twice', () => {
    op('text/lower');
    op('text/upper');
    expect(checkOpDocs(ops, ['text.upper.run', 'text.lower.run'])).toEqual([
      "the allowlist isn't sorted: text.lower.run comes after text.upper.run",
    ]);
    expect(checkOpDocs(ops, ['text.lower.run', 'text.lower.run', 'text.upper.run'])).toEqual([
      'the allowlist has text.lower.run twice',
    ]);
  });
});
