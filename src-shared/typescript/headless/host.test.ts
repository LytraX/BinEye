import cli from '@shared/i18n/languages/en/cli';
import { refusalKind, type Refused } from './host';

describe('the kind of a refusal outside of the allowed folders', () => {
  const allowed = '/home/ada/Samples';
  it.each<[string, Refused, string]>([
    ['a folder nobody allowed', {}, ''],
    ['a link out of an allowed folder', { allowed }, 'Allowed'],
    ['an allowed folder that is gone', { allowed, gone: true }, 'Gone'],
    ["an allowed folder the sandbox doesn't show", { allowed, unseen: true }, 'Unseen'],
  ])('tells %s, with a sentence for reading and for writing', (_, refused, kind) => {
    expect(refusalKind('outside', refused)).toBe(kind);
    expect(cli.file).toHaveProperty(`outside${kind}`);
    expect(cli.write).toHaveProperty(`outside${kind}`);
  });
});
