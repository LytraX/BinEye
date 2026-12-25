import { Popper, type PopperProps } from '@mui/base/Popper';
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { HintLayer, layers } from '@ui/layers';
import { dropZoomWheel } from '@ui/own-wheel';
import { useOwnerDocument } from '@ui/owner-window';

/** An open popover: its dismissal and the popover it is rendered inside, if any */
interface Entry {
  dismiss: () => void;
  parent: Entry | null;
}

/** The popovers open now: one, or one with the popovers it is rendered inside */
const openEntries = new Set<Entry>();

export const popoverOpen = (): boolean => openEntries.size > 0;

const ParentContext = createContext<Entry | null>(null);

interface PopoverProps extends PopperProps {
  onDismiss: () => void;
}

/**
 * The app's anchored popper, one at a time: opening one dismisses every other open popover
 * except those it is rendered inside, so a picker inside a menu keeps the menu open. A trigger
 * that toggles its own popover closes it on a second click. It mounts in the body of the window
 * it's drawn in.
 */
export function Popover({ open, onDismiss, children, container, ref, ...props }: PopoverProps) {
  const parent = useContext(ParentContext);
  const ownerBody = useOwnerDocument().body;
  const dismissRef = useRef(onDismiss);
  useLayoutEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);
  const entry = useMemo<Entry>(() => ({ dismiss: () => dismissRef.current(), parent }), [parent]);

  useLayoutEffect(() => {
    if (!open) return;
    const ancestors = new Set<Entry>();
    for (let p = entry.parent; p; p = p.parent) ancestors.add(p);
    const others = [...openEntries].filter(other => !ancestors.has(other));
    openEntries.add(entry);
    for (const other of others) {
      openEntries.delete(other);
      other.dismiss();
    }
    return () => {
      openEntries.delete(entry);
    };
  }, [open, entry]);

  const attach = useCallback(
    (el: HTMLDivElement | null) => {
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
      if (el) dropZoomWheel(el);
    },
    [ref]
  );

  const content =
    typeof children === 'function' ? (
      (childProps: Parameters<typeof children>[0]) => (
        <ParentContext.Provider value={entry}>
          <HintLayer.Provider value={layers.tooltip}>{children(childProps)}</HintLayer.Provider>
        </ParentContext.Provider>
      )
    ) : (
      <ParentContext.Provider value={entry}>
        <HintLayer.Provider value={layers.tooltip}>{children}</HintLayer.Provider>
      </ParentContext.Provider>
    );
  return (
    <Popper {...props} ref={attach} container={container ?? ownerBody} open={open}>
      {content}
    </Popper>
  );
}
