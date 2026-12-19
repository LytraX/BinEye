import { useNavigate } from 'react-router';
import {
  closeDocument,
  newDocument,
  useDocumentFile,
  useIsUnsaved,
} from '@/words/stores';
import { saveWordsAsUser, wordsSavesEnd } from '@features/tools/words/save-document';
import { openPickedDocument } from '@features/tools/open-document';
import { useCloseDocument } from '@features/tools/use-close-document';
import { useConfirmReplace } from '@features/tools/use-confirm-replace';
import type { SheetType } from '@shared/tools/words/domain/sheet';

export function useMainToolbarHandler() {
  const navigate = useNavigate();
  const isUnsaved = useIsUnsaved();
  const documentFile = useDocumentFile();
  const confirmReplace = useConfirmReplace();

  const confirmLeave = () => confirmReplace('words');

  const handleNewPress = async (type?: SheetType) => {
    if (await confirmLeave()) newDocument(type);
  };

  const handleOpenPress = async () => {
    await openPickedDocument(navigate, confirmReplace);
  };

  const handleSavePress = () => void saveWordsAsUser();

  const handleSaveAsPress = () => void saveWordsAsUser(true);

  // A save that ended after the document went would name its file for the next one
  const handleClosePress = useCloseDocument({
    settled: wordsSavesEnd,
    confirm: confirmLeave,
    close: closeDocument,
  });

  return {
    documentFile,
    isUnsaved,
    handleNewPress,
    handleOpenPress,
    handleSavePress,
    handleSaveAsPress,
    handleClosePress,
  };
}
