/** BitsMixer's VS Code messages (protocol.ts): what each side accepts, and what it refuses */
import {
  BM_PIECE,
  MAX_PINS,
  isBmAnswer,
  isBmEvent,
  isBmReply,
  isBmToken,
  malformedBmAskId,
  malformedBmId,
  parseBmAsk,
  parseBmRequest,
  savePins,
} from './protocol';

describe("the page's requests", () => {
  it('accepts each op with its fields', () => {
    const ok = [
      { op: 'ready', protocol: 1 },
      { op: 'open', what: 'document' },
      { op: 'open', what: 'backup' },
      { op: 'read', token: 'a1b2', offset: 0, length: BM_PIECE },
      { op: 'close', token: 'a1b2' },
      { op: 'opened', from: 'new' },
      { op: 'opened', from: 'file' },
      { op: 'opened', from: 'backup', over: null },
      { op: 'opened', from: 'backup', over: { size: 9, mtime: '2026-01-01T00:00:00.000Z' } },
      { op: 'edit', step: 1, label: 'Add node', dirty: true },
      { op: 'pick', title: 'Choose a file' },
      { op: 'pick', title: 'Import chains', document: 'BitsMixer sheets' },
      { op: 'pickSave', suggestedName: 'key.bin' },
      { op: 'pickSave', suggestedName: 'Mine.bitsmixer.bineye', document: 'BitsMixer sheets' },
      {
        op: 'pickSave',
        suggestedName: 'Sheet 1.svg',
        filter: { name: 'SVG Image', extensions: ['svg'] },
      },
      { op: 'writeFile', token: 'a1b2', src: 'export-1', size: 32 },
      { op: 'resolve', doc: 'doc-1', ref: { name: 'a.bin', path: { absolute: 'C:\\a.bin' } } },
      { op: 'allow', doc: 'doc-1', path: 'C:\\a.bin', real: 'D:\\a.bin' },
      { op: 'linkCreated', doc: 'doc-1', path: '/a.bin' },
      { op: 'stat', doc: 'doc-1', path: '/a.bin' },
      { op: 'reveal', doc: 'doc-1', path: '/a.bin' },
      { op: 'reveal', doc: 'doc-1', path: '/out', folder: true },
      { op: 'saveNodePrune', doc: 'doc-1', nodes: [], secrets: ['API_KEY'] },
      { op: 'deviceSecrets', call: { op: 'list' } },
      { op: 'secretsFile', doc: 'doc-1' },
      { op: 'secretsChoose', doc: 'doc-1' },
      { op: 'secretsForget', doc: 'doc-1' },
      { op: 'secretsRead', doc: 'doc-1' },
      { op: 'secretsRead', doc: 'doc-1', known: '1-2-3' },
    ];
    for (const r of ok) expect(parseBmRequest({ type: 'bm', id: 7, ...r })).not.toBeNull();
  });

  it('refuses bad fields, answering by id when there is one', () => {
    const bad = [
      { op: 'read', token: 'a1b2', offset: 0, length: BM_PIECE + 1 },
      { op: 'read', token: '../x', offset: 0, length: 1 },
      { op: 'read', token: 'a', offset: -1, length: 1 },
      { op: 'open', what: 'C:\\Windows\\win.ini' },
      { op: 'saveNodePrune', doc: 'doc-1', nodes: [], secrets: [7] },
      { op: 'deviceSecrets', call: 'list' },
      { op: 'deviceSecrets', call: {} },
      { op: 'secretsFile' },
      { op: 'secretsChoose', doc: '../x' },
      { op: 'secretsRead', doc: 'doc-1', known: 7 },
      { op: 'opened' },
      { op: 'opened', from: 'backup' },
      { op: 'opened', from: 'backup', over: { size: '9', mtime: '' } },
      { op: 'resolve', doc: 'doc 1', ref: { name: 'a', path: {} } },
      { op: 'resolve', doc: 'doc-1', ref: { name: 'a', path: { absolute: 7 } } },
      { op: 'allow', doc: 'doc-1', path: 'C:\\a\0b' },
      // A document filter's name: the page's words, never empty, a flag or a long text
      { op: 'pick', title: 'Import chains', document: '' },
      { op: 'pick', title: 'Import chains', document: true },
      { op: 'pickSave', suggestedName: 'a.bineye', document: 'x'.repeat(101) },
      // A file filter's extensions: plain ones, at least one, and a name
      { op: 'pickSave', suggestedName: 'a.svg', filter: 'svg' },
      { op: 'pickSave', suggestedName: 'a.svg', filter: { name: 'SVG', extensions: [] } },
      { op: 'pickSave', suggestedName: 'a.svg', filter: { name: 'SVG', extensions: ['.svg'] } },
      { op: 'pickSave', suggestedName: 'a.svg', filter: { extensions: ['svg'] } },
      { op: 'reveal', doc: 'doc-1', path: '/out', folder: 'yes' },
      { op: 'nope' },
    ];
    for (const r of bad) {
      expect(parseBmRequest({ type: 'bm', id: 9, ...r })).toBeNull();
      expect(malformedBmId({ type: 'bm', id: 9, ...r })).toBe(9);
    }
    expect(
      malformedBmId({ type: 'bm', id: 0, op: 'edit', step: 1, label: 'Add node', dirty: true })
    ).toBeNull();
    expect(malformedBmId({ type: 'bmReply', id: 3 })).toBeNull();
  });
});

