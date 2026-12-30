/**
 * The status icon in a node's header (bitsmixer-nodes.md 4.4). It reads only its own node's entries in
 * the engine store, so a status event re-renders the icons of the nodes it names, never the node
 * bodies.
 *
 * - Nothing when all is well. Otherwise the most important state's glyph, 12 px, in the header's
 *   text colour at 60 % (errors and warnings in their own colours); a click opens the popover with
 *   every state, one line each (`state-line.ts`), with its actions.
 * - Running shows after 300 ms: the ring with the progress, × on hover to cancel, and the run's
 *   line (with the time left after 1 s) as its hover text.
 * - A repeating node has a quiet badge before the icon, "×3" (its passes, the one under
 *   way while it runs), which opens the same popover: the passes, why they stopped, a pass to
 *   give, *Last*; at the pass limit, *Run with 10×*.
 */
import React, { memo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { themeCssColor } from '@shared/theme/theme';
import { hintProps } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { TranslationKey } from '@i18n';
import { opTitle, specOf } from '@shared/tools/bitsmixer/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { chainErrorTarget } from '@shared/tools/bitsmixer/chain-path';
import { openPath } from '@/bitsmixer/stores/open-chain';
import { setStep } from '@/bitsmixer/stores/chain-step';
import { liftedPorts } from '@shared/tools/bitsmixer/edit/wires';
import { useRowSelection } from '@/bitsmixer/stores/row-selection';
import {
  REPEAT_MAX_LIMIT,
  REPEAT_SIZE_LIMIT,
} from '@shared/tools/bitsmixer/projection/repeat-form';
import { repeating } from '@shared/tools/bitsmixer/edit/repeat';
import { isBypassed } from '@shared/tools/bitsmixer/edit/bypass';
import { nothingRuns } from '@/bitsmixer/stores/ports';
import type { BmRepeatFacts } from '@shared/tools/bitsmixer/client/types';
import { useShownReadOnly } from '@/bitsmixer/stores/open-chain';
import { allowedActions } from '@/bitsmixer/features/library/library-actions';
import { EachBadge } from './each-badge';
import { drawnFraction } from './drawn-fraction';
import { ProgressRing, StatusGlyph } from './status-glyphs';
import { RepeatPasses } from './repeat-passes';
import {
  hasGlyph,
  iconState,
  offersRaise,
  offersRepeatOff,
  offersTurnOn,
  SPEED_NOTES,
  type StatusState,
  type StatusKind,
} from './status-model';
import styles from './status.module.scss';
import { useNodeStates } from './use-node-states';
import { stateLine } from './state-line';
import { chainActions } from './chain-actions';

const COLORS = {
  error: themeCssColor('app.status.error'),
  warning: themeCssColor('app.status.warning'),
};

const ALERTS: ReadonlySet<StatusKind> = new Set([
  'inputError',
  'limitError',
  'checksFailed',
  'damagedValue',
]);

/** An instance's error inside it: the path to open and the node to select there */
function errorTarget(nodeId: string, state: StatusState) {
  const error = (state as { error?: { node?: string } }).error;
  return error?.node ? chainErrorTarget(nodeId, error.node) : null;
}

/** The badge's count: the last pass that counts, or the pass under way; null while there's none */
function badgeCount(facts: BmRepeatFacts | undefined): number | null {
  if (!facts) return null;
  if (facts.last !== undefined) return facts.last || null;
  return facts.passes > 0 ? facts.passes : null;
}

interface NodeStatusProps {
  nodeId: string;
  /** The node's op, when it is one */
  opId?: string;
  /** The node's title, for the running line */
  title: string;
  rows?: readonly { id: string; label: string }[];
}

function NodeStatusComponent({ nodeId, opId, title, rows }: NodeStatusProps) {
  const readOnly = useShownReadOnly();
  const { t } = useTranslation();
  const tt = t as unknown as (key: TranslationKey, v?: Record<string, unknown>) => string;
  const spec = opId ? specOf(opId) : undefined;
  const { states, elapsed } = useNodeStates(nodeId, spec);
  const icon = iconState(states);
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const badgeRef = useRef<HTMLSpanElement>(null);
  const [openedAt, setOpenedAt] = useState<'icon' | 'badge'>('icon');
  const mode = useSheetStore(s => {
    const n = s.nodes.find(x => x.id === nodeId);
    return repeating(n) ? n.repeat : null;
  });
  // When nothing runs, the engine's status is of a run before
  const idle = useSheetStore(s => nothingRuns(s, nodeId));
  const engineStatus = useEngineStore(s => s.status[nodeId]);
  const status = idle ? undefined : engineStatus;
  const result = useEngineStore(s => s.results[nodeId]);
  // Run per item: the ports that get a list, for the each badge. A bypassed node doesn't run
  const lifted = useSheetStore(s =>
    isBypassed(s.nodes.find(n => n.id === nodeId)) ? '' : liftedPorts(s, nodeId).join(',')
  );
  // While it runs the status's facts (the pass under way), else the value's (statusStates' rule)
  const facts = mode
    ? status?.state === 'running'
      ? (status.repeat ?? result?.repeat)
      : (result?.repeat ?? status?.repeat)
    : undefined;

  if (!icon && !mode && !lifted) return null;
  const label = t('tools.bitsmixer.status.label');

  // Keep the header's drag from starting on the icon
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  // Enter or Space on the icon or the badge opens the popover, as a click does
  const byKeys = (at: 'icon' | 'badge') => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    setOpenedAt(at);
    setOpen(o => !o || openedAt !== at);
  };

  // A repeating node's badge, before the icon: "×3"; it opens the popover
  const count = badgeCount(facts);
  const badge = mode ? (
    <span
      ref={badgeRef}
      className={cc([styles.badge, open && openedAt === 'badge' && styles.open])}
      role="button"
      aria-label={t('tools.bitsmixer.repeat.badgeHint')}
      aria-haspopup="dialog"
      aria-expanded={open && openedAt === 'badge'}
      data-bm-repeat-badge={nodeId}
      tabIndex={0}
      onKeyDown={byKeys('badge')}
      onMouseDown={stop}
      onClick={e => {
        e.stopPropagation();
        setOpenedAt('badge');
        setOpen(o => !o || openedAt !== 'badge');
      }}
    >
      {count === null
        ? t('tools.bitsmixer.repeat.badgeIdle')
        : t('tools.bitsmixer.repeat.badge', { count })}
      <HoverHint kind="help" hint={() => t('tools.bitsmixer.repeat.badgeHint')} />
    </span>
  ) : null;

  const lift =
    status?.state === 'running' ? (status.lift ?? result?.lift) : (result?.lift ?? status?.lift);
  const eachBadge = lifted ? (
    <EachBadge nodeId={nodeId} opId={opId} ports={lifted.split(',')} items={lift?.items} />
  ) : null;

  if (icon?.kind === 'running') {
    const fraction = drawnFraction(icon.done ?? 0, icon.total ?? 0);
    const ring = (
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
          kind="both"
          stateHint={() =>
            states
              .map(s => stateLine(tt, s, nodeId, opId, title, elapsed))
              .filter(Boolean)
              .join('\n')
          }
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
    return (
      <>
        {eachBadge}
        {badge}
        {ring}
      </>
    );
  }

  const tone = icon && ALERTS.has(icon.kind) ? styles.alert : styles.quiet;
  const shownStates = states.filter(s => s.kind !== 'repeat' || s.repeat);
  const actionsOf = new Map(
    shownStates.map(s => [s, allowedActions(chainActions(tt, s, nodeId), readOnly)])
  );

  return (
    <>
      {eachBadge}
      {badge}
      {icon && (
        <span
          ref={anchor}
          className={cc([styles.icon, tone, open && openedAt === 'icon' && styles.open])}
          role="button"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open && openedAt === 'icon'}
          data-bm-status-kind={icon.kind}
          tabIndex={0}
          onKeyDown={byKeys('icon')}
          onMouseDown={stop}
          onClick={e => {
            e.stopPropagation();
            setOpenedAt('icon');
            setOpen(o => !o || openedAt !== 'icon');
          }}
        >
          <StatusGlyph kind={icon.kind} colors={COLORS} />
        </span>
      )}
      <ContextMenu
        open={open && shownStates.length > 0}
        anchorEl={openedAt === 'badge' || !icon ? badgeRef.current : anchor.current}
        placement="bottom-start"
        onClose={() => {
          setOpen(false);
          setWhy(null);
        }}
      >
        <ContextMenu.Surface>
          <div className={styles.popover} role="dialog" aria-label={label} onMouseDown={stop}>
            {shownStates.map((state, i) => (
              <div
                key={`${state.kind}:${i}`}
                className={cc([styles.line, state.kind === 'repeat' && styles.repeatLine])}
              >
                <span className={cc([styles.lineGlyph, state.kind === icon?.kind && styles.top])}>
                  {!hasGlyph(state.kind) ? (
                    <span className={styles.noGlyph} />
                  ) : (
                    <StatusGlyph kind={state.kind} colors={COLORS} />
                  )}
                </span>
                <span className={styles.lineText}>
                  {stateLine(tt, state, nodeId, opId, opId ? opTitle(opId) : title, elapsed)}
                  {state.kind === 'repeat' && state.repeat && mode && (
                    <RepeatPasses nodeId={nodeId} facts={state.repeat} mode={mode} />
                  )}
                  {/* A Check monitor's rows that didn't pass: a click selects one */}
                  {state.kind === 'checksFailed' && (
                    <span className={styles.checkRows} data-bm-status-checks={nodeId}>
                      {(state.checks ?? []).map(r => (
                        <button
                          key={r.id}
                          type="button"
                          className={cc([styles.checkRow, r.notChecked && styles.checkRowGrey])}
                          data-bm-status-check={r.id}
                          // A name stands for its row here: its words on hover
                          {...hintProps({
                            state: r.expression,
                            help: t('tools.bitsmixer.status.checksFailedHint'),
                          })}
                          onClick={() => {
                            useRowSelection.getState().selectRow(nodeId, r.id);
                            setOpen(false);
                          }}
                        >
                          {r.label}
                        </button>
                      ))}
                    </span>
                  )}
                  {(state.kind === 'inputError' || state.kind === 'limitError') &&
                    !!rows?.length && (
                      <span className={styles.checkRows}>
                        {rows.map(row => (
                          <button
                            key={row.id}
                            type="button"
                            className={styles.checkRow}
                            data-bm-status-row={row.id}
                            onClick={() => {
                              useRowSelection.getState().selectRow(nodeId, row.id);
                              setOpen(false);
                            }}
                          >
                            {row.label}
                          </button>
                        ))}
                      </span>
                    )}
                  {(actionsOf.get(state) ?? []).length > 0 && (
                    <span className={styles.chainActions} data-bm-chain-mark={state.kind}>
                      {(actionsOf.get(state) ?? []).map(a => (
                        <button
                          key={a.key}
                          type="button"
                          className={styles.action}
                          data-bm-chain-action={a.key}
                          onClick={() => {
                            setOpen(false);
                            a.run();
                          }}
                        >
                          {a.label}
                        </button>
                      ))}
                    </span>
                  )}
                  {why === state.kind && (
                    <span className={styles.why}>
                      {state.kind === 'slower'
                        ? t('tools.bitsmixer.status.whySlower')
                        : t('tools.bitsmixer.status.whySingle')}
                    </span>
                  )}
                </span>
                {errorTarget(nodeId, state) && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      data-bm-open-at={nodeId}
                      onClick={() => {
                        const target = errorTarget(nodeId, state);
                        setOpen(false);
                        if (!target) return;
                        openPath(target.path, target.node);
                        // On the item (or the pass) that failed, in the breadcrumb's stepper
                        const values = (state as { error?: { values?: Record<string, string> } })
                          .error?.values;
                        if (values?.item) setStep({ item: Number(values.item) });
                        if (values?.pass) setStep({ pass: Number(values.pass) });
                      }}
                    >
                      {t('tools.bitsmixer.chainEdit.openAt')}
                    </button>
                  </span>
                )}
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
                {offersRepeatOff(state) && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      data-bm-repeat-off={nodeId}
                      onClick={() => {
                        useSheetStore.getState().setRepeat([nodeId], null);
                        setOpen(false);
                      }}
                    >
                      {t('tools.bitsmixer.status.turnOff')}
                    </button>
                  </span>
                )}
                {offersRaise(state) && mode && (
                  <span className={styles.actions}>
                    <button
                      type="button"
                      className={styles.action}
                      data-bm-repeat-raise={nodeId}
                      onClick={() => {
                        if (state.cut?.limit === 'passSize') {
                          const size = Math.min(REPEAT_SIZE_LIMIT, Number(state.cut.value) * 10);
                          useSheetStore.getState().setRepeat([nodeId], { maxSize: size });
                        } else {
                          const max = Math.min(REPEAT_MAX_LIMIT, mode.max * 10);
                          useSheetStore.getState().setRepeat([nodeId], { max });
                        }
                        setOpen(false);
                      }}
                    >
                      {t('tools.bitsmixer.repeat.raise')}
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
