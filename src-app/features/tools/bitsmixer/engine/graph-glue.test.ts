import type { BmGraph, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { ARCHIVE_DETECT_OP, lineUnit } from '@shared/tools/bitsmixer/projection/graph';
import { applyEdit, diffGraphs, projectGraph as project } from './graph-glue';
import {
  archiveDetectId,
  isHiddenNode,
  lineIndexId,
  textDetectId,
} from '@shared/tools/bitsmixer/projection/hidden-ids';

/** The sources' values, as the source store would give them */
const VALUES: Record<string, BmInputValue> = {
  s1: { file: 'f1' },
  s2: { file: 'f2' },
  s3: { entry: { doc: 'work-1', name: 'sources/s3/1.bin', mask: '00'.repeat(16) } },
};
const projectGraph = (s: BmSheet) => project(s, id => (id ? (VALUES[id] ?? null) : null));

const B64 = 'encode.base64.decode';
const AES = 'cipher.aes.decrypt';

function sheet(): BmSheet {
  return {
    nodes: [
      { id: 'f', x: 0, y: 0, kind: 'file', source: 's1' },
      { id: 'b', x: 0, y: 0, kind: 'op', op: B64, params: { alphabet: 'standard' } },
      {
        id: 'a',
        x: 0,
        y: 0,
        kind: 'op',
        op: AES,
        params: { key: { hex: '00' }, padding: 'pkcs7' },
      },
      { id: 'm', x: 0, y: 0, kind: 'monitor.hex', width: 1, height: 1 },
      { id: 'e', x: 0, y: 0, kind: 'file', source: null },
    ],
    edges: [
      { from: { node: 'f', port: 'out' }, to: { node: 'b', port: 'in' } },
      { from: { node: 'b', port: 'out' }, to: { node: 'a', port: 'in' } },
      { from: { node: 'a', port: 'out' }, to: { node: 'm', port: 'in' } },
      { from: { node: 'e', port: 'out' }, to: { node: 'a', port: 'key' } },
    ],
  };
}

describe("a Text view's Auto", () => {
  const withMonitor = (encoding: string, from: string): BmSheet => {
    const s = sheet();
    s.nodes.push({ id: 't', x: 0, y: 0, kind: 'monitor.text', width: 1, height: 1, encoding });
    s.edges.push({ from: { node: from, port: 'out' }, to: { node: 't', port: 'in' } });
    return s;
  };
  const withDetected = (s: BmSheet, detected: Record<string, string>) =>
    project(s, id => (id ? (VALUES[id] ?? null) : null), {}, {}, {}, {}, {}, undefined, detected);

  it("adds the engine's Detect encoding on the bytes shown, and counts lines once it answered", () => {
    const g = withDetected(withMonitor('auto', 'b'), {});
    expect(textDetectId('t')).toBe('t~autoDetect');
    expect(isHiddenNode('t~autoDetect')).toBe(true);
    expect(g.nodes['t~autoDetect']).toMatchObject({ type: 'op', op: 'text.encoding.detect' });
    expect(g.wires).toContainEqual({ from: 'b.out', to: 't~autoDetect.in' });
    // Never its record: no Format JSON on its Candidates
    expect((g.wires ?? []).some(w => w.from === 't~autoDetect.candidates')).toBe(false);
    // No line index until the answer, then in its units
    expect(g.nodes['t~lines']).toBeUndefined();
    const utf16 = withDetected(withMonitor('auto', 'b'), { t: 'utf-16le' });
    expect(utf16.nodes['t~lines']).toMatchObject({ params: { unit: 'utf16le' } });
    const greek = withDetected(withMonitor('auto', 'b'), { t: 'windows-1253' });
    expect(greek.nodes['t~lines']).toMatchObject({ params: { unit: 'byte' } });
  });

  it('never detects on a text, nor with an encoding set by hand', () => {
    const s = withMonitor('auto', 'x');
    s.nodes.push({
      id: 'x',
      x: 0,
      y: 0,
      kind: 'op',
      op: 'text.encoding.decode',
      params: { encoding: 'utf-8', invalid: 'replace', bom: 'use' },
    });
    s.edges.push({ from: { node: 'f', port: 'out' }, to: { node: 'x', port: 'in' } });
    const g = withDetected(s, {});
    expect(g.nodes['t~autoDetect']).toBeUndefined();
    expect(g.nodes['t~lines']).toMatchObject({ op: 'text.lines.index' });
    const byHand = withDetected(withMonitor('windows-1253', 'b'), { t: 'utf-16le' });
    expect(byHand.nodes['t~autoDetect']).toBeUndefined();
    expect(byHand.nodes['t~lines']).toMatchObject({ params: { unit: 'byte' } });
  });
});

describe("a text monitor's line index", () => {
  const withMonitor = (encoding: string, from: string, port = 'out'): BmSheet => {
    const s = sheet();
    s.nodes.push({ id: 't', x: 0, y: 0, kind: 'monitor.text', width: 1, height: 1, encoding });
    s.edges.push({ from: { node: from, port }, to: { node: 't', port: 'in' } });
    return s;
  };

  it('adds a hidden op wired from the value the monitor shows, with its newline unit', () => {
    const g = projectGraph(withMonitor('utf-16be', 'b'));
    expect(lineIndexId('t')).toBe('t~lines');
    expect(isHiddenNode('t~lines')).toBe(true);
    expect(g.nodes['t~lines']).toMatchObject({
      type: 'op',
      op: 'bytes.lines.index',
      params: { unit: 'utf16be' },
    });
    expect(g.wires).toContainEqual({ from: 'b.out', to: 't~lines.in' });
    expect(g.nodes.t).toBeUndefined();
  });

  it('counts a text value in bytes: its UTF-8, whatever the monitor says', () => {
    const s = withMonitor('utf-32le', 'x');
    s.nodes.push({
      id: 'x',
      x: 0,
      y: 0,
      kind: 'op',
      op: 'text.encoding.decode',
      params: { encoding: 'utf-8', invalid: 'replace', bom: 'use' },
    });
    s.edges.push({ from: { node: 'f', port: 'out' }, to: { node: 'x', port: 'in' } });
    const g = projectGraph(s);
    expect(g.nodes['t~lines']).toMatchObject({ op: 'text.lines.index', params: { unit: 'byte' } });
  });

  it("indexes a record's JSON: the view shows the record as JSON text", () => {
    const s = withMonitor('utf-8', 'p');
    s.nodes.push({ id: 'p', x: 0, y: 0, kind: 'op', op: 'parse.yaml.parse', params: {} });
    s.edges.push({ from: { node: 'f', port: 'out' }, to: { node: 'p', port: 'in' } });
    const g = projectGraph(s);
    expect(g.nodes.p).toMatchObject({ op: 'parse.yaml.parse' });
    // The record's JSON, minified, from the parser's output; the index reads it as text, in UTF-8
    expect(g.nodes['p~json~out']).toMatchObject({
      op: 'format.json.format',
      params: { style: 'minified', bytesItems: 'base64' },
    });
    expect(g.wires).toContainEqual({ from: 'p.out', to: 'p~json~out.in' });
    expect(g.nodes['t~lines']).toMatchObject({ op: 'text.lines.index', params: { unit: 'byte' } });
    expect(g.wires).toContainEqual({ from: 'p~json~out.out', to: 't~lines.in' });
    // The same monitor on the parser's bytes keeps its index
    expect(projectGraph(withMonitor('utf-8', 'b')).nodes['t~lines']).toMatchObject({
      op: 'bytes.lines.index',
    });
  });

  it("has none while the value isn't in the engine; an encoding change is a parameter edit", () => {
    expect(projectGraph(withMonitor('utf-8', 'e')).nodes['t~lines']).toBeUndefined();
    const a = projectGraph(withMonitor('windows-1253', 'b'));
    const b = projectGraph(withMonitor('utf-16le', 'b'));
    expect(diffGraphs(a, b)).toEqual([
      { setParam: { node: 't~lines', param: 'unit', value: 'utf16le' } },
    ]);
  });

  it('gives each encoding its newline unit', () => {
    expect(
      ['utf-8', 'utf-16le', 'utf-16be', 'utf-32le', 'utf-32be', 'ibm737'].map(lineUnit)
    ).toEqual(['byte', 'utf16le', 'utf16be', 'utf32le', 'utf32be', 'byte']);
  });
});

describe('projectGraph', () => {
  it('sends ops and files with a file, never monitors or empty files, and their wires', () => {
    const g = projectGraph(sheet());
    expect(Object.keys(g.nodes).sort()).toEqual(['a', 'b', 'f']);
    expect(g.nodes.f).toEqual({ type: 'input', value: { file: 'f1' } });
    expect(g.nodes.b).toEqual({
      type: 'op',
      op: B64,
      opVersion: 2, // Base64's alphabets
      params: { alphabet: 'standard' },
    });
    expect(g.wires).toEqual([
      { from: 'b.out', to: 'a.in' },
      { from: 'f.out', to: 'b.in' },
    ]);
  });

  it('an embedded source is an input reading its entry; one without a value is left out', () => {
    const s = sheet();
    s.nodes[4] = { id: 'e', x: 0, y: 0, kind: 'input', source: 's3' };
    expect(projectGraph(s).nodes.e).toEqual({ type: 'input', value: VALUES.s3 });
    s.nodes[4] = { id: 'e', x: 0, y: 0, kind: 'input', source: 'nothing' };
    expect(projectGraph(s).nodes.e).toBeUndefined();
  });

  it('a wired parameter is a wire into the parameter', () => {
    const s = sheet();
    s.nodes[4] = { id: 'e', x: 0, y: 0, kind: 'file', source: 's2' };
    expect(projectGraph(s).wires).toContainEqual({ from: 'e.out', to: 'a.key' });
  });
});

describe('List archive and Extract file on Detect', () => {
  const archive = (op: string, format?: string): BmSheet => ({
    nodes: [
      { id: 'f', x: 0, y: 0, kind: 'file', source: 's1' },
      {
        id: 'x',
        x: 0,
        y: 0,
        kind: 'op',
        op,
        params: format ? { format, entry: 'a.txt' } : { entry: 'a.txt' },
      },
    ],
    edges: [{ from: { node: 'f', port: 'out' }, to: { node: 'x', port: 'in' } }],
  });

  it('adds a hidden Archive format on the same input, for the note', () => {
    for (const op of ['compress.archive.list', 'compress.archive.extract']) {
      for (const format of ['detect', undefined]) {
        const g = projectGraph(archive(op, format));
        const id = archiveDetectId('x');
        expect(isHiddenNode(id)).toBe(true);
        expect(g.nodes[id]).toMatchObject({ type: 'op', op: ARCHIVE_DETECT_OP, params: {} });
        expect((g.wires ?? []).some(w => w.from === 'f.out' && w.to === `${id}.in`)).toBe(true);
      }
    }
  });

  it('has none when a format is chosen', () => {
    for (const format of ['zip', 'tar', 'sevenZip', 'rar']) {
      const g = projectGraph(archive('compress.archive.extract', format));
      expect(g.nodes[archiveDetectId('x')]).toBeUndefined();
    }
  });
});

describe('diffGraphs', () => {
  const base = (): BmGraph => projectGraph(sheet());

  it('nothing for the same graph', () => {
    expect(diffGraphs(base(), base())).toEqual([]);
  });

  it('a parameter change is one setParam; a removed parameter a resetParam', () => {
    const next = base();
    next.nodes.a = { ...next.nodes.a, params: { key: { hex: '0102' } } } as never;
    expect(diffGraphs(base(), next)).toEqual([
      { setParam: { node: 'a', param: 'key', value: { hex: '0102' } } },
      { resetParam: { node: 'a', param: 'padding' } },
    ]);
  });

  it('orders wires out, nodes out, nodes in, then wires in', () => {
    const prev = base();
    const next: BmGraph = {
      nodes: {
        f: prev.nodes.f,
        a: prev.nodes.a,
        r: { type: 'op', op: 'bytes.order.reverse', opVersion: 2, params: { unit: 1 } },
      },
      wires: [
        { from: 'a.out', to: 'r.in' },
        { from: 'f.out', to: 'a.in' },
      ],
    };
    expect(diffGraphs(prev, next)).toEqual([
      { removeNode: 'b' },
      {
        addNode: {
          id: 'r',
          type: 'op',
          op: 'bytes.order.reverse',
          opVersion: 2,
          params: { unit: 1 },
        },
      },
      // Upstream first: a's input before what reads a
      { connect: { from: 'f.out', to: 'a.in' } },
      { connect: { from: 'a.out', to: 'r.in' } },
    ]);
  });

  it('a rewired input is a disconnect then a connect; a new file is setInput', () => {
    const prev = base();
    const next = base();
    next.wires = [
      { from: 'b.out', to: 'a.in' },
      { from: 'f.out', to: 'a.key' },
    ];
    next.nodes.f = { type: 'input', value: { file: 'f9' } };
    expect(diffGraphs(prev, next)).toEqual([
      { disconnect: { to: 'b.in' } },
      { setInput: { node: 'f', value: { file: 'f9' } } },
      { connect: { from: 'f.out', to: 'a.key' } },
    ]);
  });

  it('another op in a node is a remove and an add, with its wires again', () => {
    const prev = base();
    const next = base();
    next.nodes.b = { type: 'op', op: 'bytes.order.reverse', opVersion: 2, params: {} };
    const edits = diffGraphs(prev, next);
    expect(edits[0]).toEqual({ removeNode: 'b' });
    expect(edits).toContainEqual({ connect: { from: 'f.out', to: 'b.in' } });
    expect(edits).toContainEqual({ connect: { from: 'b.out', to: 'a.in' } });
  });

  it('the edits applied to the old graph give the new one', () => {
    const prev = base();
    const next = projectGraph({
      nodes: [
        ...sheet().nodes.filter(n => n.id !== 'b'),
        { id: 'r', x: 0, y: 0, kind: 'op', op: 'bytes.order.reverse', params: { unit: 4 } },
      ],
      edges: [
        { from: { node: 'f', port: 'out' }, to: { node: 'r', port: 'in' } },
        { from: { node: 'r', port: 'out' }, to: { node: 'a', port: 'in' } },
      ],
    });
    const applied = diffGraphs(prev, next).reduce(applyEdit, prev);
    expect(applied).toEqual(next);
  });
});

describe('a Tree monitor’s pins', () => {
  const PARSE = 'parse.json.parse';
  function trees(): BmSheet {
    return {
      nodes: [
        { id: 'f', x: 0, y: 0, kind: 'file', source: 's1' },
        { id: 'p', x: 0, y: 0, kind: 'op', op: PARSE, params: {} },
        {
          id: 't',
          x: 0,
          y: 0,
          kind: 'monitor.tree',
          width: 1,
          height: 1,
          pins: [
            { id: 'p1', name: 'name', path: '$.a', type: 'text' },
            { id: 'p2', name: 'sub', path: '$.b', type: 'record', first: true },
          ],
        },
        // A second monitor on the first's record pin
        {
          id: 't2',
          x: 0,
          y: 0,
          kind: 'monitor.tree',
          width: 1,
          height: 1,
          pins: [{ id: 'p1', name: 'x', path: '$.x', type: 'number' }],
        },
        { id: 'enc', x: 0, y: 0, kind: 'op', op: 'text.encoding.encode', params: {} },
        { id: 'tv', x: 0, y: 0, kind: 'monitor.text', width: 1, height: 1, encoding: 'utf-8' },
      ],
      edges: [
        { from: { node: 'f', port: 'out' }, to: { node: 'p', port: 'in' } },
        { from: { node: 'p', port: 'out' }, to: { node: 't', port: 'in' } },
        { from: { node: 't', port: 'p2' }, to: { node: 't2', port: 'in' } },
        { from: { node: 't', port: 'p1' }, to: { node: 'enc', port: 'in' } },
        { from: { node: 't', port: 'p1' }, to: { node: 'tv', port: 'in' } },
      ],
    };
  }

  it('adds a hidden op per pin, wired from the record; a pin’s wires are its op’s', () => {
    const g = project(trees(), id => (id ? (VALUES[id] ?? null) : null), {});
    expect(g.nodes['t~pin~p1']).toMatchObject({ op: 'record.path.text', params: { path: '$.a' } });
    expect(g.nodes['t~pin~p2']).toMatchObject({
      op: 'record.path.record',
      params: { path: '$.b', first: true },
    });
    // A monitor on a record pin has pins of its own
    expect(g.nodes['t2~pin~p1']).toMatchObject({ op: 'record.path.number' });
    expect(g.wires).toContainEqual({ from: 'p.out', to: 't~pin~p1.in' });
    expect(g.wires).toContainEqual({ from: 't~pin~p2.out', to: 't2~pin~p1.in' });
    expect(g.wires).toContainEqual({ from: 't~pin~p2.out', to: 't~pin~p2~json~out.in' });
    expect(g.wires).toContainEqual({ from: 't~pin~p1.out', to: 'enc.in' });
    // A text monitor on a pin: its line index reads the pin's op
    expect(g.wires).toContainEqual({ from: 't~pin~p1.out', to: 'tv~lines.in' });
    expect(g.nodes.t).toBeUndefined();
    expect(isHiddenNode('t~pin~p1')).toBe(true);
  });

  it('has no pins while nothing is wired in, and checks a draft path', () => {
    const s = trees();
    s.edges = s.edges.filter(e => e.to.node !== 't');
    const g = project(s, id => (id ? (VALUES[id] ?? null) : null), {
      t: { pin: 'p1', text: '$.users[?@.id==' },
    });
    expect(g.nodes['t~pin~p1']).toBeUndefined();
    expect(g.nodes['t2~pin~p1']).toBeUndefined();
    expect((g.wires ?? []).some(w => w.to === 'enc.in')).toBe(false);
    expect(g.nodes['t~check']).toMatchObject({
      op: 'record.path.check',
      params: { path: '$.users[?@.id==' },
    });
  });
});
