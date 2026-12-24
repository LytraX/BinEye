/** What an agent's step is called in the undo and redo of the document it changed */
import i18n from 'i18next';
import type { SheetFrame } from '@shared/format/common/frames';
import { sameData } from '@shared/utils/same-data';

/** A sheet as both tools hold it: what an agent's change leaves alone is the same object */
export interface CountedSheet {
  displayName?: string;
  nodes?: readonly { id: string; x: number; y: number }[];
  edges?: readonly unknown[];
  frames?: readonly SheetFrame[];
}

const COUNTED = [
  'nodesAdded',
  'sheetsAdded',
  'nodesRemoved',
  'sheetsRemoved',
  'chainsRemoved',
  'nodesMoved',
  'nodesChanged',
  'wiresAdded',
  'wiresRemoved',
  'framesAdded',
  'framesRemoved',
  'framesChanged',
] as const;

type Counts = Record<(typeof COUNTED)[number], number>;

function countIn(counts: Counts, before: CountedSheet, after: CountedSheet): void {
  const was = new Map((before.nodes ?? []).map(node => [node.id, node]));
  for (const node of after.nodes ?? []) {
    const old = was.get(node.id);
    was.delete(node.id);
    if (!old) counts.nodesAdded++;
    else if (old !== node)
      counts[old.x === node.x && old.y === node.y ? 'nodesChanged' : 'nodesMoved']++;
  }
  counts.nodesRemoved += was.size;
  const [had, has] = [new Set(before.edges ?? []), new Set(after.edges ?? [])];
  for (const edge of has) if (!had.has(edge)) counts.wiresAdded++;
  for (const edge of had) if (!has.has(edge)) counts.wiresRemoved++;
  const frames = new Map((before.frames ?? []).map(frame => [frame.id, frame]));
  for (const frame of after.frames ?? []) {
    const old = frames.get(frame.id);
    frames.delete(frame.id);
    if (!old) counts.framesAdded++;
    else if (!sameData(old, frame)) counts.framesChanged++;
  }
  counts.framesRemoved += frames.size;
}

/** "Claude Code: 4 nodes added": the first thing it did, of those a reader looks for */
export function agentStepName(
  agent: string,
  before: Readonly<Record<string, CountedSheet>>,
  after: Readonly<Record<string, CountedSheet>>,
  chainsRemoved = 0
): string {
  const counts = Object.fromEntries(COUNTED.map(key => [key, 0])) as Counts;
  for (const [id, sheet] of Object.entries(after)) {
    if (!before[id]) counts.sheetsAdded++;
    countIn(counts, before[id] ?? {}, sheet);
  }
  for (const id of Object.keys(before)) if (!after[id]) counts.sheetsRemoved++;
  counts.chainsRemoved = chainsRemoved;
  const first = COUNTED.find(key => counts[key]);
  const what = first
    ? i18n.t(`ui.agents.step.${first}`, { count: counts[first] })
    : i18n.t('ui.agents.step.edited');
  return i18n.t('ui.agents.step.name', { name: agent, what });
}
