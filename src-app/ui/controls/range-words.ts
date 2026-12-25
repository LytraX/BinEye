import type { TFunction } from 'i18next';

const LARGEST = Number.MAX_SAFE_INTEGER;

/**
 * Why a number was refused: "60 is outside 1 to 48: the node keeps 12". An end that is only the
 * largest number there is says nothing to who is at the other one: "0 or more"
 */
export function outOfRangeText(
  t: TFunction,
  given: {
    value: string;
    min: string | number;
    max: string | number;
    kept: string | number;
  }
): string {
  const [value, min, max] = [given.value, given.min, given.max].map(Number);
  if (value < min && max === LARGEST) return t('controls.numberField.tooSmall', given);
  if (value > max && min === -LARGEST) return t('controls.numberField.tooLarge', given);
  return t('controls.numberField.outOfRange', given);
}
