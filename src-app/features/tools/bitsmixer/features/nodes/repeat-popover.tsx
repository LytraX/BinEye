/**
 * The Repeat popover (task 123): opened by the node menu's *Repeat…*, by the node's header. Its
 * rows are a draft of the mode (stores/repeat.ts): *Until* (it fails, nothing changes, N times),
 * *Max* (the pass limit), *Stop at readable text* (on a bytes or text pair). Nothing changes until
 * *Repeat* (a node not repeating yet) or *Apply* (one repeating: only when the draft differs) puts
 * the draft on the nodes it opened for (one node, or the selection's that can repeat); Escape or a
 * press elsewhere discards it (task 123 fix 1: choosing *Repeat…* used to start a run at once).
 * *Until it fails* isn't offered on an op that never fails (`failsOnInput`), with the reason; such
 * an op starts at N times, 2. *Remove repeat* is there while the node repeats.
 * The app's menu surface, with the parameter rows' controls (the segmented control, the edge
 * field, the checkbox). It opens right of the node, so the node's rows stay in sight, and closes
 * on Escape or a press anywhere else (in the capture phase: the canvas and the headers stop their
 * events, so the menu's own click-away never hears them).
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Checkbox from '@mui/joy/Checkbox';
import { ContextMenu } from '@ui/menu';
import { Segmented } from '@ui/controls/segmented/segmented';
import { EdgeField } from '@ui/controls/edge-field/edge-field';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { isBypassPair, repeatPair } from '@shared/bitsmixer/op-spec';
import { opText, opTitle, specOf } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  defaultRepeat,
  DEFAULT_REPEAT,
  REPEAT_MAX_LIMIT,
  untilFailsOffered,
} from '@/bitsmixer/stores/repeat';
import { useBypassNotice } from './bypass-toggle';
import type { RepeatMode } from '@/bitsmixer/stores/types';
import styles from './repeat-popover.module.scss';

/** The Max field's check: a whole number from 1 to the limit (digits and thousands separators) */
export function maxProblem(text: string, problem: string): string | null {
  const n = Number(text.replace(/[\s,_]/g, ''));
  return Number.isInteger(n) && n >= 1 && n <= REPEAT_MAX_LIMIT ? null : problem;
}

/** The draft's change against the node's mode: what *Apply* would set, or null for none */
export function draftChange(mode: RepeatMode | undefined, draft: RepeatMode): RepeatMode | null {
  if (!mode) return draft;
  return JSON.stringify({ ...DEFAULT_REPEAT, ...mode }) === JSON.stringify(draft) ? null : draft;
}

