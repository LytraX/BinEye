import { memo } from 'react';
import { Box } from '@mui/joy';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { RenderPortal } from '@ui/render-portal';
import { DataAttributes } from '@utils/types';
import { useWordSign, useWordValue } from '@/words/stores/bits-store';
import { BitnumOperationIcon } from '@/words/ui/bitnum-operation-icon';
import { NumToolbar } from '@/words/ui/num-toolbar';
import { useBitnumHandler } from './use-bitnum-handler';
import { NumContainer } from './num-container';
import { NumberInput } from './number-input';
import { Header } from './header';
import { Bits } from './bits';

interface BitNumProps extends DataAttributes {
  singleBlockPortalRef?: React.RefObject<HTMLDivElement | null>;
  bits: BitIntResolution;
  index: number;
  blocksCount: number;
  showBits: boolean;
  showBases: boolean;
}

function BitNumComponent({
  singleBlockPortalRef,
  bits,
  index,
  blocksCount,
  showBits,
  showBases,
  ...dataAttrs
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
    handleBitTogglePress,
  } = useBitnumHandler({ bits, index });
  const intValue = useWordValue(index, bits);
  const signed = useWordSign(index, bits);

  return (
    <NumContainer
      {...dataAttrs}
      isFocused={isFocused}
      minWidth={(bits / 8) * 140}
      onMouseDown={handleMouseDown}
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
              <BitnumOperationIcon op="none" />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('all')}>
              <BitnumOperationIcon op="all" />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('random')}>
              <BitnumOperationIcon op="random" />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('bitwise-not')}>
              <BitnumOperationIcon op="bitwise-not" />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('shift-left')}>
              <BitnumOperationIcon op="shift-left" />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('shift-right')}>
              <BitnumOperationIcon op="shift-right" />
            </NumToolbar.Item>
            <NumToolbar.Item onClick={handleOperationButtonPress('shift-right-unsigned')}>
              <BitnumOperationIcon op="shift-right-unsigned" />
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
                  if (bits > 256) {
                    break;
                  }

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
                      locked={bits > 128} // Lock float input for >128 bits
                    />
                  );
                }
              }

              return null;
            })}
        </Box>
      </RenderPortal>
      <Box sx={{ display: 'grid' }}>
        {showBits && (
          <Bits
            bits={bits}
            intValue={intValue}
            focused={isFocused}
            labels={bitLabels}
            onBitPress={handleBitTogglePress}
          />
        )}
      </Box>
    </NumContainer>
  );
}

export const BitNum = memo(BitNumComponent);
