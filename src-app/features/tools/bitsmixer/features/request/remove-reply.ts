/** *Remove the reply…*: no step of undo brings it back, as none tells of a reply, so it asks first */
import i18n from 'i18next';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { ask } from '@shared/ui/dialog-system/ask';
import { documents } from '@/bitsmixer/features/document/document';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { factsOf } from '@/bitsmixer/stores/replies';

const K = 'tools.bitsmixer.nodes.request.removeReply';

export async function removeReply(node: RequestNode): Promise<void> {
  const yes = await ask({
    title: i18n.t(`${K}.title`, { name: nodeTitle(node) }),
    content: i18n.t(`${K}.${factsOf(node.id).saved ? 'text' : 'textHere'}`),
    buttons: [{ label: i18n.t(`${K}.confirm`), value: true, color: 'danger' }],
    cancel: i18n.t('ui.cancel'),
    icon: 'warning',
  });
  if (yes) documents.removeReply(node.id);
}
