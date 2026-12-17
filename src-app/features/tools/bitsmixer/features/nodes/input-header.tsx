/**
 * An input's icon (input-icons.ts): before its title when that is a
 * name, or a file's, so the node still says what it is.
 */
import { HeaderIcon } from '@features/node-canvas/nodes/header-mark';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { categoryColor } from './category-colour';
import { INPUT_ICONS } from './input-icons';
import { kindTitle } from '@shared/tools/bitsmixer/node-titles';
import { nodeTitle } from './node-look';

export function inputHeader(node: Extract<BmUiNode, { kind: keyof typeof INPUT_ICONS }>) {
  const Icon = INPUT_ICONS[node.kind];
  const kind = kindTitle(node.kind);
  const title = nodeTitle(node);
  return {
    accent: categoryColor('input'),
    title,
    icon:
      title === kind ? undefined : (
        <HeaderIcon title={kind} data-bm-input-icon={node.kind}>
          <Icon aria-hidden />
        </HeaderIcon>
      ),
  };
}
