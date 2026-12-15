/** The inputs' icons (Lucide's outline icons, as the monitors have) */
import type { IconType } from 'react-icons';
import { LuFile, LuHash, LuList, LuTextCursorInput } from 'react-icons/lu';

export const INPUT_ICONS = {
  file: LuFile,
  input: LuTextCursorInput,
  'input.number': LuHash,
  'input.list': LuList,
} as const satisfies Record<string, IconType>;
