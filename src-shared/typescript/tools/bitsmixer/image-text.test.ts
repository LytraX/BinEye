import '@shared/i18n/init';
import { imageText } from './image-text';

const screen = { width: 3840, height: 2160, format: 'bgra8', leftOut: 15360 } as const;

it('says an image’s size and format, and what it left out where that’s asked for', () => {
  expect(imageText(screen)).toBe('3,840 × 2,160 · BGRA 8');
  expect(imageText(screen, 'after')).toBe('3,840 × 2,160 · BGRA 8 · 15,360 bytes left over');
  expect(imageText(screen, 'instead')).toBe('3,840 × 2,160 · 15,360 bytes left over');
  for (const left of [undefined, 'after', 'instead'] as const)
    expect(imageText({ ...screen, leftOut: 0 }, left)).toBe('3,840 × 2,160 · BGRA 8');
  expect(imageText({ ...screen, leftOut: 1 }, 'instead')).toBe('3,840 × 2,160 · 1 byte left over');
});
