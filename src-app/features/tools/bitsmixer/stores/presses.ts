/** What the presses of Send that are under way still have before them, by each Request's node */
import { create } from 'zustand';

export interface InPress {
  /** The press itself: a Request can be over in one and part of the next */
  of: object;
  /** Those it waits for, by the names they had at the press; empty once it's its turn */
  waitsFor: readonly string[];
  /** How many others of it aren't over: for the one that was pressed alone */
  left: number;
  /** Takes it and what comes after it out; of the one that was pressed, everything */
  cancel: () => void;
}

export const usePresses = create<{ byNode: Readonly<Record<string, InPress>> }>(() => ({
  byNode: {},
}));

/** Whether it's still part of a press, which no other one sends then */
export const isInPress = (node: string): boolean => node in usePresses.getState().byNode;
