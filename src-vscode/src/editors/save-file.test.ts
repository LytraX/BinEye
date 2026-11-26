/**
 * Export saving in the extension (save-file.ts), without VS Code: a fake host stands for the
 * dialog and `workspace.fs`. The extension writes only a file the user picked, for the editor it
 * was picked in, once.
 */
import { PickSaveFileMessage, WriteSaveFileMessage } from '@shared/tools/words/vscode/protocol';
import { SaveFileHost, SaveFileRequests } from './save-file';

const PNG = { name: 'PNG Image', extensions: ['png'] };

/** A fake host: the dialog returns `choice` (null: cancelled); writes are recorded */
function fakeHost(choice: string | null = '/c:/out/Calculator A.png') {
  const writes: { file: string; bytes: number[] }[] = [];
  const dialogs: { suggestedName: string; filter: PickSaveFileMessage['filter'] }[] = [];
  const host: SaveFileHost<string> & { fail?: boolean } = {
    showSaveDialog: (suggestedName, filter) => {
      dialogs.push({ suggestedName, filter });
      return Promise.resolve(choice ?? undefined);
    },
    writeFile(file, bytes) {
      if (this.fail) return Promise.reject(new Error('EACCES'));
      writes.push({ file, bytes: Array.from(bytes) });
      return Promise.resolve();
    },
    nameOf: file => file.split('/').pop() ?? file,
  };
  return { host, writes, dialogs };
}

function requests() {
  let n = 0;
  const errors: string[] = [];
  const saveFiles = new SaveFileRequests<string>(
    () => `token-${++n}`,
    message => errors.push(message)
  );
  return { saveFiles, errors };
}

function pickMessage(requestId = 'p1'): PickSaveFileMessage {
  return { type: 'pickSaveFile', requestId, suggestedName: 'Calculator A.png', filter: PNG };
}

function writeMessage(token: string, requestId = 'w1'): WriteSaveFileMessage {
  return { type: 'writeSaveFile', requestId, token, bytes: new Uint8Array([1, 2, 3]) };
}

const WRITTEN = { type: 'writeSaveFileResult', requestId: 'w1', success: true };
const REFUSED = {
  type: 'writeSaveFileResult',
  requestId: 'w1',
  success: false,
  error: 'invalid-arguments',
};

