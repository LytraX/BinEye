import { memo } from 'react';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { RenderPortal } from '@ui/render-portal';
import { DataAttributes } from '@utils/types';
import { useSign, useWord } from '@/words/stores/number-sheet-hooks';
import { BitnumOperationIcon } from '@/words/ui/bitnum-operation-icon';
import { NumToolbar } from '@/words/ui/num-toolbar';
import { useBitnumHandler } from './use-bitnum-handler';
import { NumContainer, SET_BIT_COLOR } from './num-container';
import { NumberInput } from './number-input';
import { Header } from './header';
import { Bits } from './bits';
import { blockMinWidth } from './block-widths';
import styles from './bitnum.module.scss';

interface BitNumProps extends DataAttributes {
  sheetId: SheetId;
  /**
   * A single-block row's portal box: the header, inputs and toolbar render there (nothing until it
   * is attached). `undefined` for the blocks of other rows
   */
  singleBlockPortal?: HTMLElement | null;
  bits: BitIntResolution;
  index: number;
  blocksCount: number;
  showBits: boolean;
  showBases: boolean;
}

function BitNumComponent({
  sheetId,
  singleBlockPortal,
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
    handleFocus,
    handlerHeaderMouseDown,
    handleOperationButtonPress,
    handleToggleSignPress,
    handleBitTogglePress,
  } = useBitnumHandler({ sheetId, bits, index });
  const intValue = useWord(sheetId, bits, index);
  const signed = useSign(sheetId, bits, index);

  return (
    <NumContainer
      {...dataAttrs}
      isFocused={isFocused}
      minWidth={blockMinWidth(bits)}
      onMouseDown={handleMouseDown}
      onFocus={handleFocus}
    >
      <RenderPortal target={singleBlockPortal}>
        <Header
          bits={bits}
          index={index}
          signed={signed}
          blocksCount={blocksCount}
          focused={isFocused}
          onSignPress={handleToggleSignPress}
          onMouseDown={handlerHeaderMouseDown}
        />
        <div>
          <NumberInput
            ref={numberRef}
            inputRef={numberInputRef}
            sheetId={sheetId}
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
                      sheetId={sheetId}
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
                      sheetId={sheetId}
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
        </div>
      </RenderPortal>
      <div className={styles.grid}>
        {showBits && (
          <Bits
            bits={bits}
            intValue={intValue}
            focused={isFocused}
            selectedColor={SET_BIT_COLOR}
            minWidth={blockMinWidth(bits)}
            labels={bitLabels}
            onBitPress={handleBitTogglePress}
          />
        )}
      </div>
    </NumContainer>
  );
}

export const BitNum = memo(BitNumComponent);
