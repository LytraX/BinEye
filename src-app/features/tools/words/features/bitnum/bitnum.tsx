import { memo } from 'react';
import { i18n } from '@i18n';
import { BitIntResolution } from '@shared/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { RenderPortal } from '@ui/render-portal';
import { DataAttributes } from '@utils/types';
import { useSign, useWord } from '@/words/stores/number-sheet-hooks';
import { BitnumOperationIcon } from '@/words/ui/bitnum-operation-icon';
import { NumToolbar } from '@/words/ui/num-toolbar';
import { TbArrowNarrowDown, TbArrowNarrowUp } from 'react-icons/tb';
import { converterFloatVariant } from '@shared/utils/integer/convert';
import { BITS_SHEET_OPERATIONS, operationNameKey } from './bits-sheet-items';
import { floatStepTitle } from './float-view';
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
  const intValue = useWord(sheetId, bits, index);
  const signed = useSign(sheetId, bits, index);
  const {
    numberRef,
    numberInputRef,
    converters,
    floatLines,
    floatFormat,
    bitLabels,
    isFocused,
    handleMouseDown,
    handleFocus,
    handlerHeaderMouseDown,
    handleOperationButtonPress,
    handleFloatStep,
    handleToggleSignPress,
    handleBitTogglePress,
  } = useBitnumHandler({ sheetId, bits, index, intValue });
  // A BF16 or E5M2 line has a longer label: every line's label gets its width
  const inputsStyle = floatLines.some(line => line.label.length > 1)
    ? ({ '--converter-label-width': '6ch' } as React.CSSProperties)
    : undefined;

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
        <div style={inputsStyle}>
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
            {BITS_SHEET_OPERATIONS.map(operation => {
              if (operation !== 'float-down' && operation !== 'float-up') {
                return (
                  <NumToolbar.Item
                    key={operation}
                    onClick={handleOperationButtonPress(operation)}
                    hint={() => i18n.t(operationNameKey(operation))}
                    label={i18n.t(operationNameKey(operation))}
                  >
                    <BitnumOperationIcon op={operation} />
                  </NumToolbar.Item>
                );
              }

              // One float down and up, in the first float format that applies to the word
              const direction = operation === 'float-down' ? 'down' : 'up';

              return floatFormat ? (
                <NumToolbar.Item
                  key={operation}
                  onClick={handleFloatStep(direction)}
                  hint={() => floatStepTitle(floatFormat, intValue, direction)}
                  label={i18n.t(operationNameKey(operation))}
                >
                  {direction === 'down' ? <TbArrowNarrowDown /> : <TbArrowNarrowUp />}
                </NumToolbar.Item>
              ) : null;
            })}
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
                  // Only the float formats that apply to the word's size
                  const variant = converterFloatVariant(converter);
                  const line = floatLines.find(l => l.variant === variant);

                  if (!line) {
                    break;
                  }

                  return (
                    <NumberInput
                      key={`${bits}-${index}-converter-${converter.type}-${variant}`}
                      sheetId={sheetId}
                      type="float"
                      useCase="converter"
                      bits={bits}
                      index={index}
                      base={10}
                      focused={isFocused}
                      intValue={intValue}
                      floatFormat={line.format}
                      floatLabel={line.label}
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
