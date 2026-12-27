/** Words' open document for the tools that read its values (features/tools/open-words.ts) */
import { documentValues, type DocumentValues } from '@shared/tools/words/document-values';
import { provideOpenWords } from '@features/tools/open-words';
import { showWordsNodes } from '@features/tools/words/open-document-source';
import { isBlankDocument, useDocumentStore, useViewStateStore } from '@/words/stores';

let known: { sheets: object; order: object; values: DocumentValues } | null = null;

function valuesNow(): DocumentValues {
  const { sheets, sheetOrder } = useDocumentStore.getState();
  if (known?.sheets !== sheets || known.order !== sheetOrder)
    known = {
      sheets,
      order: sheetOrder,
      values: documentValues(sheetOrder.map(id => sheets[id])),
    };
  return known.values;
}

provideOpenWords({
  read() {
    const { file } = useViewStateStore.getState();
    if (!file || isBlankDocument()) return null;
    return {
      name: file.name,
      path: file.path ?? null,
      get values() {
        return valuesNow();
      },
      show: ({ sheet, node }) => showWordsNodes(sheet, node === undefined ? [] : [node]) === null,
    };
  },
  subscribe(changed) {
    useDocumentStore.subscribe((now, before) => {
      if (now.sheets !== before.sheets || now.sheetOrder !== before.sheetOrder) changed();
    });
    useViewStateStore.subscribe((now, before) => {
      if (now.file !== before.file) changed();
    });
  },
});
