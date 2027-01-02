/** The inputs' and the requests' icons (Lucide's outline icons, as the monitors have) */
import type { IconType } from 'react-icons';
import {
  LuFile,
  LuGlobe,
  LuHash,
  LuKeyRound,
  LuList,
  LuTextCursorInput,
  LuVariable,
} from 'react-icons/lu';

export const INPUT_ICONS = {
  file: LuFile,
  input: LuTextCursorInput,
  'input.number': LuHash,
  'input.list': LuList,
  secret: LuKeyRound,
  variables: LuVariable,
  'request.http': LuGlobe,
} as const satisfies Record<string, IconType>;