describe("the extension's asks", () => {
  it("names a served file by the page's own name, dots included (the working copy, a save)", () => {
    expect(isBmToken('work-5af55f83a07ba98d.bitsmixer.bineye')).toBe(true);
    expect(isBmToken('save-1.bitsmixer.bineye')).toBe(true);
    expect(isBmToken('..')).toBe(false);
    expect(isBmToken('a/b')).toBe(false);
    expect(
      parseBmAsk({
        type: 'bmAsk',
        id: 1,
        op: 'pull',
        src: 'save-1.bitsmixer.bineye',
        offset: 0,
        length: 4,
      })
    ).not.toBeNull();
  });

  it('accepts each ask, and refuses a malformed one by its id (so nothing waits for it)', () => {
    for (const a of [
      { op: 'save', saveAs: false },
      { op: 'saved', src: 'save-1.x', ok: true, saveAs: true },
      { op: 'backup', have: null },
      { op: 'backup', have: { gen: 'g', size: 10 } },
      { op: 'revert' },
      { op: 'release', src: 'export-1' },
    ]) {
      expect(parseBmAsk({ type: 'bmAsk', id: 2, ...a })).not.toBeNull();
    }
    const bad = { type: 'bmAsk', id: 5, op: 'pull', src: 'a', offset: 0, length: BM_PIECE + 1 };
    expect(parseBmAsk(bad)).toBeNull();
    expect(malformedBmAskId(bad)).toBe(5);
    expect(malformedBmAskId({ type: 'bmAsk', id: 5, op: 'revert' })).toBeNull();
  });

  it('replies, answers and events', () => {
    expect(isBmReply({ type: 'bmReply', id: 1, ok: true, size: 3 })).toBe(true);
    expect(isBmReply({ type: 'bmReply', id: 1, ok: false, error: { code: 'missing' } })).toBe(true);
    expect(isBmReply({ type: 'bmReply', id: 1, ok: false })).toBe(false);
    expect(isBmAnswer({ type: 'bmAnswer', id: 1, ok: true })).toBe(true);
    expect(isBmEvent({ type: 'bmEvent', event: 'trust', trusted: true })).toBe(true);
    expect(isBmEvent({ type: 'bmEvent', event: 'trust' })).toBe(false);
    expect(isBmEvent({ type: 'bmEvent', event: 'focus' })).toBe(true);
  });
});

describe("a Save As answer's pins", () => {
  it('takes each sheet’s pins, and nothing from a malformed answer', () => {
    const pins = { 'sheet-1': ['n2', 'n4'], 'sheet-2': [] };
    expect(savePins({ src: 'save-1', size: 10, pins })).toEqual(pins);
    expect(savePins({ src: 'save-1', size: 10 })).toBeNull();
    for (const bad of [
      ['n1'],
      'n1',
      null,
      { 'sheet-1': 'n1' },
      { 'sheet-1': [1] },
      { 'sheet 1': ['n1'] },
      { 'sheet-1': ['n 1'] },
      { 'sheet-1': Array.from({ length: MAX_PINS + 1 }, (_, i) => `n${i}`) },
    ])
      expect(savePins({ pins: bad })).toBeNull();
  });
});

describe('the chain library', () => {
  it('carries an operation to the extension, which checks its fields itself', () => {
    expect(
      parseBmRequest({ type: 'bm', id: 4, op: 'library', call: { action: 'list' } })
    ).not.toBeNull();
    for (const call of [undefined, null, 'list', ['list'], { id: 'x' }])
      expect(malformedBmId({ type: 'bm', id: 4, op: 'library', call })).toBe(4);
  });

  it('tells the editors of a window that the library changed', () => {
    expect(isBmEvent({ type: 'bmEvent', event: 'library' })).toBe(true);
  });
});
