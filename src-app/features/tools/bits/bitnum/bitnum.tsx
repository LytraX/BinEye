import { Box } from '@mui/joy';
import { BitIntResolution } from '@domain/types';
import { RenderPortal } from '@ui/render-portal';
import { useWordSign, useWordValue } from '../bits-store';
import { useBitnumHandler } from './use-bitnum-handler';
import { NumContainer } from './num-container';
import { Header } from './header';
import { Number } from './number';
import { Bits } from './bits';

interface BitNumProps {
  singleBlockPortalRef?: React.RefObject<HTMLDivElement | null>;
  bits: BitIntResolution;
  index: number;
  blocksCount: number;
  showBits: boolean;
  showBases: boolean;
}

export function BitNum({
  singleBlockPortalRef,
  bits,
  index,
  blocksCount,
  showBits,
  showBases,
}: BitNumProps) {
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
    <NumContainer isFocused={isFocused} minWidth={(bits / 8) * 140} onMouseDown={handleMouseDown}>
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
            type="integer"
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
          {showBases && (
            <>
              <Number
                type="integer"
                useCase="base"
                bits={bits}
                index={index}
                base={16}
                blocksCount={blocksCount}
                focused={isFocused}
                intValue={intValue}
              />
              <Number
                type="integer"
                useCase="base"
                bits={bits}
                index={index}
                base={8}
                blocksCount={blocksCount}
                focused={isFocused}
                intValue={intValue}
              />
              <Number
                type="integer"
                useCase="base"
                bits={bits}
                index={index}
                base={2}
                blocksCount={blocksCount}
                focused={isFocused}
                intValue={intValue}
              />
            </>
          )}
        </Box>
      </RenderPortal>
      {showBits && <Bits bits={bits} index={index} intValue={intValue} />}
    </NumContainer>
  );
}
