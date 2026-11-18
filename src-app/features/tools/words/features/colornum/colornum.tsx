import { memo, useMemo } from 'react';
import cc from 'classcat';
import { BitColorResolution, ColorRGBAParts } from '@shared/tools/words/domain/blocks';
import { ColorRGBAByteIndexBE, ColorRGBAByteIndexesBE } from '@shared/domain/colors';
import { rgbaOf } from '@shared/data-access/words';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { DataAttributes } from '@utils/types';
import { ColorCircle, ColorSlider, ColorView } from '@ui/controls/color-controls';
import { useColorWord } from '@/words/stores/number-sheet-hooks';
import { BYTE_MIN_WIDTH } from '../bitnum/block-widths';
import { NumContainer } from '../bitnum/num-container';
import { NumberInput } from '../bitnum/number-input';
import { useColorNumHandler } from './use-colornum-handler';
import { ColorInfo } from './color-info';
import { Header } from './header';
import styles from './colornum.module.scss';

interface ColorRGBProps extends DataAttributes {
  sheetId: SheetId;
  index: number;
  blocksCount: number;
  bits: BitColorResolution;
  // type: ColorType;
}

function ColorNumComponent({
  sheetId,
  index,
  bits = 32,
  blocksCount,
  ...dataAttrs
}: ColorRGBProps) {
  const colorWord = useColorWord(sheetId, index);
  const color = useMemo(() => {
    const rgba = rgbaOf(colorWord);
    return { assoc: rgba, list: [rgba.r, rgba.g, rgba.b, rgba.a] };
  }, [colorWord]);
  const {
    inputRefs,
    numberInputRefs,
    bytesPerColor,
    isFocused,
    handleMouseDown,
    handleFocus,
    handleColorSliderChange,
  } = useColorNumHandler({
    sheetId,
    bits,
    index,
  });

  return (
    <div
      {...dataAttrs}
      className={cc([styles.block, { [styles.focused]: isFocused }])}
      style={{ '--block-min-width': `${4 * BYTE_MIN_WIDTH}px` } as React.CSSProperties}
      onMouseDown={handleMouseDown()}
      onFocus={handleFocus}
    >
      <div className={styles.bytes}>
        {Array.from({ length: bytesPerColor }, (_, byteIndex) => {
          const isFirstByteBlock = index === 0 && byteIndex === 0;
          const isLastByteBlock = index + 1 === blocksCount && byteIndex === bytesPerColor - 1;
          const isAlpha = byteIndex === ColorRGBAByteIndexesBE.A;
          const r = byteIndex === ColorRGBAByteIndexesBE.R || isAlpha ? color.assoc.r : 0;
          const g = byteIndex === ColorRGBAByteIndexesBE.G || isAlpha ? color.assoc.g : 0;
          const b = byteIndex === ColorRGBAByteIndexesBE.B || isAlpha ? color.assoc.b : 0;
          const a = byteIndex === ColorRGBAByteIndexesBE.A ? color.assoc.a : 255;

          return (
            <NumContainer
              key={`color-${index}-byte-${byteIndex}`}
              isFocused={isFocused}
              minWidth={BYTE_MIN_WIDTH}
              onMouseDown={handleMouseDown(byteIndex)}
            >
              <Header
                index={index}
                isFirstBlock={isFirstByteBlock}
                isLastBlock={isLastByteBlock}
                isAlpha={isAlpha}
                focused={isFocused}
                color={`rgba(${r}, ${g}, ${b}, ${a / 255})`}
                part={
                  [
                    ColorRGBAParts.Red,
                    ColorRGBAParts.Green,
                    ColorRGBAParts.Blue,
                    ColorRGBAParts.Alpha,
                  ][byteIndex]
                }
                onMouseDown={handleMouseDown(byteIndex)}
              />
              <div>
                <NumberInput
                  ref={numberInputRefs[byteIndex]}
                  inputRef={inputRefs[byteIndex]}
                  sheetId={sheetId}
                  type="color32"
                  useCase="main"
                  bits={bits}
                  index={index}
                  block={byteIndex}
                  base={10}
                  focused={isFocused}
                  intValue={BigInt(color.list[byteIndex])}
                  signed={false}
                />
              </div>
            </NumContainer>
          );
        })}
      </div>
      <div className={styles.info}>
        <ColorCircle
          width={80}
          height={80}
          r={color.assoc.r}
          g={color.assoc.g}
          b={color.assoc.b}
          a={color.assoc.a}
          cpuBacked
        />
        <ColorView color={color.assoc} />
        <ColorInfo sheetId={sheetId} index={index} color={color.assoc} />
        <div className={styles.sliders}>
          {Array.from({ length: bytesPerColor }, (_, byteIndex) => {
            const isAlpha = byteIndex === ColorRGBAByteIndexesBE.A;
            const fromColor = isAlpha
              ? `rgba(${color.assoc.r}, ${color.assoc.g}, ${color.assoc.b}, 0)`
              : '#000';
            const toColor = isAlpha
              ? `rgba(${color.assoc.r}, ${color.assoc.g}, ${color.assoc.b}, 255)`
              : `rgb(${byteIndex === ColorRGBAByteIndexesBE.R ? 255 : 0}, ${byteIndex === ColorRGBAByteIndexesBE.G ? 255 : 0}, ${byteIndex === ColorRGBAByteIndexesBE.B ? 255 : 0})`;

            return (
              <ColorSlider
                key={`color-slider-${index}-byte-${byteIndex}`}
                min={0}
                max={255}
                isAlpha={isAlpha}
                value={color.list[byteIndex]}
                colorFrom={fromColor}
                colorTo={toColor}
                onChange={handleColorSliderChange(index, byteIndex as ColorRGBAByteIndexBE)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

export const ColorNum = memo(ColorNumComponent);
