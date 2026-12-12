/**
 * The way to a row of the Tree monitor, from the items read.
 */
import {
  isComplexKey,
  type PathStep,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { nodeAt } from '@/bitsmixer/features/tree/tree-rows';
import { keyOf } from '@/bitsmixer/features/tree/tree-view/row-text';
import type { useOpenTree } from '@/bitsmixer/features/tree/use-open-tree';
import type { RecordView } from '@/bitsmixer/features/tree/use-record';

/** The steps of a path of positions, from the items read (null while one isn't here) */
export function stepsOf(
  record: RecordView,
  root: ReturnType<typeof useOpenTree>['root'],
  path: readonly number[] | null
): { steps: PathStep[]; item: RecordItem } | null {
  if (!root || !path || !record.trailer) return null;
  const steps: PathStep[] = [];
  let item = record.item(root.item);
  if (!item) return null;
  for (let i = 0; i < path.length; i++) {
    const parent = nodeAt(root, path.slice(0, i));
    if (!parent) return null;
    const child = record.item(parent.first + path[i]);
    if (!child) return null;
    // A YAML name that is a mapping or a sequence: no path names it
    if (isComplexKey(child)) return null;
    if (child.keyLength > 0) {
      const name = keyOf(child, record);
      if (name === null) return null;
      steps.push({ name });
    } else steps.push({ index: path[i] });
    item = child;
  }
  return { steps, item };
}

/** A YAML name that is a mapping or a sequence on the way to a row: no path names the row */
export function complexOnPath(
  record: RecordView,
  root: ReturnType<typeof useOpenTree>['root'],
  path: readonly number[] | null
): boolean {
  if (!root || !path) return false;
  for (let i = 0; i < path.length; i++) {
    const parent = nodeAt(root, path.slice(0, i));
    const child = parent ? record.item(parent.first + path[i]) : undefined;
    if (child && isComplexKey(child)) return true;
  }
  return false;
}
