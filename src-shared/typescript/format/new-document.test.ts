/**
 * New documents (document/new-document.ts): what the app's New makes and the VS Code extension
 * writes into a new untitled document.
 */
import { createEmptyDocument, parseDocument, serializeDocument } from './document';

const SHEET_ID = 'newDocumentSheet00001';

describe('createEmptyDocument', () => {
  it('is one number sheet, "Number A"', () => {
    expect(createEmptyDocument(SHEET_ID).sheets).toEqual([
      expect.objectContaining({ id: SHEET_ID, type: 'number', displayName: 'Number A' }),
    ]);
  });

  it('reads back through the codec as the same document (v2, nothing upgraded)', () => {
    const text = serializeDocument(createEmptyDocument(SHEET_ID));
    expect(parseDocument(text)).toEqual({
      success: true,
      document: createEmptyDocument(SHEET_ID),
      sourceVersion: 2,
    });
    expect(JSON.parse(text)).toMatchObject({ tool: 'words', version: 2 });
  });

  it('gives every document a new sheet id', () => {
    const [a, b] = [createEmptyDocument(), createEmptyDocument()];
    expect(a.sheets[0].id).not.toBe(b.sheets[0].id);
    expect(a.sheets[0].id).toMatch(/^[\w-]{21}$/);
  });
});
