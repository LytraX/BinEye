/**
 * The status icon in a node's header (bitsmixer-nodes.md 4.4) and the progress bar along the
 * header's bottom edge (4.5). Each reads only its own node's entries in the engine store, so a
 * status event re-renders the icons of the nodes it names, never the node bodies.
 *
 * - Nothing when all is well. Otherwise the most important state's glyph, 12 px, in the header's
 *   text colour at 60 % (errors and warnings in their own colours); a click opens the popover with
 *   every state, one line each, with its actions.
 * - Running shows after 300 ms: the ring with the progress, × on hover to cancel, and the run's
 *   line (with the time left after 1 s) as its hover text.
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { themeColor } from '@shared/theme/theme';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { TranslationKey } from '@i18n';
import { errorText, opText, opTitle, specOf, type OpSpec } from '@/bitsmixer/engine/ops';
import { engineHost, webMultiThreaded } from '@/bitsmixer/engine/engine-client';
import { runtime } from '@/bitsmixer/engine/runtime';
import { inRun, useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { missingInput } from '@/bitsmixer/stores/ports';
import { passingPair } from '@/bitsmixer/stores/bypass';
import { alphabetName } from '@shared/bitsmixer/alphabet';
import { formatSize } from '@/bitsmixer/utils/format';
import { ProgressRing, StatusGlyph } from './status-glyphs';
import {
  iconState,
  offersTurnOn,
  secondsLeft,
  SPEED_NOTES,
  statusStates,
  type ParamDraft,
  type StatusState,
} from './status-model';
import styles from './status.module.scss';

/** A run shows its bar and ring only after this long, so a fast one never flickers (4.5) */
export const RUNNING_DELAY_MS = 300;

const COLORS = {
  error: themeColor('tools.bitsmixer.status.error'),
  warning: themeColor('tools.bitsmixer.status.warning'),
};

/** Re-renders when a run passes 300 ms, then every second (the time left) while it runs */
function useRunClock(since: number | undefined): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (since === undefined) return;
    const elapsed = performance.now() - since;
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(
      () => {
        setNow(performance.now());
        interval = setInterval(() => setNow(performance.now()), 500);
      },
      Math.max(0, RUNNING_DELAY_MS - elapsed)
    );
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [since]);
  return now;
}

function useNodeStates(nodeId: string, spec: OpSpec | undefined) {
  const status = useEngineStore(s => s.status[nodeId]);
  const result = useEngineStore(s => s.results[nodeId]);
  const since = useEngineStore(s => s.runningSince[nodeId]);
  const spilledBytes = useEngineStore(s => s.spilledBytes);
  const hideSpeedNotes = useSheetStore(s => s.hideSpeedNotes);
  const missing = useSheetStore(s => missingInput(s, nodeId));
  const bypassed = useSheetStore(s => passingPair(s.nodes.find(n => n.id === nodeId)) !== null);
  const drafts = useParamDraftsOf(nodeId, spec);
  const now = useRunClock(since);
  // A fused run's nodes take turns at "running": the node stays in its run between its turns
  const running = since !== undefined && inRun(useEngineStore.getState(), nodeId, now);
  const shownStatus = useMemo(
    () =>
      running && status && status.state !== 'running'
        ? { ...status, state: 'running' as const }
        : status,
    [running, status]
  );
  const states = useMemo(
    () =>
      statusStates({
        nodeId,
        status: shownStatus,
        result,
        spec,
        host: engineHost(),
        multiThreaded: webMultiThreaded(),
        spilledBytes,
        hideSpeedNotes,
        missingInput: missing,
        drafts,
        bypassed,
      }),
    [nodeId, shownStatus, result, spec, spilledBytes, hideSpeedNotes, missing, drafts, bypassed]
  );
  const runningShown = since !== undefined && now - since >= RUNNING_DELAY_MS;
  const shown = runningShown ? states : states.filter(s => s.kind !== 'running');
  return { states: shown, elapsed: since === undefined ? 0 : now - since };
}

/**
 * The node's parameters whose field holds a refused text (param-drafts.ts), each with the value
 * the engine still has: the stored one, or the spec's default when a sheet has none
 */
function useParamDraftsOf(nodeId: string, spec: OpSpec | undefined): ParamDraft[] | undefined {
  const forNode = useParamDrafts(s => s.drafts[nodeId]);
  const params = useSheetStore(s => {
    const n = s.nodes.find(x => x.id === nodeId);
    return n?.kind === 'op' ? n.params : undefined;
  });
  return useMemo(() => {
    if (!forNode || !spec) return undefined;
    return Object.entries(forNode).map(([param, problem]) => {
      const stored = params?.[param];
      const fallback = spec.params.find(p => p.id === param)?.default;
      return {
        param,
        problem,
        kept: typeof stored === 'string' ? stored : typeof fallback === 'string' ? fallback : '',
      };
    });
  }, [forNode, params, spec]);
}

