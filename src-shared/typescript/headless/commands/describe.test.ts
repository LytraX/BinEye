/**
 * @jest-environment node
 */
import {
  bitsMixerDocument,
  bitsMixerSheet,
  calculator,
  dataSource,
  inputNode,
  number,
  opNode,
  runProgram,
  viewNode,
  wire,
  wordsDocument,
  wordsEdge,
  wordsMonitor,
} from '../test-documents';

const sheet = (id: string, name: string) =>
  bitsMixerSheet(
    id,
    name,
    [
      inputNode('key', 'secret', 'Key'),
      inputNode('data', 'text', id === 's1' ? 'Data' : undefined),
      opNode('sha', 'hash.sha1.digest'),
      viewNode('view', 'hex', 'Digest'),
      viewNode('plot', 'report', 'Plot'),
      // A kind of node from a newer BinEye
      { id: 'later', type: 'hologram', x: 0, y: 0, name: 'Later' },
    ],
    [wire('data', 'sha'), wire('sha', 'view')]
  );
const manifest = bitsMixerDocument(
  [sheet('s1', 'One'), sheet('s2', 'Two')],
  [dataSource('secret', 'c0ffee', { form: 'hex' }), dataSource('text', 'one\ntwo')]
);
const describeIt = (...options: string[]) =>
  runProgram({ manifest }, ['describe', 'doc.bineye', ...options]);

it('lists what has a name first, in the form run takes it, then the rest by id', async () => {
  const { stdout, stderr, exitCode } = await describeIt();
  expect({ stderr, exitCode }).toEqual({ stderr: '', exitCode: 0 });
  expect(stdout).toBe(`doc.bineye

Inputs, set with --in NAME=VALUE:
  NAME     ID       TYPE   SHEET  WHAT
  One/Key  s1/key   bytes  One    Input
  Data     s1/data  bytes  One    Input
  Two/Key  s2/key   bytes  Two    Input

Inputs without a name of their own, set with --in-id ID=VALUE:
  ID       TYPE   SHEET  WHAT
  s2/data  bytes  Two    Input

Outputs, given with --out NAME:
  NAME        ID       TYPE    SHEET  WHAT
  One/Digest  s1/view  bytes   One    Hex view
  One/Plot    s1/plot  report  One    Report
  Two/Digest  s2/view  bytes   Two    Hex view
  Two/Plot    s2/plot  report  Two    Report

Other outputs, given with --out-id ID:
  ID          TYPE   SHEET  WHAT
  s1/sha.out  bytes  One    SHA-1
  s2/sha.out  bytes  Two    SHA-1

Not run here:
  One/Later (s1/later): it was made by a newer BinEye. Update to run it.
  Two/Later (s2/later): it was made by a newer BinEye. Update to run it.
`);
});

it('says nothing of the saved values unless it is asked to', async () => {
  for (const format of ['text', 'json']) {
    const { stdout } = await describeIt('--format', format);
    expect(stdout).not.toMatch(/c0ffee|two|"value"/);
  }
  const { stdout } = await describeIt('--values');
  expect(stdout).toContain('      Value: c0ffee\n');
  expect(stdout).toContain('      Value: one\n        two\n');
});

it('gives the same as JSON', async () => {
  const { stdout } = await describeIt('--format', 'json', '--values');
  const found = JSON.parse(stdout) as Record<string, object[]>;
  expect(found).toMatchObject({ version: 1, document: 'doc.bineye' });
  expect(found.inputs[0]).toEqual({
    ...{ by: 'name', use: 'One/Key', sheet: 'One', sheetId: 's1', name: 'Key', id: 'key' },
    ...{ type: 'bytes', title: 'Input', value: { text: 'c0ffee' } },
  });
  expect(found.outputs[4]).toEqual({
    ...{ by: 'id', use: 's1/sha.out', sheet: 'One', sheetId: 's1', id: 'sha', port: 'out' },
    ...{ type: 'bytes', title: 'SHA-1' },
  });
  expect(found.notRun[0]).toMatchObject({ use: 'One/Later' });
});

it('tells the type an output has by itself, not what its own input would turn it into', async () => {
  const nodes = [inputNode('in', 'text'), opNode('json', 'parse.json.parse')];
  const given = {
    manifest: bitsMixerDocument(
      [bitsMixerSheet('s', 'Sheet', nodes, [wire('in', 'json')])],
      [dataSource('text', '{}')]
    ),
  };
  const { stdout } = await runProgram(given, ['describe', 'doc.bineye']);
  expect(stdout).toMatch(/s\/json\.out +record /);
});

it('reads a Words document: its number sheets, and its nodes with a name or without', async () => {
  const numberSheet = {
    ...{ id: 'n', displayName: 'Number A', type: 'number', int: '0xff', intResolution: 8 },
    ...{ signMap: { '0:8': true }, numberDefinitions: [] },
  };
  const nodes = [
    { ...number('m', '0x05', 8), name: 'Mask' },
    { id: 's', type: 'switch', x: 0, y: 0, on: true },
    { id: 'l', type: 'number', x: 0, y: 0, refId: 'n' },
    { id: 'and', type: 'operation', x: 0, y: 0, operation: 'bitwise-and' },
    wordsMonitor('o', 'Out'),
  ];
  const document = wordsDocument(
    numberSheet,
    calculator('c', 'Calc', nodes, [wordsEdge('l', 'o')])
  );
  const files = { '/work/doc.bineye': document };
  const { stdout } = await runProgram({ files }, ['describe', 'doc.bineye', '--values']);
  expect(stdout).toBe(`doc.bineye

Inputs, set with --in NAME=VALUE:
  NAME      ID   TYPE    SHEET     WHAT
  Number A  n    number  Number A  Number sheet
      Value: -1
  Mask      c/m  number  Calc      Number
      Value: 5

Inputs without a name of their own, set with --in-id ID=VALUE:
  ID   TYPE  SHEET  WHAT
  c/s  bool  Calc   Switch
      Value: on

Outputs, given with --out NAME:
  NAME  ID   TYPE    SHEET  WHAT
  Out   c/o  number  Calc   Number Monitor

Other outputs, given with --out-id ID:
  ID            TYPE    SHEET  WHAT
  c/and.output  number  Calc   AND
`);
});
