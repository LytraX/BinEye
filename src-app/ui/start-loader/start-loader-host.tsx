/**
 * The start's loader in the app (UI.md, "The start's loader"): mounted once by App, above the
 * routes, so it stays in one place (the window's centre) while its owners change: index.html's
 * first stage, then the shell (side bar, BitsMixer's toolbar and tabs) around it as they render.
 * It goes at the tool's first frame, or stays with a failure until Retry.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from '@i18n';
import { isCppBackend } from '@utils/system';
import { StartLoader } from './start-loader';
import {
  loaderHideAt,
  loaderOrigin,
  loaderVisibleAt,
  startDone,
  startProgress,
  startStage,
  useStartStore,
  type StartTool,
} from './start-status';

function toolOf(pathname: string): StartTool | null {
  if (pathname.startsWith('/tools/bitsmixer')) return 'bitsmixer';
  if (pathname.startsWith('/tools/words')) return 'words';
  return pathname === '/' ? 'index' : null;
}

/** "Opening Untitled": the document's name without BitsMixer's double extension */
function shortName(name: string): string {
  return name.replace(/\.bitsmixer\.bineye$/i, '').replace(/\.bineye$/i, '');
}

export function StartLoaderHost() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { marks, documentName, bytes, failure } = useStartStore();
  const tool = toolOf(pathname);
  const origin = useMemo(loaderOrigin, []);
  const done = startDone(marks, tool);
  // When the start ended, on the page's clock: the loader's last moment follows from it
  const [doneAt, setDoneAt] = useState<number | null>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    useStartStore.getState().setTool(tool);
  }, [tool]);

  useEffect(() => {
    if (!done || doneAt !== null) return;
    setDoneAt(performance.now());
  }, [done, doneAt]);

  useEffect(() => {
    if (doneAt === null || failure) return;
    const wait = loaderHideAt(origin, doneAt) - performance.now();
    if (wait <= 0) {
      setGone(true);
      return;
    }
    const timer = setTimeout(() => setGone(true), wait);
    return () => clearTimeout(timer);
  }, [doneAt, origin, failure]);

  // The delay the HTML's loader had left, at this mount: negative once it was shown
  const delayMs = useMemo(() => loaderVisibleAt(origin) - performance.now(), [origin]);

  if (gone && !failure) return null;
  // A start that ended before the loader's time never shows it
  if (doneAt !== null && doneAt < loaderVisibleAt(origin) && !failure) return null;

  const stage = startStage(marks, tool) ?? 'document';
  const text =
    stage === 'engine'
      ? t('ui.start.engine')
      : stage === 'document' && tool === 'bitsmixer'
        ? documentName
          ? t('ui.start.document', { name: shortName(documentName) })
          : t('ui.start.documentUnnamed')
        : t('ui.start.loading');
  const host = isCppBackend ? 'desktop' : 'web';
  const progress = done ? 1 : startProgress(marks, tool, host, bytes);
  return (
    <StartLoader
      text={text}
      progress={progress}
      delayMs={delayMs}
      failure={
        failure && {
          text: t(failure.kind === 'wasm' ? 'ui.start.failed.wasm' : 'ui.start.failed.engine'),
          retry: t('ui.start.retry'),
          onRetry: () => location.reload(),
        }
      }
    />
  );
}
