import { errorOfReply } from '@shared/bitsmixer/client/errors';
import { OtherDocument, reopenReason } from './reopen-reason';

/** A host's refusal, as __bmDocFile answers it */
const host = (code: string, message: string) =>
  errorOfReply({ ok: false, error: { code, message } } as Record<string, unknown>);

const other = () => 'OTHER';

describe('reopenReason', () => {
  it('names a missing file (Windows, POSIX, no file in the note)', () => {
    expect(reopenReason(host('open-failed', 'CreateFile failed (2)'), other).reason).toBe(
      'missing'
    );
    expect(reopenReason(host('open-failed', 'CreateFile failed (3)'), other).reason).toBe(
      'missing'
    );
    expect(reopenReason(host('open-failed', 'open: No such file or directory'), other).reason).toBe(
      'missing'
    );
    expect(reopenReason(host('not-found', 'this document has no file'), other).reason).toBe(
      'missing'
    );
  });

  it('names a file another program holds', () => {
    expect(reopenReason(host('open-failed', 'CreateFile failed (32)'), other).reason).toBe(
      'locked'
    );
    expect(reopenReason(host('open-failed', 'CreateFile failed (33)'), other).reason).toBe(
      'locked'
    );
  });

  it('names a denied read', () => {
    expect(reopenReason(host('open-failed', 'CreateFile failed (5)'), other).reason).toBe('denied');
    expect(reopenReason(host('open-failed', 'open: Permission denied'), other).reason).toBe(
      'denied'
    );
  });

  it('names another document, with the path picked', () => {
    expect(reopenReason(new OtherDocument('D:\\x\\other.bitsmixer.bineye'), other)).toEqual({
      reason: 'otherDocument',
      detail: 'D:\\x\\other.bitsmixer.bineye',
    });
  });

  it('gives anything else in words', () => {
    expect(reopenReason(host('document', 'notBitsMixer'), other)).toEqual({
      reason: 'other',
      detail: 'OTHER',
    });
    // Codes with more digits aren't mistaken for these
    expect(reopenReason(host('open-failed', 'CreateFile failed (1392)'), other).reason).toBe(
      'other'
    );
  });
});
