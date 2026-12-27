import type { SourceDoc } from '../../../format/bitsmixer/schema';
import { unreadDataReason, unreadSourceLine } from './unread-source';

const file = (path?: object) =>
  ({ id: 's', kind: 'file', kindVersion: 1, name: 'a.bin', path }) as unknown as SourceDoc;
const text = (encoding: string) =>
  ({ id: 's', kind: 'data', kindVersion: 1, form: 'text', encoding }) as unknown as SourceDoc;

describe('unreadSourceLine', () => {
  it('names both paths that were tried, or says that there is none', () => {
    const both = file({ relative: 'x/a.bin', absolute: '/y/a.bin' });
    expect(unreadSourceLine({ ref: both, state: 'missing' })).toEqual({
      key: 'missing',
      values: { name: 'a.bin', tried: 'x/a.bin or /y/a.bin' },
    });
    expect(unreadSourceLine({ ref: file(), state: 'missing' })).toEqual({
      key: 'missingNowhere',
      values: { name: 'a.bin' },
    });
  });

  it('has a sentence only for the reasons it knows', () => {
    const line = (why: string) => unreadSourceLine({ ref: file(), state: 'blocked', why }).key;
    expect([line('locked'), line('notRegular')]).toEqual(['blocked.locked', 'blocked.denied']);
  });

  it('names the encoding that this build lacks', () => {
    const ref = text('klingon-8');
    const why = unreadDataReason(ref);
    expect(unreadSourceLine({ ref, state: 'unsupported-here', why })).toMatchObject({
      key: 'unsupported.encoding',
      values: { encoding: 'klingon-8' },
    });
    expect(unreadDataReason(text('utf-8'))).toBe('newer');
  });

  it('names the encoding whose tables aren’t here', () => {
    const ref = text('gbk');
    const why = unreadDataReason(ref);
    expect(unreadSourceLine({ ref, state: 'unsupported-here', why })).toMatchObject({
      key: 'unsupported.text',
      values: { encoding: 'Chinese simplified (GBK)' },
    });
  });
});
