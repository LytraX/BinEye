import { TbLogicXor, TbLogicAnd, TbTilde, TbLogicOr } from 'react-icons/tb';
import { BitnumOperations } from '@shared/tools/words/domain/blocks';
import { IoRadioButtonOff, IoRadioButtonOn } from 'react-icons/io5';
import { BsFillDice5Fill } from 'react-icons/bs';

interface BitnumOperationIconProps {
  op: BitnumOperations;
}

export function BitnumOperationIcon({ op }: BitnumOperationIconProps) {
  switch (op) {
    case 'none':
      return <IoRadioButtonOff />;
    case 'all':
      return <IoRadioButtonOn />;
    case 'random':
      return <BsFillDice5Fill />;
    case 'bitwise-not':
      return <TbTilde />;
    case 'bitwise-and':
      return <TbLogicAnd />;
    case 'bitwise-or':
      return <TbLogicOr />;
    case 'bitwise-xor':
      return <TbLogicXor />;
    case 'shift-left':
      return <span>{'<<'}</span>;
    case 'shift-right':
      return <span>{'>>'}</span>;
    case 'shift-right-unsigned':
      return <span>{'>>>'}</span>;
    default:
      return null;
  }
}
