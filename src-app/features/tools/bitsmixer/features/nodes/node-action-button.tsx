import type { ComponentProps } from 'react';
import { HoverHint } from '@ui/controls/hint-tooltip';
import styles from './bm-node.module.scss';

type NodeActionButtonProps = Omit<ComponentProps<'button'>, 'type' | 'disabled'> & {
  disabledReason?: string | null;
  hint?: string;
};

export function NodeActionButton({
  children,
  className,
  disabledReason,
  hint,
  onClick,
  onMouseDown,
  ...props
}: NodeActionButtonProps) {
  const tooltip = disabledReason || hint;
  return (
    <button
      {...props}
      type="button"
      className={className ? `${styles.nodeAction} ${className}` : styles.nodeAction}
      data-bm-node-action
      aria-disabled={disabledReason ? true : undefined}
      aria-description={disabledReason || undefined}
      onMouseDown={event => {
        event.stopPropagation();
        onMouseDown?.(event);
      }}
      onClick={disabledReason ? undefined : onClick}
    >
      {children}
      {tooltip && (
        <HoverHint kind="both" stateHint={() => disabledReason} hint={() => tooltip ?? null} />
      )}
    </button>
  );
}
