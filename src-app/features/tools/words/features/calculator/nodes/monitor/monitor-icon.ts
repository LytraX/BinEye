/**
 * Each monitor's own icon (Lucide's outline icons, as BitsMixer's monitors have), in its header and
 * in its sidebar row in place of the colour bar.
 */
import type { IconType } from 'react-icons';
import { LuBinary, LuHash, LuLightbulb, LuPalette } from 'react-icons/lu';
import type { MonitorKind } from '@shared/tools/words/node-types/monitor-number/model';

export const MONITOR_ICONS: Readonly<Record<MonitorKind, IconType>> = {
  'monitor.number': LuHash,
  'monitor.color': LuPalette,
  'monitor.bits': LuBinary,
  'monitor.led': LuLightbulb,
};
