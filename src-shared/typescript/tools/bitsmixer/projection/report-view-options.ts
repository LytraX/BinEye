import { ENCODINGS, encodingOf } from '../encodings/encodings';
import { isList } from '../list-types';
import { portTakes } from '../op-spec';
import { portRules } from './ports';
import { reportMarkdown } from './report-markdown';
import {
  ENTROPY_BLOCK_DEFAULT,
  ENTROPY_BLOCK_MAX,
  ENTROPY_BLOCK_MIN,
  IMAGE_ZOOM_MAX,
  MONITOR_IN,
  TEXT_AUTO,
  type EntropyMode,
  type ImageZoom,
  type ReportNode,
} from './sheet';

export interface ReportOption {
  key: string;
  label: string;
  choices?: readonly string[];
  accepts: (value: string) => boolean;
}

export function reportChoices(key: string, label: string, values: readonly string[]): ReportOption {
  return { key, label, choices: values, accepts: value => values.includes(value) };
}

function integer(key: string, label: string, min: number, max: number): ReportOption {
  return {
    key,
    label,
    accepts: value => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max,
  };
}

export const reportHeight = integer('height', 'Height', 80, 1200);
export const REPORT_VIEW_HEIGHT = 240;

const frame = { id: '', x: 0, y: 0, width: 0, height: 0 };
const monitors = {
  hex: { ...frame, kind: 'monitor.hex' },
  text: { ...frame, kind: 'monitor.text', encoding: TEXT_AUTO },
  tree: { ...frame, kind: 'monitor.tree', pins: [] as [] },
  entropy: { ...frame, kind: 'monitor.entropy', mode: 'entropy', blockSize: ENTROPY_BLOCK_DEFAULT },
  image: { ...frame, kind: 'monitor.image', zoom: 'fit' },
} as const;
export type ReportView = keyof typeof monitors;
const views = Object.keys(monitors) as ReportView[];
const { portsOf } = portRules(() => undefined);
const viewByType = new Map<string, ReportView[]>();

export function reportViews(type?: string): ReportView[] {
  if (!type) return views;
  const carried = type === 'image' ? 'bytes' : type;
  const cached = viewByType.get(carried);
  if (cached) return cached;
  const supported = views.filter(view => {
    const port = portsOf(monitors[view]).find(
      port => port.direction === 'in' && port.id === MONITOR_IN
    );
    return (
      !!port &&
      (port.type === 'any' ||
        portTakes(port.type, carried) ||
        !!port.accepts?.includes(isList(carried) ? 'list' : carried))
    );
  });
  viewByType.set(carried, supported);
  return supported;
}

const viewFields: Record<ReportView, readonly ReportOption[]> = {
  hex: [],
  text: [
    {
      key: 'encoding',
      label: 'Encoding',
      choices: [TEXT_AUTO, ...ENCODINGS.map(encoding => encoding.id)],
      accepts: value => value === TEXT_AUTO || encodingOf(value)?.id === value,
    },
  ],
  tree: [],
  entropy: [
    integer('block', 'Block size', ENTROPY_BLOCK_MIN, ENTROPY_BLOCK_MAX),
    reportChoices('mode', 'Mode', ['entropy', 'frequency']),
  ],
  image: [
    {
      key: 'zoom',
      label: 'Zoom',
      choices: ['fit', ...Array.from({ length: IMAGE_ZOOM_MAX }, (_, index) => String(index + 1))],
      accepts: value =>
        value === 'fit' || (/^[1-9]\d*$/.test(value) && Number(value) <= IMAGE_ZOOM_MAX),
    },
  ],
};

export function reportViewField(type?: string): ReportOption {
  return reportChoices('view', 'View', reportViews(type));
}

export function reportViewFields(view: ReportView): readonly ReportOption[] {
  return [reportHeight, ...viewFields[view]];
}

export function parseReportOptions(raw: string | undefined, fields: readonly ReportOption[]) {
  const entries = new Map<string, string>();
  const warnings: string[] = [];
  if (raw !== undefined) {
    for (const part of raw.split(',')) {
      const piece = /^([a-z][a-z0-9_-]*)\s*=\s*([^\s,|{}]+)$/.exec(part.trim());
      if (!piece) {
        warnings.push(
          part.trim() ? `Incomplete option: ${part.trim()}` : 'Enter an option after the separator.'
        );
        continue;
      }
      const [, key, value] = piece;
      const field = fields.find(option => option.key === key);
      if (!field) warnings.push(`Unknown option: ${key}`);
      else if (!field.accepts(value)) warnings.push(`Invalid value for ${key}: ${value}`);
      else entries.set(key, value);
    }
  }
  return { entries, warnings };
}

export function readReportView(raw: string | undefined, type?: string) {
  if (!raw || !/(?:^|,)\s*view\s*=/.test(raw)) return undefined;
  const field = reportViewField(type);
  const view = parseReportOptions(raw, [field]).entries.get('view') as ReportView | undefined;
  if (!view) return undefined;
  const { entries } = parseReportOptions(raw, [field, ...reportViewFields(view)]);
  const { encoding } = monitors.text;
  const { mode, blockSize } = monitors.entropy;
  const { zoom } = monitors.image;
  const zoomOption = entries.get('zoom') ?? zoom;
  return {
    view,
    height: Number(entries.get('height') ?? REPORT_VIEW_HEIGHT),
    encoding: entries.get('encoding') ?? encoding,
    mode: (entries.get('mode') ?? mode) as EntropyMode,
    blockSize: Number(entries.get('block') ?? blockSize),
    zoom: (zoomOption === 'fit' ? zoomOption : Number(zoomOption)) as ImageZoom,
  };
}

export type ReportViewSettings = NonNullable<ReturnType<typeof readReportView>>;

export function reportViewId(node: string, name: string, occurrence: number): string {
  return `${node}~report-view~${name}~${occurrence}`;
}

export function reportTextViewId(view: string, place: 'node' | 'sidebar' | 'export') {
  return place === 'node' ? view : `${view}~${place}`;
}

const graphSettings = new WeakMap<ReportNode, string>();

/** Only settings that affect the ops behind a live view can invalidate the graph. */
export function reportViewGraphKey(node: ReportNode): string {
  const cached = graphSettings.get(node);
  if (cached !== undefined) return cached;
  const key = JSON.stringify(
    reportMarkdown(node).occurrences.flatMap(slot => {
      const settings = readReportView(slot.options);
      if (settings?.view === 'text') return [[slot.name, slot.occurrence, settings.encoding]];
      if (settings?.view === 'entropy')
        return [[slot.name, slot.occurrence, settings.mode, settings.blockSize]];
      return [];
    })
  );
  graphSettings.set(node, key);
  return key;
}
