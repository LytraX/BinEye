/**
 * The sheet's one notice about the engine, at the canvas's bottom-left, discreet: no engine in this
 * build (or, on the web offline, no .wasm kept yet), or the engine stopped twice at a node or at the
 * graph (a single restart is invisible: the client replays the graph, HOST.md "A restart").
 */
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { runtime } from '@/bitsmixer/engine/runtime';
import { type EngineProblem, isAboutNodes, useEngineStore } from '@/bitsmixer/stores/engine-store';
import styles from './bitsmixer-sheet.module.scss';

/** The engine's problem in words: the notice's, and a monitor's whose read the engine ended */
export function engineProblemWords(t: TFunction, problem: EngineProblem): string {
  if (problem.kind === 'unavailable')
    return t(
      problem.offline
        ? 'tools.bitsmixer.engineState.offline'
        : 'tools.bitsmixer.engineState.unavailable'
    );
  if (problem.kind === 'load')
    return t('tools.bitsmixer.engineState.load', { message: problem.message });
  if (problem.kind === 'failing' && isAboutNodes(problem))
    return t('tools.bitsmixer.engineState.failingAtNode', { count: problem.nodes.length });
  return t('tools.bitsmixer.engineState.failing');
}

export function EngineNotice() {
  const { t } = useTranslation();
  const problem = useEngineStore(s => s.problem);
  if (!problem) return null;
  return (
    <div className={styles.engineLine} data-canvas-notice>
      <div className={styles.notice} role="status">
        <span>{engineProblemWords(t, problem)}</span>
        {problem.kind === 'failing' && (
          <button type="button" className={styles.noticeAction} onClick={() => runtime.tryAgain()}>
            {t('tools.bitsmixer.engineState.retry')}
          </button>
        )}
      </div>
    </div>
  );
}