/** A draft's line: the parameter, its problem, and what the output uses (an alphabet by name) */
function draftLine(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  opId: string,
  draft: ParamDraft
): string {
  const p = specOf(opId)?.params.find(x => x.id === draft.param);
  const values = {
    param: opText(opId, `params.${draft.param}.label`),
    problem: draft.problem,
    value: draft.kept,
  };
  if (!p?.alphabet) return t('tools.bitsmixer.status.draft', values);
  const name = alphabetName(p.alphabet.size, draft.kept);
  if (name && p.visibleWhen) {
    const full = opText(opId, `params.${p.visibleWhen.param}.values.${name}`);
    const cut = full.indexOf(' (');
    return t('tools.bitsmixer.status.draftNamed', {
      ...values,
      name: cut > 0 ? full.slice(0, cut) : full,
    });
  }
  return t('tools.bitsmixer.status.draftAlphabet', values);
}

/** A cut's limit in words: the engine names it (outputBudget, time, maxInput) */
function cutLimitKey(limit: string | undefined): TranslationKey {
  return (
    limit === 'outputBudget' || limit === 'time' || limit === 'maxInput'
      ? `tools.bitsmixer.status.limits.${limit}`
      : 'tools.bitsmixer.status.limits.other'
  ) as TranslationKey;
}

/** Where a cut stopped: a size for a budget (the engine gives bytes), as it is otherwise */
function cutValue(cut: { limit: string; value: string } | undefined): string {
  if (!cut) return '';
  const n = Number(cut.value);
  return cut.limit !== 'time' && Number.isFinite(n) ? formatSize(n) : cut.value;
}

function timeText(t: (key: TranslationKey, v?: Record<string, unknown>) => string, s: number) {
  return s < 90
    ? t('tools.bitsmixer.status.seconds', { n: s })
    : t('tools.bitsmixer.status.minutes', { n: Math.round(s / 60) });
}

/** One state's line in the popover (and the running ring's hover text) */
export function stateLine(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  state: StatusState,
  nodeId: string,
  opId: string | undefined,
  title: string,
  elapsedMs: number
): string {
  switch (state.kind) {
    case 'running': {
      const done = state.done ?? 0;
      const total = state.total ?? 0;
      if (!(total > 0)) return t('tools.bitsmixer.status.runningUnknown', { node: title });
      const left = secondsLeft(done, total, elapsedMs);
      const values = { node: title, done: formatSize(done), total: formatSize(total) };
      return left === null
        ? t('tools.bitsmixer.status.running', values)
        : t('tools.bitsmixer.status.runningLeft', { ...values, time: timeText(t, left) });
    }
    case 'inputError':
    case 'limitError':
      return state.error ? errorText({ ...state.error, node: nodeId }, opId) : '';
    case 'noInput':
      if (state.port) {
        return t('tools.bitsmixer.status.noInput', {
          port: opId ? opText(opId, `ports.${state.port}.label`) : state.port,
        });
      }
      return state.error ? errorText({ ...state.error, node: nodeId }, opId) : '';
    case 'cut':
      return t('tools.bitsmixer.status.cut', {
        size: cutValue(state.cut),
        limit: t(cutLimitKey(state.cut?.limit)),
      });
    case 'desktopOnly':
      return t('tools.bitsmixer.status.desktopOnly');
    case 'spilling':
      return t('tools.bitsmixer.status.spilling', { size: formatSize(state.spilled ?? 0) });
    case 'slower':
      return t('tools.bitsmixer.status.slower', { factor: state.factor ?? '' });
    case 'singleThreaded':
      return t('tools.bitsmixer.status.singleThreaded');
    case 'draft':
      return state.draft && opId ? draftLine(t, opId, state.draft) : '';
    case 'bypassed':
      return t('tools.bitsmixer.status.bypassed');
    default:
      return '';
  }
}

interface NodeStatusProps {
  nodeId: string;
  /** The node's op, when it is one */
  opId?: string;
  /** The node's title, for the running line */
  title: string;
}

