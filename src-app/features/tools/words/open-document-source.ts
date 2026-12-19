/** The document open in Words, for the agents' server and the host (features/agents) */
import { serializeDocument } from '@shared/format/words';
import type { DocumentData } from '@shared/tools/words/edit/sheets';
import { provideOpenDocument, type LiveDocument } from '@features/agents/open-documents';
import {
  commitHistoryTyping,
  historyContentNow,
  isBlankDocument,
  useDocumentStore,
  useViewStateStore,
  wordsDocumentLoad,
} from '@/words/stores';
import { sameDocument } from '@/words/stores/document/change';

const live: LiveDocument<DocumentData> = {
  content() {
    commitHistoryTyping();
    return historyContentNow();
  },
  same: sameDocument,
  copy: () => ({
    content: serializeDocument(useDocumentStore.getState().getDocument()),
    entries: {},
    files: [],
  }),
};

provideOpenDocument('words', {
  live: live as LiveDocument,
  read() {
    const { file, isUnsaved, activeSheetId } = useViewStateStore.getState();
    const { sheets, sheetOrder } = useDocumentStore.getState();
    // The new document Words opens with isn't one until somebody touches it; an example is
    if (!file || isBlankDocument()) return null;
    return {
      load: wordsDocumentLoad(),
      name: file.name,
      path: file.path ?? null,
      sheets: sheetOrder.map(id => ({ id, name: sheets[id].displayName })),
      ...(activeSheetId === null ? {} : { shown: activeSheetId }),
      unsaved: isUnsaved,
    };
  },
  subscribe(changed) {
    // A save gives the store the file anew, also when it is the same one
    useViewStateStore.subscribe((now, before) => {
      if (now.file !== before.file || now.isUnsaved !== before.isUnsaved) changed();
    });
  },
});
