import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { BineyeDocumentData } from '@shared/domain/fs/document';
import { isWordsDocumentData } from '@shared/tools/words/domain/sheet';
import { tryLoadDocumentData } from '@shared/domain/fs/document-loader';
import { vscodeApi } from '@utils/system';
import { useSheetsStore } from '@/words/stores';

export function useIndexControllerHandler() {
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (vscodeApi) {
      // console.info('BinEye: Running in VSCode, sending ready message...');

      // Send ready message to extension
      vscodeApi.postMessage({ type: 'ready' });
      // console.info('BinEye: Ready message sent to extension');

      // Handle session data from VSCode
      const handleSessionData = (
        event: CustomEvent<{
          type: string;
          data: { rawContent?: string } | BineyeDocumentData;
          filePath: string;
        }>
      ) => {
        // console.info('BinEye: Received session data from VSCode:', event.detail);

        const data =
          'rawContent' in event.detail.data && event.detail.data.rawContent
            ? event.detail.data.rawContent
            : event.detail.data;

        const loaded = tryLoadDocumentData({ showErrorSnack: false, data });

        if (!loaded.success) {
          setLoadingError(loaded.error);
          return;
        }

        if (isWordsDocumentData(loaded.data)) {
          setLoadingError(null);
          useSheetsStore.getState().loadWordsDocument(loaded.data);
          void navigate('/tools/words');
        }
      };

      window.addEventListener('vscode-session-data', handleSessionData);

      return () => {
        window.removeEventListener('vscode-session-data', handleSessionData);
      };
    }

    setIsReady(true);
  }, [navigate]);

  return {
    isReady,
    loadingError,
  };
}
