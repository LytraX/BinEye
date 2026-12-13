/**
 * A document nobody touched: New's, the one Words starts with, or an example's
 * (docs/en/architecture/STATE_MANAGEMENT.md#a-document-nobody-touched).
 */
import { SheetTypes } from '@shared/tools/words/domain/sheet';
import { parseSession, serializeSession } from '@shared/format/session';
import {
  bmSessionHasDocument,
  bmSessionIsUnsaved,
} from '@features/tools/bitsmixer/features/document/session-record';
import { restoredDocumentIsOpen } from '@features/index-controller/start-route';
import { parseFixture } from './format-test-utils';
import { applyHistory, flushHistory } from './history';
import {
  addSheet,
  closeDocument,
  ensureDocument,
  markSaved,
  newDocument,
  openDocument,
  openExampleDocument,
  removeSheet,
  useDocumentStore,
} from '.';
import { sessionFromStores } from './session-storage';
import { isUntouched, useViewStateStore } from './view-state-store';

const view = () => useViewStateStore.getState();
const types = () => {
  const { sheets, sheetOrder } = useDocumentStore.getState();
  return sheetOrder.map(id => sheets[id].type);
};

afterEach(closeDocument);

describe('the document Words starts with', () => {
  it('is a new one with a number sheet, with nothing to save', () => {
    ensureDocument();
    expect(types()).toEqual(['number']);
    expect(view()).toMatchObject({ file: { name: 'Untitled.words.bineye' }, isUnsaved: false });
    expect(isUntouched(view())).toBe(true);
  });

  it('is made once: showing the tool again keeps it', () => {
    ensureDocument();
    const { sheetOrder } = useDocumentStore.getState();
    ensureDocument();
    expect(useDocumentStore.getState().sheetOrder).toBe(sheetOrder);
  });

  it('never replaces a document, nor one whose sheets were all closed', () => {
    openDocument(parseFixture('1.5.4/document.words.bineye'), { name: 'a.words.bineye' });
    const { sheetOrder } = useDocumentStore.getState();
    ensureDocument();
    expect(useDocumentStore.getState().sheetOrder).toBe(sheetOrder);

    newDocument();
    removeSheet(useDocumentStore.getState().sheetOrder[0]);
    ensureDocument();
    expect(types()).toEqual([]);
  });
});

describe('what touches it', () => {
  it('a change does, and undoing it makes it untouched again', () => {
    newDocument(SheetTypes.Calculator);
    expect(types()).toEqual(['calculator']);
    addSheet(SheetTypes.Number);
    expect(isUntouched(view())).toBe(false);
    flushHistory();
    applyHistory('undo');
    expect(isUntouched(view())).toBe(true);
  });

  it('an opened document and a saved one are never untouched ones', () => {
    openDocument(parseFixture('1.5.4/document.words.bineye'), { name: 'a', path: '/a' });
    expect(isUntouched(view())).toBe(false);
    newDocument();
    markSaved({ name: 'b', path: '/b' });
    expect(view()).toMatchObject({ isNew: false, isUnsaved: false });
  });

  it('an example starts as one', () => {
    openExampleDocument(parseFixture('feature-calculator/document.words.bineye'));
    expect(isUntouched(view())).toBe(true);
    addSheet(SheetTypes.Number);
    expect(isUntouched(view())).toBe(false);
  });

  it('an example opened again shows its first sheet, whichever was shown before', () => {
    const document = parseFixture('1.5.4/document.words.bineye');
    const [first, second] = document.sheets.map(({ id }) => id);
    openExampleDocument(document);
    view().setActiveSheet(second);
    openExampleDocument(document);
    expect(view().activeSheetId).toBe(first);
  });
});

describe('the session and the launch', () => {
  it('a launch doesn’t come back to it; it does once changed', () => {
    newDocument();
    expect(restoredDocumentIsOpen()).toBe(false);
    addSheet(SheetTypes.Number);
    expect(restoredDocumentIsOpen()).toBe(true);
  });

  it('the session keeps that it’s new, and says nothing of it for another document', () => {
    newDocument();
    const read = parseSession(serializeSession(sessionFromStores()));
    expect(read).toMatchObject({ success: true, session: { view: { isNew: true } } });
    openDocument(parseFixture('1.5.4/document.words.bineye'), { name: 'a' });
    expect(sessionFromStores().view).not.toHaveProperty('isNew');
  });

  it('BitsMixer’s record: new with no changes isn’t a document to come back to', () => {
    const record = { docId: 'd', name: 'Untitled', work: true, isNew: true };
    expect(bmSessionHasDocument({ ...record, dirty: false })).toBe(false);
    expect(bmSessionHasDocument({ ...record, dirty: true })).toBe(true);
    expect(bmSessionHasDocument({ ...record, isNew: false, dirty: false })).toBe(true);
    expect(bmSessionIsUnsaved({ ...record, dirty: false })).toBe(false);
    expect(bmSessionIsUnsaved({ ...record, dirty: true })).toBe(true);
    expect(bmSessionIsUnsaved({ ...record, isNew: false, dirty: false })).toBe(false);
  });
});
