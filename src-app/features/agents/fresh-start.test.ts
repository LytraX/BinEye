/** A window an agent's server started: the last session may be the only copy of something unsaved */
import '@i18n';
import { createEmptyDocument } from '@shared/format/words';
import { SESSION_KEY } from '@shared/format/session';
import { BM_SESSION_KEY } from '@features/tools/bitsmixer/features/document/session-record';

async function freshWords(isUnsaved: boolean) {
  jest.resetModules();
  Object.assign(window, { bineye: { args: { error: null, filePath: null, fresh: true } } });
  const { emptySession } = await import('@/words/stores/session-storage');
  const { serializeSession } = await import('@shared/format/session');
  const session = emptySession();
  session.document = createEmptyDocument();
  session.view = { ...session.view, file: { name: 'mine.words.bineye' }, isUnsaved };
  localStorage.setItem(SESSION_KEY, serializeSession(session));
  const words = await import('@/words/stores');
  return { words, stored: localStorage.getItem(SESSION_KEY) };
}

// jsdom has none
beforeAll(() => void Object.assign(performance, { getEntriesByType: () => [] }));

afterEach(() => {
  localStorage.clear();
  delete (window as Partial<Window>).bineye;
});

it('opens with none of the last session’s documents, and keeps its unsaved one stored', async () => {
  const { words, stored } = await freshWords(true);
  expect(words.useViewStateStore.getState().file).toBeNull();
  words.openDocument(createEmptyDocument(), { name: 'agent.words.bineye' }, { unsaved: true });
  await words.flushSession();
  expect(localStorage.getItem(SESSION_KEY)).toBe(stored);
});

it('writes its own session over one whose document is in a file, once it has a document', async () => {
  const { words, stored } = await freshWords(false);
  words.newDocument();
  await words.flushSession();
  expect(localStorage.getItem(SESSION_KEY)).toBe(stored);
  words.openDocument(createEmptyDocument(), { name: 'agent.words.bineye' }, { unsaved: true });
  await words.flushSession();
  expect(localStorage.getItem(SESSION_KEY)).toContain('agent.words.bineye');
});

it('has a place for a BitsMixer document, where another window would open the last one', async () => {
  const record = JSON.stringify({ docId: 'd', name: 'mine', path: null, dirty: true, work: true });
  for (const fresh of [true, false]) {
    jest.resetModules();
    localStorage.setItem(BM_SESSION_KEY, record);
    Object.assign(window, { bineye: { args: { error: null, filePath: null, fresh } } });
    const { markLoad } = await import('@utils/load-marks');
    markLoad('react-commit');
    const { placeFor } = await import('./open-documents');
    expect(placeFor('bitsmixer')).toBe(fresh ? 'free' : 'taken');
  }
});
