import { specOf } from '@shared/tools/bitsmixer/ops';
import { converterRules } from '@shared/tools/bitsmixer/projection/converters';

export const {
  converterDefaults,
  activeConverter,
  withReadConverter,
  withKeptConverter,
  withConverterParam,
} = converterRules(specOf);
