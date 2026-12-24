/**
 * The texts typed in fields that nothing has yet: an agent's change waits for them, and Save's key
 * commits them. A field that is only focused, or whose text is committed, isn't counted: a user may
 * leave the focus there for good
 */
import { useEffect, useRef } from 'react';

const held = new Set<{ commit?: () => void }>();

/** `commit`: for a field that drops its text when it's left, what its Enter does */
export function useUncommitted(isHeld: boolean, commit?: () => void): void {
  const latest = useRef(commit);
  useEffect(() => {
    latest.current = commit;
  });
  const drops = commit !== undefined;
  useEffect(() => {
    if (!isHeld) return;
    const text = drops ? { commit: () => latest.current?.() } : {};
    held.add(text);
    return () => void held.delete(text);
  }, [isHeld, drops]);
}

export const holdsUncommitted = (): boolean => held.size > 0;

/** Commits the typed texts; `focused`, the field in focus, is left when that is what commits it */
export function commitTyped(focused: HTMLElement | null): void {
  let leave = false;
  for (const { commit } of [...held]) {
    if (commit) commit();
    else leave = true;
  }
  if (leave) focused?.blur();
}

/** The same, with the focus given back once what was committed is drawn */
export function commitTypedInPlace(focused: HTMLElement | null): void {
  commitTyped(focused);
  setTimeout(() => {
    if (focused?.isConnected && focused.ownerDocument.activeElement === focused.ownerDocument.body)
      focused.focus({ preventScroll: true });
  });
}
