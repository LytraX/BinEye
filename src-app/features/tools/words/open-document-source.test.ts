/** The files Words tells the agents' host of, and what it lists, from a session that was restored */

const PATH = 'C:\\Cases\\numbers.words.bineye';
const told: string[][] = [];

/** The app's start over what the storage holds */
async function started() {
  jest.resetModules();
  const stores = await import('@/words/stores');
  await import('./open-document-source');
  const { openDocuments } = await import('@features/agents/open-documents');
  const { startAgentConnection } = await import('@features/agents/agent-connection');
  const { createEmptyDocument } = await import('@shared/format/words');
  const { flushSession } = await import('@/words/stores/persistence');
  told.length = 0;
  Object.assign(window, {
    bineye: {},
    agentsReady: () => Promise.resolve({ success: true, agents: [], questions: [] }),
    agentsFiles: (paths: string[]) => {
      told.push(paths);
      return Promise.resolve({ success: true });
    },
  });
  startAgentConnection();
  await Promise.resolve();
  return { ...stores, openDocuments, empty: createEmptyDocument(), flushSession };
}

beforeEach(() => localStorage.clear());

it('names the file of the document the session had open', async () => {
  const first = await started();
  expect(told).toEqual([[]]);
  first.openDocument(first.empty, { name: 'numbers.words.bineye', path: PATH });
  await Promise.resolve();
  expect(told[told.length - 1]).toEqual([PATH]);
  await first.flushSession();
  const again = await started();
  expect(told[told.length - 1]).toEqual([PATH]);
  expect(again.openDocuments()).toEqual([
    expect.objectContaining({ name: 'numbers.words.bineye' }),
  ]);
});

it('lists a new document only once somebody touched it, and an example from the start', async () => {
  const { openDocuments, newDocument, openExampleDocument, useViewStateStore, empty } =
    await started();
  newDocument();
  expect(openDocuments()).toEqual([]);
  useViewStateStore.getState().setUnsaved(true);
  expect(openDocuments()).toHaveLength(1);
  const [sheet] = empty.sheets;
  if (sheet.type !== 'number') throw new Error('a new document has a number sheet');
  openExampleDocument({ ...empty, sheets: [{ ...sheet, int: 314n }] });
  expect(openDocuments()).toHaveLength(1);
});
