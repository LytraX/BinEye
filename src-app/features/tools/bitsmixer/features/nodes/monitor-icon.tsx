/**
 * Each monitor's own small icon, so they can be told apart at a glance: Hex
 * view a grid of cells, Text view lines of text, Tree view a branching tree. One set (Lucide's
 * outline icons, the app's icon style, react-icons/lu), in the picker in place of the monitor's
 * colour bar and in the monitor's title bar in place of the eye.
 */
import type { BmNodeKind } from '@shared/tools/bitsmixer/projection/sheet';
import type { IconType } from 'react-icons';
import {
  LuAlignLeft,
  LuChartColumn,
  LuDiff,
  LuFileText,
  LuGrid3X3,
  LuImage,
  LuListChecks,
  LuListTree,
  LuSave,
} from 'react-icons/lu';

export type MonitorKind = Extract<BmNodeKind, `monitor.${string}`>;

const ICONS: Record<MonitorKind, IconType> = {
  'monitor.hex': LuGrid3X3,
  'monitor.text': LuAlignLeft,
  'monitor.tree': LuListTree,
  // The Check monitor: a list of checks
  'monitor.check': LuListChecks,
  // The Diff monitor: two lines told apart
  'monitor.diff': LuDiff,
  'monitor.report': LuFileText,
  // The Entropy view: bars
  'monitor.entropy': LuChartColumn,
  // The Image view: a picture
  'monitor.image': LuImage,
  'monitor.save': LuSave,
};

export function isMonitorKind(kind: string): kind is MonitorKind {
  return kind in ICONS;
}

export function MonitorIcon({ kind, className }: { kind: MonitorKind; className?: string }) {
  const Icon = ICONS[kind];
  return <Icon aria-hidden className={className} data-bm-monitor-icon={kind} />;
}
