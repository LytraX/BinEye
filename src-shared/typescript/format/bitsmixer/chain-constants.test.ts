import readerVectors from '../../../ops/bridge/text-to-number/vectors/made.json';
import { listNumberFits } from './chain-constants';
import type { ListReading } from './schema';

describe('chain list number reader', () => {
  it.each(readerVectors.cases)('$name', ({ in: input, params, error }) => {
    expect(listNumberFits(input.in.text, params as ListReading)).toBe(!error);
  });
});
