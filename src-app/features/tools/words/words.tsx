import { useEffect, useLayoutEffect } from 'react';
import { Surface } from '@/words/features/surface';
import { useHistoryControls } from '@/words/features/history-controls';
import { ensureDocument } from '@/words/stores/sheet-actions';
import { markToolPainted } from '@utils/load-marks';
import { isVSCode } from '@utils/system';

export function Words() {
  // Words' document is in its stores at their load: its first frame is the start's end (LOADING.md)
  useEffect(markToolPainted, []);
  // Each time the tool is shown, before it paints. VS Code's document comes from its host
  useLayoutEffect(() => {
    if (!isVSCode) ensureDocument();
  }, []);
  useHistoryControls();
  return <Surface />;
}
