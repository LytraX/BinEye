import { useSnapshot } from '@utils/store/shown-value';
import {
  reportHighlighterReady,
  subscribeReportHighlighter,
} from '@shared/tools/bitsmixer/report/highlight';

export function useReportHighlighter(): boolean {
  return useSnapshot(subscribeReportHighlighter, reportHighlighterReady);
}
