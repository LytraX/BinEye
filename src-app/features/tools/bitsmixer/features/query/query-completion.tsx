/**
 * Completion in the Query field (task 121 part 4): filled in with part 4. Until then the field
 * offers none.
 */
import type React from 'react';

export interface CompletionState {
  open: boolean;
  close(): void;
  typed(text: string, caret: number): void;
  /** True when the key was the completion's (the field does nothing more with it) */
  onKeyDown(e: React.KeyboardEvent, apply: (text: string, caret: number) => void): boolean;
}

export function useCompletion(_: {
  nodeId: string;
  text: string;
  input: React.RefObject<HTMLInputElement | null>;
  enabled: boolean;
}): CompletionState {
  return { open: false, close: () => undefined, typed: () => undefined, onKeyDown: () => false };
}

export function QueryCompletion(_: {
  state: CompletionState;
  anchor: HTMLElement | null;
  onPick: (text: string, caret: number) => void;
}) {
  return null;
}
