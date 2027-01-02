/**
 * The texts a field offers as it is typed in, or at Arrow down: a list beside it that changes
 * nothing by itself. The keys are the Query field's (completion-keys.ts).
 */
import { useState, type KeyboardEvent } from 'react';
import { completionKeyAction } from './completion-keys';

export interface Suggestions {
  isOpen: boolean;
  options: readonly string[];
  /** The one that Enter and Tab take; -1: none, and the two are the field's own */
  active: number;
  typed: string;
  setActive: (at: number) => void;
  close: () => void;
  /** The list of all, or closed when that is what's open: for a press beside the field */
  toggleAll: () => void;
  onText: (text: string) => void;
  onKey: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  pick: (at: number) => void;
}

/**
 * `of` gives the texts for what is typed, all of them for none. With `marksFirst` the first one that
 * begins with the typed text is marked at once; without it only an arrow marks one, so that a text
 * which is the start of another can be typed and left with Tab
 */
export function useSuggestions(
  of: (typed: string) => readonly string[],
  take: (text: string) => void,
  { marksFirst }: { marksFirst: boolean }
): Suggestions {
  const [list, setList] = useState<{ typed: string; active: number; all: boolean } | null>(null);
  const options = list ? of(list.all ? '' : list.typed) : [];
  const isOpen = options.length > 0;
  const close = () => setList(null);
  const openAll = (typed: string, active: number) => setList({ typed, active, all: true });
  const setActive = (active: number) => setList(now => now && { ...now, active });
  const pick = (at: number) => {
    close();
    take(options[at]);
  };
  return {
    isOpen,
    options,
    active: list?.active ?? -1,
    typed: list && !list.all ? list.typed : '',
    setActive,
    close,
    toggleAll: () => (isOpen && list?.all ? close() : openAll('', -1)),
    onText: typed => {
      const found = typed.trim() ? of(typed) : [];
      const isWhole = found.length === 1 && found[0] === typed;
      const begins = found[0]?.toLowerCase().startsWith(typed.trim().toLowerCase());
      setList(
        found.length && !isWhole
          ? { typed, active: marksFirst && begins ? 0 : -1, all: false }
          : null
      );
    },
    onKey: event => {
      if (!isOpen && event.key === 'ArrowDown') {
        const text = event.currentTarget.value;
        const all = of('');
        if (!all.length) return false;
        event.preventDefault();
        openAll(text, Math.max(0, all.indexOf(text)));
        return true;
      }
      const action = completionKeyAction(event.key, isOpen);
      if (action === null || (action === 'accept' && !options[list?.active ?? -1])) return false;
      event.preventDefault();
      if (action === 'close') close();
      else if (action === 'accept') pick(list?.active ?? 0);
      else {
        const by = action === 'down' ? 1 : -1;
        const from = list?.active ?? -1;
        setActive(
          from < 0 && by < 0 ? options.length - 1 : (from + by + options.length) % options.length
        );
      }
      return true;
    },
    pick,
  };
}
