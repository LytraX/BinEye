import { useSyncExternalStore } from 'react';
import {
  reportHighlighterReady,
  subscribeReportHighlighter,
} from '@shared/tools/bitsmixer/report/highlight';

export function useReportHighlighter(): boolean {
  return useSyncExternalStore(subscribeReportHighlighter, reportHighlighterReady);
}
