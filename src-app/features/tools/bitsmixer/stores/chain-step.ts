/**
 * The breadcrumb's stepper (bitsmixer-chains.md 3.5): a definition opened from an instance that
 * runs per item or repeats shows one item's, or one pass's, values. The outermost such instance on
 * the levels opened is the one stepped (the engine's group job runs its definition, and what's
 * nested under it shows its own first item or last pass); every value asked for under its path
 * names the item and the pass (`stepOptions`), and the shown nodes' value keys carry them, so a
 * step asks again only what's under the instance.
 */
import { create } from 'zustand';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { baseLevel, useOpenChain } from './open-chain';
import { flowOf } from '@shared/tools/bitsmixer/edit/wires';
import { repeating } from '@shared/tools/bitsmixer/edit/repeat';
import { isBypassed } from '@shared/tools/bitsmixer/edit/bypass';

export interface ChainStep {
  /** The item shown, from 1 */
  item: number;
  /** The pass shown, from 1 */
  pass: number;
  /** The instance's items and passes, as the engine last said (0: not known yet) */
  items: number;
  passes: number;
}

export const useChainStep = create<ChainStep>(() => ({ item: 1, pass: 1, items: 0, passes: 0 }));

/** Another item or pass, kept within what the instance has once that's known */
export function setStep(step: Partial<Pick<ChainStep, 'item' | 'pass'>>): void {
  const now = useChainStep.getState();
  const within = (v: number, n: number) => Math.max(1, n > 0 ? Math.min(v, n) : v);
  const item = step.item === undefined ? now.item : within(step.item, now.items);
  const pass = step.pass === undefined ? now.pass : within(step.pass, now.passes);
  if (item !== now.item || pass !== now.pass) useChainStep.setState({ item, pass });
}

/** The engine's counts for the stepped instance: a step past them comes back within them */
export function setStepCounts(items: number | undefined, passes: number | undefined): void {
  const now = useChainStep.getState();
  const item = items === undefined ? now.item : Math.min(now.item, Math.max(items, 1));
  const pass = passes === undefined ? now.pass : Math.min(now.pass, Math.max(passes, 1));
  items ??= now.items;
  passes ??= now.passes;
  if (items === now.items && passes === now.passes && item === now.item && pass === now.pass)
    return;
  useChainStep.setState({ items, passes, item, pass });
}

/** Back to the first item and pass (the levels left, or another instance stepped) */
export function resetStep(): void {
  useChainStep.setState({ item: 1, pass: 1, items: 0, passes: 0 });
}

/** The instance a stepper steps: its engine path, and whether it runs per item and repeats */
export interface SteppedInstance {
  path: string;
  node: BmUiNode;
  items: boolean;
  passes: boolean;
}

/** The outermost instance on the levels opened that runs per item or repeats, or null */
export function steppedInstance(): SteppedInstance | null {
  const { levels, above } = useOpenChain.getState();
  const base = baseLevel(levels);
  const path: string[] = [];
  for (let k = base + 1; k < levels.length; k++) {
    const id = levels[k].instance;
    const sheet = above[k];
    if (!id || !sheet) return null;
    path.push(id);
    const node = sheet.nodes.find(n => n.id === id);
    if (node?.kind !== 'chain' || isBypassed(node)) continue;
    const passes = repeating(node);
    const t = flowOf(sheet, id).typing;
    const items = !!t && t.ok && t.lifted;
    if (items || passes) return { path: path.join('/'), node, items, passes };
  }
  return null;
}

/** What a request for an engine path names: the item and the pass, under the stepped instance */
export function stepOptions(enginePath: string): { item?: number; pass?: number } {
  const stepped = steppedInstance();
  if (!stepped || !enginePath.startsWith(stepped.path + '/')) return {};
  const { item, pass } = useChainStep.getState();
  return { ...(stepped.items ? { item } : {}), ...(stepped.passes ? { pass } : {}) };
}

/** The step a shown node's value key carries, or '' outside a stepped instance */
export function stepKey(enginePath: string): string {
  const o = stepOptions(enginePath);
  return o.item || o.pass ? `@${o.item ?? 0}.${o.pass ?? 0}` : '';
}