export function RepeatPopover({
  nodeId,
  ids,
  skipped = 0,
  anchorEl,
  onClose,
}: {
  /** The node it opened by: its mode (or its op's default) is the draft's start */
  nodeId: string;
  /** The nodes *Repeat* or *Apply* goes to (the node, or the selection's that can repeat) */
  ids: readonly string[];
  /** Selected nodes that can't repeat: the notice counts them when the draft is applied */
  skipped?: number;
  anchorEl: HTMLElement | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const node = useSheetStore(s => s.nodes.find(n => n.id === nodeId));
  const box = useRef<HTMLDivElement>(null);
  const opId = node?.kind === 'op' ? node.op : undefined;
  const spec = opId ? specOf(opId) : undefined;
  const mode = node?.kind === 'op' ? node.repeat : undefined;
  const [draft, setDraft] = useState<RepeatMode>(() =>
    mode ? { ...DEFAULT_REPEAT, ...mode } : defaultRepeat(spec)
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [onClose]);
  if (node?.kind !== 'op' || !anchorEl) return null;
  const pair = spec ? repeatPair(spec) : null;
  const outType =
    spec && pair && isBypassPair(pair) ? spec.outputs.find(p => p.id === pair.to)?.type : undefined;
  const textRule = outType === 'bytes' || outType === 'text';
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const set = (patch: Partial<RepeatMode>) => setDraft(d => ({ ...d, ...patch }));
  const maxCheck = t('tools.bitsmixer.repeat.maxCheck', {
    max: REPEAT_MAX_LIMIT.toLocaleString(),
  });
  const failsOffered = untilFailsOffered(spec);
  const failsHint = !failsOffered
    ? t('tools.bitsmixer.repeat.neverFails', { op: opId ? opTitle(opId) : '' })
    : spec?.failsWith && opId
      ? t('tools.bitsmixer.repeat.failsWith', {
          param: opText(opId, `params.${spec.failsWith}.label`),
        })
      : t('tools.bitsmixer.repeat.untilFailsHint');
  const change = draftChange(mode, draft);
  const apply = () => {
    if (change) useSheetStore.getState().setRepeat(ids, change);
    if (skipped > 0) useBypassNotice.getState().show(skipped, 'repeat');
    onClose();
  };

  return (
    <ContextMenu open anchorEl={anchorEl} placement="right-start" onClose={onClose}>
      <ContextMenu.Surface>
        <div
          ref={box}
          className={styles.popover}
          role="dialog"
          aria-label={t('tools.bitsmixer.repeat.title')}
          data-bm-repeat-popover={nodeId}
          onMouseDown={stop}
        >
          <div className={styles.title}>{t('tools.bitsmixer.repeat.title')}</div>
          <div className={styles.row}>
            <span className={styles.label}>{t('tools.bitsmixer.repeat.until')}</span>
            <span className={styles.control} data-bm-repeat-until>
              <Segmented
                options={[
                  {
                    value: 'fails',
                    label: t('tools.bitsmixer.repeat.untilFails'),
                    hint: failsHint,
                    off: !failsOffered,
                  },
                  {
                    value: 'same',
                    label: t('tools.bitsmixer.repeat.untilSame'),
                    hint: t('tools.bitsmixer.repeat.untilSameHint'),
                  },
                  {
                    value: 'count',
                    label: t('tools.bitsmixer.repeat.untilCount'),
                    hint: t('tools.bitsmixer.repeat.untilCountHint'),
                  },
                ]}
                value={draft.until}
                label={t('tools.bitsmixer.repeat.until')}
                onChange={until => set({ until })}
              />
            </span>
          </div>
          <div className={styles.row}>
            <span className={styles.label}>
              {t('tools.bitsmixer.repeat.max')}
              <HoverHint hint={() => t('tools.bitsmixer.repeat.maxHint')} />
            </span>
            <span className={styles.control} data-bm-repeat-max>
              <EdgeField
                text={String(draft.max)}
                check={text => maxProblem(text, maxCheck)}
                placeholder={String(DEFAULT_REPEAT.max)}
                label={t('tools.bitsmixer.repeat.max')}
                className={styles.number}
                chips={() => null}
                onConfirm={text => set({ max: Number(text.replace(/[\s,_]/g, '')) })}
              />
            </span>
          </div>
          {textRule && (
            <label className={styles.row} data-bm-repeat-text>
              <span className={styles.label}>
                {t('tools.bitsmixer.repeat.text')}
                <HoverHint hint={() => t('tools.bitsmixer.repeat.textHint')} />
              </span>
              <span className={styles.control}>
                <Checkbox
                  size="sm"
                  checked={draft.text}
                  slotProps={{ input: { 'aria-label': t('tools.bitsmixer.repeat.text') } }}
                  onChange={e => set({ text: e.target.checked })}
                />
              </span>
            </label>
          )}
          <div className={styles.buttons}>
            {mode && (
              <button
                type="button"
                className={styles.remove}
                data-bm-repeat-remove={nodeId}
                onClick={() => {
                  useSheetStore.getState().setRepeat(ids, null);
                  onClose();
                }}
              >
                {t('tools.bitsmixer.repeat.remove')}
              </button>
            )}
            <button
              type="button"
              className={styles.apply}
              data-bm-repeat-apply={nodeId}
              disabled={mode !== undefined && change === null}
              onClick={apply}
            >
              {mode ? t('tools.bitsmixer.repeat.apply') : t('tools.bitsmixer.repeat.start')}
            </button>
          </div>
        </div>
      </ContextMenu.Surface>
    </ContextMenu>
  );
}
