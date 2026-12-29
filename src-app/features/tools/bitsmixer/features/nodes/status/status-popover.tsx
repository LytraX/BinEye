/**
 * A node's quiet mark and the popover it opens: the glyph in the header, or a label in the body
 * with the same popover, which has a line a fact, where the file is, and the actions
 */
import { useRef, type ReactNode } from 'react';
import cc from 'classcat';
import { ContextMenu } from '@ui/menu';
import type { SourceGlyph, SourceLocation } from './source-model';
import { Glyph } from './source-glyph';
import { LocationBlock } from './source-location';
import styles from './status.module.scss';

export interface PopoverAction {
  id: string;
  label: string;
  disabled?: boolean;
  run: () => void;
}

interface StatusSurfaceProps {
  label: string;
  /** For what reads the page: the state shown */
  state: string;
  glyph?: SourceGlyph | null;
  lines: readonly string[];
  location?: SourceLocation | null;
  actions?: readonly PopoverAction[];
  /** Under the actions */
  answer?: ReactNode;
  anchorEl: HTMLElement | null;
  open: boolean;
  onClose: () => void;
}

/** The popover alone, for a trigger that isn't a source's mark (Save to file's name) */
export function StatusSurface({
  label,
  state,
  glyph,
  lines,
  location,
  actions = [],
  answer,
  anchorEl,
  open,
  onClose,
}: StatusSurfaceProps) {
  return (
    <ContextMenu open={open} anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
      <ContextMenu.Surface>
        <div
          className={styles.popover}
          role="dialog"
          aria-label={label}
          onMouseDown={e => e.stopPropagation()}
          data-bm-source-popover={state}
        >
          {lines.map((line, k) => (
            <div key={k} className={styles.line}>
              <span className={styles.lineGlyph}>
                {k === 0 && glyph ? <Glyph kind={glyph} /> : <span className={styles.noGlyph} />}
              </span>
              <span className={styles.lineText}>{line}</span>
            </div>
          ))}
          {location && <LocationBlock location={location} />}
          {actions.length > 0 && (
            <div className={styles.sourceActions}>
              {actions.map(({ id, label, disabled, run }) => (
                <button
                  key={id}
                  type="button"
                  className={styles.action}
                  data-bm-source-action={id}
                  disabled={disabled}
                  onClick={run}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {answer}
        </div>
      </ContextMenu.Surface>
    </ContextMenu>
  );
}

interface StatusPopoverProps extends Omit<StatusSurfaceProps, 'anchorEl' | 'onClose'> {
  /** In the header (its glyph), or the body's label (`children`) */
  variant: 'header' | 'mode';
  /** A label in a line of text: no padding of its own, its parts may shrink */
  flush?: boolean;
  alert: boolean;
  onOpen: (open: boolean) => void;
  children?: ReactNode;
}

export function StatusPopover({
  variant,
  flush,
  alert,
  onOpen,
  children,
  ...surface
}: StatusPopoverProps) {
  const { label, state, glyph, open } = surface;
  const anchor = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span
        ref={anchor}
        className={
          variant === 'header'
            ? cc([styles.icon, alert ? styles.alert : styles.quiet, open && styles.open])
            : cc([styles.modeLabel, flush && styles.flush, open && styles.open])
        }
        role="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-bm-source-state={state}
        onMouseDown={e => e.stopPropagation()}
        onClick={e => {
          e.stopPropagation();
          onOpen(!open);
        }}
      >
        {variant === 'header' && glyph ? <Glyph kind={glyph} /> : children}
      </span>
      <StatusSurface {...surface} anchorEl={anchor.current} onClose={() => onOpen(false)} />
    </>
  );
}
