import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORMAT } from '@shared/tools/bitsmixer/record/record';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { parserOpIds, specOf } from '@shared/tools/bitsmixer/ops';
import { isDefaultText, queryShown, resetQuery } from './query-field';
import { recordSources, matchKey } from '@/bitsmixer/stores/highlight';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { countOf } from './use-query-count';
import { queryTarget, treeSource } from './add-query';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

/** An Input, Parse JSON, a Query of its record, a Query of that one's, a Tree view on the last */
function sheet(): BmSheet {
  return {
    nodes: [
      { id: 'in', x: 0, y: 0, kind: 'input', source: 's1' },
      { id: 'p', x: 0, y: 0, kind: 'op', op: 'parse.json.parse', params: {} },
      { id: 'q', x: 0, y: 0, kind: 'op', op: 'record.path.query', params: { expression: '$.a' } },
      {
        id: 'q2',
        x: 0,
        y: 0,
        kind: 'op',
        op: 'record.path.query',
        params: { expression: '$[*]' },
      },
      { id: 't', x: 0, y: 0, kind: 'monitor.tree', width: 1, height: 1, pins: [] },
    ],
    edges: [
      { from: { node: 'in', port: 'out' }, to: { node: 'p', port: 'in' } },
      { from: { node: 'p', port: 'out' }, to: { node: 'q', port: 'in' } },
      { from: { node: 'q', port: 'out' }, to: { node: 'q2', port: 'in' } },
      { from: { node: 'q2', port: 'out' }, to: { node: 't', port: 'in' } },
    ],
  };
}

describe('the Query node', () => {
  it("reads its count's number value", () => {
    // 0: 8 bits; 600,000: 32 bits, little-endian
    expect(countOf(new Uint8Array([0, 0, 8, 0, 0]))).toBe(0);
    expect(countOf(new Uint8Array([0, 0, 32, 0, 0xc0, 0x27, 0x09, 0]))).toBe(600000);
    expect(countOf(new Uint8Array([0, 0]))).toBeNull();
  });

  it("finds every value a query's matches share their offsets with: the queries, the record, the parsed bytes", () => {
    expect(recordSources(sheet(), 'q2')).toEqual(['q2', 'q', 'p', 'in']);
    expect(recordSources(sheet(), 'p')).toEqual(['p', 'in']);
    // A value that isn't a record's: only itself
    expect(recordSources(sheet(), 'in')).toEqual(['in']);
    expect(recordSources(sheet(), null)).toEqual([]);
    expect(matchKey(12, 3)).toBe('12:3');
  });

  // The parsers come from the op specs (a record out of an input that isn't one), so no parser
  // is left out
  it.each([
    'parse.json.parse',
    'parse.yaml.parse',
    'parse.toml.parse',
    'parse.xml.parse',
    'parse.html.parse',
  ])('marks a row of %s in the bytes it parsed, through a Query too', op => {
    const s: BmSheet = {
      nodes: [
        { id: 'in', x: 0, y: 0, kind: 'input', source: 's1' },
        { id: 'p', x: 0, y: 0, kind: 'op', op, params: {} },
        { id: 'q', x: 0, y: 0, kind: 'op', op: 'record.path.query', params: { expression: '' } },
      ],
      edges: [
        { from: { node: 'in', port: 'out' }, to: { node: 'p', port: 'in' } },
        { from: { node: 'p', port: 'out' }, to: { node: 'q', port: 'in' } },
      ],
    };
    expect(recordSources(s, 'p')).toEqual(['p', 'in']);
    expect(recordSources(s, 'q')).toEqual(['q', 'p', 'in']);
  });

  it('takes every parser the specs have, and no op that reads a record or makes none', () => {
    // Find all and Find bytes too: their Matches record starts with their input
    expect([...parserOpIds()].sort()).toEqual([
      'analyse.format.detect',
      'analyse.uuid.read',
      'bytes.find.find',
      // List archive: its Entries are a record of matches, as Strings' are
      'compress.archive.list',
      'date.calendar.parts',
      // Strings: its Matches are Find all's
      'extract.strings.find',
      // Parse ASN.1: each element's offset and lengths are the bytes it read
      'parse.asn1.parse',
      'parse.csv.parse',
      'parse.format.read',
      'parse.html.parse',
      'parse.json.parse',
      // Parse media: its objects' ranges are the entries, boxes and pictures it read
      'parse.media.parse',
      // Parse P-list: an array's dicts and arrays have their bytes
      'parse.plist.parse',
      // Parse TLV: each element's row is the bytes its offset and lengths say
      'parse.tlv.parse',
      'parse.toml.parse',
      'parse.xml.parse',
      'parse.yaml.parse',
      // Read PQ key: a Fields record, each field a range of the key
      'pq.key.read',
      // Detect encoding's Candidates: its objects' ranges are the bytes it read
      'text.encoding.detect',
      'text.regex.find',
    ]);
    // A decoder's bytes, a record's reader: the walk stops at them
    const s: BmSheet = {
      nodes: [
        { id: 'in', x: 0, y: 0, kind: 'input', source: 's1' },
        { id: 'd', x: 0, y: 0, kind: 'op', op: 'encode.base64.decode', params: {} },
        { id: 'p', x: 0, y: 0, kind: 'op', op: 'parse.xml.parse', params: {} },
        { id: 'r', x: 0, y: 0, kind: 'op', op: 'record.path.record', params: {} },
      ],
      edges: [
        { from: { node: 'in', port: 'out' }, to: { node: 'd', port: 'in' } },
        { from: { node: 'd', port: 'out' }, to: { node: 'p', port: 'in' } },
        { from: { node: 'p', port: 'out' }, to: { node: 'r', port: 'in' } },
      ],
    };
    expect(recordSources(s, 'p')).toEqual(['p', 'd']);
    expect(recordSources(s, 'r')).toEqual(['r']);
  });

  it("checks a typed expression with the engine's parser, as a pin's path", () => {
    const g = projectGraph(sheet(), id => (id ? { file: 'f1' } : null), {
      q: { pin: 'expression', text: '$.users[?@.id==' },
    });
    expect(g.nodes['q~check']).toMatchObject({
      type: 'op',
      op: 'record.path.check',
      params: { path: '$.users[?@.id==' },
    });
    // The parameter is still the last valid one
    expect(g.nodes.q).toMatchObject({ params: { expression: '$.a' } });
  });

  it("goes into the front node when it's a Query of the same record, else into a new one", () => {
    const s = sheet();
    // A Tree view on Parse JSON's record, and q wired from it too
    s.nodes.push({ id: 't2', x: 0, y: 0, kind: 'monitor.tree', width: 1, height: 1, pins: [] });
    s.edges.push({ from: { node: 'p', port: 'out' }, to: { node: 't2', port: 'in' } });
    expect(treeSource(s, 't2')).toEqual({ node: 'p', port: 'out' });
    expect(queryTarget({ ...s, zStack: ['t2', 'q'] }, 't2')).toBe('q');
    // The Tree view right-clicked comes to the front: the node before it counts
    expect(queryTarget({ ...s, zStack: ['q', 't2'] }, 't2')).toBe('q');
    // The front node is another one, or a Query of another record
    expect(queryTarget({ ...s, zStack: ['q', 'p', 't2'] }, 't2')).toBeNull();
    expect(queryTarget({ ...s, zStack: ['q2'] }, 't2')).toBeNull();
  });

  it("adds a hidden Query op per entry of a row's menu, for its count", () => {
    const g = projectGraph(
      sheet(),
      id => (id ? { file: 'f1' } : null),
      {},
      {},
      {
        t: ['$.a', '$..b'],
      }
    );
    expect(g.nodes['t~query~1']).toMatchObject({
      op: 'record.path.query',
      params: { expression: '$..b' },
    });
    expect(g.wires).toContainEqual({ from: 'q2.out', to: 't~query~0.in' });
  });
});

