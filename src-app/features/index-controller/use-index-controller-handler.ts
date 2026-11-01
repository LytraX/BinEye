import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { isVSCode } from '@utils/system';
import { AlertProps } from '@mui/joy';
import { useVscodeHostStore } from '@services/vscode/host';
import { openFileFromPath } from '@services/host-open-file';
import { launchState, reopenRouteOnLaunch } from './start-route';

export function useIndexControllerHandler() {
  const [loadingError, setLoadingError] = useState<{
    message: string;
    color?: AlertProps['color'];
    onClose?: () => void;
  } | null>(null);
  const [isReady, setIsReady] = useState(false);
  const navigate = useNavigate();
  // VS Code: the host module (services/vscode/host.ts) loads the documents and moves to the tool;
  // the index only shows its errors
  const vscodeError = useVscodeHostStore(state =>
    state.status === 'error' ? state.message : null
  );

  useEffect(() => {
    if (isVSCode) {
      return;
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

      if (filePath) {
        // Read → parse → open → navigate, the same code the running app uses when the host
        // asks it to open a document (`services/host-open-file`)
        const failure = await openFileFromPath(filePath, navigate);

        if (failure) {
          setLoadingError({
            message:
              failure.kind === 'read' ? `Failed to read file: ${failure.reason}` : failure.message,
          });
          return false;
        }

        return true;
      }

      return false;
    };

    void loadFromArgs().then(loadedFile => {
      if (loadedFile) {
        // Avoid flicker by delaying ready state slightly
        setTimeout(() => {
          setIsReady(true);
        }, 1000);
        return;
      }

      // A launch that brought no file: the desktop and the installed web app go straight back to
      // the document of the restored session (the index is reachable from the sidebar as before);
      // the plain web, VS Code and an empty or unrestorable session stay on the index.
      const reopen = reopenRouteOnLaunch(launchState());

      if (reopen) {
        void navigate(reopen, { replace: true });
        return;
      }

      setIsReady(true);
    });
  }, [navigate]);

  if (isVSCode) {
    return { isReady: false, loadingError: vscodeError ? { message: vscodeError } : null };
  }

  return {
    isReady,
    loadingError,
  };
}
