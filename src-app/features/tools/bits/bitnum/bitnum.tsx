import { Box } from '@mui/joy';
import { BitIntResolution } from '@data-access/bitint';
import { useBitnumHandler } from './use-bitnum-handler';
import { Header } from './header';
import { Number } from './number';
import { Bits } from './bits';
import { useWordValue } from '../store';

interface BitNumProps {
  bits: BitIntResolution;
  index: number;
  blocksCount: number;
}

export function BitNum({ bits, index, blocksCount }: BitNumProps) {
  const {
    numberRef,
    numberInputRef,
    isFocused,
    handleMouseDown,
    handlerHeaderMouseDown,
  } = useBitnumHandler({ bits, index });
  const intValue = useWordValue(index, bits);

  return (
    <Box
      onMouseDown={handleMouseDown}
      sx={{
        flex: 1,
        minWidth: (bits / 8) * 140,
        backgroundColor: isFocused ? '#000000' : 'transparent',
        borderRight: '1px solid var(--control-border-color)',
        '--bitnum-selected-bit-color': isFocused
          ? '#b5a21a' // '#51b51a'
          : 'rgb(181 155 26 / 75%)', // 'rgb(78 181 26 / 70%)',
        ':last-child': {
          borderRight: 0,
        },
      }}
    >
      <Header
        bits={bits}
        index={index}
        blocksCount={blocksCount}
        focused={isFocused}
        onMouseDown={handlerHeaderMouseDown}
      />
      <Number
        ref={numberRef}
        inputRef={numberInputRef}
        isMain
        bits={bits}
        index={index}
        blocksCount={blocksCount}
        focused={isFocused}
        intValue={intValue}
      />
      <Bits bits={bits} index={index} intValue={intValue} />
    </Box>
  );
}
