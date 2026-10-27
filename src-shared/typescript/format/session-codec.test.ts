/**
 * The session codec (session/): the legacy reader against the expected session v2 fixtures, v2
 * round trips, detection, the view rules and read errors.
 * Spec: docs/en/architecture/formats/SESSION_V2.md.
 */
import { parseDocument } from './document';
import {
  detectSessionVersion,
  legacySessionToV2,
  parseLegacySession,
  parseSession,
  readLegacySession,
  serializeSession,
  SessionV2,
  SessionV2Json,
  toSessionJson,
} from './session';
import { readFixture, readFixtureJson } from './test-utils';

/** Legacy session fixture → its expected session v2 fixture */
const LEGACY: [string, () => string, string][] = [
  [
    '1.5.4 localStorage',
    () => readFixture('1.5.4/localStorage.bits-sheets-storage.txt'),
    'session-v2/1.5.4/localStorage.session.json',
  ],
  [
    '1.5.4 VS Code state',
    () => readFixtureJson<Record<string, string>>('1.5.4/vscode-state.json')['bits-sheets-storage'],
    'session-v2/1.5.4/vscode-state.session.json',
  ],
  [
    'feature/calculator localStorage',
    () => readFixture('feature-calculator/localStorage.bits-sheets-storage.txt'),
    'session-v2/feature-calculator/localStorage.session.json',
  ],
];

const V2_FIXTURES = LEGACY.map(([, , v2]) => v2);

function read(input: unknown): SessionV2 {
  const result = parseSession(input);
  if (!result.success) {
    throw new Error(`did not load: ${JSON.stringify(result.error)}`);
  }
  return result.session;
}

/** The 1.5.4 session v2 fixture, changed */
function v2With(change: (json: SessionV2Json) => void): SessionV2Json {
  const json = readFixtureJson<SessionV2Json>('session-v2/1.5.4/localStorage.session.json');
  change(json);
  return json;
}

