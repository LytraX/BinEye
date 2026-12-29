/**
 * What can be done with the selected nodes, at the bottom of the canvas while two or more are. The
 * keys stay the sheet's after a press on it: it takes neither the focus nor the selection. It isn't
 * there during a gesture, but keeps its place, so a notice above it stays where it is.
 */
import { useRef } from 'react';
import { useSnapshot } from '@utils/store/shown-value';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuX } from 'react-icons/lu';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { ControlSurface } from '@ui/control-surface';
import { FlatButton } from '@ui/controls/flat-button/flat-button';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { formatShortcut } from '@ui/menu/utils';
import { preventSelectionStart } from '@ui/pointer-session';
import { useNodeCanvasEngine } from '../engine/engine-context';
import type { BarAction, SelectionAction } from '../nodes/selection-actions';
import styles from './selection-bar.module.scss';

function BarButton({ action }: { action: SelectionAction & { bar: BarAction } }) {
  const { id, bar, keys, refused } = action;
  const Icon = bar.icon;
  const words = useRef<HTMLSpanElement>(null);
  /** The words are the button's own while it shows them */
  const hint = () => {
    const why = refused && (refused.hint ?? refused.detail);
    const shown = words.current !== null && words.current.getClientRects().length > 0;
    const name = shown ? undefined : bar.label;
    const shortcut = keys && !refused ? formatShortcut(keys) : undefined;
    return [[name, shortcut].filter(Boolean).join(' · '), why].filter(Boolean).join('\n') || null;
  };
  return (
    <FlatButton
      className={cc([styles.button, bar.worded && styles.worded])}
      aria-label={bar.label}
      // Not `disabled`: its hover says why
      aria-disabled={refused ? true : undefined}
      data-selection-action={id}
      onClick={refused ? undefined : () => action.run()}
    >
      <Icon aria-hidden />
      {bar.worded && <span ref={words}>{bar.label}</span>}
      <HoverHint
        kind="both"
        stateHint={() => (refused ? (refused.hint ?? refused.detail) : null)}
        hint={hint}
      />
    </FlatButton>
  );
}

interface SelectionBarProps {
  count: number;
  /** Asked only while the bar shows */
  actions: () => SelectionAction[];
  onClear: () => void;
}

export function SelectionBar({ count, actions, onClear }: SelectionBarProps) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const busy = useSnapshot(engine.subscribeBusy, engine.isBusy);
  if (count < 2) return null;
  const shown = busy
    ? []
    : actions().flatMap(action => (action.bar ? [{ ...action, bar: action.bar }] : []));
  const long = shown.filter(action => action.bar.worded).length > 1;
  return (
    <div className={cc([styles.place, long && styles.long])} data-selection-bar>
      {!busy && (
        <ControlSurface
          className={styles.bar}
          role="group"
          aria-label={t('ui.selection.bar')}
          onMouseDown={e => {
            e.stopPropagation();
            preventSelectionStart(e);
          }}
        >
          <span className={styles.count}>{t('ui.selection.count', { count })}</span>
          {shown.map(action => (
            <BarButton key={action.id} action={action} />
          ))}
          <span className={styles.divider} aria-hidden />
          <FlatButton
            className={styles.button}
            aria-label={t('ui.selection.clear')}
            data-selection-action="clear"
            onClick={onClear}
          >
            <LuX aria-hidden />
            <HoverHint kind="help" hint={() => formatShortcut(shortcutKeys('selection.clear'))} />
          </FlatButton>
        </ControlSurface>
      )}
    </div>
  );
}
