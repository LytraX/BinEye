import { errorOfReply } from '@shared/tools/bitsmixer/client/errors';
import {
  inUseKey,
  markDocumentFile,
  OtherDocument,
  refusedFile,
  reopenReason,
} from './reopen-reason';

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

describe('the words of a refused open (task 148)', () => {
  const windows = () => host('open-failed', 'CreateFile failed (32)');
  const posix = () => host('open-failed', 'open: Resource busy (another BinEye has it open)');
  const K = 'tools.bitsmixer.document.';

  it('tells the user’s document file from a working copy', () => {
    const e = windows();
    expect(refusedFile(e)).toBe('work');
    expect(markDocumentFile(e)).toBe(e);
    expect(refusedFile(e)).toBe('document');
    expect(refusedFile('a string')).toBe('work');
  });

  it('Windows, the document file: another BinEye or another program', () => {
    expect(inUseKey(windows(), 'document', 'desktop', 'failed')).toBe(`${K}failed.inUseOther`);
    expect(inUseKey(windows(), 'document', 'desktop', 'last')).toBe(`${K}lastInUseOther`);
    expect(
      inUseKey(host('open-failed', 'CreateFile failed (33)'), 'document', 'desktop', 'failed')
    ).toBe(`${K}failed.inUseOther`);
  });

  it('Windows, a working copy: another BinEye (BinEye’s own file)', () => {
    expect(inUseKey(windows(), 'work', 'desktop', 'failed')).toBe(`${K}failed.inUse`);
    expect(inUseKey(windows(), 'work', 'desktop', 'last')).toBe(`${K}lastInUse`);
  });

  it('POSIX: only BinEye’s flock refuses, whichever file', () => {
    expect(inUseKey(posix(), 'document', 'desktop', 'failed')).toBe(`${K}failed.inUse`);
    expect(inUseKey(posix(), 'document', 'desktop', 'last')).toBe(`${K}lastInUse`);
    expect(inUseKey(posix(), 'work', 'desktop', 'last')).toBe(`${K}lastInUse`);
  });

  it('the web: another tab', () => {
    const e = new Error('NoModificationAllowedError: Access Handles cannot be created');
    expect(inUseKey(e, 'work', 'web', 'failed')).toBe(`${K}failed.inUseTab`);
    expect(inUseKey(e, 'work', 'web', 'last')).toBe(`${K}lastInUseTab`);
  });
});
