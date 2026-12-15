/**
 * What the button that opens an example does (*Open in BitsMixer*, *Open in Words*). The page has it
 * once for all of its examples: the one pressed last opens, and an open document's unsaved work is
 * asked about once.
 */
import { createContext } from 'react';
import type { useStartActions } from '@features/welcome/use-start-actions';

type Open = ReturnType<typeof useStartActions>['openExample'];

export const OpenExample = createContext<Open>(() =>
  Promise.reject(new Error('an example is opened from a page'))
);
