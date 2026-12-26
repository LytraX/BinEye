import { useEffect, useRef, useState } from 'react';
import { NavigateFunction, useNavigate } from 'react-router';
import { isVSCode } from '@utils/system';
import { AlertProps } from '@mui/joy';
import { disownSession } from '@/words/stores';
import { useVscodeHostStore } from '@services/vscode/host';
import { openFileFromPath } from '@services/host-open-file';
import { TOOL_ROUTES } from '@shared/domain/tools';
import { useConfirmReplace } from '@features/tools/use-confirm-replace';
import { launchState, reopenRouteOnLaunch } from './start-route';

/** What the launch did at the index: the index acts on it once, and shows its error until closed */
type LaunchOutcome =
  /** the file from the command line was opened, and the app moved to its tool */
  | { kind: 'opened' }
  /** the restored session's document was reopened, and the app moved to the Words tool */
  | { kind: 'reopened' }
  /** the command line was refused, or its file could not be read or parsed */
  | { kind: 'error'; message: string }
  /** nothing to open: the index stays */
  | { kind: 'index' };

/**
 * The launch's decision, made by the first mount of the index when the app starts at `/`: open
 * the file from the command line, show its error, or reopen the restored document. A module value
 * lives as long as the page, which is one launch of the desktop app or the installed web app (a
 * reload is a new launch, and decides again). Later visits to `/` (the sidebar's home button, the
 * help's back button) share the same promise but only show the index: they never reopen a
 * document or open the file again, which would replace the open document, unsaved changes
 * included, without asking.
 * Not a store: nothing renders from it, and it must not be persisted with the session.
 */
let launchDecision: Promise<LaunchOutcome> | null = null;

/**
 * The route the page loaded at. The desktop host and the installed web app start at `/`; a page
 * loaded elsewhere (a reload in the Words tool) has already landed, and its first visit to `/` is
 * a visit like any other, not the launch.
 */
let launchPath = window.location.pathname;

/** Forget the launch's decision, so the next mount of the index decides again (tests) */
export function resetLaunchDecision(path = window.location.pathname): void {
  launchDecision = null;
  launchPath = path;
}

async function decideLaunch(
  navigate: NavigateFunction,
  confirm: () => Promise<boolean>
): Promise<LaunchOutcome> {
  const args = window.bineye?.args;

  if (args?.error) {
    return { kind: 'error', message: `Failed to start BinEye: ${args.error}` };
  }

  if (args?.filePath) {
    // Read → parse → open → navigate, the same code the running app uses when the host asks it
    // to open a document (`services/host-open-file`)
    const failure = await openFileFromPath(args.filePath, navigate, { atStartup: true, confirm });

    if (failure?.kind === 'kept') {
      void navigate(TOOL_ROUTES.words, { replace: true });
      return { kind: 'reopened' };
    }
    if (failure && failure.kind !== 'taken') {
      return {
        kind: 'error',
        message:
          failure.kind === 'read' ? `Failed to read file: ${failure.reason}` : failure.message,
      };
    }

    return { kind: 'opened' };
  }

  // A launch that brought no file: the desktop and the installed web app go straight back to the
  // document of the restored session (later visits to `/` show the index); the plain web, VS Code
  // and an empty or unrestorable session stay on the index.
  const reopen = reopenRouteOnLaunch(launchState());

  if (reopen) {
    void navigate(reopen, { replace: true });
    return { kind: 'reopened' };
  }

  return { kind: 'index' };
}

export function useIndexControllerHandler() {
  const [loadingError, setLoadingError] = useState<{
    message: string;
    color?: AlertProps['color'];
    onClose?: () => void;
  } | null>(null);
  const [isReady, setIsReady] = useState(false);
  const decidesRef = useRef<boolean | null>(null);
  const navigate = useNavigate();
  const confirmReplace = useConfirmReplace();
  const confirmRef = useRef(confirmReplace);
  useEffect(() => {
    confirmRef.current = confirmReplace;
  });
  // VS Code: the host module (services/vscode/host.ts) loads the documents and moves to the tool;
  // the index only shows its errors
  const vscodeError = useVscodeHostStore(state =>
    state.status === 'error' ? state.message : null
  );

  useEffect(() => {
    if (isVSCode) {
      return;
    }

    let mounted = true;
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    // The first mount after the launch decides (and moves to the document); every later one only
    // shows the index, or the launch's error. Kept per mount: `navigate` changes with the
    // location, and a re-run while this index is still mounted is the same visit.
    decidesRef.current ??= launchDecision === null;
    const decides = decidesRef.current;
    // What was restored here may be open in another window. Nothing is asked then, and it stays kept
    const confirm = async () => {
      if (!window.bineye?.otherWindows?.()?.length) return confirmRef.current('words');
      disownSession();
      return true;
    };
    launchDecision ??=
      launchPath === '/' ? decideLaunch(navigate, confirm) : Promise.resolve({ kind: 'index' });

    void launchDecision.then(outcome => {
      if (!mounted) {
        return;
      }

      if (outcome.kind === 'error') {
        // Over the start screen at every visit, until it's closed
        setLoadingError({
          message: outcome.message,
          onClose: () => {
            launchDecision = Promise.resolve({ kind: 'index' });
            setLoadingError(null);
          },
        });
        setIsReady(true);
        return;
      }

      if (decides && outcome.kind === 'reopened') {
        // On the way to the Words tool: no welcome screen in between
        return;
      }

      if (decides && outcome.kind === 'opened') {
        // Avoid flicker by delaying ready state slightly
        readyTimer = setTimeout(() => {
          setIsReady(true);
        }, 1000);
        return;
      }

      setIsReady(true);
    });

    return () => {
      mounted = false;
      clearTimeout(readyTimer);
    };
  }, [navigate]);

  if (isVSCode) {
    return { isReady: false, loadingError: vscodeError ? { message: vscodeError } : null };
  }

  return {
    isReady,
    loadingError,
  };
}
