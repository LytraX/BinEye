import { useEffect } from 'react';
import { Surface } from '@/words/features/surface';
import { useHistoryControls } from '@/words/features/history-controls';
import { markToolPainted } from '@utils/load-marks';

export function Words() {
  // Words' document is in its stores at their load: its first frame is the start's end (LOADING.md)
  useEffect(markToolPainted, []);
  useHistoryControls();
  return <Surface />;
}