describe('SaveFileRequests', () => {
  it('pick shows the dialog and answers a token and the name, never the path', async () => {
    const { saveFiles } = requests();
    const { host, dialogs } = fakeHost();

    const answer = await saveFiles.handle('1', pickMessage(), host);
    expect(answer).toEqual({
      type: 'pickSaveFileResult',
      requestId: 'p1',
      status: 'picked',
      token: 'token-1',
      name: 'Calculator A.png',
    });
    expect(JSON.stringify(answer)).not.toContain('/c:/out');
    expect(dialogs).toEqual([{ suggestedName: 'Calculator A.png', filter: PNG }]);
    expect(saveFiles.pendingCount).toBe(1);
  });

  it('a cancelled dialog answers "cancelled" and keeps nothing', async () => {
    const { saveFiles } = requests();
    const { host } = fakeHost(null);

    expect(await saveFiles.handle('1', pickMessage(), host)).toEqual({
      type: 'pickSaveFileResult',
      requestId: 'p1',
      status: 'cancelled',
    });
    expect(saveFiles.pendingCount).toBe(0);
  });

  it('a dialog that throws answers "failed"', async () => {
    const { saveFiles, errors } = requests();
    const { host } = fakeHost();
    host.showSaveDialog = () => Promise.reject(new Error('no dialog'));

    expect(await saveFiles.handle('1', pickMessage(), host)).toEqual({
      type: 'pickSaveFileResult',
      requestId: 'p1',
      status: 'failed',
      error: 'file-write-failed',
    });
    expect(errors).toHaveLength(1);
  });

  it('write puts the exact bytes in the picked file', async () => {
    const { saveFiles } = requests();
    const { host, writes } = fakeHost();

    await saveFiles.handle('1', pickMessage(), host);
    expect(await saveFiles.handle('1', writeMessage('token-1'), host)).toEqual(WRITTEN);
    expect(writes).toEqual([{ file: '/c:/out/Calculator A.png', bytes: [1, 2, 3] }]);
    expect(saveFiles.pendingCount).toBe(0);
  });

  it('an unknown token writes nothing', async () => {
    const { saveFiles } = requests();
    const { host, writes } = fakeHost();

    await saveFiles.handle('1', pickMessage(), host);
    expect(await saveFiles.handle('1', writeMessage('token-9'), host)).toEqual(REFUSED);
    // Not even a path in place of a token
    expect(await saveFiles.handle('1', writeMessage('/c:/out/Calculator A.png'), host)).toEqual(
      REFUSED
    );
    expect(writes).toEqual([]);
  });

  it('a token is used once', async () => {
    const { saveFiles } = requests();
    const { host, writes } = fakeHost();

    await saveFiles.handle('1', pickMessage(), host);
    expect(await saveFiles.handle('1', writeMessage('token-1'), host)).toEqual(WRITTEN);
    expect(await saveFiles.handle('1', writeMessage('token-1'), host)).toEqual(REFUSED);
    expect(writes).toHaveLength(1);
  });

  it('a token is used once even when its write failed', async () => {
    const { saveFiles, errors } = requests();
    const { host, writes } = fakeHost();

    await saveFiles.handle('1', pickMessage(), host);
    host.fail = true;
    expect(await saveFiles.handle('1', writeMessage('token-1'), host)).toEqual({
      ...REFUSED,
      error: 'file-write-failed',
    });
    expect(errors).toHaveLength(1);
    host.fail = false;
    expect(await saveFiles.handle('1', writeMessage('token-1'), host)).toEqual(REFUSED);
    expect(writes).toEqual([]);
  });

  it("another editor's token writes nothing, and stays its editor's", async () => {
    const { saveFiles } = requests();
    const { host, writes } = fakeHost();

    await saveFiles.handle('1', pickMessage(), host);
    expect(await saveFiles.handle('2', writeMessage('token-1'), host)).toEqual(REFUSED);
    expect(writes).toEqual([]);
    expect(await saveFiles.handle('1', writeMessage('token-1'), host)).toEqual(WRITTEN);
  });

  it("a closed editor's tokens are dropped; other editors' stay", async () => {
    const { saveFiles } = requests();
    const { host, writes } = fakeHost();

    await saveFiles.handle('1', pickMessage(), host);
    await saveFiles.handle('1', pickMessage(), host);
    await saveFiles.handle('2', pickMessage(), host);
    saveFiles.dropEditor('1');
    expect(saveFiles.pendingCount).toBe(1);

    expect(await saveFiles.handle('1', writeMessage('token-1'), host)).toEqual(REFUSED);
    expect(await saveFiles.handle('1', writeMessage('token-2'), host)).toEqual(REFUSED);
    expect(writes).toEqual([]);
    expect(await saveFiles.handle('2', writeMessage('token-3'), host)).toEqual(WRITTEN);
  });

  it('a request it cannot read is answered as failed; other messages are not its own', async () => {
    const { saveFiles } = requests();
    const { host, writes, dialogs } = fakeHost();

    expect(
      await saveFiles.handle('1', { type: 'pickSaveFile', requestId: 'p1', filter: PNG }, host)
    ).toEqual({
      type: 'pickSaveFileResult',
      requestId: 'p1',
      status: 'failed',
      error: 'invalid-arguments',
    });
    expect(
      await saveFiles.handle('1', { ...writeMessage('token-1'), bytes: 'AQID' }, host)
    ).toEqual(REFUSED);
    expect(dialogs).toEqual([]);
    expect(writes).toEqual([]);

    expect(await saveFiles.handle('1', { type: 'ready', protocol: 1 }, host)).toBeNull();
    expect(await saveFiles.handle('1', { type: 'pickSaveFile' }, host)).toBeNull();
    expect(await saveFiles.handle('1', null, host)).toBeNull();
  });

  it('tokens are random by default', async () => {
    const saveFiles = new SaveFileRequests<string>();
    const { host } = fakeHost();

    const a = await saveFiles.handle('1', pickMessage(), host);
    const b = await saveFiles.handle('1', pickMessage(), host);
    const tokenOf = (answer: unknown) => (answer as { token: string }).token;
    expect(tokenOf(a)).toMatch(/^[0-9a-f-]{36}$/);
    expect(tokenOf(a)).not.toBe(tokenOf(b));
  });
});
