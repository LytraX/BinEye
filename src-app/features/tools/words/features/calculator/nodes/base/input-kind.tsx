import type { IconType } from 'react-icons';
import { HeaderIcon, HeaderMark } from '@features/node-canvas/nodes/header-mark';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { givenName } from '@shared/tools/words/domain/node-names';
import { unnamedTitle } from '@shared/tools/words/node-titles';

/** An input's icon before its title when that is a name, so the node still says what it is */
export function InputKind({ node, icon: Icon }: { node: CalculatorNode; icon: IconType }) {
  if (givenName(node) === undefined) return null;
  return (
    <HeaderMark>
      <HeaderIcon title={unnamedTitle(node)}>
        <Icon aria-hidden />
      </HeaderIcon>
    </HeaderMark>
  );
}
