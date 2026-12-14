/**
 * An input's icon (Lucide's outline icons, as the monitors have): before its title when that is a
 * name, or a file's, so the node still says what it is.
 */
import type { IconType } from 'react-icons';
import { LuFile, LuHash, LuList, LuTextCursorInput } from 'react-icons/lu';
import { HeaderIcon } from '@features/node-canvas/nodes/header-mark';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { categoryColor, kindTitle, nodeTitle } from './node-look';

const ICONS = {
  file: LuFile,
  input: LuTextCursorInput,
  'input.number': LuHash,
  'input.list': LuList,
} as const satisfies Record<string, IconType>;

export function inputHeader(node: Extract<BmUiNode, { kind: keyof typeof ICONS }>) {
  const Icon = ICONS[node.kind];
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
