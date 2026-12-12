import { useId, useRef, useState } from 'react';
import { ClickAwayListener } from '@mui/base/ClickAwayListener';
import { Popover } from '@ui/popover/popover';
import type { FormatMatch, FormatStrength } from '@shared/format/detection/types';
import styles from './format-badge.module.scss';

export interface FormatBadgeAction {
  id: string;
  label: string;
  run: () => void;
}

interface FormatBadgeProps {
  matches: readonly FormatMatch[];
  complete: boolean;
  actions?: readonly FormatBadgeAction[];
  emptyActionsLabel?: string;
  label: string;
  evidence: (strength: FormatStrength, offset: string) => string;
}

export function FormatBadge({
  matches,
  complete,
  actions,
  emptyActionsLabel,
  label,
  evidence,
}: FormatBadgeProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!matches.length) return null;
  const strengthOf = (m: FormatMatch) => (complete ? m.strength : 'weak');
  const text = matches
    .map(m => `${m.id.toUpperCase()}${strengthOf(m) === 'weak' ? '?' : ''}`)
    .join(' · ');
  return (
    <>
      <button
        ref={button}
        type="button"
        data-format-badge
        className={styles.badge}
        aria-label={`${label} ${text}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onPointerDown={e => e.stopPropagation()}
        onMouseDown={e => e.stopPropagation()}
        onClick={e => {
          e.stopPropagation();
          setOpen(v => !v);
        }}
        onKeyDown={e => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      >
        {text}
      </button>
      <Popover
        onDismiss={() => setOpen(false)}
        open={open}
        anchorEl={button.current}
        placement="bottom-start"
        slotProps={{ root: { style: { zIndex: 1000 } } }}
      >
        <ClickAwayListener
          onClickAway={event => {
            if (!button.current?.contains(event.target as Node)) setOpen(false);
          }}
        >
          <div
            id={id}
            role="region"
            aria-label={label}
            className={styles.popover}
            onPointerDown={e => e.stopPropagation()}
            onMouseDown={e => e.stopPropagation()}
            onClick={e => e.stopPropagation()}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
                button.current?.focus();
              }
            }}
          >
            <ul className={styles.matches}>
              {matches.map(m => (
                <li key={m.id} className={styles.match}>
                  <span>{m.title}</span>
                  <span className={styles.evidence}>
                    {evidence(strengthOf(m), `0x${m.offset.toString(16).toUpperCase()}`)}
                  </span>
                </li>
              ))}
            </ul>
            {actions?.length ? (
              <div className={styles.actions}>
                {actions.map(action => (
                  <button
                    key={action.id}
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      button.current?.focus();
                      action.run();
                    }}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            ) : emptyActionsLabel ? (
              <div className={styles.emptyActions}>{emptyActionsLabel}</div>
            ) : null}
          </div>
        </ClickAwayListener>
      </Popover>
    </>
  );
}
