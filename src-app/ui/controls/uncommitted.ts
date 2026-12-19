/**
 * The texts typed in fields that nothing has yet: an agent's change waits for them. A field that is
 * only focused, or whose text is committed, isn't counted: a user may leave the focus there for good
 */
import { useEffect } from 'react';

const held = new Set<object>();

export function useUncommitted(isHeld: boolean): void {
  useEffect(() => {
    if (!isHeld) return;
    const text = {};
    held.add(text);
    return () => void held.delete(text);
  }, [isHeld]);
}

export const holdsUncommitted = (): boolean => held.size > 0;
