import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { BineyeDocumentData } from '@shared/domain/fs/document';
import { isWordsDocumentData } from '@shared/tools/words/domain/sheet';
import { tryLoadDocumentData } from '@shared/domain/fs/document-loader';
import { vscodeApi } from '@utils/system';
import { useSheetsStore } from '@/words/stores';
import { AlertProps } from '@mui/joy';
import { FileSystemAdapter } from '@utils/filesystem';

export function useIndexControllerHandler() {
  const [loadingError, setLoadingError] = useState<{
    message: string;
    color?: AlertProps['color'];
    onClose?: () => void;
  } | null>(null);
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
          setLoadingError({
            message: loaded.error,
          });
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

    const loadFromArgs = async (): Promise<boolean> => {
      if (!window.bineye?.args) {
        return false;
      }

      const { error, filePath } = window.bineye.args;

      if (error) {
        setLoadingError({
          message: `Failed to start BinEye: ${error}`,
        });

        return false;
      }

      if (filePath && window.readFile) {
        try {
          const fileData = await window.readFile(filePath);

          if (!fileData.success || !fileData.data) {
            setLoadingError({
              message: `Failed to read file: ${fileData.error || 'Unknown error'}`,
            });
            return false;
          }

          const loaded = tryLoadDocumentData({ showErrorSnack: false, data: fileData.data });

          if (!loaded.success) {
            setLoadingError({
              message: loaded.error,
            });
            return false;
          }

          if (isWordsDocumentData(loaded.data)) {
            setLoadingError(null);
            const fileName = FileSystemAdapter.getFileNameFromPath(filePath);
            useSheetsStore.getState().loadWordsDocument(loaded.data, {
              path: filePath,
              name: fileName,
            });
            await navigate('/tools/words');
            return true;
          }
        } catch (e) {
          setLoadingError({
            message: `Failed to read file: ${e instanceof Error ? e.message : String(e)}`,
          });
        }
      }

      return false;
    };

    void loadFromArgs().then(loadedFile => {
      if (loadedFile) {
        // Avoid flicker by delaying ready state slightly
        setTimeout(() => {
          setIsReady(true);
        }, 1000);
      } else {
        setIsReady(true);
      }
    });
  }, [navigate]);

  return {
    isReady,
    loadingError,
  };
}
