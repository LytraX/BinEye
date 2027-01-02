/** A group made where there is no node to name it on: the sidebar's tab asks for its name */
import { newGroup } from '@/bitsmixer/stores/variables';

let waiting: string | null = null;

/** Whether there is one: its name is typed as the tab shows it */
export function addNamedGroup(): boolean {
  waiting = newGroup()?.id ?? null;
  return waiting !== null;
}

/** Whether this group waits for its name, which is asked once */
export function takesName(group: string): boolean {
  if (group !== waiting) return false;
  waiting = null;
  return true;
}
