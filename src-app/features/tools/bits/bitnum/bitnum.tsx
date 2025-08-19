import { Box } from '@mui/joy';
import { BitIntResolution } from '@domain/types';
import { RenderPortal } from '@ui/render-portal';
import { useWordSign, useWordValue } from '../bits-store';
import { useBitnumHandler } from './use-bitnum-handler';
import { Header } from './header';
import { Number } from './number';
import { Bits } from './bits';

interface BitNumProps {
  singleBlockPortalRef?: React.RefObject<HTMLDivElement | null>;
  bits: BitIntResolution;
  index: number;
  blocksCount: number;
}

export function BitNum({ singleBlockPortalRef, bits, index, blocksCount }: BitNumProps) {
  const {
    numberRef,
    numberInputRef,
    isFocused,
    handleMouseDown,
    handlerHeaderMouseDown,
    handleToggleSignPress,
  } = useBitnumHandler({ bits, index });
  const intValue = useWordValue(index, bits);
  const signed = useWordSign(index, bits);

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
      <RenderPortal portalRef={singleBlockPortalRef}>
        <Header
          bits={bits}
          index={index}
          signed={signed}
          blocksCount={blocksCount}
          focused={isFocused}
          onSignPress={handleToggleSignPress}
          onMouseDown={handlerHeaderMouseDown}
        />
        <Box>
          <Number
            ref={numberRef}
            useCase="main"
            inputRef={numberInputRef}
            bits={bits}
            index={index}
            base={10}
            blocksCount={blocksCount}
            focused={isFocused}
            intValue={intValue}
            signed={signed}
          />
          <Number
            useCase="base"
            bits={bits}
            index={index}
            base={16}
            blocksCount={blocksCount}
            focused={isFocused}
            intValue={intValue}
          />
          <Number
            useCase="base"
            bits={bits}
            index={index}
            base={8}
            blocksCount={blocksCount}
            focused={isFocused}
            intValue={intValue}
          />
          <Number
            useCase="base"
            bits={bits}
            index={index}
            base={2}
            blocksCount={blocksCount}
            focused={isFocused}
            intValue={intValue}
          />
        </Box>
      </RenderPortal>
      <Bits bits={bits} index={index} intValue={intValue} />
    </Box>
  );
}
