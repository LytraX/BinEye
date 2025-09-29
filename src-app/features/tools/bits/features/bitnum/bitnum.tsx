import { Box, Button } from '@mui/joy';
import { BitIntResolution } from '@domain/types';
import { RenderPortal } from '@ui/render-portal';
import { useWordSign, useWordValue } from '@/bits/stores/bits-store';
import { NumToolbar } from '@/bits/ui/num-toolbar';
import { useBitnumHandler } from './use-bitnum-handler';
import { NumContainer } from './num-container';
import { NumberInput } from './number-input';
import { Header } from './header';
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
    converters,
    isFocused,
    handleMouseDown,
    handlerHeaderMouseDown,
    handleOperationButtonPress,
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
          <NumberInput
            ref={numberRef}
            inputRef={numberInputRef}
            type="integer"
            useCase="main"
            bits={bits}
            index={index}
            base={10}
            blocksCount={blocksCount}
            focused={isFocused}
            intValue={intValue}
            signed={signed}
          />
          <NumToolbar focused={isFocused}>
            <Button onClick={handleOperationButtonPress('none')}>0</Button>
            <Button onClick={handleOperationButtonPress('all')}>1</Button>
            <Button onClick={handleOperationButtonPress('bitwise-not')}>~</Button>
            <Button onClick={handleOperationButtonPress('shift-left')}>{'<<'}</Button>
            <Button onClick={handleOperationButtonPress('shift-right')}>{'>>'}</Button>
            <Button onClick={handleOperationButtonPress('shift-right-unsigned')}>{'>>>'}</Button>
          </NumToolbar>
          {showBases &&
            converters.length > 0 &&
            converters.map(converter => {
              if (converter?.type !== 'integer' || converter.alphabet.name !== 'ascii') {
                return null;
              }

              return (
                <NumberInput
                  key={`${bits}-${index}-converter-${converter.alphabet.name}-${converter.alphabet.base}`}
                  type="integer"
                  useCase="base"
                  bits={bits}
                  index={index}
                  base={converter.alphabet.base}
                  blocksCount={blocksCount}
                  focused={isFocused}
                  intValue={intValue}
                />
              );
            })}
        </Box>
      </RenderPortal>
      {showBits && <Bits bits={bits} index={index} intValue={intValue} />}
    </NumContainer>
  );
}