describe("Query's default expression follows the format", () => {
  it('the default (empty) is the root of the record wired in: $ or /', () => {
    expect(queryShown('', FORMAT.json)).toBe('$');
    expect(queryShown('', FORMAT.yaml)).toBe('$');
    expect(queryShown('', FORMAT.toml)).toBe('$');
    expect(queryShown('', FORMAT.xml)).toBe('/');
    expect(specOf('record.path.query')?.params.find(p => p.id === 'expression')?.default).toBe('');
  });

  it('an untouched default follows a rewire; an edited expression stays', () => {
    let param = '';
    expect(queryShown(param, FORMAT.xml)).toBe('/');
    expect(queryShown(param, FORMAT.json)).toBe('$');
    param = '//book';
    expect(queryShown(param, FORMAT.json)).toBe('//book');
    param = '$.a';
    expect(queryShown(param, FORMAT.xml)).toBe('$.a');
  });

  it("says which language's root a `$` or a `/` is", () => {
    // The op's own words (texts.en.json; the app registers them at its start)
    const texts = JSON.parse(
      readFileSync(
        join(__dirname, '../../../../../../src-shared/ops/record/path-query/texts.en.json'),
        'utf8'
      )
    ) as { errors: Record<string, string> };
    const words = (key: string) => texts.errors[key].replace('{{position}}', '1');
    expect(words('xpathJsonPathRoot')).toBe(
      '`$` at 1 is JSONPath’s root; XPath’s is `/` (this tree is XML or HTML)'
    );
    expect(words('pathXPathRoot')).toBe(
      '`/` at 1 is XPath’s root; JSONPath’s is `$` (this tree is JSON, YAML or TOML)'
    );
  });
});

describe("Query's way back to the default", () => {
  it('an empty field, or white space only, is the default and never checked', () => {
    expect(isDefaultText('')).toBe(true);
    expect(isDefaultText('  	')).toBe(true);
    expect(isDefaultText('$')).toBe(false);
    expect(isDefaultText(' $.a ')).toBe(false);
  });

  it("the reset makes the parameter '' (the record's root, by its format)", () => {
    const st = useSheetStore.getState();
    const id = st.addNode({ kind: 'op', op: 'record.path.query' }, { x: 0, y: 0 });
    st.setParam(id, 'expression', '$.a.b');
    resetQuery(id);
    const n = useSheetStore.getState().nodes.find(x => x.id === id);
    expect(n?.kind === 'op' && n.params.expression).toBe('');
    expect(queryShown('', FORMAT.json)).toBe('$');
    useSheetStore.getState().removeNode(id);
  });
});