function NodeStatusComponent({ nodeId, opId, title }: NodeStatusProps) {
  const { t } = useTranslation();
  const tt = t as unknown as (key: TranslationKey, v?: Record<string, unknown>) => string;
  const spec = opId ? specOf(opId) : undefined;
  const { states, elapsed } = useNodeStates(nodeId, spec);
  const icon = iconState(states);
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);

  if (!icon) return null;
  const label = t('tools.bitsmixer.status.label');

  // Keep the header's drag from starting on the icon
  const stop = (e: React.MouseEvent) => e.stopPropagation();

  if (icon.kind === 'running') {
    const fraction = icon.total && icon.total > 0 ? (icon.done ?? 0) / icon.total : null;
    return (
      <span
        className={cc([styles.icon, styles.ring])}
        role="button"
        aria-label={t('tools.bitsmixer.status.cancel')}
        data-export="skip"
        onMouseDown={stop}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={e => {
          e.stopPropagation();
          runtime.cancel(nodeId);
        }}
      >
        <ProgressRing fraction={fraction} hovered={hovered} />
        <HoverHint
          hint={() =>
            // Every state's line (the popover can't open while the ring cancels), then the action
            [
              ...states.map(s => stateLine(tt, s, nodeId, opId, title, elapsed)),
              t('tools.bitsmixer.status.cancelHint'),
            ]
              .filter(Boolean)
              .join('\n')
          }
        />
      </span>
    );
  }

  const tone =
    icon.kind === 'inputError' || icon.kind === 'limitError' ? styles.alert : styles.quiet;

  return (
    <>
      <span
        ref={anchor}
        className={cc([styles.icon, tone, open && styles.open])}
        role="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-export="skip"
        onMouseDown={stop}
        onClick={e => {
          e.stopPropagation();
          setOpen(o => !o);
        }}
      >
        <StatusGlyph kind={icon.kind} colors={COLORS} />
      </span>
      <ContextMenu
        open={open}
        anchorEl={anchor.current}
        placement="bottom-start"
        onClose={() => {
          setOpen(false);
          setWhy(null);
        }}
      >
        <ContextMenu.Surface>
          <div className={styles.popover} role="dialog" aria-label={label} onMouseDown={stop}>
            {states.map((state, i) => (
              <div key={`${state.kind}:${i}`} className={styles.line}>
                <span className={cc([styles.lineGlyph, state.kind === icon.kind && styles.top])}>
                  {state.kind === 'noInput' ? (
                    <span className={styles.noGlyph} />
                  ) : (
                    <StatusGlyph kind={state.kind} colors={COLORS} />
                  )}
                </span>
                <span className={styles.lineText}>
                  {stateLine(tt, state, nodeId, opId, opId ? opTitle(opId) : title, elapsed)}
                  {why === state.kind && (
                    <span className={styles.why}>
                      {state.kind === 'slower'
                        ? t('tools.bitsmixer.status.whySlower')
                        : t('tools.bitsmixer.status.whySingle')}
                    </span>
                  )}
                </span>
                {offersTurnOn(state) && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      data-bm-turn-on={nodeId}
                      onClick={() => {
                        useSheetStore.getState().setBypass([nodeId], false);
                        setOpen(false);
                      }}
                    >
                      {t('tools.bitsmixer.status.turnOn')}
                    </button>
                  </span>
                )}
                {SPEED_NOTES.has(state.kind) && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      onClick={() => setWhy(w => (w === state.kind ? null : state.kind))}
                    >
                      {t('tools.bitsmixer.status.why')}
                    </button>
                  </span>
                )}
              </div>
            ))}
            {states.some(s => SPEED_NOTES.has(s.kind)) && (
              <button
                type="button"
                className={cc([styles.action, styles.footer])}
                onClick={() => {
                  useSheetStore.getState().setHideSpeedNotes(true);
                  setOpen(false);
                }}
              >
                {t('tools.bitsmixer.status.hideSpeedNotes')}
              </button>
            )}
          </div>
        </ContextMenu.Surface>
      </ContextMenu>
    </>
  );
}

export const NodeStatus = memo(NodeStatusComponent);

/**
 * The 2 px bar along the header's bottom edge while the node runs (4.5), after 300 ms:
 * determinate when the engine reports bytes done of a known total
 */
function ProgressBarComponent({ nodeId }: { nodeId: string }) {
  const status = useEngineStore(s => s.status[nodeId]);
  const since = useEngineStore(s => s.runningSince[nodeId]);
  const now = useRunClock(since);
  const running = since !== undefined && inRun(useEngineStore.getState(), nodeId, now);
  if (!running || !status || since === undefined || now - since < RUNNING_DELAY_MS) return null;
  const total = status.total ?? 0;
  const fraction = total > 0 ? Math.min(1, (status.done ?? 0) / total) : null;
  return (
    <span className={styles.bar} data-export="skip" aria-hidden>
      {fraction === null ? (
        <span className={styles.barIndeterminate} />
      ) : (
        <span className={styles.barFill} style={{ width: `${fraction * 100}%` }} />
      )}
    </span>
  );
}

export const ProgressBar = memo(ProgressBarComponent);
