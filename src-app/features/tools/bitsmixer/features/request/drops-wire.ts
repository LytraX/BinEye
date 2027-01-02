import { changedRequest, type RequestFields } from '@shared/tools/bitsmixer/projection/request';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

/** Whether a change that is still typed would take a wired `{{name}}` away */
export function dropsWire(
  id: string,
  change: (node: RequestNode) => Partial<RequestFields>
): boolean {
  const { nodes, edges } = useSheetStore.getState();
  const node = nodes.find(n => n.id === id);
  return node?.kind === 'request.http' && changedRequest(node, change(node), edges).removed > 0;
}
