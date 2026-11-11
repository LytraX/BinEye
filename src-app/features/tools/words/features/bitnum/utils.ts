import { TbLogicXor, TbLogicAnd } from 'react-icons/tb';
import { BitnumOperations } from '@shared/tools/words/domain/blocks';
import { IconType } from 'react-icons';

export const InteractiveBitnumOperations: {
  title?: string;
  icon?: IconType;
  op: BitnumOperations;
}[] = [
  {
    title: 'Bitwise AND',
    icon: TbLogicAnd,
    op: 'bitwise-and',
  },
  {
    title: 'Bitwise XOR',
    icon: TbLogicXor,
    op: 'bitwise-xor',
  },
];
