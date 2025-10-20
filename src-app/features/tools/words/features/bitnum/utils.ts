import { TbLogicXor, TbLogicAnd } from 'react-icons/tb';
import { BitIntResolution, BitnumOperations } from '@shared/tools/words/domain/blocks';
import { BitsLabel } from './bits';
import { IconType } from 'react-icons';

export function getFloatBitsLabels(
  bits: BitIntResolution,
  exponentBits: number,
  mantissaBits: number
): BitsLabel[] {
  return [
    {
      from: bits - 1,
      bits: 1,
      label: 'S',
      bgcolor: '#d32f2f',
      fgcolor: '#ffffff',
    },
    {
      from: bits - 1 - exponentBits,
      bits: exponentBits,
      label: 'Exponent' + (bits > 8 ? ` (${exponentBits})` : ''),
      bgcolor: '#1976d2',
      fgcolor: '#ffffff',
    },
    {
      from: 0,
      bits: mantissaBits,
      label: 'Mantissa' + (bits > 8 ? ` (${mantissaBits})` : ''),
      bgcolor: '#be5693ff',
      fgcolor: '#ffffff',
    },
  ];
}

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