describe('session codec: legacy sessions', () => {
  it.each(LEGACY)('%s converts to its session v2 fixture', (_name, raw, v2) => {
    const result = parseLegacySession(raw());
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(toSessionJson(result.session)).toEqual(readFixtureJson(v2));
  });

  it('the documents inside equal the document v2 fixtures of the same state', () => {
    for (const [folder, file] of [
      ['1.5.4', 'localStorage.session.json'],
      ['feature-calculator', 'localStorage.session.json'],
    ]) {
      expect(readFixtureJson<SessionV2Json>(`session-v2/${folder}/${file}`).document).toEqual(
        readFixtureJson(`v2/${folder}/document.words.bineye`)
      );
    }
  });

  it('reads into plain data, not app classes', () => {
    const session = readLegacySession(
      readFixture('feature-calculator/localStorage.bits-sheets-storage.txt')
    );
    const [number, calculator] = session.sheets;
    expect(Object.getPrototypeOf(number)).toBe(Object.prototype);
    expect(number).toMatchObject({ kind: 'number', int: 0x8000000000000001n, intResolution: 64 });
    expect(number.kind === 'number' && number.signMap).toEqual(new Map([['0:64', true]]));
    expect(number.kind === 'number' && number.scrollMap).toEqual({
      blocks: new Map(),
      vertical: 64,
    });
    expect(calculator.kind === 'calculator' && calculator.nodes[0]).toMatchObject({
      id: 'n8s',
      data: { int: { value: '240', resolution: 8 }, signMap: new Map([['0:8', true]]) },
    });
  });

  it('a calculator node keeps the fields the document reader keeps (monitor converters/signed)', () => {
    const result = parseLegacySession(
      readFixture('feature-calculator/localStorage.bits-sheets-storage.txt')
    );
    if (!result.success) throw new Error('did not load');
    const calculator = result.session.document.sheets[1];
    const mcol = calculator.type === 'calculator' && calculator.nodes.find(n => n.id === 'mcol');
    expect(mcol).toMatchObject({ converters: ['A2', 'A8', 'A16'], signed: true });
  });

  it('a session without documentFile/isUnsaved gives file null and isUnsaved false', () => {
    const session = readLegacySession(readFixture('1.5.4/localStorage.bits-sheets-storage.txt'));
    const result = legacySessionToV2({ ...session, documentFile: null, isUnsaved: false });
    expect(result.success && result.session.view).toMatchObject({ file: null, isUnsaved: false });
  });

  it('a focus with a null part becomes null', () => {
    const session = readLegacySession(readFixture('1.5.4/localStorage.bits-sheets-storage.txt'));
    const [a] = session.sheets;
    if (a.kind !== 'number') throw new Error('not a number sheet');
    const result = legacySessionToV2({
      ...session,
      sheets: [{ ...a, focusedBlock: [null, null, null] }],
    });
    expect(result.success && result.session.view.sheets[a.id].focusedBlock).toBeNull();
  });

  it.each([
    ['not JSON', 'not json'],
    ['plain JSON that is not superjson', '{"a":1}'],
    [
      'an unknown custom type name',
      readFixture('1.5.4/localStorage.bits-sheets-storage.txt').replace(
        /"bitssheet"/g,
        '"futuresheet"'
      ),
    ],
    [
      'a persist version other than 1',
      readFixture('1.5.4/localStorage.bits-sheets-storage.txt').replace(
        '"version":1}',
        '"version":2}'
      ),
    ],
    [
      'a sheet that fromJSON rejected (focusedBlock missing)',
      readFixture('1.5.4/localStorage.bits-sheets-storage.txt').replace(
        /\\"focusedBlock\\":\[[^\]]*\],/,
        ''
      ),
    ],
  ])('refuses %s', (_name, raw) => {
    const result = parseLegacySession(raw);
    expect(result).toMatchObject({ success: false, error: { code: 'invalidLegacy' } });
  });

  it('refuses a session whose document part is unreadable (a node the v1 schema rejects)', () => {
    const raw = readFixture('feature-calculator/localStorage.bits-sheets-storage.txt').replace(
      '\\"operation\\":\\"bitwise-and\\"',
      '\\"operation\\":\\"bitwise-nand\\"'
    );
    expect(parseLegacySession(raw)).toMatchObject({
      success: false,
      error: { code: 'invalidDocument', error: { code: 'notToolDocument' } },
    });
  });
});

describe('session codec: v2', () => {
  it.each(V2_FIXTURES)('%s: parse -> serialize -> parse round-trips', name => {
    const first = read(readFixture(name));
    const text = serializeSession(first);
    expect(read(text)).toEqual(first);
    expect(JSON.parse(text)).toEqual(readFixtureJson(name));
  });

  it('writes compact JSON (no indentation)', () => {
    const text = serializeSession(read(readFixture(V2_FIXTURES[0])));
    expect(text).not.toContain('\n');
    expect(JSON.parse(text)).toMatchObject({ format: 'bineye.session', version: 2 });
  });

  it('reads an already parsed value the same as the text', () => {
    const text = readFixture(V2_FIXTURES[2]);
    expect(read(JSON.parse(text))).toEqual(read(text));
  });

  it('the document is read with the document codec', () => {
    const json = readFixtureJson<SessionV2Json>(V2_FIXTURES[2]);
    const document = parseDocument(json.document);
    expect(document.success && read(json).document).toEqual(document.success && document.document);
  });

  it('detects the version', () => {
    expect(detectSessionVersion({ format: 'bineye.session', version: 2 })).toBe(2);
    expect(detectSessionVersion({ format: 'bineye.session', version: 7 })).toBe(7);
    expect(detectSessionVersion({ format: 'other', version: 2 })).toBeNull();
    expect(detectSessionVersion({ format: 'bineye.session', version: 0 })).toBeNull();
    expect(detectSessionVersion({ format: 'bineye.session', version: '2' })).toBeNull();
    expect(detectSessionVersion({ json: {}, meta: {} })).toBeNull();
    expect(detectSessionVersion(null)).toBeNull();
  });
});

