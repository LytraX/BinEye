/**
 * The Repeat popover (task 123): opened by the node menu's *Repeat…*, by the node's header. Its
 * rows are the mode's (stores/repeat.ts), each change applied at once to the nodes it opened for
 * (one node, or the selection's that can repeat): *Until* (it fails, nothing changes, N times),
 * *Max* (the pass limit), *Stop at readable text* (on a bytes or text pair), and *Remove repeat*.
 * The app's menu surface, with the parameter rows' controls (the segmented control, the edge
 * field, the checkbox). It opens right of the node, so the node's rows stay in sight, and closes
 * on Escape or a press anywhere else (in the capture phase: the canvas and the headers stop their
 * events, so the menu's own click-away never hears them).
 */
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import Checkbox from '@mui/joy/Checkbox';
import { ContextMenu } from '@ui/menu';
import { Segmented } from '@ui/controls/segmented/segmented';
import { EdgeField } from '@ui/controls/edge-field/edge-field';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { isBypassPair, repeatPair } from '@shared/bitsmixer/op-spec';
import { specOf } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { DEFAULT_REPEAT, REPEAT_MAX_LIMIT } from '@/bitsmixer/stores/repeat';
import type { RepeatMode } from '@/bitsmixer/stores/types';
import styles from './repeat-popover.module.scss';

/** The Max field's check: a whole number from 1 to the limit (digits and thousands separators) */
export function maxProblem(text: string, problem: string): string | null {
  const n = Number(text.replace(/[\s,_]/g, ''));
  return Number.isInteger(n) && n >= 1 && n <= REPEAT_MAX_LIMIT ? null : problem;
}

export function RepeatPopover({
  nodeId,
  ids,
  anchorEl,
  onClose,
}: {
  /** The node it opened by: its mode is the one shown */
  nodeId: string;
  /** The nodes its changes go to (the node, or the selection's that repeat) */
  ids: readonly string[];
  anchorEl: HTMLElement | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const node = useSheetStore(s => s.nodes.find(n => n.id === nodeId));
  const box = useRef<HTMLDivElement>(null);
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
  const mode = node?.kind === 'op' ? node.repeat : undefined;
  const set = useCallback(
    (patch: Partial<RepeatMode>) => useSheetStore.getState().setRepeat(ids, patch),
    [ids]
  );
  if (node?.kind !== 'op' || !mode || !anchorEl) return null;
  const spec = specOf(node.op);
  const pair = spec ? repeatPair(spec) : null;
  const outType =
    spec && pair && isBypassPair(pair) ? spec.outputs.find(p => p.id === pair.to)?.type : undefined;
  const textRule = outType === 'bytes' || outType === 'text';
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const m = { ...DEFAULT_REPEAT, ...mode };
  const maxCheck = t('tools.bitsmixer.repeat.maxCheck', {
    max: REPEAT_MAX_LIMIT.toLocaleString(),
  });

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
                    hint: t('tools.bitsmixer.repeat.untilFailsHint'),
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
                value={m.until}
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
                text={String(m.max)}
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
                  checked={m.text}
                  slotProps={{ input: { 'aria-label': t('tools.bitsmixer.repeat.text') } }}
                  onChange={e => set({ text: e.target.checked })}
                />
              </span>
            </label>
          )}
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
        </div>
      </ContextMenu.Surface>
    </ContextMenu>
  );
}
