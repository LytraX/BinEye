/**
 * The VS Code protocol's guards (vscode-protocol.ts): each accepts its message and refuses
 * anything else, so neither side acts on a malformed or foreign message.
 */
import {
  isDocumentChangedMessage,
  isLegacyExtensionMessage,
  isLoadDocumentMessage,
  isPickSaveFileMessage,
  isPickSaveFileResultMessage,
  isProtocolMismatchMessage,
  isReadyMessage,
  isWriteSaveFileMessage,
  isWriteSaveFileResultMessage,
  malformedRequestId,
  readyProtocol,
  ReadyMessage,
  VSCODE_PROTOCOL_VERSION,
} from './vscode-protocol';

const load = {
  type: 'loadDocument',
  text: '{}',
  fileName: 'Example.words.bineye',
  isUntitled: false,
  revision: 1,
};
const changed = { type: 'documentChanged', text: '{}', revision: 3 };

const NOT_MESSAGES = [null, undefined, 'loadDocument', 42, [], {}];

describe('vscode protocol guards', () => {
  it('loadDocument', () => {
    expect(isLoadDocumentMessage(load)).toBe(true);
    expect(isLoadDocumentMessage({ ...load, isUntitled: true, revision: 0 })).toBe(true);
    for (const broken of [
      { ...load, type: 'loadSession' },
      { ...load, text: { sheets: [] } },
      { ...load, fileName: undefined },
      { ...load, isUntitled: 'no' },
      { ...load, revision: '1' },
      { ...load, revision: -1 },
      { ...load, revision: 1.5 },
    ]) {
      expect(isLoadDocumentMessage(broken)).toBe(false);
    }
    NOT_MESSAGES.forEach(value => expect(isLoadDocumentMessage(value)).toBe(false));
  });

  it('documentChanged', () => {
    expect(isDocumentChangedMessage(changed)).toBe(true);
    for (const broken of [
      { ...changed, type: 'updateDocument' },
      { ...changed, text: undefined },
      { type: 'updateDocument', data: {} },
      { ...changed, revision: undefined },
    ]) {
      expect(isDocumentChangedMessage(broken)).toBe(false);
    }
    NOT_MESSAGES.forEach(value => expect(isDocumentChangedMessage(value)).toBe(false));
  });

  it('ready, of any protocol version', () => {
    const ready = { type: 'ready', protocol: VSCODE_PROTOCOL_VERSION, role: 'editor' };
    expect(isReadyMessage(ready)).toBe(true);
    expect(readyProtocol(ready as ReadyMessage)).toBe(VSCODE_PROTOCOL_VERSION);
    // 1.x sent { type: 'ready' }: protocol 0
    expect(isReadyMessage({ type: 'ready' })).toBe(true);
    expect(readyProtocol({ type: 'ready' } as ReadyMessage)).toBe(0);
    NOT_MESSAGES.forEach(value => expect(isReadyMessage(value)).toBe(false));
  });

  it('protocolMismatch', () => {
    expect(isProtocolMismatchMessage({ type: 'protocolMismatch', protocol: 2 })).toBe(true);
    expect(isProtocolMismatchMessage({ type: 'protocolMismatch' })).toBe(false);
    NOT_MESSAGES.forEach(value => expect(isProtocolMismatchMessage(value)).toBe(false));
  });

  it('the messages of a 1.x extension are recognised as such', () => {
    expect(isLegacyExtensionMessage({ type: 'loadSession', data: {}, filePath: '' })).toBe(true);
    expect(isLegacyExtensionMessage({ type: 'reloadSession' })).toBe(true);
    expect(isLegacyExtensionMessage(load)).toBe(false);
    NOT_MESSAGES.forEach(value => expect(isLegacyExtensionMessage(value)).toBe(false));
  });

  const pick = {
    type: 'pickSaveFile',
    requestId: '7',
    suggestedName: 'Calculator A.png',
    filter: { name: 'PNG Image', extensions: ['png'] },
  };
  const write = { type: 'writeSaveFile', requestId: '8', token: 't', bytes: new Uint8Array([1]) };

  it('pickSaveFile', () => {
    expect(isPickSaveFileMessage(pick)).toBe(true);
    expect(isPickSaveFileMessage({ ...pick, suggestedName: '' })).toBe(true);
    for (const broken of [
      { ...pick, requestId: undefined },
      { ...pick, requestId: 7 },
      { ...pick, requestId: '' },
      { ...pick, suggestedName: undefined },
      { ...pick, filter: undefined },
      { ...pick, filter: { name: 'PNG Image', extensions: [] } },
      { ...pick, filter: { name: 'PNG Image', extensions: [''] } },
      { ...pick, filter: { name: 'PNG Image', extensions: 'png' } },
      { ...pick, filter: { extensions: ['png'] } },
      // No path, ever
      { ...pick, type: 'saveExport' },
    ]) {
      expect(isPickSaveFileMessage(broken)).toBe(false);
    }
    NOT_MESSAGES.forEach(value => expect(isPickSaveFileMessage(value)).toBe(false));
  });

  it('writeSaveFile carries its bytes as a Uint8Array', () => {
    expect(isWriteSaveFileMessage(write)).toBe(true);
    expect(isWriteSaveFileMessage({ ...write, bytes: new Uint8Array() })).toBe(true);
    for (const broken of [
      { ...write, requestId: undefined },
      { ...write, token: undefined },
      { ...write, token: 1 },
      { ...write, bytes: 'iVBORw0KGgo=' },
      { ...write, bytes: [1, 2, 3] },
      { ...write, bytes: new Uint8Array([1]).buffer },
      { ...write, bytes: new Uint16Array([1]) },
    ]) {
      expect(isWriteSaveFileMessage(broken)).toBe(false);
    }
    NOT_MESSAGES.forEach(value => expect(isWriteSaveFileMessage(value)).toBe(false));
  });

  it('a malformed request gives its requestId to be answered; anything else none', () => {
    expect(malformedRequestId({ ...pick, filter: undefined })).toBe('7');
    expect(malformedRequestId({ ...write, bytes: 'AQ==' })).toBe('8');
    expect(malformedRequestId(pick)).toBeNull();
    expect(malformedRequestId(write)).toBeNull();
    expect(malformedRequestId({ ...write, requestId: 8 })).toBeNull();
    expect(malformedRequestId({ type: 'somethingElse', requestId: '9' })).toBeNull();
    expect(malformedRequestId(changed)).toBeNull();
    NOT_MESSAGES.forEach(value => expect(malformedRequestId(value)).toBeNull());
  });

  it('pickSaveFileResult', () => {
    const base = { type: 'pickSaveFileResult', requestId: '7' };
    for (const result of [
      { ...base, status: 'picked', token: 't', name: 'Calculator A.png' },
      { ...base, status: 'cancelled' },
      { ...base, status: 'failed', error: 'invalid-arguments' },
      { ...base, status: 'failed', error: 'file-write-failed' },
    ]) {
      expect(isPickSaveFileResultMessage(result)).toBe(true);
    }
    for (const broken of [
      { ...base, status: 'picked', name: 'a.png' },
      { ...base, status: 'picked', token: 't' },
      { ...base, status: 'failed' },
      { ...base, status: 'failed', error: 'oops' },
      { ...base, status: 'saved' },
      { type: 'pickSaveFileResult', status: 'cancelled' },
    ]) {
      expect(isPickSaveFileResultMessage(broken)).toBe(false);
    }
    NOT_MESSAGES.forEach(value => expect(isPickSaveFileResultMessage(value)).toBe(false));
  });

  it('writeSaveFileResult', () => {
    const base = { type: 'writeSaveFileResult', requestId: '8' };
    expect(isWriteSaveFileResultMessage({ ...base, success: true })).toBe(true);
    expect(
      isWriteSaveFileResultMessage({ ...base, success: false, error: 'file-write-failed' })
    ).toBe(true);
    expect(
      isWriteSaveFileResultMessage({ ...base, success: false, error: 'invalid-arguments' })
    ).toBe(true);
    for (const broken of [
      { ...base, success: false },
      { ...base, success: false, error: 'user-cancelled' },
      { ...base, success: 'true' },
      { type: 'writeSaveFileResult', success: true },
    ]) {
      expect(isWriteSaveFileResultMessage(broken)).toBe(false);
    }
    NOT_MESSAGES.forEach(value => expect(isWriteSaveFileResultMessage(value)).toBe(false));
  });
});