describe('session codec: view rules', () => {
  it('drops entries for sheets that are not number sheets in the document', () => {
    const json = v2With(j => {
      j.view.sheets.gone = j.view.sheets.sheetA0000000000000001;
    });
    expect(Object.keys(read(json).view.sheets)).toEqual([
      'sheetA0000000000000001',
      'sheetB0000000000000002',
    ]);

    const calculator = readFixtureJson<SessionV2Json>(V2_FIXTURES[2]);
    calculator.view.sheets.sheetC0000000000000002 = calculator.view.sheets.sheetN0000000000000001;
    expect(Object.keys(read(calculator).view.sheets)).toEqual(['sheetN0000000000000001']);
  });

  it('keeps sheets without an entry (the app gives them the defaults)', () => {
    const json = v2With(j => {
      j.view.sheets = {};
    });
    const session = read(json);
    expect(session.view.sheets).toEqual({});
    expect(session.document.sheets).toHaveLength(2);
  });

  it('an active sheet that is not in the document becomes the first sheet, or null', () => {
    expect(read(v2With(j => (j.view.activeSheetId = 'gone'))).view.activeSheetId).toBe(
      'sheetA0000000000000001'
    );
    expect(
      read(
        v2With(j => {
          j.view.activeSheetId = 'gone';
          (j.document as { sheets: unknown[] }).sheets = [];
        })
      ).view.activeSheetId
    ).toBeNull();
    expect(read(v2With(j => (j.view.activeSheetId = null))).view.activeSheetId).toBe(
      'sheetA0000000000000001'
    );
  });
});

describe('session codec: errors', () => {
  it.each([
    ['not JSON', 'not json', { code: 'invalidJson' }],
    [
      'another format',
      JSON.stringify({ format: 'other', version: 2 }),
      { code: 'invalidStructure' },
    ],
    [
      'the legacy superjson value',
      readFixture('1.5.4/localStorage.bits-sheets-storage.txt'),
      { code: 'invalidStructure' },
    ],
    [
      'version 1',
      JSON.stringify(v2With(j => ((j as { version: number }).version = 1))),
      { code: 'invalidStructure' },
    ],
    [
      'a newer version',
      JSON.stringify(v2With(j => ((j as { version: number }).version = 3))),
      { code: 'newerVersion', version: 3 },
    ],
    [
      'a newer document version',
      JSON.stringify(v2With(j => ((j.document as { version: number }).version = 3))),
      { code: 'newerVersion', version: 3 },
    ],
    [
      'an unreadable document value',
      JSON.stringify(
        v2With(j => ((j.document as { sheets: { int: string }[] }).sheets[0].int = 'hello'))
      ),
      {
        code: 'invalidDocument',
        error: {
          code: 'invalidValue',
          sheet: { id: 'sheetA0000000000000001', displayName: 'Number A' },
        },
      },
    ],
    [
      'no document',
      JSON.stringify(v2With(j => delete (j as Partial<SessionV2Json>).document)),
      { code: 'invalidDocument', error: { code: 'invalidStructure' } },
    ],
    [
      'no view',
      JSON.stringify(v2With(j => delete (j as Partial<SessionV2Json>).view)),
      { code: 'invalidStructure' },
    ],
    [
      'a view that does not match the format',
      JSON.stringify(v2With(j => ((j.view as { isUnsaved: unknown }).isUnsaved = 'yes'))),
      { code: 'invalidStructure' },
    ],
    [
      'an unknown focused block type',
      JSON.stringify(
        v2With(j => {
          (j.view.sheets.sheetA0000000000000001.focusedBlock as { type: string }).type = 'vector';
        })
      ),
      { code: 'invalidStructure' },
    ],
  ])('%s', (_name, input, error) => {
    expect(parseSession(input)).toEqual({ success: false, error: expect.objectContaining(error) });
  });
});
