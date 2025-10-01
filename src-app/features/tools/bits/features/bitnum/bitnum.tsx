import { Box } from '@mui/joy';
import { IoRadioButtonOn, IoRadioButtonOff } from 'react-icons/io5';
import { TbTilde } from 'react-icons/tb';
import { BsFillDice5Fill } from 'react-icons/bs';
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
    bitLabels,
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
            focused={isFocused}
            intValue={intValue}
            signed={signed}
          />
          <NumToolbar focused={isFocused} visibleTools={bits <= 8 ? 5 : undefined}>
            <NumToolbar.Item onClick={handleOperationButtonPress('none')}>
              <IoRadioButtonOff />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('all')}>
              <IoRadioButtonOn />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('random')}>
              <BsFillDice5Fill />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('bitwise-not')}>
              <TbTilde />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('shift-left')}>
              {'<<'}
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('shift-right')}>
              {'>>'}
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('shift-right-unsigned')}>
              {'>>>'}
            </NumToolbar.Item>
          </NumToolbar>
          {showBases &&
            converters.length > 0 &&
            converters.map(converter => {
              switch (converter?.type) {
                case 'integer': {
                  if (converter.alphabet.name !== 'ascii') {
                    break;
                  }

                  return (
                    <NumberInput
                      key={`${bits}-${index}-converter-${converter.alphabet.name}-${converter.alphabet.base}`}
                      type="integer"
                      useCase="converter"
                      bits={bits}
                      index={index}
                      base={converter.alphabet.base}
                      focused={isFocused}
                      intValue={intValue}
                    />
                  );
                }
                case 'float': {
                  return (
                    <NumberInput
                      key={`${bits}-${index}-converter-${converter.type}-${converter.alphabet.name}`}
                      type="float"
                      useCase="converter"
                      bits={bits}
                      index={index}
                      base={10}
                      focused={isFocused}
                      intValue={intValue}
                    />
                  );
                }
              }

              return null;
            })}
        </Box>
      </RenderPortal>
      {showBits && (
        <Bits
          bits={bits}
          index={index}
          intValue={intValue}
          focused={isFocused}
          labels={bitLabels}
        />
      )}
    </NumContainer>
  );
}
