import { Box } from '@mui/joy';
import {
  BitColorResolution,
  ColorRGBAByteIndexBE,
  ColorRGBAByteIndexesBE,
  ColorRGBAParts,
  ColorType,
} from '@domain/types';
import { useRgbaValue } from '../../bits-store';
import { NumContainer } from '../num-container';
import { useColorNumHandler } from './use-colornum-handler';
import { ColorCircle } from './color-circle';
import { ColorView } from './color-view';
import { Number } from '../number';
import { Header } from './header';
import { Slider } from './slider';

interface ColorRGBProps {
  index: number;
  blocksCount: number;
  bits: BitColorResolution;
  type: ColorType;
}

export function ColorNum({ index, bits = 32, blocksCount }: ColorRGBProps) {
  const color = useRgbaValue(index);
  const { isFocused, handleMouseDown } = useColorNumHandler({ bits, index });
  const bytesPerColor = bits / 8;

  return (
    <Box
      onMouseDown={handleMouseDown}
      sx={{
        display: 'flex',
        flex: 1,
        flexDirection: 'column',
        backgroundColor: isFocused ? '#000000' : 'transparent',
      }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'row' }}>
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
              minWidth={140}
              continuesBorder={!isLastByteBlock}
              onMouseDown={handleMouseDown}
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
                onMouseDown={handleMouseDown}
              />
              <Box>
                <Number
                  type="color32"
                  useCase="main"
                  bits={bits}
                  index={index}
                  base={10}
                  blocksCount={bytesPerColor}
                  focused={isFocused}
                  intValue={BigInt(color.list[byteIndex])}
                  signed={false}
                />
              </Box>
            </NumContainer>
          );
        })}
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'row', p: 1 }}>
        <ColorCircle r={color.assoc.r} g={color.assoc.g} b={color.assoc.b} a={color.assoc.a} />
        <ColorView color={color.assoc} sx={{ ml: 1 }} />
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, ml: 1 }}>
          {Array.from({ length: bytesPerColor }, (_, byteIndex) => {
            const isAlpha = byteIndex === ColorRGBAByteIndexesBE.A;
            const fromColor = isAlpha
              ? `rgba(${color.assoc.r}, ${color.assoc.g}, ${color.assoc.b}, 0)`
              : '#000';
            const toColor = isAlpha
              ? `rgba(${color.assoc.r}, ${color.assoc.g}, ${color.assoc.b}, 255)`
              : `rgb(${byteIndex === ColorRGBAByteIndexesBE.R ? 255 : 0}, ${byteIndex === ColorRGBAByteIndexesBE.G ? 255 : 0}, ${byteIndex === ColorRGBAByteIndexesBE.B ? 255 : 0})`;

            return (
              <Slider
                index={index}
                part={byteIndex as ColorRGBAByteIndexBE}
                key={`color-slider-${index}-byte-${byteIndex}`}
                min={0}
                max={255}
                isAlpha={isAlpha}
                value={color.list[byteIndex]}
                colorFrom={fromColor}
                colorTo={toColor}
              />
            );
          })}
        </Box>
      </Box>
    </Box>
  );
}
