/**
 * The attribute of a field whose undo keys are the document's: one that keeps the focus with nothing
 * typed in it. Only a text being typed has an undo of its own
 */
export const DOCUMENT_UNDO = 'data-document-undo';

export const documentUndo = (isEditing: boolean) => ({
  [DOCUMENT_UNDO]: isEditing ? undefined : true,
});
