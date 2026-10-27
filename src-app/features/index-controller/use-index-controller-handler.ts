import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { BinEyeTools } from '@shared/domain/tools';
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
      // Send ready message to extension
      vscodeApi.postMessage({ type: 'ready' });

      // Handle session data from VSCode
      const handleSessionData = (event: WindowEventMap['vscode-session-data']) => {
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

        if (loaded.tool === BinEyeTools.Words) {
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

          if (loaded.tool === BinEyeTools.Words) {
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
